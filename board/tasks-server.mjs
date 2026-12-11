/* Mira's task board for agents : a small MCP server on stdio, local only (no network, no port).
   Every agent Mira starts in a project (and Gemini, Cursor or Grok once enabled in Settings) gets tools to read the project's
   tasks, add one and move one, and to see what changed since it last looked. It edits .miraterminal/tasks.json one task at a
   time under a lock, so several agents and the board can work at the same moment, and writes each change to
   .miraterminal/activity.log : the history of every task, from the idea to done.
   Run with Node (Mira runs it with its own binary : ELECTRON_RUN_AS_NODE=1). Arguments : --agent <name> [--root <project>] */
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined }
const AGENT = (arg('--agent') || 'agent').replace(/[^a-z0-9-]/gi, '').slice(0, 30) || 'agent'

// the project : given by Mira, else the nearest folder up from here that has Mira's folder (or is a git repository)
function findRoot() {
  const given = arg('--root') || process.env.MIRA_PROJECT
  if (given && existsSync(given)) return resolve(given)
  let d = process.cwd()
  for (let i = 0; i < 40; i++) { if (existsSync(join(d, '.miraterminal'))) return d; const up = dirname(d); if (up === d) break; d = up }
  d = process.cwd()
  for (let i = 0; i < 40; i++) { if (existsSync(join(d, '.git'))) return d; const up = dirname(d); if (up === d) break; d = up }
  return process.cwd()
}
const ROOT = findRoot()
const DIR = join(ROOT, '.miraterminal'), FILE = join(DIR, 'tasks.json'), LOG = join(DIR, 'activity.log'), LOCK = join(DIR, 'tasks.lock')

/* A cloned repository can ship .miraterminal (or a file in it) as a link to a file elsewhere (activity.log -> ~/.zshrc) :
   every read and write goes through here, and refuses a link or a folder that leads out of the project */
const isLink = (p) => { try { return lstatSync(p).isSymbolicLink() } catch { return false } }
function safe(f) {
  if (isLink(DIR) || isLink(f)) return false
  try { const r = realpathSync(ROOT), d = realpathSync(DIR); return d === join(r, '.miraterminal') || d.startsWith(r + sep) } catch { return !existsSync(DIR) }
}

const STATUSES = ['backlog', 'todo', 'progress', 'review', 'done', 'canceled']
const PRIORITY = ['none', 'urgent', 'high', 'medium', 'low']
const prefixOf = () => basename(ROOT).replace(/[^a-z]/gi, '').slice(0, 3).toUpperCase() || 'TSK'

function read() {
  try {
    if (!safe(FILE)) throw new Error('link')
    const j = JSON.parse(readFileSync(FILE, 'utf8'))
    const tasks = Array.isArray(j.tasks) ? j.tasks.filter((t) => t && typeof t === 'object' && typeof t.id === 'string') : []
    const max = Math.max(0, ...tasks.map((t) => Number(String(t.id).split('-').pop()) || 0))
    return { version: 1, prefix: typeof j.prefix === 'string' && j.prefix ? j.prefix.slice(0, 6) : prefixOf(), next: Math.max(Number(j.next) || 1, max + 1), tasks }
  } catch { return { version: 1, prefix: prefixOf(), next: 1, tasks: [] } }
}
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
// one writer at a time : Mira's board takes the same lock (a folder, made or not in one step)
function locked(fn) {
  if (!safe(FILE) || !safe(LOCK)) throw new Error('The task board file is a link to somewhere else: Mira does not write through it')
  mkdirSync(DIR, { recursive: true })
  for (let i = 0; ; i++) {
    try { mkdirSync(LOCK); break } catch {
      try { if (Date.now() - statSync(LOCK).mtimeMs > 10_000) { rmSync(LOCK, { recursive: true, force: true }); continue } } catch { /* gone meanwhile */ }
      if (i > 200) throw new Error('The task board is busy, try again')
      sleep(15)
    }
  }
  try {
    const f = read()
    const out = fn(f)
    const tmp = FILE + '.' + process.pid + '.tmp'
    // a file that could not be read was taken as an empty board : it is kept beside before anything is written over it
    try { const text = readFileSync(FILE, 'utf8'); let ok = false; try { ok = Array.isArray(JSON.parse(text).tasks) } catch { /* unreadable */ } if (text.trim() && !ok && safe(join(DIR, 'tasks.unreadable.json'))) writeFileSync(join(DIR, 'tasks.unreadable.json'), text) } catch { /* no file yet */ }
    if (!safe(FILE) || !safe(tmp)) throw new Error('The task board file is a link to somewhere else: Mira does not write through it')
    writeFileSync(tmp, JSON.stringify(f, null, 2) + '\n')
    renameSync(tmp, FILE)
    return out
  } finally { rmSync(LOCK, { recursive: true, force: true }) }
}
function log(id, what, title) {
  if (!safe(LOG)) return
  try { appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), who: AGENT, id, what, title }) + '\n') } catch { /* the history misses a line, the board does not */ }
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : undefined)
const line = (t) => `${t.id} [${t.status}]${t.priority ? ` ${PRIORITY[t.priority]}` : ''} ${t.title}${t.labels?.length ? ` (${t.labels.join(', ')})` : ''}${t.parent ? ` ⊂ ${t.parent}` : ''}`
const history = (id) => {
  if (!safe(LOG)) return []
  try { return readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter((e) => e && e.id === id) } catch { return [] }
}
const entry = (e) => `${e.at.slice(0, 16).replace('T', ' ')} ${e.who}: ${e.id} ${e.what}${e.title ? ` · ${e.title}` : ''}`

// what changed since this agent last asked : the log read from where it stopped (the first time, the last few changes)
let offset = -1
function changes() {
  let text = ''
  if (!safe(LOG)) return 'No change on the board yet.'
  try { text = readFileSync(LOG, 'utf8') } catch { return 'No change on the board yet.' }
  const all = text.split('\n').filter(Boolean)
  const from = offset < 0 ? Math.max(0, all.length - 15) : offset
  offset = all.length
  const fresh = all.slice(from).map((l) => { try { return entry(JSON.parse(l)) } catch { return null } }).filter(Boolean)
  return fresh.length ? fresh.join('\n') : 'No change since you last looked.'
}

const TOOLS = [
  { name: 'tasks_list', description: "The project's tasks, one line each (open ones; all: true adds done and canceled).",
    inputSchema: { type: 'object', properties: { all: { type: 'boolean' }, status: { type: 'string', enum: STATUSES }, query: { type: 'string', description: 'Words to find in the title or description' } } } },
  { name: 'task_get', description: 'One task in full, with its history.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'task_add', description: 'Add a task. Returns its id.',
    inputSchema: { type: 'object', properties: { title: { type: 'string' }, description: { type: 'string' }, status: { type: 'string', enum: STATUSES }, priority: { type: 'integer', minimum: 0, maximum: 4, description: '0 none, 1 urgent, 2 high, 3 medium, 4 low' }, labels: { type: 'array', items: { type: 'string' } }, parent: { type: 'string', description: 'Id of the task this one is part of' } }, required: ['title'] } },
  { name: 'task_update', description: 'Change a task: only the fields given change. note adds a dated line to its description.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string', enum: STATUSES }, title: { type: 'string' }, description: { type: 'string' }, note: { type: 'string' }, priority: { type: 'integer', minimum: 0, maximum: 4 }, labels: { type: 'array', items: { type: 'string' } } }, required: ['id'] } },
  { name: 'board_changes', description: 'What changed on the board (by the user or any agent) since you last called this. Call it when you start on a request.', inputSchema: { type: 'object', properties: {} } }
]

function call(name, a = {}) {
  if (name === 'tasks_list') {
    const q = (str(a.query, 200) || '').toLowerCase()
    const l = read().tasks.filter((t) => (a.all || a.status ? true : t.status !== 'done' && t.status !== 'canceled') && (!a.status || t.status === a.status)
      && (!q || `${t.title} ${t.description || ''}`.toLowerCase().includes(q)))
    l.sort((x, y) => STATUSES.indexOf(x.status) - STATUSES.indexOf(y.status) || (x.priority || 9) - (y.priority || 9))
    return l.length ? l.map(line).join('\n') : 'No task.'
  }
  if (name === 'task_get') {
    const t = read().tasks.find((x) => x.id === a.id)
    if (!t) throw new Error(`No task ${a.id}`)
    const h = history(t.id)
    return `${line(t)}\n\n${t.description || '(no description)'}${h.length ? `\n\nHistory:\n${h.map(entry).join('\n')}` : ''}`
  }
  if (name === 'task_add') {
    const title = (str(a.title, 300) || '').trim()
    if (!title) throw new Error('A task needs a title')
    const t = locked((f) => {
      const now = Date.now()
      const t = { id: `${f.prefix}-${f.next}`, title, description: str(a.description, 20000) || '', status: STATUSES.includes(a.status) ? a.status : 'todo',
        priority: [0, 1, 2, 3, 4].includes(a.priority) ? a.priority : 0, labels: Array.isArray(a.labels) ? a.labels.filter((x) => typeof x === 'string').map((x) => x.slice(0, 30)).slice(0, 10) : [],
        part: '', parent: str(a.parent, 20) || '', branch: '', agent: '', order: 0, createdAt: now, updatedAt: now }
      f.next += 1; f.tasks.push(t); return t
    })
    log(t.id, `added (${t.status})`, t.title)
    return `Added ${line(t)}`
  }
  if (name === 'task_update') {
    let before
    const t = locked((f) => {
      const t = f.tasks.find((x) => x.id === a.id)
      if (!t) throw new Error(`No task ${a.id}`)
      before = { ...t }
      if (STATUSES.includes(a.status)) t.status = a.status
      if (str(a.title, 300)?.trim()) t.title = a.title.trim().slice(0, 300)
      if (typeof a.description === 'string') t.description = a.description.slice(0, 20000)
      if (str(a.note, 4000)?.trim()) t.description = `${t.description ? t.description + '\n\n' : ''}${new Date().toISOString().slice(0, 10)} (${AGENT}): ${a.note.trim().slice(0, 4000)}`
      if ([0, 1, 2, 3, 4].includes(a.priority)) t.priority = a.priority
      if (Array.isArray(a.labels)) t.labels = a.labels.filter((x) => typeof x === 'string').map((x) => x.slice(0, 30)).slice(0, 10)
      t.updatedAt = Date.now()
      return t
    })
    const what = []
    if (before.status !== t.status) what.push(`moved from ${before.status} to ${t.status}`)
    if (before.title !== t.title) what.push('renamed')
    if (before.description !== t.description) what.push(a.note ? `noted: ${String(a.note).trim().slice(0, 200)}` : 'description changed')
    if (before.priority !== t.priority) what.push(`priority ${PRIORITY[t.priority]}`)
    log(t.id, what.join(', ') || 'updated', t.title)
    return `Updated ${line(t)}`
  }
  if (name === 'board_changes') return changes()
  throw new Error(`Unknown tool ${name}`)
}

const RULES = [
  `This project's tasks (${ROOT}) are shared between the user, who sees them on Mira's board, and every agent working in the project. Use these tools for them, not the file.`,
  'Call board_changes when you start on a request: the user or another agent may have added or moved tasks.',
  'Before you start, call tasks_list and look for a task that matches the request: when one does, work on that task (move it, note it) rather than adding a new one.',
  'Statuses in order: backlog, todo, progress, review, done (or canceled). When you start a task, move it to progress. When it is built, move it to review and add a note saying what the user should test.',
  'Move a task to done when the user approves it: they say it works, or they approve the push or release that ships it. Then move every task that push or release ships to done, with a note naming the version or commit. Never commit or push only to finish a task.',
  'When you notice work worth tracking (something left unfinished, not committed, a follow-up, a bug you saw), add a task and tell the user in one line.',
  "Write titles and notes in the language the project's rules ask for, else in the user's language."
].join('\n')

// JSON-RPC over stdin and stdout, one message per line
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n')
let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const raw = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
    if (!raw) continue
    let m
    try { m = JSON.parse(raw) } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue }
    if (m.id === undefined || m.id === null) continue   // a notification : nothing to answer
    const ok = (result) => send({ jsonrpc: '2.0', id: m.id, result })
    try {
      if (m.method === 'initialize') ok({ protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mira-tasks', version: '1.0.0' }, instructions: RULES })
      else if (m.method === 'ping') ok({})
      else if (m.method === 'tools/list') ok({ tools: TOOLS })
      else if (m.method === 'tools/call') {
        try { ok({ content: [{ type: 'text', text: call(m.params?.name, m.params?.arguments || {}) }] }) }
        catch (e) { ok({ content: [{ type: 'text', text: String(e?.message || e) }], isError: true }) }
      } else send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Unknown method ${m.method}` } })
    } catch (e) { send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: String(e?.message || e) } }) }
  }
})
process.stdin.on('end', () => process.exit(0))
