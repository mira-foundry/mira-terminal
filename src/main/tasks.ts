/* Tasks : a project's to-do list, kept in the project itself (.miraterminal/tasks.json), so it goes with the code in git.
   Agents can read and edit the same file ; Mira watches it and shows their changes at once. */
import { app, BrowserWindow, ipcMain } from 'electron'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { basename, join, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { isGit, isKnown } from './projects'
import { eventsDir } from './agentevents'
import { agentTerminals } from './terminals'
import { copiesHome } from './copies'
import { getSettings } from './settings'
import { noLinks } from './safepath'

export type Status = 'backlog' | 'todo' | 'progress' | 'review' | 'done' | 'canceled'
export type Task = {
  id: string; title: string; description: string; status: Status; priority: 0 | 1 | 2 | 3 | 4
  labels: string[]; part: string; parent: string; branch: string; order: number; createdAt: number; updatedAt: number
  /* the agent chosen for it (claude, codex...) ; empty = the default agent */
  agent: string
}
type File = { version: 1; prefix: string; next: number; tasks: Task[] }

const STATUSES: Status[] = ['backlog', 'todo', 'progress', 'review', 'done', 'canceled']
const file = (root: string) => join(root, '.miraterminal', 'tasks.json')
// the short name in front of each number : NORTHWIND gives NOR-1, NOR-2…
const prefixOf = (root: string) => (basename(root).replace(/[^a-z]/gi, '').slice(0, 3).toUpperCase() || 'TSK')

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
function clean(t: Record<string, unknown>, prev?: Task): Task {
  const now = Date.now()
  return {
    id: str(t.id, 20) || prev?.id || '',
    title: str(t.title, 300).trim() || prev?.title || 'Untitled',
    description: typeof t.description === 'string' ? t.description.slice(0, 20000) : prev?.description ?? '',
    status: STATUSES.includes(t.status as Status) ? (t.status as Status) : prev?.status ?? 'todo',
    priority: [0, 1, 2, 3, 4].includes(t.priority as number) ? (t.priority as Task['priority']) : prev?.priority ?? 0,
    labels: Array.isArray(t.labels) ? t.labels.filter((x) => typeof x === 'string').map((x) => x.slice(0, 30)).slice(0, 10) : prev?.labels ?? [],
    part: typeof t.part === 'string' ? t.part.slice(0, 100) : prev?.part ?? '',
    parent: typeof t.parent === 'string' ? t.parent.slice(0, 20) : prev?.parent ?? '',
    branch: typeof t.branch === 'string' ? t.branch.slice(0, 200) : prev?.branch ?? '',
    agent: typeof t.agent === 'string' ? t.agent.replace(/[^a-z0-9-]/gi, '').slice(0, 30) : prev?.agent ?? '',
    // its place in its group, when moved by hand (lower first)
    order: typeof t.order === 'number' && Number.isFinite(t.order) ? t.order : prev?.order ?? 0,
    createdAt: prev?.createdAt ?? (typeof t.createdAt === 'number' ? t.createdAt : now),
    updatedAt: now
  }
}

function read(root: string): File {
  try {
    const j = JSON.parse(readFileSync(file(root), 'utf8'))
    const tasks = Array.isArray(j.tasks) ? j.tasks.filter((x: unknown) => x && typeof x === 'object').map((x: Record<string, unknown>) => ({ ...clean(x), createdAt: Number(x.createdAt) || Date.now(), updatedAt: Number(x.updatedAt) || Date.now() })) : []
    const max = Math.max(0, ...tasks.map((t: Task) => Number(t.id.split('-').pop()) || 0))
    return { version: 1, prefix: str(j.prefix, 6) || prefixOf(root), next: Math.max(Number(j.next) || 1, max + 1), tasks }
  } catch { return { version: 1, prefix: prefixOf(root), next: 1, tasks: [] } }
}

/* One writer at a time : the agents' task tools (board/tasks-server.mjs) take the same lock, a folder made in one step */
const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
function withLock<T>(root: string, fn: () => T): T {
  const dir = join(root, '.miraterminal'), lock = join(dir, 'tasks.lock')
  if (!noLinks(root, lock)) throw new Error('The project folder .miraterminal holds links to files outside the project')
  mkdirSync(dir, { recursive: true })
  for (let i = 0; ; i++) {
    try { mkdirSync(lock); break } catch {
      try { if (Date.now() - statSync(lock).mtimeMs > 10_000) { rmSync(lock, { recursive: true, force: true }); continue } } catch { /* gone meanwhile */ }
      if (i > 200) throw new Error('The task board is busy, try again')
      sleep(15)
    }
  }
  try { return fn() } finally { rmSync(lock, { recursive: true, force: true }) }
}
/* the history of every task : one line per change, by the user here or by an agent through its tools */
type Entry = { at: string; who: string; id: string; what: string; title?: string }
const logFile = (root: string) => join(root, '.miraterminal', 'activity.log')
function logChange(root: string, id: string, what: string, title: string, who = 'you'): void {
  try { if (noLinks(root, logFile(root))) appendFileSync(logFile(root), JSON.stringify({ at: new Date().toISOString(), who, id, what, title }) + '\n') } catch { /* the history misses a line, the board does not */ }
}
function historyOf(root: string, id: string): Entry[] {
  try { return readFileSync(logFile(root), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) as Entry } catch { return null } }).filter((e): e is Entry => !!e && e.id === id).slice(-200) } catch { return [] }
}
const PRIO = ['none', 'urgent', 'high', 'medium', 'low']
function described(a: Task, b: Task): string {
  const w: string[] = []
  if (a.status !== b.status) w.push(`moved from ${a.status} to ${b.status}`)
  if (a.title !== b.title) w.push('renamed')
  if (a.description !== b.description) w.push('description changed')
  if (a.priority !== b.priority) w.push(`priority ${PRIO[b.priority]}`)
  if (a.agent !== b.agent) w.push(b.agent ? `given to ${b.agent}` : 'agent cleared')
  return w.join(', ')
}

/* where the agents' task tools are, and the command that runs them with Mira's own binary (no Node to install) */
export const boardServer = () => (app.isPackaged ? join(process.resourcesPath, 'board', 'tasks-server.mjs') : join(app.getAppPath(), 'board', 'tasks-server.mjs'))
export const boardServerSpec = (agent: string, root?: string) => ({
  command: process.execPath,
  args: [boardServer(), '--agent', agent, ...(root ? ['--root', root] : [])],
  env: { ELECTRON_RUN_AS_NODE: '1' }
})

/* a board file that cannot be read (edited by hand, a git conflict left in it) reads as an empty board : before anything is
   written over it, it is kept beside as tasks.unreadable.json, so its tasks can be taken back */
function keepUnreadable(root: string): void {
  let text = ''
  try { text = readFileSync(file(root), 'utf8') } catch { return }
  if (!text.trim()) return
  try { if (Array.isArray(JSON.parse(text).tasks)) return } catch { /* kept below */ }
  const kept = join(root, '.miraterminal', 'tasks.unreadable.json')
  try { if (noLinks(root, kept)) writeFileSync(kept, text) } catch { /* the disk is full or read-only : the write below fails too */ }
}
let writing = 0
function write(root: string, f: File): void {
  // written whole then renamed : an agent reading at the same time never sees half a file
  const tmp = file(root) + '.tmp'
  // never through a link a cloned repository put there (see safepath.ts)
  if (!noLinks(root, tmp) || !noLinks(root, file(root))) throw new Error('The project folder .miraterminal holds links to files outside the project')
  mkdirSync(join(root, '.miraterminal'), { recursive: true })
  keepUnreadable(root)
  writing = Date.now()
  writeFileSync(tmp, JSON.stringify(f, null, 2) + '\n')
  renameSync(tmp, file(root))
  // every view of the list follows, whoever changed it
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('tasks:changed', root)
  tell(root, 'the user, on the board')
  follow(root)
}

/* The agents running in a project hear what changed on its board : Mira notes each change for every agent there,
   and Claude's prompt hook hands the notes over with the next message (then clears them). */
const seen = new Map<string, Map<string, { title: string; status: Status }>>()
const snapshot = (root: string) => new Map(read(root).tasks.map((t) => [t.id, { title: t.title, status: t.status }]))
function tell(root: string, who: string): void {
  const before = seen.get(root), now = snapshot(root)
  seen.set(root, now)
  if (!before || !getSettings().taskBoard) return
  const lines: string[] = []
  for (const [id, t] of now) {
    const b = before.get(id)
    if (!b) lines.push(`${id} added (${t.status}): ${t.title}`)
    else if (b.status !== t.status) lines.push(`${id} moved from ${b.status} to ${t.status}: ${t.title}`)
    else if (b.title !== t.title) lines.push(`${id} renamed: ${t.title}`)
  }
  for (const [id, b] of before) if (!now.has(id)) lines.push(`${id} deleted: ${b.title}`)
  if (!lines.length) return
  const note = lines.map((l) => `- ${l} (by ${who})`).join('\n') + '\n'
  for (const a of agentTerminals()) {
    // the agents in the project's folder, and those in its copies (src/main/copies.ts)
    if (a.cwd !== root && !a.cwd.startsWith(root + '/') && !a.cwd.startsWith(copiesHome(root) + sep)) continue
    try {
      const f = join(eventsDir(), `${a.id}.board`)
      appendFileSync(f, note)
      // the same notes, ready for Claude's hook after each of its actions : it hears a change made while it works
      const ctx = `Changes on this project's task board since you last heard: \n${readFileSync(f, 'utf8')}`
      writeFileSync(f + '.tmp', JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: ctx } }))
      renameSync(f + '.tmp', f + '.json')
    } catch { /* the note is lost, the board itself is not */ }
  }
}
// read by the hook : the notes waiting for this terminal, printed once
export const boardHookCmd = () => `[ -n "$MIRA_PTY" ] && f="$MIRA_EVENTS/$MIRA_PTY.board" && [ -f "$f" ] && { echo "Changes on this project's task board (.miraterminal/tasks.json) since your last turn:"; cat "$f"; rm -f "$f" "$f.json"; } || true`
// after each of Claude's actions : the changes made meanwhile, handed over as context (then cleared)
export const boardToolHookCmd = () => `[ -n "$MIRA_PTY" ] && f="$MIRA_EVENTS/$MIRA_PTY.board" && [ -f "$f.json" ] && { cat "$f.json"; rm -f "$f" "$f.json"; } || true`

/* what every agent Mira starts in a project is told about its board */
export function boardRules(root: string): string {
  const f = read(root)
  return [
    `Mira task board: this project's tasks are shared between you, the user (who sees them on Mira's board) and the other agents in this project. Use the mira-tasks tools for them (board_changes when you start on a request, then tasks_list, task_add, task_update). Only if those tools are missing, edit .miraterminal/tasks.json directly.`,
    `Statuses, in order: backlog, todo, progress, review, done (or canceled). When you start a task, set it to "progress". When it is built, set "review" and say in its description what the user should test.`,
    `Before you start, look for a task that matches the request and work on that one rather than adding a new one.`,
    `Set "done" when the user approves it: they say it works, or they approve the push or release that ships it; then set every task that push or release ships to "done", with a note naming the version or commit. Never commit or push only to finish a task.`,
    `Mira moves a task from review to done by itself once a commit made after it went to review is on the remote's main branch, and takes done tasks off the board a day later.`,
    `When you notice work worth tracking (something left unfinished, not committed, a follow-up, a bug you saw), add a task and tell the user in one line.`,
    `Edit the file as JSON and keep its shape: {"version":1,"prefix":"${f.prefix}","next":N,"tasks":[...]}. A new task takes the id "${f.prefix}-N" and next becomes N+1.`,
    `Each task: id, title, description, status, priority (0 none, 1 urgent to 4 low), labels, part, parent, branch, agent, order, createdAt, updatedAt (milliseconds since 1970). Titles and descriptions in the user's language.`
  ].join('\n')
}
// an agent started in a project : its board is watched from now on, so it hears the changes
export function watchBoard(root: string): void { if (!seen.has(root)) seen.set(root, snapshot(root)); follow(root) }

const watchers = new Map<string, FSWatcher>()
function follow(root: string): void {
  if (watchers.has(root)) return
  const dir = join(root, '.miraterminal')
  // a project without the folder yet : watched once it appears (an agent may write the first task)
  if (!existsSync(dir)) {
    try { const w = watch(root, (_e, name) => { if (name === '.miraterminal' && existsSync(dir)) { w.close(); watchers.delete(root); follow(root) } }); watchers.set(root, w) } catch { /* watched once a task is written */ }
    return
  }
  let t: NodeJS.Timeout | undefined
  try {
    watchers.set(root, watch(dir, (_e, name) => {
      if (name !== 'tasks.json' || Date.now() - writing < 300) return
      clearTimeout(t)
      t = setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('tasks:changed', root); tell(root, 'an agent, in the file') }, 150)
    }))
  } catch { /* no watching : the list still works, refreshed by hand */ }
}

/* The board keeps itself tidy :
   - a task in review is done once its work reached the main branch : a commit on the remote's main branch (as this
     computer last pushed or fetched it, no network here) made after the task went to review. Pushing is the user's OK.
   - a done task leaves the board a day after it was done (its history stays in activity.log). */
const DAY = 24 * 3600_000
const tidied = new Map<string, number>()
// the last commit on the remote's main branch : its short id and when it was made (ms), or null
function pushedMain(root: string): { sha: string; at: number } | null {
  if (!isGit(root)) return null
  const git = (...a: string[]) => execFileSync('git', ['-c', 'core.fsmonitor=false', '-C', root, ...a], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  // the user's own commits only : a teammate's push says nothing about the tasks waiting for review here
  const me = (() => { try { return git('config', 'user.email') } catch { return '' } })()
  const mine = me ? ['-F', `--author=${me}`] : []
  for (const ref of [(() => { try { return git('symbolic-ref', '--short', 'refs/remotes/origin/HEAD') } catch { return '' } })(), 'origin/main', 'origin/master']) {
    if (!ref) continue
    try { const [sha, ct] = git('log', '-1', ...mine, '--format=%h %ct', ref, '--').split(' '); if (sha && Number(ct)) return { sha, at: Number(ct) * 1000 } } catch { /* no such branch */ }
  }
  return null
}
function tidy(root: string): void {
  if (Date.now() - (tidied.get(root) ?? 0) < 30_000) return
  tidied.set(root, Date.now())
  try {
    const f0 = read(root), now = Date.now()
    const review = f0.tasks.filter((t) => t.status === 'review')
    const main = review.length ? pushedMain(root) : null
    const ships = (t: Task) => t.status === 'review' && !!main && main.at > t.updatedAt
    const stale = (t: Task) => t.status === 'done' && now - t.updatedAt > DAY
    if (!f0.tasks.some((t) => ships(t) || stale(t))) return
    const changes = withLock(root, () => {
      const f = read(root), out: { id: string; what: string; title: string }[] = []
      const gone = new Set(f.tasks.filter(stale).map((t) => t.id))
      f.tasks = f.tasks.filter((t) => !gone.has(t.id)).map((t) => {
        if (gone.has(t.parent)) t = { ...t, parent: '' }
        if (!ships(t) || !main) return t
        out.push({ id: t.id, what: `moved from review to done: pushed to the main branch (${main.sha})`, title: t.title })
        return { ...t, status: 'done' as Status, description: `${t.description.trimEnd()}\n\nShipped: pushed to the main branch in ${main.sha}.`.trimStart(), updatedAt: now }
      })
      for (const t of f0.tasks) if (gone.has(t.id)) out.push({ id: t.id, what: 'removed from the board, a day after it was done', title: t.title })
      write(root, f)
      return out
    })
    for (const c of changes) logChange(root, c.id, c.what, c.title, 'Mira')
  } catch { /* the board stays as it is ; tried again later */ }
}

export function registerTasks(): void {
  const guard = (root: unknown): root is string => typeof root === 'string' && isKnown(root)
  ipcMain.handle('tasks:list', (_e, root: string) => {
    if (!guard(root)) return null
    follow(root)
    tidy(root)
    const f = read(root)
    return { prefix: f.prefix, tasks: f.tasks, exists: existsSync(file(root)) }
  })
  // a new task (no id) or a change to one : only the fields given change
  ipcMain.handle('tasks:save', (_e, root: string, t: Record<string, unknown>) => {
    if (!guard(root) || !t || typeof t !== 'object') return null
    // read and written under the lock : an agent's change made a moment before is kept
    const { task, prev } = withLock(root, () => {
      const f = read(root)
      const prev = typeof t.id === 'string' ? f.tasks.find((x) => x.id === t.id) : undefined
      const merged = prev ? { ...prev, ...t } : t
      const task = clean(merged, prev)
      if (!prev) { task.id = `${f.prefix}-${f.next}`; f.next += 1; f.tasks.push(task) }
      else f.tasks = f.tasks.map((x) => (x.id === prev.id ? task : x))
      write(root, f)
      return { task, prev }
    })
    const what = prev ? described(prev, task) : `added (${task.status})`
    if (what) logChange(root, task.id, what, task.title)
    return task
  })
  ipcMain.handle('tasks:delete', (_e, root: string, id: string) => {
    if (!guard(root) || typeof id !== 'string') return false
    const gone = withLock(root, () => {
      const f = read(root)
      const gone = f.tasks.find((x) => x.id === id)
      f.tasks = f.tasks.filter((x) => x.id !== id).map((x) => (x.parent === id ? { ...x, parent: '' } : x))
      write(root, f)
      return gone
    })
    if (gone) logChange(root, id, 'deleted', gone.title)
    return true
  })
  // a task's history : who created it, worked on it, moved it, and when
  ipcMain.handle('tasks:history', (_e, root: string, id: string) => (guard(root) && typeof id === 'string' ? historyOf(root, id) : []))
}
