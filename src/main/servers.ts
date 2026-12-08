/* Servers : machines you rent, where mira-serve keeps your agents working while this computer is closed (remote/).
   Mira sets one up over SSH : it sends mira-serve and its install script (remote/install.sh), runs it in a terminal tab
   you can see and answer (a password, a "yes"), then reads the server's pairing code and addresses. Every SSH call shares
   one connection (ControlMaster), so a password typed once in that tab is not asked again for a while.
   Mira keeps no password : SSH uses your keys, or asks you in the terminal. */
import { app, ipcMain } from 'electron'
import { execFile } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import QRCode from 'qrcode'
import { isKnown, listProjects } from './projects'

// plain : a server reached over SSH only, nothing installed on it (no mira-serve, no phone) ; its terminals live in tmux
export type Server = { id: string; name: string; ssh: string; token: string; port: number; urls: { kind: string; name: string; url: string }[]; agents: Record<string, boolean>; addedAt: number; plain?: boolean }
const file = () => join(app.getPath('userData'), 'servers.json')
const load = (): Server[] => { try { return JSON.parse(readFileSync(file(), 'utf8')) as Server[] } catch { return [] } }
const save = (l: Server[]) => writeFileSync(file(), JSON.stringify(l, null, 1), { mode: 0o600 })
export const listServers = (): Server[] => load()

const remoteDir = () => (app.isPackaged ? join(process.resourcesPath, 'remote') : join(app.getAppPath(), 'remote'))
// an SSH address : user@host, a host, or an alias of ~/.ssh/config ; nothing a shell would read as more
const validSsh = (s: string) => /^[A-Za-z0-9._-]+(@[A-Za-z0-9._:\-[\]]+)?$/.test(s)
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const control = () => { const d = join(homedir(), '.ssh'); mkdirSync(d, { recursive: true, mode: 0o700 }); return join(d, 'mira-%r@%h-%p') }
const opts = () => ['-o', 'ControlMaster=auto', '-o', `ControlPath=${control()}`, '-o', 'ControlPersist=20m', '-o', 'ServerAliveInterval=30', '-o', 'ConnectTimeout=10']
const optsText = () => opts().map((o) => (o.includes('=') ? q(o) : o)).join(' ')
/* a command on the server, without asking anything (keys, or the connection a terminal tab opened) */
const sshRun = (ssh: string, command: string, timeout = 20000) => new Promise<{ ok: boolean; out: string }>((resolve) =>
  execFile('ssh', [...opts(), '-o', 'BatchMode=yes', ssh, command], { timeout, maxBuffer: 1 << 20 }, (e, out, err) => resolve({ ok: !e, out: String(out || err || '') })))

// the agents a server can run, by Mira's id : the command that starts each
const SERVER_AGENTS: Record<string, string> = { claude: 'claude', codex: 'codex', gemini: 'gemini', cursor: 'cursor-agent', copilot: 'copilot', grok: 'grok', antigravity: 'agy' }
// which of them are installed, read in a login shell so they are found where the user installed them
const FIND_AGENTS = `bash -lc ${q(Object.entries(SERVER_AGENTS).map(([id, c]) => `command -v ${c} >/dev/null 2>&1 && echo ${id}`).join('; ') + '; echo MIRA-OK')}`

/* mira-serve packed for the server : its files, without node_modules */
function pack(): Promise<{ archive: string; script: string }> {
  const dir = join(tmpdir(), `mira-serve-${randomBytes(4).toString('hex')}`)
  mkdirSync(dir, { recursive: true })
  const archive = join(dir, 'mira-serve.tgz'), script = join(dir, 'mira-install.sh')
  copyFileSync(join(remoteDir(), 'install.sh'), script)
  return new Promise((resolve, reject) => execFile('tar', ['-czf', archive, '-C', remoteDir(), 'core.mjs', 'serve.mjs', 'tasks.mjs', 'transcripts.mjs', 'package.json', 'web'], (e) => (e ? reject(e) : resolve({ archive, script }))))
}

export function registerServers(): void {
  ipcMain.handle('servers:list', () => load().map(({ token: _t, ...s }) => s))
  // the command that sets a server up, to run in a terminal tab (it may ask a password or to trust the server)
  ipcMain.handle('servers:install', async (_e, ssh: string) => {
    if (typeof ssh !== 'string' || !validSsh(ssh.trim())) return { error: 'Write the server as user@address, for example root@203.0.113.7' }
    const { archive, script } = await pack()
    const t = ssh.trim()
    return { command: `scp ${optsText()} ${q(archive)} ${q(script)} ${t}:/tmp/ && ssh -t ${optsText()} ${t} 'bash /tmp/mira-install.sh /tmp/mira-serve.tgz'` }
  })
  // once it is set up : its pairing code, addresses and agents, kept here
  ipcMain.handle('servers:connect', async (_e, ssh: string) => {
    if (typeof ssh !== 'string' || !validSsh(ssh.trim())) return { error: 'Not a server address' }
    const t = ssh.trim()
    const r = await sshRun(t, "bash -lc 'cd ~/mira-serve && node serve.mjs info'")
    if (!r.ok) return { error: /Permission denied|password/i.test(r.out) ? 'The server asks for a password: finish the setup in its terminal tab first, then Connect again.' : 'Mira cannot reach this server, or mira-serve is not set up on it yet.' }
    let info: { name: string; port: number; token: string; urls: Server['urls']; agents: Record<string, boolean> }
    try { info = JSON.parse(r.out.slice(r.out.indexOf('{'))) } catch { return { error: 'mira-serve did not answer as expected' } }
    const list = load().filter((s) => s.ssh !== t)
    const server: Server = { id: randomBytes(5).toString('hex'), name: info.name || t, ssh: t, token: info.token, port: info.port, urls: info.urls ?? [], agents: info.agents ?? {}, addedAt: Date.now() }
    save([...list, server])
    const { token: _t, ...shown } = server
    return { server: shown }
  })
  /* a server reached over SSH only : nothing is installed. Without a key, the connection a terminal tab opens is used
     (the password typed there), so the error gives that command */
  ipcMain.handle('servers:addSsh', async (_e, ssh: string) => {
    if (typeof ssh !== 'string' || !validSsh(ssh.trim())) return { error: 'Write the server as user@address, for example root@203.0.113.7' }
    const t = ssh.trim()
    const r = await sshRun(t, FIND_AGENTS)
    if (!r.ok || !r.out.includes('MIRA-OK')) return { error: 'Mira cannot reach this server without a password. Sign in in the terminal tab just opened, then Connect again.', command: `ssh -t ${optsText()} ${t} ${q('echo; echo Connected. Go back to Mira and press Connect.; exec $SHELL -l')}` }
    const found = new Set(r.out.split(/\s+/))
    const agents = Object.fromEntries(Object.keys(SERVER_AGENTS).map((id) => [id, found.has(id)]))
    const old = load().find((x) => x.ssh === t)
    const server: Server = { id: old?.id ?? randomBytes(5).toString('hex'), name: old?.name ?? t.split('@').pop()!, ssh: t, token: old?.token ?? '', port: old?.port ?? 0, urls: old?.urls ?? [], agents, addedAt: old?.addedAt ?? Date.now(), plain: old ? old.plain : true }
    save([...load().filter((x) => x.ssh !== t), server])
    const { token: _t, ...shown } = server
    return { server: shown }
  })
  // running, stopped or out of reach ; a plain server is running when it answers
  ipcMain.handle('servers:status', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return 'unknown'
    if (s.plain) return (await sshRun(s.ssh, 'true', 12000)).ok ? 'running' : 'unreachable'
    const r = await sshRun(s.ssh, "systemctl --user is-active mira-serve 2>/dev/null || (pgrep -f mira-serve/serve.mjs >/dev/null && echo active)", 12000)
    return !r.ok && !/active|inactive|failed/.test(r.out) ? 'unreachable' : /^active/m.test(r.out) ? 'running' : 'stopped'
  })
  // the QR codes a phone scans to drive this server
  ipcMain.handle('servers:qr', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return []
    return Promise.all(s.urls.map(async (u) => ({ ...u, qr: await QRCode.toDataURL(`${u.url}/#t=${s.token}`, { margin: 1, width: 360 }) })))
  })
  ipcMain.handle('servers:remove', (_e, id: string) => { save(load().filter((s) => s.id !== id)); return true })
  // the git projects in the server's home folder (two levels down), for the sidebar : their full paths
  ipcMain.handle('servers:projects', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return null
    const r = await sshRun(s.ssh, `find ~ -mindepth 2 -maxdepth 3 -name .git -not -path '*/node_modules/*' -not -path '*/.*/.git' 2>/dev/null | head -100`, 20000)
    if (!r.ok) return null
    return r.out.split('\n').map((l) => l.trim().replace(/\/\.git$/, '')).filter((l) => /^\/[A-Za-z0-9._/ -]+$/.test(l)).sort((a, b) => basename(a).localeCompare(basename(b)))
  })
  /* a terminal or an agent on the server, in a project folder, as a command for a tab. It runs in tmux when the server has it :
     the session goes on when the connection drops or this computer sleeps, and opening it again joins it */
  ipcMain.handle('servers:open', (_e, id: string, path?: string, agent?: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return null
    if (path !== undefined && (typeof path !== 'string' || !/^\/[A-Za-z0-9._/ -]*$/.test(path))) return null
    if (agent !== undefined && (typeof agent !== 'string' || !Object.hasOwn(SERVER_AGENTS, agent))) return null
    const run = agent ? SERVER_AGENTS[agent] : ''
    const name = `mira-${(path ? basename(path) : 'home').replace(/[^A-Za-z0-9_-]/g, '-')}-${agent || 'shell'}`
    const then = run ? `${run}; exec $SHELL -l` : ''
    const inner = `cd ${path ? q(path) : '~'} 2>/dev/null || cd ~; if command -v tmux >/dev/null 2>&1; then exec tmux new-session -A -s ${name}${then ? ` ${q(then)}` : ''}; else ${then || 'exec $SHELL -l'}; fi`
    return `ssh -t ${optsText()} ${s.ssh} ${q(`bash -lc ${q(inner)}`)}`
  })
  // a terminal on the server (to sign in to an agent, or look around), as a command for a tab
  ipcMain.handle('servers:shell', (_e, id: string, run?: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return null
    return `ssh -t ${optsText()} ${s.ssh}${run && /^[a-z-]+$/.test(run) ? ` ${q(`bash -lc ${run}`)}` : ''}`
  })
  // the server's room and projects, measured now : disk, memory, processors, what the running agents take, each project's size
  ipcMain.handle('servers:details', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return { error: 'Unknown server' }
    if (s.plain) return { error: 'Mira only opens terminals on this server: nothing is installed on it. To measure it and drive it from your phone, add it again and choose Set it up.' }
    const r = await sshRun(s.ssh, "bash -lc 'cd ~/mira-serve && node serve.mjs info'", 40000)
    if (!r.ok) return { error: 'Mira cannot reach this server right now.' }
    try { const j = JSON.parse(r.out.slice(r.out.indexOf('{'))); return { machine: j.machine, projects: j.projects ?? [], agents: j.agents ?? {} } }
    catch { return { error: 'The server answered something unexpected (update it: Add a server again with the same address).' } }
  })
  // the live gauge : how full the server is now, in percent (memory, disk, processors), light enough to ask often
  ipcMain.handle('servers:usage', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s || s.plain) return null
    const r = await sshRun(s.ssh, "bash -lc 'cd ~/mira-serve && node serve.mjs usage'", 12000)
    try { return r.ok ? (JSON.parse(r.out.slice(r.out.indexOf('{'))) as { memory: number; disk: number; cpu: number }) : null } catch { return null }
  })
  // what each project of this computer would take on a server : its files and history, without what is installed or built
  ipcMain.handle('servers:localSizes', async () => {
    const out: Record<string, number> = {}
    await Promise.all(listProjects().map((p) => new Promise<void>((res) => execFile('du', ['-sk', '-I', 'node_modules', '-I', '.venv', '-I', 'venv', '-I', 'dist', '-I', 'build', '-I', '.next', '-I', 'target', '-I', '.turbo', p.path], { timeout: 30000 }, (e, o) => { if (!e) out[p.path] = Number(String(o).split(/\s/)[0]) * 1024; res() }))))
    return out
  })
  // a project taken off the server, its folder deleted there (only inside ~/projects)
  ipcMain.handle('servers:removeProject', async (_e, id: string, path: string) => {
    const s = load().find((x) => x.id === id)
    if (!s || typeof path !== 'string' || !/^[A-Za-z0-9._/~-]+$/.test(path)) return false
    return (await sshRun(s.ssh, `bash -lc ${q(`cd ~/mira-serve && node serve.mjs remove ${q(path)} --delete`)}`)).ok
  })
  // a project sent to the server : cloned from its own remote, then added to mira-serve's projects
  ipcMain.handle('servers:sendProject', async (_e, id: string, path: string) => {
    const s = load().find((x) => x.id === id)
    if (!s || typeof path !== 'string' || !isKnown(path)) return { error: 'Unknown server or project' }
    const url = await new Promise<string>((res) => execFile('git', ['-C', path, 'remote', 'get-url', 'origin'], (e, out) => res(e ? '' : String(out).trim())))
    if (!url) return { error: 'This project has no git remote to clone from. Push it to GitHub first.' }
    const name = basename(path).replace(/[^A-Za-z0-9._-]/g, '-')
    const inner = `mkdir -p ~/projects && { [ -d ~/projects/${name} ] || git clone ${q(url)} ~/projects/${name}; } && cd ~/mira-serve && node serve.mjs add ~/projects/${name}`
    return { command: `ssh -t ${optsText()} ${s.ssh} ${q(`bash -lc ${q(inner)}`)}` }
  })
}
