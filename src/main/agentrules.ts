/* Mira's rules (the task board, the agent's own copy) and its news (a copy updated, a conflict) reach every agent, each by the
   way it takes them : Claude, Codex and Grok through their command line (agents.ts), Gemini through a settings file for its
   session (a hook hands over the rules and the news before each turn, like Claude's), Cursor, Copilot and Antigravity through their own
   rules file in the folder. Every agent also finds the news in .mira-notes.md, in its folder. The files Mira writes in a
   project are hidden from git (.git/info/exclude) : they never show in a commit or a diff. */
import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { boardServerSpec } from './tasks'
import { noLinks } from './safepath'
import { hookCmd } from './agentevents'

export const NOTES = '.mira-notes.md'
// the rules file each agent reads in its folder, when it has no other way to take them
const RULES_FILE: Record<string, { path: string; head: string }> = {
  cursor: { path: '.cursor/rules/mira.mdc', head: '---\ndescription: Mira Terminal\nalwaysApply: true\n---\n\n' },
  copilot: { path: '.github/instructions/mira.instructions.md', head: '---\napplyTo: "**"\n---\n\n' },
  antigravity: { path: '.agents/rules/mira.md', head: '---\ntrigger: always_on\ndescription: Mira Terminal\n---\n\n' }
}
// Antigravity's hooks for the folder : they tell the tab when it works and when it is done (written only where the project has none)
const AGY_HOOKS = '.agents/hooks.json'
const HIDDEN = [NOTES, AGY_HOOKS, ...Object.values(RULES_FILE).map((r) => r.path)]

const git = (cwd: string, args: string[]): Promise<string | null> => new Promise((res) =>
  execFile('git', args, { cwd, timeout: 10_000 }, (e, out) => res(e ? null : String(out).trim())))

/* the files Mira writes in a project stay out of git, for every worktree of it ; false for a folder that is not in git */
const hidden = new Set<string>()
async function hideFromGit(dir: string): Promise<boolean> {
  const common = await git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (!common) return false
  if (hidden.has(common)) return true
  const f = join(common, 'info', 'exclude')
  // a folder from an archive can make it a link to a file elsewhere (~/.bashrc)
  if (!noLinks(common, f)) return false
  try {
    const now = existsSync(f) ? readFileSync(f, 'utf8') : ''
    const missing = HIDDEN.map((p) => `/${p}`).filter((p) => !now.split('\n').includes(p))
    if (missing.length) { mkdirSync(dirname(f), { recursive: true }); appendFileSync(f, `${now && !now.endsWith('\n') ? '\n' : ''}# Mira Terminal\n${missing.join('\n')}\n`) }
    hidden.add(common)
    return true
  } catch { return false }
}

/* a word for the agents of a folder, kept in its notes file (the last ones only) */
export async function addNote(dir: string, text: string): Promise<void> {
  if (!(await hideFromGit(dir))) return
  const f = join(dir, NOTES)
  // a cloned repository could make it a link to a file elsewhere (~/.ssh/authorized_keys)
  if (!noLinks(dir, f)) return
  try {
    const old = existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter((l) => l.startsWith('- ')) : []
    const lines = [...old, `- ${new Date().toISOString().slice(0, 16).replace('T', ' ')} ${text}`].slice(-20)
    writeFileSync(f, `# News from Mira about this folder\n\n${lines.join('\n')}\n`)
  } catch { /* the window still shows it */ }
}

/* the line every agent gets about the notes file */
export const notesRule = () => `Mira writes news about this folder (the main branch updated, a conflict, work merged) to ${NOTES} in it: read it when you start a task and before you commit or merge.`

/* Cursor and Copilot : the rules go in their own rules file, in the folder they work in */
export async function writeRulesFile(agent: string, dir: string, rules: string): Promise<void> {
  const r = RULES_FILE[agent]
  if (!r || !(await hideFromGit(dir))) return
  // never through a link a repository planted : the file would be written elsewhere
  if (noLinks(dir, join(dir, r.path))) try { mkdirSync(join(dir, dirname(r.path)), { recursive: true }); if (noLinks(dir, join(dir, r.path))) writeFileSync(join(dir, r.path), r.head + rules + '\n') } catch { /* the agent works without them */ }
  const hooks = join(dir, AGY_HOOKS)
  if (agent === 'antigravity' && !existsSync(hooks) && noLinks(dir, hooks)) try {
    writeFileSync(hooks, JSON.stringify({ mira: { PreInvocation: [{ type: 'command', command: hookCmd('working') }], Stop: [{ type: 'command', command: hookCmd('done') }] } }, null, 1))
  } catch { /* Mira reads its screen instead */ }
}

/* the hook Gemini runs before each turn : Mira's rules, then the news of the task board and of the copy (then cleared) */
const HOOK = `const fs = require('fs'), path = require('path')
const rules = process.argv[2], d = process.env.MIRA_EVENTS, p = process.env.MIRA_PTY
const out = []
try { out.push(fs.readFileSync(rules, 'utf8')) } catch {}
if (d && p) for (const [k, title] of [['board', "Changes on this project's task board (.miraterminal/tasks.json) since your last turn:"], ['copy', 'Mira, about your copy of the project:']]) {
  const f = path.join(d, p + '.' + k)
  try { const t = fs.readFileSync(f, 'utf8'); if (t.trim()) out.push(title + '\\n' + t); fs.rmSync(f, { force: true }); fs.rmSync(f + '.json', { force: true }) } catch {}
}
process.stdout.write(JSON.stringify(out.length ? { hookSpecificOutput: { hookEventName: 'BeforeAgent', additionalContext: out.join('\\n\\n') } } : {}))
`

/* Gemini : a settings file for this session (its system settings, kept as they were, plus Mira's hook and task tools),
   given through GEMINI_CLI_SYSTEM_SETTINGS_PATH ; returns the variable to put before its command */
export function geminiEnv(rules: string, board: { root: string } | null): string {
  const dir = join(app.getPath('userData'), 'agent-config')
  mkdirSync(dir, { recursive: true })
  const key = createHash('sha1').update(rules + (board?.root ?? '')).digest('hex').slice(0, 12)
  const rulesFile = join(dir, `rules-${key}.md`), hook = join(dir, 'gemini-hook.cjs'), file = join(dir, `gemini-${key}.json`)
  writeFileSync(rulesFile, rules)
  writeFileSync(hook, HOOK)
  const sys = process.platform === 'darwin' ? '/Library/Application Support/GeminiCli/settings.json' : process.platform === 'win32' ? 'C:\\ProgramData\\gemini-cli\\settings.json' : '/etc/gemini-cli/settings.json'
  let own: Record<string, unknown> = {}
  try { own = JSON.parse(readFileSync(process.env.GEMINI_CLI_SYSTEM_SETTINGS_PATH || sys, 'utf8')) } catch { /* none */ }
  const q = (x: string) => JSON.stringify(x)
  const cmd = `ELECTRON_RUN_AS_NODE=1 ${q(process.execPath)} ${q(hook)} ${q(rulesFile)}`
  const hooks = (own.hooks ?? {}) as Record<string, unknown[]>
  const cfg = {
    ...own,
    hooksConfig: { ...(own.hooksConfig as object ?? {}), enabled: true },
    hooks: { ...hooks, BeforeAgent: [...(hooks.BeforeAgent ?? []), { hooks: [{ type: 'command', command: cmd, name: 'mira' }] }] },
    ...(board ? { mcpServers: { ...(own.mcpServers as object ?? {}), 'mira-tasks': { ...boardServerSpec('gemini', board.root), trust: true } } } : {})
  }
  writeFileSync(file, JSON.stringify(cfg, null, 1))
  return `GEMINI_CLI_SYSTEM_SETTINGS_PATH='${file.replace(/'/g, `'\\''`)}' `
}
