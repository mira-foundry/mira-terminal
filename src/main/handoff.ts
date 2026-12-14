/* Leave and come back, in the app : a Claude Code tab waiting for you moves to a server and goes on there in tmux (it keeps
   working with this computer asleep), then comes back here. The work itself moves with git over SSH (handoff-core.ts) ;
   the conversation is Claude's own file, copied there and back, and resumed with claude --resume.
   What each away agent needs to come back is kept in Mira's data (away.json), the tab holds its id only. */
import { app, BrowserWindow, ipcMain, powerMonitor } from 'electron'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { writeWhole } from './atomic'
import { serverAccess } from './servers'
import { accountDirs, activeDir } from './accounts'
import { FLAGS } from './agents'
import { getSettings } from './settings'
import { isKnown, isTrusted } from './projects'
import { claudeDir, clean, comeBack, leave, q, type Away } from './handoff-core'

// sub : the folder of Claude's conversations it was found in here, where it goes back
// phone : where a phone reaches the server's mira-serve, and its token (none : the phone cannot follow there)
type Record_ = { away: Away; server: string; session: string; sub: string; mode: string; root: string; at: number; phone?: { url: string; token: string; name: string } }
const file = () => join(app.getPath('userData'), 'away.json')
const load = (): Record<string, Record_> => { try { return JSON.parse(readFileSync(file(), 'utf8')) } catch { return {} } }
const save = (l: Record<string, Record_>) => writeWhole(file(), JSON.stringify(l, null, 1), 0o600)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const tmuxName = (id: string) => `mira-away-${id}`
// where Claude keeps its conversations on the server
const serverConvo = (worktree: string, session: string) => `"\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects/${claudeDir(worktree)}/${session}.jsonl"`

// the newest copy of a conversation here, among the Claude accounts (one may have gone on in another account)
function findConvo(session: string): { file: string; sub: string } | null {
  let best: { file: string; sub: string; at: number } | null = null
  for (const d of accountDirs('claude')) {
    let subs: string[] = []
    try { subs = readdirSync(join(d, 'projects')) } catch { continue }
    for (const sub of subs) { const f = join(d, 'projects', sub, `${session}.jsonl`); try { const at = statSync(f).mtimeMs; if (!best || at > best.at) best = { file: f, sub, at } } catch { /* not here */ } }
  }
  return best && { file: best.file, sub: best.sub }
}

// Claude on the server, on that conversation, in the tab's mode (the same rules as here : no work without asking in a project not trusted)
function claudeRun(r: Record_, saved: boolean): string {
  const st = getSettings()
  let mode = r.mode
  if (mode === 'yolo' && (st.lockYolo || !isTrusted(r.root))) mode = 'default'
  if (mode === 'auto' && !isTrusted(r.root)) mode = 'default'
  const flags = FLAGS.claude[mode as keyof (typeof FLAGS)['claude']] ?? []
  // Claude Code's installer puts it in ~/.local/bin, where a shell does not always look
  return 'PATH="$HOME/.local/bin:$PATH" ' + ['claude', saved ? '--resume' : '--session-id', r.session, ...flags].map((x) => (/^[A-Za-z0-9._-]+$/.test(x) ? x : q(x))).join(' ')
}

// the servers the agents went to that a phone can reach, with how many are there : the phone follows them (remote.ts)
export function awayServers(): { name: string; url: string; token: string; away: number }[] {
  const by = new Map<string, { name: string; url: string; token: string; away: number }>()
  for (const r of Object.values(load())) if (r.phone) { const x = by.get(r.phone.url) ?? { ...r.phone, away: 0 }; x.away++; by.set(r.phone.url, x) }
  return [...by.values()]
}

export function registerHandoff(): void {
  // this computer wakes up or is unlocked with agents away : the window offers to bring them back
  const woke = () => { if (Object.keys(load()).length) for (const w of BrowserWindow.getAllWindows()) w.webContents.send('app:menu', 'away-wake') }
  powerMonitor.on('resume', woke); powerMonitor.on('unlock-screen', woke)
  /* a tab leaves for a server. cwd : the folder it works in (the project, or its copy) ; root : the project ; session : its
     Claude conversation ; mode : its permission mode. Answers the tab's new command, or what went wrong */
  ipcMain.handle('handoff:leave', async (_e, o: { server: string; cwd: string; root: string; session: string; mode?: string }) => {
    const s = o && typeof o.server === 'string' ? serverAccess(o.server) : null
    if (!s) return { error: 'Unknown server' }
    if (typeof o.root !== 'string' || !isKnown(o.root) || typeof o.cwd !== 'string' || !existsSync(o.cwd)) return { error: 'Unknown project' }
    if (typeof o.session !== 'string' || !UUID.test(o.session)) return { error: 'This tab has no Claude conversation to move' }
    const has = await s.sh('export PATH="$HOME/.local/bin:$PATH"; command -v claude >/dev/null 2>&1 && command -v git >/dev/null 2>&1 && echo MIRA-OK')
    if (!has.out.includes('MIRA-OK')) return { error: has.ok || has.out ? `Claude Code is not installed on ${s.name} (or git): install it there and sign in, then try again` : `Mira cannot reach ${s.name} right now` }
    const id = randomBytes(8).toString('hex').slice(0, 10)
    const name = basename(o.root).replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[.-]+/, '').slice(0, 60) || 'project'
    let away: Away
    try { away = await leave(s, o.cwd, id, name) } catch (e) { return { error: (e as Error).message } }
    const convo = findConvo(o.session)
    const sub = convo?.sub ?? claudeDir((() => { try { return realpathSync(o.cwd) } catch { return o.cwd } })())
    const r: Record_ = { away, server: o.server, session: o.session, sub, mode: typeof o.mode === 'string' ? o.mode : 'default', root: o.root, at: Date.now() }
    // the conversation, where Claude looks for it on the server
    if (convo) {
      const sent = await s.sh(`F=${serverConvo(away.worktree, o.session)}; mkdir -p "$(dirname "$F")" && cat > "$F"`, readFileSync(convo.file))
      if (!sent.ok) { await clean(s, away).catch(() => {}); return { error: `The conversation could not be sent to ${s.name}` } }
    }
    // what mira-serve there reads to show it to a phone : its project and its conversation (remote/serve.mjs, adopt)
    await s.sh(`cat > ~/mira-away/${id}.json`, Buffer.from(JSON.stringify({ name: basename(o.root), cwd: away.worktree, session: o.session })))
    // where the phone follows it : mira-serve on the server, over Tailscale (an address by name over HTTPS first)
    const link = await s.sh('cd ~/mira-serve 2>/dev/null && node serve.mjs link')
    try {
      const j = JSON.parse(link.out.slice(link.out.indexOf('{')))
      const urls = (Array.isArray(j.urls) ? j.urls : []).filter((u: unknown): u is string => typeof u === 'string' && /^https?:\/\/[A-Za-z0-9.:-]+$/.test(u))
      const url = urls.find((u: string) => u.startsWith('https://')) ?? urls[0]
      if (url && typeof j.token === 'string' && /^[A-Za-z0-9_-]{16,200}$/.test(j.token)) r.phone = { url, token: j.token, name: s.name }
    } catch { /* no mira-serve, or an older one : the phone cannot follow there */ }
    const l = load(); l[id] = r; save(l)
    return { id, path: away.worktree, server: s.name, phone: !!r.phone, run: s.tab(away.worktree, claudeRun(r, !!convo), tmuxName(id)) }
  })

  // the command that joins an away tab's session again (Mira started again, the connection dropped)
  ipcMain.handle('handoff:open', (_e, id: string) => {
    const r = typeof id === 'string' ? load()[id] : undefined
    const s = r && serverAccess(r.server)
    return r && s ? s.tab(r.away.worktree, claudeRun(r, true), tmuxName(id)) : null
  })

  /* an away tab comes back : its session on the server stops, its work and its conversation come here. Answers how the work
     came back ('applied', or 'kept' on a branch of its own and why), and what the tab needs to start here again */
  ipcMain.handle('handoff:back', async (_e, id: string) => {
    const l = load(), r = typeof id === 'string' ? l[id] : undefined
    if (!r) return { error: 'Mira has no record of this agent' }
    const s = serverAccess(r.server)
    if (!s) return { error: 'This server is no longer in Mira: its work is still there, in ' + r.away.worktree }
    if (!existsSync(r.away.cwd)) return { error: `The folder it came from is gone: ${r.away.cwd}` }
    // the agent stops there first, so nothing changes while its work is taken
    await s.sh(`tmux kill-session -t ${tmuxName(id)} 2>/dev/null; true`)
    const convo = await s.sh(`F=${serverConvo(r.away.worktree, r.session)}; [ -f "$F" ] && cat "$F"`)
    const d = new Date(), pad = (n: number) => String(n).padStart(2, '0')
    let back
    try { back = await comeBack(s, r.away, `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`) } catch (e) { return { error: (e as Error).message } }
    // the conversation, as the server left it, in the account in use (newer than any copy here, so it is the one resumed)
    if (convo.ok && convo.out) {
      const dir = join(activeDir('claude') || join(homedir(), '.claude'), 'projects', r.sub)
      mkdirSync(dir, { recursive: true })
      const f = join(dir, `${r.session}.jsonl`)
      writeFileSync(f, convo.out)
      const now = new Date(); utimesSync(f, now, now)
    }
    await clean(s, r.away).catch(() => {})
    await s.sh(`rm -f ~/mira-away/${id}.json`)
    delete l[id]; save(l)
    return { ...back, cwd: r.away.cwd, session: r.session, mode: r.mode }
  })
}
