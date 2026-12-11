/* Accounts : several sign-ins of each agent on one Mac, each in its own folder (CLAUDE_CONFIG_DIR, CODEX_HOME, GEMINI_CLI_HOME,
   CURSOR_CONFIG_DIR, COPILOT_HOME, GROK_HOME). The system account is the agent's usual folder. Mira stores no password : each
   agent signs in itself, in a terminal. Extra accounts share the system account's settings (plugins, skills, MCP servers…). */
import { writeWhole } from './atomic'
import { app, BrowserWindow, ipcMain } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { posixShell } from './platform'

export const ACCOUNT_AGENTS = ['claude', 'codex', 'gemini', 'cursor', 'copilot', 'grok', 'antigravity'] as const
export type AgentId = (typeof ACCOUNT_AGENTS)[number]
const isAgent = (a: unknown): a is AgentId => (ACCOUNT_AGENTS as readonly unknown[]).includes(a)
// folders ; 'system' is the usual one. pending : the account just added, used as soon as its sign-in is done
type Stored = Record<AgentId, string[]> & { active: Record<AgentId, string>; pending?: Partial<Record<AgentId, string>> }
// key : who is signed in (e-mail and organisation) ; same : the account listed before it that is the very same sign-in
export type Account = { id: string; agent: AgentId; dir: string | null; system: boolean; signedIn: boolean; email: string; plan: string; active: boolean; login: string; single: boolean; key: string; same: string }

const H = homedir()
// Mira started from one of its own agent tabs (pnpm dev, open -a from a terminal) inherits that tab's account folder : the system
// account would then read as that account, and every new tab would start on it. Mira chooses the account itself
for (const k of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GEMINI_CLI_HOME', 'GEMINI_FORCE_FILE_STORAGE', 'CURSOR_CONFIG_DIR', 'COPILOT_HOME', 'GROK_HOME']) delete process.env[k]
const root = () => join(app.getPath('userData'), 'accounts')
const file = () => join(root(), 'accounts.json')
function load(): Stored {
  let s: Record<string, any> = {}
  try { s = JSON.parse(readFileSync(file(), 'utf8')) } catch { /* none yet */ }
  const out = { active: {}, pending: s.pending ?? {} } as Stored
  for (const a of ACCOUNT_AGENTS) { out[a] = Array.isArray(s[a]) ? s[a] : []; out.active[a] = s.active?.[a] ?? 'system' }
  return out
}
const save = (s: Stored) => { mkdirSync(root(), { recursive: true }); writeWhole(file(), JSON.stringify(s, null, 1)) }
const idOf = (dir: string) => createHash('sha256').update(dir).digest('hex').slice(0, 10)
const inRoot = (p: string) => resolve(p).startsWith(root() + sep)

const sh = posixShell()
const run = (cmd: string, env: Record<string, string> = {}) =>
  new Promise<string>((res) => execFile(sh, ['-ilc', cmd], { windowsHide: true, timeout: 10000, env: { ...process.env, ...env } }, (_e, out) => res(String(out ?? ''))))

/* the Keychain entry Claude Code 2.1+ uses for a config folder */
export const claudeKeychainService = (dir: string | null) =>
  dir ? `Claude Code-credentials-${createHash('sha256').update(dir.normalize('NFC')).digest('hex').slice(0, 8)}` : 'Claude Code-credentials'

async function claudeInfo(dir: string | null): Promise<Info> {
  const out = await run('claude auth status --json 2>/dev/null', dir ? { CLAUDE_CONFIG_DIR: dir } : {})
  const j = (() => { try { return JSON.parse(out.slice(out.indexOf('{'))) } catch { return {} } })()
  let plan = ''
  try { plan = JSON.parse(readFileSync(dir ? join(dir, '.claude.json') : join(H, '.claude.json'), 'utf8')).oauthAccount?.planDisplayName ?? '' } catch { /* none */ }
  return { signedIn: !!j.loggedIn, email: j.email ?? '', plan, key: j.loggedIn ? `${j.email ?? ''}|${j.orgId ?? ''}` : '' }
}
function codexInfo(dir: string | null): Info {
  try {
    const a = JSON.parse(readFileSync(join(dir ?? join(H, '.codex'), 'auth.json'), 'utf8'))
    const t = String(a.tokens?.id_token ?? '').split('.')[1]
    const c = t ? JSON.parse(Buffer.from(t, 'base64url').toString('utf8')) : {}
    const plan = c['https://api.openai.com/auth']?.chatgpt_plan_type ?? ''
    const acct = c['https://api.openai.com/auth']?.chatgpt_account_id ?? a.tokens?.account_id ?? ''
    return { signedIn: !!a.tokens?.access_token, email: c.email ?? '', plan: plan ? plan[0].toUpperCase() + plan.slice(1) : '', key: a.tokens?.access_token ? `${c.email ?? ''}|${acct}` : '' }
  } catch { return { signedIn: false, email: '', plan: '' } }
}

type Info = { signedIn: boolean; email: string; plan: string; key?: string }
const none: Info = { signedIn: false, email: '', plan: '' }
const json = (f: string) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return null } }
// Gemini : its folder is <home>/.gemini ; the Google account signed in is in google_accounts.json
function geminiInfo(dir: string | null): Info {
  const g = join(dir ?? H, '.gemini')
  const email = json(join(g, 'google_accounts.json'))?.active ?? ''
  const key = json(join(g, 'settings.json'))?.security?.auth?.selectedType
  return { signedIn: !!email || existsSync(join(g, 'oauth_creds.json')) || (!!key && key !== 'oauth-personal'), email, plan: '' }
}
/* Gemini CLI on the account in use would sign in with a personal Google account (a gmail address, or no sign-in yet and
   no API key chosen) : Google stopped serving those in Gemini CLI on 18 June 2026, Google AI Pro and Ultra included, so
   the sign-in succeeds and is asked again, in a loop. A work or school account and an API key still work */
export function geminiPersonal(): boolean {
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) return false
  const g = join(activeDir('gemini') ?? H, '.gemini')
  const type = json(join(g, 'settings.json'))?.security?.auth?.selectedType
  if (type && type !== 'oauth-personal') return false
  const email = json(join(g, 'google_accounts.json'))?.active
  return typeof email !== 'string' || !email || /@(gmail|googlemail)\.com$/i.test(email)
}
async function cursorInfo(dir: string | null): Promise<Info> {
  const out = await run('cursor-agent status 2>&1', dir ? { CURSOR_CONFIG_DIR: dir } : {})
  if (/not logged in|not authenticated|log ?in required/i.test(out)) return none
  const email = out.match(/[\w.+-]+@[\w-]+\.[\w.-]+/)?.[0] ?? ''
  return { signedIn: !!email || /logged in|authenticated/i.test(out), email, plan: '' }
}
// Copilot keeps the GitHub users it signed in with in its config
function copilotInfo(dir: string | null): Info {
  const c = json(join(dir ?? join(H, '.copilot'), 'config.json')) ?? {}
  const u = c.last_logged_in_user ?? c.lastLoggedInUser ?? (Array.isArray(c.logged_in_users) ? c.logged_in_users[0] : null)
  return { signedIn: !!u, email: u?.login ?? '', plan: '' }
}
// Grok : a credentials file in its folder
function grokInfo(dir: string | null): Info {
  const g = dir ?? join(H, '.grok')
  let files: string[] = []
  try { files = readdirSync(g) } catch { /* none */ }
  return { signedIn: files.some((f) => /^(auth|credentials|oauth|token)/i.test(f)), email: '', plan: '' }
}

// Antigravity : its sign-in is in the Keychain ; its settings folder appears with the first launch, and an API key is set there
function antigravityInfo(): Info {
  const s = json(join(H, '.gemini', 'antigravity-cli', 'settings.json'))
  if (!s) return none
  if (s.modelProvider === 'gemini') return { signedIn: true, email: 'Gemini API key', plan: '' }
  /* Who is signed in is in the Keychain, not in a file ; Antigravity writes the address in its own log each time it
     signs in : read from its latest logs (their last 64 KB), else said as a Google account */
  let email = ''
  try {
    const dir = join(H, '.gemini', 'antigravity-cli', 'log')
    for (const f of readdirSync(dir).filter((n) => /^cli-.*\.log$/.test(n)).sort().reverse().slice(0, 8)) {
      const t = readFileSync(join(dir, f), 'utf8').slice(-65536)
      const m = [...t.matchAll(/applyAuthResult: email=([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+)/g)].pop()
      if (m) { email = m[1]; break }
    }
  } catch { /* no log yet */ }
  return { signedIn: true, email: email || 'Google account', plan: '' }
}

/* each agent : the variable that points it at an account's folder (with what it needs to keep its sign-in there), its usual
   folder, what an extra account shares with it, how to read who is signed in, and its sign-in and sign-out commands */
// single : an agent whose sign-in can't be moved to another folder (it lives in the Keychain) has one account, signed out from inside it
type Spec = { env: (d: string) => Record<string, string>; home: string; share: string[]; info: (d: string | null) => Info | Promise<Info>; login: string; logout: string; single?: boolean }
const SPEC: Record<AgentId, Spec> = {
  claude: { env: (d) => ({ CLAUDE_CONFIG_DIR: d }), home: join(H, '.claude'), share: ['settings.json', 'plugins', 'skills', 'agents', 'commands', 'CLAUDE.md', 'keybindings.json'], info: (d) => claudeInfo(d), login: 'claude auth login', logout: 'claude auth logout' },
  codex: { env: (d) => ({ CODEX_HOME: d }), home: join(H, '.codex'), share: ['config.toml', 'AGENTS.md', 'prompts'], info: codexInfo, login: 'codex login', logout: 'codex logout' },
  // its sign-in goes to the account's folder, not the Keychain (shared by every folder)
  gemini: { env: (d) => ({ GEMINI_CLI_HOME: d, GEMINI_FORCE_FILE_STORAGE: 'true' }), home: join(H, '.gemini'), share: ['settings.json', 'GEMINI.md', 'extensions', 'commands', 'skills', 'agents'], info: geminiInfo, login: 'gemini', logout: 'rm -f "$HOME_DIR/.gemini/oauth_creds.json" "$HOME_DIR/.gemini/google_accounts.json"' },
  cursor: { env: (d) => ({ CURSOR_CONFIG_DIR: d }), home: join(H, '.cursor'), share: ['mcp.json', 'rules', 'agents'], info: cursorInfo, login: 'cursor-agent login', logout: 'cursor-agent logout' },
  copilot: { env: (d) => ({ COPILOT_HOME: d }), home: join(H, '.copilot'), share: ['mcp-config.json', 'agents', 'skills', 'copilot-instructions.md'], info: copilotInfo, login: 'copilot login', logout: 'copilot logout' },
  antigravity: { env: () => ({}), home: join(H, '.gemini', 'antigravity-cli'), share: [], info: antigravityInfo, login: 'agy', logout: '', single: true },
  grok: { env: (d) => ({ GROK_HOME: d }), home: join(H, '.grok'), share: ['config.toml', 'installed-plugins', 'skills'], info: grokInfo, login: 'grok login', logout: 'grok logout' }
}
const q1 = (x: string) => `'${x.replace(/'/g, `'\\''`)}'`
const envLine = (agent: AgentId, dir: string | null) => (dir ? Object.entries(SPEC[agent].env(dir)).map(([k, v]) => `${k}=${q1(v)} `).join('') : '')
// Gemini's sign-out removes its sign-in files, in the account's folder (or the usual one)
const command = (agent: AgentId, which: 'login' | 'logout', dir: string | null) =>
  envLine(agent, dir) + SPEC[agent][which].replace(/"\$HOME_DIR/g, `"${(dir ?? H).replace(/"/g, '\\"')}`)

export async function listAccounts(agent: AgentId): Promise<Account[]> {
  const s = load()
  const dirs: (string | null)[] = [null, ...s[agent]]
  const list = await Promise.all(dirs.map(async (dir) => {
    const info = await SPEC[agent].info(dir)
    const id = dir ? idOf(dir) : 'system'
    // without a key of its own, an account is told apart by its e-mail
    const key = info.signedIn ? info.key || info.email : ''
    return { id, agent, dir, system: !dir, ...info, key, same: '', active: s.active[agent] === id, login: command(agent, 'login', dir), single: !!SPEC[agent].single }
  }))
  // the same sign-in twice (the browser was still signed in to the first account) : the later one is marked, never used in its place
  for (const a of list) a.same = (a.key && list.find((b) => b !== a && b.key === a.key && list.indexOf(b) < list.indexOf(a))?.id) || ''
  // an account just added becomes the one in use once its sign-in is done : adding an account means using it, unless it is a repeat
  const p = s.pending?.[agent]
  const added = p ? list.find((a) => a.id === p && a.signedIn) : undefined
  if (added) {
    delete s.pending![agent]
    if (!added.same) { s.active[agent] = added.id; for (const a of list) a.active = a.id === added.id }
    save(s)
    if (!added.same) accountSwitched(agent)
  }
  return list
}

/* another account put in use by Mira itself (one just added, the next one at the limit) : the windows are told, so the
   meters read it and the Claude tabs open continue on it (App.tsx), as when the user chooses one */
export const accountSwitched = (agent: AgentId): void => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('accounts:switched', agent) }

/* puts an account in use ; false if it is not one of this agent's */
export function useAccount(agent: AgentId, id: string): boolean {
  const s = load()
  if (id !== 'system' && !s[agent]?.some((d) => idOf(d) === id)) return false
  s.active[agent] = id; save(s); return true
}

// every folder an agent's accounts live in : the usual one, then each extra account's
export const accountDirs = (agent: AgentId): string[] => [SPEC[agent].home, ...load()[agent]]
/* the folder of the account in use, or null for the system one */
export function activeDir(agent: AgentId): string | null {
  const s = load(), a = s.active[agent]
  if (a === 'system') return null
  return s[agent].find((d) => idOf(d) === a) ?? null
}
/* what an agent's command needs to run on the chosen account */
export function accountEnv(agent: string): string {
  return isAgent(agent) ? envLine(agent, activeDir(agent)) : ''
}

/* a new account folder, sharing the system account's config ; the sign-in happens in a terminal */
function newAccount(agent: AgentId): string {
  const s = load()
  let n = s[agent].length + 2
  while (existsSync(join(root(), `${agent}-${n}`))) n++
  const dir = join(root(), `${agent}-${n}`)
  mkdirSync(dir, { recursive: true })
  const link = (from: string, name: string) => { if (existsSync(from) && !existsSync(join(dir, name))) try { symlinkSync(from, join(dir, name)) } catch { /* skip */ } }
  // Gemini looks in <folder>/.gemini, the others in the folder itself
  const into = agent === 'gemini' ? join(dir, '.gemini') : dir
  mkdirSync(into, { recursive: true })
  const share = (f: string) => { const from = join(SPEC[agent].home, f); if (existsSync(from) && !existsSync(join(into, f))) try { symlinkSync(from, join(into, f)) } catch { /* skip */ } }
  if (agent !== 'claude') for (const f of SPEC[agent].share) share(f)
  if (agent === 'claude') {
    for (const f of SPEC.claude.share) link(join(H, '.claude', f), f)
    // MCP servers live in .claude.json next to the sign-in : only the server list is copied
    try {
      const mcp = JSON.parse(readFileSync(join(H, '.claude.json'), 'utf8')).mcpServers
      if (mcp) writeFileSync(join(dir, '.claude.json'), JSON.stringify({ mcpServers: mcp }, null, 1))
    } catch { /* none */ }
  }
  s[agent].push(dir); save(s)
  return dir
}

export function registerAccounts(): void {
  ipcMain.handle('accounts:list', (_e, agent: AgentId) => (isAgent(agent) ? listAccounts(agent) : []))
  // returns the command to run in a terminal to sign in
  ipcMain.handle('accounts:add', async (_e, agent: AgentId) => {
    if (!isAgent(agent) || SPEC[agent].single) return null
    // a sign-in that was never finished is reused, so unfinished accounts never pile up
    let dir: string | undefined
    for (const d of load()[agent] ?? []) if (!(await SPEC[agent].info(d)).signedIn) { dir = d; break }
    dir ??= newAccount(agent)
    const s = load(); s.pending = { ...s.pending, [agent]: idOf(dir) }; save(s)
    return { id: idOf(dir), command: command(agent, 'login', dir) }
  })
  ipcMain.handle('accounts:use', (_e, agent: AgentId, id: string) => isAgent(agent) && useAccount(agent, id))
  // sign out ; an extra account's folder is removed with it, the system account stays (only signed out)
  ipcMain.handle('accounts:remove', async (_e, agent: AgentId, id: string) => {
    const s = load()
    const dir = id === 'system' ? null : s[agent]?.find((d) => idOf(d) === id)
    if (id !== 'system' && !dir) return false
    if (!isAgent(agent)) return false
    if (SPEC[agent].logout) await run(command(agent, 'logout', dir ?? null))
    if (dir && inRoot(dir)) {
      rmSync(dir, { recursive: true, force: true })
      s[agent] = s[agent].filter((d) => d !== dir)
      if (s.active[agent] === id) s.active[agent] = 'system'
      save(s)
    }
    return true
  })
}
