/* The phone : Mira serves its phone app (remote/web) and its open terminals, so you follow and drive your agents from
   your phone while this computer is on. Off until turned on in Settings › Phone ; paired with a QR code that holds a
   token, which every call must carry. The phone reaches this computer directly, over Tailscale only (encrypted, see
   remote/core.mjs) : nothing goes through another server. The same server runs alone on a rented machine
   (remote/serve.mjs) for when this computer is closed. */
import { app, BrowserWindow, ipcMain } from 'electron'
import { hostname } from 'node:os'
import { join, basename, sep } from 'node:path'
import QRCode from 'qrcode'
import { startRemote, newToken } from '../../remote/core.mjs'
import { listTasks, moveTask } from '../../remote/tasks.mjs'
import { readChat, CHAT_AGENTS } from '../../remote/transcripts.mjs'
import { measure } from '../../remote/usage.mjs'
import { reach, unserve } from '../../remote/tailnet.mjs'
import { activeDir } from './accounts'
import { applySettings, getSettings, whenSaved } from './settings'
import { awayServers } from './handoff'
import { listServers } from './servers'
import { listProjects, loadFolders, projectIcon } from './projects'
import { AGENTS } from './agents'
import { copiesHome } from './copies'
import { allTerminals, listenTerminals, refitTerminal, resizeTerminal, terminalOutput, terminalSize, writeTerminal } from './terminals'

type Running = { port: number; token: string; clients: () => number; stop: () => Promise<void> }
let running: Running | null = null
let starting: Promise<void> | null = null
let lastError = ''

const webDir = () => (app.isPackaged ? join(process.resourcesPath, 'remote', 'web') : join(app.getAppPath(), 'remote', 'web'))
// the terminal drawing the phone uses (xterm.js) : packed beside the phone app, or from node_modules while developing
const vendor = () => {
  const root = app.isPackaged ? join(process.resourcesPath, 'remote', 'vendor') : join(app.getAppPath(), 'node_modules', '@xterm')
  return { 'xterm.js': join(root, 'xterm', 'lib', 'xterm.js'), 'xterm.css': join(root, 'xterm', 'css', 'xterm.css'), 'addon-fit.js': join(root, 'addon-fit', 'lib', 'addon-fit.js') }
}
// an agent in its own copy of a project (copies.ts) works in a folder kept with Mira's data : it still belongs to that project
const inProject = (cwd: string, path: string) => cwd === path || cwd.startsWith(path + sep) || cwd.startsWith(copiesHome(path) + sep)
const projectOf = (cwd: string) => listProjects().find((p) => inProject(cwd, p.path))
// the look chosen in Mira (theme, tint), as the window draws it : the phone takes the same (appearance.ts sends it)
let look: { vars: Record<string, string>; light: boolean } | null = null
const labelOf = (agent?: string) => AGENTS.find((a) => a.id === agent)?.label ?? 'Terminal'

// each project's own icon, looked for once in a while (it walks the folder)
const icons = new Map<string, { at: number; icon: string }>()

const adapter = {
  icon: (path: string) => {
    if (!listProjects().some((p) => p.path === path)) return ''
    const c = icons.get(path)
    if (c && Date.now() - c.at < 10 * 60_000) return c.icon
    const icon = projectIcon(path); icons.set(path, { at: Date.now(), icon }); return icon
  },
  name: () => hostname().replace(/\.local$/, ''),
  // with the sidebar folder each one is filed in, so the phone sorts them the same way
  projects: () => { const f = new Map(loadFolders().map((x, i) => [x.id, { name: x.name, at: i }])); return listProjects().map((p) => ({ name: p.name, path: p.path, folder: p.folder ? f.get(p.folder)?.name : undefined, folderAt: p.folder ? f.get(p.folder)?.at : undefined })) },
  agents: () => AGENTS.map((a) => ({ id: a.id, label: a.label })),
  sessions: () => allTerminals().map((t) => ({ id: t.id, agent: t.agent ?? 'shell', cwd: t.cwd, title: `${labelOf(t.agent)} · ${projectOf(t.cwd)?.name ?? basename(t.cwd)}`, chat: !!t.agent, screen: !CHAT_AGENTS.includes(t.agent ?? ''), project: projectOf(t.cwd)?.path })),
  // the agent's conversation, read from its own files (the account in use first)
  chat: (id: string) => {
    const t = allTerminals().find((x) => x.id === id)
    if (!t?.agent) return null
    return readChat({ key: id, agent: t.agent, cwd: t.cwd, session: t.session, startedAt: t.startedAt, dirs: { claude: [activeDir('claude')].filter(Boolean) as string[], codex: [activeDir('codex')].filter(Boolean) as string[] } })
  },
  snapshot: (id: string) => terminalOutput(id),
  size: (id: string) => terminalSize(id),
  write: (id: string, data: string) => writeTerminal(id, data),
  resize: (id: string, cols: number, rows: number) => resizeTerminal(id, cols, rows),
  release: (id: string) => refitTerminal(id),
  /* a new session : Mira opens the agent in a tab of that project, as from its own + button, and the phone follows it */
  create: ({ project, agent }: { project: string; agent: string }) => new Promise<string>((resolve, reject) => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    if (!win || !listProjects().some((p) => p.path === project)) return reject(new Error('Open this project in Mira first'))
    const before = new Set(allTerminals().map((t) => t.id))
    const done = (id: string) => { clearTimeout(timer); off(); resolve(id) }
    const off = listenTerminals.list(() => {
      const t = allTerminals().find((x) => !before.has(x.id) && inProject(x.cwd, project) && (x.agent ?? '') === agent)
      if (t) done(t.id)
    })
    const timer = setTimeout(() => { off(); reject(new Error('Mira did not start the agent : is it installed and signed in?')) }, 20000)
    win.webContents.send('app:menu', `remote-open\n${JSON.stringify({ project, agent })}`)
  }),
  onData: (cb: (id: string, data: string) => void) => listenTerminals.data(cb),
  onExit: (cb: (id: string) => void) => listenTerminals.exit(cb),
  onSessions: (cb: () => void) => listenTerminals.list(cb),
  theme: () => look,
  // the phone's "Switch to your phone" : the window moves the agents (App.tsx, switchToPhone), the phone then follows them
  leave: async () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return { ok: false, error: 'Mira has no window open' }
    if (!listServers().some((s) => !s.plain && s.agents?.claude)) { win.webContents.send('app:menu', 'phone-leave'); return { ok: false, error: `Set up Switch to your phone on your computer first: Mira opened it there` } }
    win.webContents.send('app:menu', 'phone-leave')
    return { ok: true }
  },
  elsewhere: () => awayServers(),
  usage: () => measure(process.pid, allTerminals()),
  tasks: (project: string) => (listProjects().some((p) => p.path === project) ? listTasks(project) : []),
  moveTask: (project: string, id: string, status: string) => listProjects().some((p) => p.path === project) && moveTask(project, id, status)
}

async function stop(): Promise<void> { const r = running; running = null; if (r) await r.stop() }
/* follows the settings : on or off, on its port, with its token (made on first use) */
async function follow(): Promise<void> {
  const s = getSettings()
  // turned off : what Tailscale Serve was asked to hand over for it is taken away too
  if (!s.phoneAccess) { const was = running?.port; await stop(); lastError = ''; if (was) void unserve(was); return }
  if (!s.phoneToken) { applySettings({ phoneToken: newToken() }); return }   // saved : this runs again with it
  if (running && running.port === s.phonePort && running.token === s.phoneToken) return
  await stop()
  try {
    const r = await startRemote({ adapter, port: s.phonePort, token: s.phoneToken, webDir: webDir(), vendor: vendor() })
    running = { port: r.port, token: s.phoneToken, clients: r.clients, stop: r.stop }; lastError = ''
  } catch (e) { console.warn('phone server:', e); lastError = (e as NodeJS.ErrnoException)?.code === 'EADDRINUSE' ? `Port ${s.phonePort} is already used by another program` : String((e as Error)?.message ?? e) }
}
const refresh = () => { starting = (starting ?? Promise.resolve()).then(follow, follow); return starting }

export function registerRemote(): void {
  void refresh()
  whenSaved(() => void refresh())
  // the addresses this computer has, each with its QR code (the address and the pairing token)
  ipcMain.handle('remote:info', async () => {
    await starting
    const s = getSettings()
    // one address : by name and over HTTPS when this tailnet has it, else by name, else by number (remote/tailnet.mjs)
    const urls = running ? await Promise.all((await reach(running.port)).map(async (u) => ({ ...u, link: `${u.url}/#t=${s.phoneToken}`, qr: await QRCode.toDataURL(`${u.url}/#t=${s.phoneToken}`, { margin: 1, width: 360 }) }))) : []
    return { on: !!running, port: s.phonePort, error: lastError, urls, phones: running?.clients() ?? 0 }
  })
  // the look of the window, each time it changes ; only token names and short values are kept
  ipcMain.on('remote:theme', (_e, t: { vars?: unknown; light?: unknown }) => {
    if (!t || typeof t.vars !== 'object' || !t.vars) return
    const vars = Object.fromEntries(Object.entries(t.vars as Record<string, unknown>).filter(([k, v]) => /^[a-z0-9-]{1,40}$/.test(k) && typeof v === 'string' && v.length < 200 && !/[;{}]/.test(v)) as [string, string][])
    look = { vars, light: t.light === true }
  })
  // a new token : every phone paired before must scan again
  ipcMain.handle('remote:reset', () => { applySettings({ phoneToken: newToken() }); return true })
  app.on('before-quit', () => { void stop() })
}
