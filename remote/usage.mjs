/* What the machine and Mira's terminals use, for the phone's sidebar : the processors, the memory and the disk of the
   machine, then Mira itself and each open terminal (the agent and every program it started). Read here, on the machine
   Mira runs on (the computer or a rented server) ; nothing leaves it but the answer to the paired phone. Processor time
   is measured between two calls, so the first one gives 0 %. */
import { execFile } from 'node:child_process'
import { readFileSync, statfsSync } from 'node:fs'
import { cpus, totalmem, freemem, homedir, platform } from 'node:os'

let before = null   // { at, idle, all, procs: Map(pid, cpu seconds) }

const machineTimes = () => cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.all += t.user + t.nice + t.sys + t.idle + t.irq; return a }, { idle: 0, all: 0 })
// ps's time : [[dd-]hh:]mm:ss[.cc]
const seconds = (s) => { const [d, rest] = s.includes('-') ? s.split('-') : ['0', s]; return rest.split(':').reduce((a, x) => a * 60 + Number(x), 0) + Number(d) * 86400 }
const run = (cmd, args) => new Promise((res) => execFile(cmd, args, { timeout: 5000 }, (e, out) => res(e ? '' : String(out))))

// memory free for programs : Linux counts the cache it gives back (MemAvailable), macOS its free, inactive and purgeable pages
async function available() {
  try { return Number(readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/)[1]) * 1024 } catch { /* not Linux */ }
  if (platform() === 'darwin') {
    const vm = await run('vm_stat', [])
    const page = Number((vm.match(/page size of (\d+)/) ?? [])[1] ?? 4096)
    const n = (k) => Number((vm.match(new RegExp(`Pages ${k}:\\s+(\\d+)`)) ?? [])[1] ?? 0)
    if (vm) return (n('free') + n('inactive') + n('speculative') + n('purgeable')) * page
  }
  return freemem()
}

/* root : Mira's own process ; terminals : [{ id, pid }] the open terminals and the process each one started */
export async function measure(root, terminals) {
  const now = Date.now(), times = machineTimes(), n = cpus().length || 1
  const out = { cpu: 0, memory: { used: 0, total: totalmem() }, disk: { used: 0, total: 0 }, mira: null, terminals: {} }
  if (before) out.cpu = Math.round(100 * (1 - (times.idle - before.idle) / Math.max(1, times.all - before.all)))
  out.memory.used = Math.max(0, out.memory.total - await available())
  try { const f = statfsSync(homedir()); out.disk = { used: (f.blocks - f.bavail) * f.bsize, total: f.blocks * f.bsize } } catch { /* unknown */ }

  // every program : its parent, its memory and the processor time it has had (no ps on Windows : the machine only)
  const procs = new Map(), kids = new Map()
  for (const l of (await run('ps', ['-eo', 'pid=,ppid=,rss=,time='])).split('\n')) {
    const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)$/)
    if (!m) continue
    const p = { pid: +m[1], ppid: +m[2], mem: +m[3] * 1024, cpu: seconds(m[4]) }
    procs.set(p.pid, p)
    if (!kids.has(p.ppid)) kids.set(p.ppid, [])
    kids.get(p.ppid).push(p.pid)
  }
  const span = before ? (now - before.at) / 1000 : 0
  const share = (pid) => { const p = procs.get(pid), b = before?.procs.get(pid); return p && b !== undefined && span > 0 ? Math.max(0, p.cpu - b) / span / n : 0 }
  const tree = (pid, skip) => { const seen = []; const walk = (x) => { if (skip.has(x) || !procs.has(x)) return; seen.push(x); for (const k of kids.get(x) ?? []) walk(k) }; walk(pid); return seen }
  const sum = (pids) => ({ mem: pids.reduce((a, x) => a + procs.get(x).mem, 0), cpu: Math.round(100 * pids.reduce((a, x) => a + share(x), 0)) })
  if (procs.size) {
    const starts = new Set(terminals.map((t) => t.pid).filter(Boolean))
    for (const t of terminals) if (t.pid && procs.has(t.pid)) out.terminals[t.id] = sum(tree(t.pid, new Set()))
    if (procs.has(root)) out.mira = sum(tree(root, starts))
  }
  before = { at: now, idle: times.idle, all: times.all, procs: new Map([...procs].map(([pid, p]) => [pid, p.cpu])) }
  return out
}
