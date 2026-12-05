/* A project's task board for the phone : the tasks of .miraterminal/tasks.json, and moving one to another status.
   Saved the way the board and the agents save it (board/tasks-server.mjs) : one writer at a time under the same lock,
   each move written to .miraterminal/activity.log. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const STATUSES = ['backlog', 'todo', 'progress', 'review', 'done', 'canceled']
const file = (root) => join(root, '.miraterminal', 'tasks.json')

export function listTasks(root) {
  try {
    const j = JSON.parse(readFileSync(file(root), 'utf8'))
    return (Array.isArray(j.tasks) ? j.tasks : []).filter((t) => t && typeof t.id === 'string')
      .map((t) => ({ id: t.id, title: String(t.title ?? ''), status: STATUSES.includes(t.status) ? t.status : 'todo', priority: t.priority ?? 0 }))
  } catch { return [] }
}

export function moveTask(root, id, status, who = 'phone') {
  if (!STATUSES.includes(status) || !existsSync(file(root))) return false
  const dir = join(root, '.miraterminal'), lock = join(dir, 'tasks.lock')
  for (let i = 0; ; i++) {
    try { mkdirSync(lock); break } catch {
      try { if (Date.now() - statSync(lock).mtimeMs > 10_000) { rmSync(lock, { recursive: true, force: true }); continue } } catch { /* gone meanwhile */ }
      if (i > 200) return false
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15)
    }
  }
  try {
    const j = JSON.parse(readFileSync(file(root), 'utf8'))
    const t = (j.tasks ?? []).find((x) => x && x.id === id)
    if (!t) return false
    const from = t.status
    t.status = status; t.updatedAt = Date.now()
    const tmp = file(root) + '.' + process.pid + '.tmp'
    writeFileSync(tmp, JSON.stringify(j, null, 2) + '\n'); renameSync(tmp, file(root))
    try { appendFileSync(join(dir, 'activity.log'), JSON.stringify({ at: new Date().toISOString(), who, id, what: `moved from ${from} to ${status}`, title: t.title }) + '\n') } catch { /* history only */ }
    return true
  } catch { return false } finally { rmSync(lock, { recursive: true, force: true }) }
}
