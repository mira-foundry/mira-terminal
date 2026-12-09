/* Coding agents : which of the 5 are installed, and how much of each account's limit is used */
import { ipcMain } from 'electron'
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { getSettings } from './settings'
import { isKnown, isTrusted } from './projects'
import { accountEnv, activeDir, claudeKeychainService, geminiPersonal, listAccounts, useAccount, type Account } from './accounts'
import { hookCmd } from './agentevents'
import { boardHookCmd, boardToolHookCmd, boardRules, boardServerSpec, watchBoard } from './tasks'
import { copyAt, copyRules, copyHookCmd, copyToolHookCmd } from './copies'
import { geminiEnv, notesRule, writeRulesFile } from './agentrules'
import { MIRA_COAUTHOR } from './githooks'
import { posixShell, isMac } from './platform'

export const AGENTS = [
  { id: 'claude', label: 'Claude Code', cmd: 'claude' },
  { id: 'codex', label: 'Codex', cmd: 'codex' },
  { id: 'gemini', label: 'Gemini CLI', cmd: 'gemini' },
  { id: 'cursor', label: 'Cursor CLI', cmd: 'cursor-agent' },
  { id: 'copilot', label: 'Copilot CLI', cmd: 'copilot' },
  { id: 'grok', label: 'Grok CLI', cmd: 'grok' },
  // Google's successor to Gemini CLI for personal Google accounts (Gemini CLI stopped serving them on 18 June 2026)
  { id: 'antigravity', label: 'Antigravity CLI', cmd: 'agy' }
] as const

// what each permission mode adds to an agent's command line (from each agent's own docs)
const FLAGS: Record<string, Partial<Record<'default' | 'edits' | 'plan' | 'auto' | 'yolo', string[]>>> = {
  claude: { edits: ['--permission-mode', 'acceptEdits'], plan: ['--permission-mode', 'plan'], auto: ['--permission-mode', 'auto'], yolo: ['--dangerously-skip-permissions'] },
  // Codex 0.174 dropped --full-auto : the same thing, written out (writes in the project, asks when it needs more)
  codex: { edits: ['--sandbox', 'workspace-write', '--ask-for-approval', 'on-request'], auto: ['--sandbox', 'workspace-write', '--ask-for-approval', 'never'], yolo: ['--dangerously-bypass-approvals-and-sandbox'] },
  gemini: { edits: ['--approval-mode', 'auto_edit'], yolo: ['--yolo'] },
  cursor: { yolo: ['--force'] },
  copilot: { yolo: ['--allow-all-tools'] },
  grok: { yolo: ['--always-approve'] },
  antigravity: { edits: ['--mode', 'accept-edits'], plan: ['--mode', 'plan'], auto: ['--mode', 'auto'], yolo: ['--dangerously-skip-permissions'] }
}

const sh = posixShell()
const run = (file: string, args: string[], timeout = 5000) =>
  new Promise<string>((res) => execFile(file, args, { windowsHide: true, timeout }, (_err, out) => res(String(out ?? "").trim())))

// an interactive login shell knows the user's full PATH (a GUI app does not) : each agent is resolved to its full path
async function installed(): Promise<Record<string, string>> {
  const out = await run(sh, ['-ilc', `for c in ${AGENTS.map((a) => a.cmd).join(' ')}; do p=$(command -v $c) && echo "MIRA:$c:$p"; done`], 8000)
  const found: Record<string, string> = {}
  for (const l of out.split('\n')) { const m = l.match(/^MIRA:([^:]+):(\/.+)$/); if (m) found[m[1]] = m[2] }
  return Object.fromEntries(AGENTS.filter((a) => found[a.cmd]).map((a) => [a.id, found[a.cmd]]))
}

export type Window = { used: number; resetsAt: number | null }
// account : the e-mail of the account in use ; switched : the last time Mira moved to another account at the limit
export type Usage = { id: string; session: Window | null; weekly: Window | null; account?: string; switched?: { from: string; to: string; at: number } }

const ts = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  if (Number.isFinite(n)) return n > 1e10 ? n : n * 1000
  const d = new Date(String(v)).getTime()
  return Number.isNaN(d) ? null : d
}
const win = (used: unknown, reset: unknown): Window | null => (typeof used === 'number' && Number.isFinite(used) ? { used, resetsAt: ts(reset) } : null)

// the account in use (Settings, Agents) : its Keychain entry, or its folder
export async function claudeToken(dir: string | null = activeDir('claude')): Promise<string | null> {
  // macOS keeps the token in the Keychain ; Windows and Linux in the config folder
  const raw = (isMac ? await run('/usr/bin/security', ['find-generic-password', '-s', claudeKeychainService(dir), '-w']) : '')
    || await readFile(join(dir || join(homedir(), '.claude'), '.credentials.json'), 'utf8').catch(() => '')
  try { return JSON.parse(raw)?.claudeAiOauth?.accessToken || null } catch { return null }
}

// the last answer of each agent : a failed request (slow network, too many requests, a token being renewed) keeps it on screen.
// Only an agent with no account signed in loses its meter
const last: Record<string, Usage> = {}
const kept = (id: string): Usage | null => last[id] ?? null
const signedOut = (id: string): null => { delete last[id]; return null }
const keep = (u: Usage): Usage => (last[u.id] = u)

// one account's limits : null when it is signed out, undefined when the request failed
type Limits = { session: Window | null; weekly: Window | null }
async function claudeLimits(dir: string | null): Promise<Limits | null | undefined> {
  const token = await claudeToken(dir)
  if (!token) return null
  const r = await fetch('https://api.anthropic.com/api/oauth/usage', {
    headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': 'claude-code/2.1.0' },
    signal: AbortSignal.timeout(10_000)
  }).catch(() => null)
  if (!r?.ok) return undefined
  const d = await r.json().catch(() => null)
  if (!d) return undefined
  const w = (x: { utilization?: number; used_percentage?: number; resets_at?: unknown } | undefined) => x ? win(x.utilization ?? x.used_percentage, x.resets_at) : null
  return { session: w(d.five_hour), weekly: w(d.seven_day) }
}

async function codexLimits(dir: string | null): Promise<Limits | null | undefined> {
  const auth = await readFile(join(dir || join(homedir(), '.codex'), 'auth.json'), 'utf8').then(JSON.parse).catch(() => null)
  const token = auth?.tokens?.access_token
  if (!token) return null
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, 'User-Agent': 'codex-cli', 'OpenAI-Beta': 'codex-1', originator: 'Codex Desktop' }
  if (auth.tokens.account_id) headers['ChatGPT-Account-Id'] = auth.tokens.account_id
  const r = await fetch('https://chatgpt.com/backend-api/wham/usage', { headers, signal: AbortSignal.timeout(10_000) }).catch(() => null)
  if (!r?.ok) return undefined
  const d = await r.json().catch(() => null)
  if (!d) return undefined
  // the shorter window is the session, the longer one the week
  const ws = [d.rate_limit?.primary_window, d.rate_limit?.secondary_window].filter(Boolean)
    .sort((a: { limit_window_seconds?: number }, b: { limit_window_seconds?: number }) => (a.limit_window_seconds ?? 0) - (b.limit_window_seconds ?? 0))
  const w = (x?: { used_percent?: number; reset_at?: unknown }) => x ? win(x.used_percent, x.reset_at) : null
  return { session: w(ws[0]), weekly: w(ws[1]) }
}

const LIMITS = { claude: claudeLimits, codex: codexLimits }
type Metered = keyof typeof LIMITS
const full = (l: Limits) => [l.session, l.weekly].some((w) => !!w && w.used >= 100)
const switched: Partial<Record<Metered, Usage['switched']>> = {}

/* the account in use : its limits. At its limit, the first other signed-in account below its own takes over (new sessions start
   on it ; the ones running keep theirs) */
// who is signed in is asked of each agent (a shell per account) : read again every 10 minutes, or when a limit is reached
const known: Partial<Record<Metered, { at: number; dir: string | null; list: Account[] }>> = {}
async function accountsOf(id: Metered, fresh = false): Promise<Account[]> {
  const k = known[id], dir = activeDir(id)
  if (!fresh && k && k.dir === dir && Date.now() - k.at < 600_000) return k.list
  const list = await listAccounts(id)
  known[id] = { at: Date.now(), dir: activeDir(id), list }
  return list
}

async function agentUsage(id: Metered): Promise<Usage | null> {
  let l = await LIMITS[id](activeDir(id))
  if (l === null) return signedOut(id)
  let accounts = await accountsOf(id, !!l && full(l))
  let cur = accounts.find((a) => a.active)
  if (l && full(l) && getSettings().switchAtLimit) {
    // the accounts below the one in use come first, then the ones above it
    const at = Math.max(0, accounts.indexOf(cur!))
    for (const a of [...accounts.slice(at + 1), ...accounts.slice(0, at)]) {
      if (a === cur || !a.signedIn || a.same || (cur?.key && a.key === cur.key)) continue
      const next = await LIMITS[id](a.dir)
      if (!next || full(next) || !useAccount(id, a.id)) continue
      switched[id] = { from: cur?.email ?? '', to: a.email, at: Date.now() }
      accounts = await accountsOf(id, true); cur = accounts.find((x) => x.active); l = next
      break
    }
  }
  if (!l) return kept(id)
  return keep({ id, ...l, account: cur?.email ?? '', switched: switched[id] })
}

// limits change slowly : asked at most once a minute
// (another account put in use, by hand or at the limit, is read at once)
let cache: { at: number; on: string; p: Promise<Usage[]> } | null = null
function usage(force = false): Promise<Usage[]> {
  const on = `${activeDir('claude')}|${activeDir('codex')}`
  if (!force && cache && cache.on === on && Date.now() - cache.at < 60_000) return cache.p
  const p = Promise.all([agentUsage('claude').catch(() => null), agentUsage('codex').catch(() => null)]).then((l) => l.filter((u): u is Usage => !!u))
  cache = { at: Date.now(), on, p }
  return p
}

/* The task tools for the agents that can't be given them at launch : written once in their own settings, on the user's click
   (Settings, Agents). Claude Code and Codex get them with each session, nothing written. */
const BOARD_AGENTS = ['gemini', 'cursor', 'grok', 'antigravity'] as const
const jsonConf = (id: string) => (id === 'gemini' ? join(homedir(), '.gemini', 'settings.json') : id === 'antigravity' ? join(homedir(), '.gemini', 'config', 'mcp_config.json') : join(homedir(), '.cursor', 'mcp.json'))
async function boardOn(id: string): Promise<boolean> {
  if (id === 'grok') return /^\s*\[mcp_servers\.(?:"mira-tasks"|mira-tasks)\]/m.test(await readFile(join(homedir(), '.grok', 'config.toml'), 'utf8').catch(() => ''))
  const j = await readFile(jsonConf(id), 'utf8').then(JSON.parse).catch(() => null)
  return !!j?.mcpServers?.['mira-tasks']
}
async function boardSet(id: string, on: boolean): Promise<string> {
  const path = (await installed())[id]
  if (!path) return 'Not installed'
  const s = boardServerSpec(id)
  if (id === 'grok') {
    const args = on ? ['mcp', 'add', '-s', 'user', '-e', 'ELECTRON_RUN_AS_NODE=1', 'mira-tasks', s.command, '--', ...s.args] : ['mcp', 'remove', 'mira-tasks']
    await run(path, args, 20000)
    return (await boardOn(id)) === on ? '' : 'Grok did not take the change'
  }
  // its own settings file : read, one entry changed, written back ; a file Mira can't read is left alone
  const file = jsonConf(id)
  const raw = await readFile(file, 'utf8').catch((e) => (e.code === 'ENOENT' ? '{}' : null))
  if (raw === null) return 'Its settings file could not be read'
  let j: Record<string, unknown>
  try { j = JSON.parse(raw || '{}') } catch { return 'Its settings file is not plain JSON: add the server by hand' }
  const servers = { ...((j.mcpServers as Record<string, unknown>) ?? {}) }
  if (on) servers['mira-tasks'] = { ...s, ...(id === 'gemini' ? { trust: true } : {}) }
  else delete servers['mira-tasks']
  j.mcpServers = servers
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, JSON.stringify(j, null, 2) + '\n')
  // Cursor asks before it loads a new server : approved here, since the user just asked for it
  if (id === 'cursor' && on) await run(path, ['mcp', 'enable', 'mira-tasks'], 20000)
  return ''
}

export function registerAgents(): void {
  ipcMain.handle('board:agents', async () => {
    const ok = await installed()
    return Promise.all(BOARD_AGENTS.map(async (id) => ({ id, installed: !!ok[id], on: await boardOn(id) })))
  })
  ipcMain.handle('board:set', (_e, id: string, on: boolean) => ((BOARD_AGENTS as readonly string[]).includes(id) ? boardSet(id, !!on) : 'Unknown agent'))
  ipcMain.handle('agents:list', async () => {
    const ok = await installed()
    return AGENTS.map((a) => ({ ...a, installed: !!ok[a.id], path: ok[a.id] ?? null }))
  })
  // the MCP servers Claude Code knows (names only, never their keys) : shown in settings so you see they carry over
  ipcMain.handle('agents:mcp', async () => {
    const j = await readFile(join(homedir(), '.claude.json'), 'utf8').then(JSON.parse).catch(() => null)
    return j?.mcpServers ? Object.keys(j.mcpServers) : []
  })
  ipcMain.handle('agents:usage', (_e, force?: boolean) => (getSettings().usageMeters ? usage(!!force) : []))
  // the command that starts an agent : its path, the permission flags chosen in settings, the extra arguments
  ipcMain.handle('agents:command', async (_e, id: string, root?: string, session?: { id?: string; resume?: boolean; mode?: string; copy?: string }) => {
    const a = AGENTS.find((x) => x.id === id)
    if (!a) return null
    const path = (await installed())[id]
    if (!path) return null
    const st = getSettings(), conf = st.agents[id]
    // the agent's own mode, or the one set for all agents
    let mode = !conf || conf.mode === 'inherit' ? st.agentMode : conf.mode
    // a reopened tab keeps the mode it was left in, if the agent has that mode
    const kept = session?.mode
    if (kept && (kept === 'default' || FLAGS[id]?.[kept as keyof (typeof FLAGS)[string]])) mode = kept as typeof mode
    // never skip prompts in a project the user has not trusted, or when it is locked
    if (mode === 'yolo' && (st.lockYolo || !root || !isTrusted(root))) mode = 'default'
    // Auto works without asking : only in a project the user trusts (a repository just cloned starts in the default mode)
    if (mode === 'auto' && (!root || !isTrusted(root))) mode = 'default'
    const flags = FLAGS[id]?.[mode] ?? []
    const q = (x: string) => `'${x.replace(/'/g, `'\\''`)}'`
    const extra: string[] = []
    // the project's task board : the agent reads and updates it, and hears what changed on it (Settings, Agents)
    const board = st.taskBoard && !!root && isKnown(root)
    if (board) watchBoard(root!)
    // an agent in its own copy of the project (src/main/copies.ts) is told where it works and how its work comes back
    const copy = session?.copy ? await copyAt(session.copy) : null
    // the folder it works in : its copy, or the project's own folder (where the work of the copies arrives)
    const at = copy?.cwd ?? root
    const rules = [board ? boardRules(root!) : '', copy ? copyRules(copy) : '', at && (copy || st.agentCopies) ? notesRule() : ''].filter(Boolean).join('\n\n')
    // Gemini takes them through a settings file for its session, Cursor and Copilot through their rules file in the folder
    const before = id === 'gemini' && rules ? geminiEnv(rules, board ? { root: root! } : null) : ''
    if ((id === 'cursor' || id === 'copilot' || id === 'antigravity') && rules && at) await writeRulesFile(id, at, rules)
    // the agent in the project's folder hears it too when a copy's work arrives there
    const hear = !!copy || st.agentCopies
    if (id === 'claude') {
      // Claude Code settings for this session only : protections, and a light "made with Mira" kept with Claude's own line
      const own = await readFile(join(activeDir('claude') || join(homedir(), '.claude'), 'settings.json'), 'utf8').then(JSON.parse).catch(() => ({}))
      const cfg: Record<string, unknown> = {}
      const perms: Record<string, unknown> = {}
      // auto means auto : Claude's own guard decides, Mira adds no prompt of its own (the secrets stay out of reach)
      const auto = mode === 'auto'
      if (st.blockWritesOutside && !auto) perms.blockWritesOutsideWorkingDirectories = true
      if (st.blockReadsOutside && !auto) perms.blockReadsOutsideWorkingDirectories = true
      if (st.askBeforeDelete && !auto) perms.ask = ['Bash(rm *)', 'Bash(rm -rf *)', 'Bash(git clean *)', 'Bash(git reset --hard *)']
      // secrets stay out of reach : .env files, private keys, SSH and cloud credentials
      if (st.protectSecrets) perms.deny = ['Read(**/.env)', 'Read(**/.env.*)', 'Read(**/*.pem)', 'Read(**/*.key)', 'Read(**/id_rsa*)', 'Read(**/id_ed25519*)', 'Read(~/.ssh/**)', 'Read(~/.aws/**)', 'Read(~/.gnupg/**)']
      // its task tools need no prompt : they only touch the project's own board
      if (board) perms.allow = ['mcp__mira-tasks__tasks_list', 'mcp__mira-tasks__task_get', 'mcp__mira-tasks__task_add', 'mcp__mira-tasks__task_update', 'mcp__mira-tasks__board_changes']
      if (Object.keys(perms).length) cfg.permissions = perms
      // Mira's hooks, for this session only : they tell the tab when Claude works, waits for you, or is done
      const h = (k: 'working' | 'tool' | 'needs' | 'done', matcher?: string) => [{ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: hookCmd(k) }] }]
      // a real question only (a permission, a question to answer) : the "waiting for your input" reminder after a minute idle
      // would turn a finished tab into one that asks something
      const prompt = h('working')
      if (board) prompt[0].hooks.push({ type: 'command', command: boardHookCmd() })
      if (hear) prompt[0].hooks.push({ type: 'command', command: copyHookCmd() })
      cfg.hooks = { UserPromptSubmit: prompt, PreToolUse: h('tool'), Notification: h('needs', 'permission_prompt|elicitation_dialog'), PermissionRequest: h('needs'), Stop: h('done'),
        ...(board || hear ? { PostToolUse: [{ hooks: [...(board ? [{ type: 'command', command: boardToolHookCmd() }] : []), ...(hear ? [{ type: 'command', command: copyToolHookCmd() }] : [])] }] } : {}) }
      if (st.markCommits && own.attribution === undefined && own.includeCoAuthoredBy === undefined) {
        cfg.attribution = { commit: `Made with Mira Terminal and Claude Code\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n${MIRA_COAUTHOR}`, pr: 'Made with [Mira Terminal](https://github.com/mira-foundry/mira-terminal) and Claude Code' }
      }
      if (Object.keys(cfg).length) extra.push('--settings', q(JSON.stringify(cfg)))
      if (rules) extra.push('--append-system-prompt', q(rules))
      if (board) extra.push('--mcp-config', q(JSON.stringify({ mcpServers: { 'mira-tasks': boardServerSpec('claude', root) } })))
    }
    if (id === 'codex' && rules) extra.push('-c', q(`developer_instructions=${JSON.stringify(rules)}`))
    if (id === 'codex' && board) {
      // its task tools run without asking : they only touch the project's own board
      const s = boardServerSpec('codex', root)
      extra.push('-c', q(`mcp_servers.mira_tasks={command=${JSON.stringify(s.command)},args=[${s.args.map((x) => JSON.stringify(x)).join(',')}],env={ELECTRON_RUN_AS_NODE="1"},default_tools_approval_mode="approve"}`))
    }
    if (id === 'grok' && rules) extra.push('--rules', q(rules))
    if (id === 'codex' && st.blockWritesOutside && mode === 'default') extra.push('--sandbox', 'workspace-write')
    // Codex calls its notify program when a turn is complete
    if (id === 'codex') extra.push('-c', q(`notify=["sh","-c",${JSON.stringify(hookCmd('done'))}]`))
    // the account chosen for this agent (Settings, Agents, Accounts)
    // each Claude tab has its own conversation id : a new tab starts it, a reopened tab continues that one (never another one in the folder)
    const sid = typeof session?.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(session.id) ? session.id : ''
    // a conversation is resumed only if Claude saved it (a tab where nothing was typed has none)
    const saved = (d: string) => { try { return readdirSync(join(d, 'projects')).some((f) => existsSync(join(d, 'projects', f, `${sid}.jsonl`))) } catch { return false } }
    const resumable = !!sid && !!session?.resume && saved(activeDir('claude') || join(homedir(), '.claude'))
    const cont = id === 'claude' && sid ? (resumable ? ['--resume', sid] : ['--session-id', sid]) : []
    // the model set for this agent in Mira : every tab of it uses that one (unless the extra arguments already name a model)
    const named = /(?:^|\s)(?:--model|-m)(?:=|\s)/.test(conf?.args ?? '')
    const model = conf?.model && !named ? [id === 'codex' || id === 'gemini' ? '-m' : '--model', q(conf.model)] : []
    // the extra arguments can't skip the permission prompts where the mode may not (untrusted project, lock on) : an imported
    // settings file could put --dangerously-skip-permissions there
    const BYPASS = /(?:^|\s)(?:--dangerously-skip-permissions|--dangerously-bypass-approvals-and-sandbox|--yolo|--force|--allow-all-tools|--always-approve|--permission-mode(?:=|\s+)bypassPermissions|--approval-mode(?:=|\s+)yolo)(?=\s|$)/gi
    const args = mode === 'yolo' ? conf?.args ?? '' : (conf?.args ?? '').replace(BYPASS, ' ').trim()
    // said when the tab opens : what the user would otherwise find out through a sign-in that never ends
    const note = id === 'gemini' && geminiPersonal() ? 'Google no longer serves personal Google accounts in Gemini CLI (Google AI Pro included): its sign-in is asked again and again. Use a Gemini API key (/auth in it), or Antigravity CLI.' : undefined
    return { command: accountEnv(id) + before + [q(path), ...cont, ...flags, ...extra, ...model, args].filter(Boolean).join(' '), mode, note }
  })
}
