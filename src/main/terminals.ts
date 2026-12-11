/* Terminals: one pty per tab, driven from the UI over IPC */
import { app, BrowserWindow, ipcMain, webContents } from 'electron'
import { homedir } from 'node:os'
import { existsSync } from 'node:fs'
import * as pty from 'node-pty'
import { getSettings } from './settings'
import { agentGitEnv } from './githooks'
import { AGENTS } from './agents'
import { answered, closed, eventsDir, printed } from './agentevents'
import { gitBash, isWin } from './platform'

// out : what the terminal printed lately, so a phone that opens it sees the screen (src/main/remote.ts)
type Term = { proc: pty.IPty; owner: number; cwd: string; agent?: string; parts: string[]; len: number; startedAt: number; session?: string }
const terms = new Map<string, Term>()
let seq = 0
const KEEP = 400_000

/* for the phone : the terminals open, what each one printed, and its new output as it comes */
type Listener<A extends unknown[]> = (...a: A) => void
const heard = { data: new Set<Listener<[string, string]>>(), exit: new Set<Listener<[string]>>(), list: new Set<Listener<[]>>() }
const tell = (k: keyof typeof heard, ...a: unknown[]): void => { for (const cb of heard[k]) try { (cb as (...x: unknown[]) => void)(...a) } catch { /* a phone that left */ } }
export const listenTerminals = {
  data: (cb: (id: string, data: string) => void) => { heard.data.add(cb); return () => { heard.data.delete(cb) } },
  exit: (cb: (id: string) => void) => { heard.exit.add(cb); return () => { heard.exit.delete(cb) } },
  list: (cb: () => void) => { heard.list.add(cb); return () => { heard.list.delete(cb) } }
}
export const allTerminals = (): { id: string; cwd: string; agent?: string; startedAt: number; session?: string; pid: number }[] => [...terms].map(([id, t]) => ({ id, cwd: t.cwd, agent: t.agent, startedAt: t.startedAt, session: t.session, pid: t.proc.pid }))
/* what a terminal printed lately is kept as the pieces it came in, joined only when someone reads it (a phone) or when it
   holds twice what is kept : adding to one long text copied all of it on every piece printed */
const keep = (t: Term, data: string): void => { t.parts.push(data); t.len += data.length; if (t.len > KEEP * 2) joined(t) }
const joined = (t: Term): string => { if (t.parts.length > 1 || t.len > KEEP) { const all = t.parts.join('').slice(-KEEP); t.parts = [all]; t.len = all.length } return t.parts[0] ?? '' }
export const terminalOutput = (id: string): string => { const t = terms.get(id); return t ? joined(t) : '' }
export const terminalSize = (id: string): { cols: number; rows: number } | null => { const p = terms.get(id)?.proc; return p ? { cols: p.cols, rows: p.rows } : null }
export const writeTerminal = (id: string, data: string): void => { terms.get(id)?.proc.write(data); answered(id, data) }
export function resizeTerminal(id: string, cols: number, rows: number): void { const t = terms.get(id); if (t && cols > 1 && rows > 1) try { t.proc.resize(cols | 0, rows | 0) } catch { /* exited */ } }
/* the phone let go of a terminal : the window that owns it fits it to its pane again */
export const refitTerminal = (id: string): void => { const t = terms.get(id); if (t) webContents.fromId(t.owner)?.send('app:menu', `term-refit\n${id}`) }

function defaultShell(): string {
  const custom = getSettings().shell
  if (custom && existsSync(custom)) return custom
  if (isWin) return 'powershell.exe'
  return process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
}
// agents without their own attribution setting get "Made with Mira Terminal and <agent>" through git hooks (Claude Code uses its setting)
function markEnv(agent?: string): Record<string, string> {
  const a = AGENTS.find((x) => x.id === agent)
  if (!a || a.id === 'claude' || !getSettings().markCommits) return {}
  return agentGitEnv(a.label)
}
// the proxy set in Settings, Network : git, npm, curl and the agents use these variables
function proxyEnv(): Record<string, string> {
  const { proxyUrl, noProxy } = getSettings()
  if (!proxyUrl) return {}
  return { HTTPS_PROXY: proxyUrl, HTTP_PROXY: proxyUrl, https_proxy: proxyUrl, http_proxy: proxyUrl, NO_PROXY: noProxy, no_proxy: noProxy }
}
export const openTerminals = (): number => terms.size
// the agents running now, with the folder each one was started in
export const agentTerminals = (): { id: string; cwd: string; agent: string }[] =>
  [...terms].filter(([, t]) => t.agent).map(([id, t]) => ({ id, cwd: t.cwd, agent: t.agent! }))

export function registerTerminals(): void {
  ipcMain.handle('term:create', (e, opts: { cwd?: string; cols: number; rows: number; command?: string; args?: string[]; run?: string; agent?: string; once?: boolean }) => {
    const id = `t${++seq}`
    const cwd = opts.cwd && existsSync(opts.cwd) ? opts.cwd : homedir()
    // run: a command started in the login shell; the shell stays open when it exits
    const sh = defaultShell()
    // an agent or a command : written for a POSIX shell, so on Windows it runs in Git Bash, which stays open after it
    const posix = isWin ? gitBash() || sh : sh
    const file = opts.command || (opts.run ? posix : sh)
    const login = !isWin || /bash/i.test(file) ? ['-l'] : []
    // once : a step to finish (a sign-in, an install) ; it ends with the command when it works, the shell stays to read the error when it fails
    const after = `exec ${isWin ? 'bash' : sh} -l`
    const args = opts.command ? opts.args || [] : opts.run ? ['-l', '-c', opts.once ? `${opts.run} || ${after}` : `${opts.run}; ${after}`] : login
    const proc = pty.spawn(file, args, {
      name: 'xterm-256color',
      cols: Math.max(2, opts.cols | 0),
      rows: Math.max(2, opts.rows | 0),
      cwd,
      env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'MiraTerminal', MIRA_PTY: id, MIRA_EVENTS: eventsDir(), ...proxyEnv(), ...markEnv(opts.agent) } as Record<string, string>
    })
    const owner = e.sender.id
    // the conversation id a Claude tab is started with : the phone reads that conversation (remote/transcripts.mjs)
    const session = opts.run?.match(/--(?:session-id|resume)\s+'?([0-9a-f-]{36})/i)?.[1]
    const term: Term = { proc, owner, cwd, agent: opts.agent, parts: [], len: 0, startedAt: Date.now(), session }
    terms.set(id, term)
    tell('list')
    proc.onData((data) => { keep(term, data); webContents.fromId(owner)?.send('term:data', id, data); tell('data', id, data); printed(id) })
    proc.onExit(({ exitCode }) => {
      terms.delete(id); closed(id)
      tell('exit', id); tell('list')
      const wc = webContents.fromId(owner)
      wc?.send('term:exit', id, exitCode)
      // the sign-in was confirmed in the browser : Mira comes back to the front
      if (opts.once && exitCode === 0 && wc) { const w = BrowserWindow.fromWebContents(wc); if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus() } if (process.platform === 'darwin') app.focus({ steal: true }) }
    })
    return { id, cwd, shell: file }
  })
  ipcMain.on('term:write', (_e, id: string, data: string) => writeTerminal(id, data))
  ipcMain.on('term:resize', (_e, id: string, cols: number, rows: number) => {
    const t = terms.get(id)
    if (t && cols > 1 && rows > 1) t.proc.resize(cols | 0, rows | 0)
  })
  // the program running in a terminal, when it is not just the shell waiting (an agent, a server, a build)
  ipcMain.handle('term:busy', (_e, id: string) => {
    const t = terms.get(id)
    if (!t) return null
    const p = t.proc.process
    return p && !/^-?(zsh|bash|fish|sh|login|nu|tcsh|ksh|pwsh|powershell|cmd)(\.exe)?$/i.test(p.split(/[\\/]/).pop() ?? '') ? p : null
  })
  ipcMain.on('term:kill', (_e, id: string) => {
    terms.get(id)?.proc.kill()
    if (terms.delete(id)) tell('list')
  })
}

// a window that closes takes its terminals with it
export function killTerminalsOf(owner: number): void {
  for (const [id, t] of [...terms]) if (t.owner === owner) { terms.delete(id); try { t.proc.kill() } catch { /* already gone */ } }
}

export const terminalsOf = (owner: number): number => [...terms.values()].filter((t) => t.owner === owner).length
export function killAllTerminals(): void {
  // one that is already gone must not leave the others running
  terms.forEach((t) => { try { t.proc.kill() } catch { /* already gone */ } })
  terms.clear()
}
