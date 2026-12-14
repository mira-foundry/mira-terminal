#!/usr/bin/env node
/* mira-serve : Mira's sessions on a server you rent, so your agents keep working while your computer is closed.
   It runs the agents installed on this machine (Claude Code, Codex…) in terminals, and serves the phone app : scan the
   QR code it prints, from your phone, over Tailscale (encrypted ; the only way it answers, see core.mjs).

     node serve.mjs                 start (prints the addresses and the QR code)
     node serve.mjs add <folder>    add a project folder
     node serve.mjs pair            print the QR code again
     node serve.mjs reset           a new pairing code (phones paired before must scan again)
     node serve.mjs link            the address and token, as JSON (for Mira, when its agents come here)

   Options : --port 3788 --host 0.0.0.0 (MIRA_PORT, MIRA_HOST). Settings in ~/.mira-serve/config.json. */
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { join, resolve, basename } from 'node:path'
import pty from 'node-pty'
import QRCode from 'qrcode'
import { startRemote, newToken } from './core.mjs'
import { listTasks, moveTask } from './tasks.mjs'
import { readChat, CHAT_AGENTS } from './transcripts.mjs'
import { measure } from './usage.mjs'
import { reach } from './tailnet.mjs'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'

const DIR = join(homedir(), '.mira-serve'), CONF = join(DIR, 'config.json')
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d }
function load() { try { return JSON.parse(readFileSync(CONF, 'utf8')) } catch { return {} } }
function save(c) { mkdirSync(DIR, { recursive: true, mode: 0o700 }); writeFileSync(CONF, JSON.stringify(c, null, 2), { mode: 0o600 }) }
const conf = load()
if (!conf.token) { conf.token = newToken(); save(conf) }
conf.projects ??= []
const port = Number(arg('--port', process.env.MIRA_PORT ?? conf.port ?? 3788))
const host = arg('--host', process.env.MIRA_HOST ?? conf.host ?? '0.0.0.0')

async function printQr() {
  const urls = await reach(port)
  // the phone reaches this server over Tailscale only : encrypted, never in clear
  if (!urls.length) { console.log('Tailscale is not running on this server. Install it here and on your phone (free), signed in to the same account, then pair again: Mira answers a phone over Tailscale only, so nothing travels in clear.'); return }
  for (const u of urls) {
    const link = `${u.url}/#t=${conf.token}`
    console.log(`\nTailscale: ${u.url}`)
    console.log(await QRCode.toString(link, { type: 'terminal', small: true }))
  }
  console.log('Scan a code with your phone, then "Add to Home Screen". Anyone with this code can use the agents of this server: keep it to yourself.\n')
}

const cmd = process.argv[2]
if (cmd === 'add') {
  const p = resolve(process.argv[3] ?? '.')
  if (!existsSync(p) || !statSync(p).isDirectory()) { console.error(`Not a folder: ${p}`); process.exit(1) }
  if (!conf.projects.includes(p)) conf.projects.push(p); save(conf); console.log(`Project added: ${p}`); process.exit(0)
}
if (cmd === 'reset') { conf.token = newToken(); save(conf); console.log('New pairing code. Phones must scan again.'); await printQr(); process.exit(0) }
if (cmd === 'pair') { await printQr(); process.exit(0) }
// for Mira on a computer whose agents come here : the address a phone reaches this server at, and its pairing token (JSON)
if (cmd === 'link') { const urls = await reach(port); console.log(JSON.stringify({ token: conf.token, urls: urls.map((u) => u.url) })); process.exit(0) }
// for the Mira app (Add a server, Manage) : the addresses, the pairing code, the agents, and what the machine has room for
if (cmd === 'info') {
  const { execSync, execFileSync } = await import('node:child_process')
  const { statfsSync } = await import('node:fs')
  const { cpus, totalmem, freemem, loadavg } = await import('node:os')
  const has = (c) => { try { execSync(`bash -lc 'command -v ${c}'`, { stdio: 'ignore' }); return true } catch { return false } }
  const sh = (c) => { try { return execSync(c, { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return '' } }
  let disk = { total: 0, free: 0 }
  try { const f = statfsSync(homedir()); disk = { total: f.blocks * f.bsize, free: f.bavail * f.bsize } } catch { /* unknown */ }
  // memory really free for programs (MemAvailable counts the cache the system gives back)
  const avail = Number((sh('grep MemAvailable /proc/meminfo').match(/(\d+)/) ?? [])[1] ?? 0) * 1024 || freemem()
  // what the agents running now take : the memory of every program started by the running mira-serve (not this command)
  const tree = sh('ps -eo pid=,ppid=,rss=,args=').trim().split('\n').map((l) => { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/); return m ? { pid: +m[1], ppid: +m[2], rss: +m[3] * 1024, args: m[4] } : null }).filter(Boolean)
  const servers = tree.filter((t) => t.pid !== process.pid && /serve\.mjs(\s|$)/.test(t.args) && !/serve\.mjs\s+\w/.test(t.args)).map((t) => t.pid)
  const under = new Set(servers)
  for (let grew = true; grew;) { grew = false; for (const t of tree) if (under.has(t.ppid) && !under.has(t.pid)) { under.add(t.pid); grew = true } }
  const agentsMem = tree.filter((t) => under.has(t.pid) && !servers.includes(t.pid)).reduce((a, t) => a + t.rss, 0)
  const sessions = tree.filter((t) => servers.includes(t.ppid)).length
  const projects = conf.projects.filter((p) => existsSync(p)).map((p) => ({ path: p, name: basename(p), bytes: Number(((() => { try { return execFileSync('du', ['-sk', p], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return '' } })().match(/^(\d+)/) ?? [])[1] ?? 0) * 1024 }))
  console.log(JSON.stringify({
    name: hostname(), port, token: conf.token, urls: await reach(port), projects,
    agents: { claude: has('claude'), codex: has('codex'), gemini: has('gemini'), cursor: has('cursor-agent'), copilot: has('copilot'), grok: has('grok'), antigravity: has('agy') },
    machine: { cpus: cpus().length, load: loadavg()[0], memTotal: totalmem(), memAvailable: avail, diskTotal: disk.total, diskFree: disk.free, agentsMem, sessions }
  }))
  process.exit(0)
}
// for the Mira app's live gauge : how full the machine is now, in percent (light : no folder sizes)
if (cmd === 'usage') {
  const { statfsSync } = await import('node:fs')
  const { cpus, totalmem, freemem, loadavg } = await import('node:os')
  let avail = freemem()
  try { avail = Number(readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)/)[1]) * 1024 } catch { /* not Linux */ }
  let disk = 0
  try { const f = statfsSync(homedir()); disk = 1 - f.bavail / f.blocks } catch { /* unknown */ }
  const pct = (x) => Math.max(0, Math.min(100, Math.round(x * 100)))
  console.log(JSON.stringify({ memUsed: totalmem() - avail, memTotal: totalmem(), memory: pct(1 - avail / totalmem()), disk: pct(disk), cpu: pct(loadavg()[0] / cpus().length) }))
  process.exit(0)
}
// a project taken off the server : out of the list, and its folder deleted if asked (only inside ~/projects)
if (cmd === 'remove') {
  const p = resolve(process.argv[3] ?? '')
  conf.projects = conf.projects.filter((x) => x !== p); save(conf)
  if (process.argv.includes('--delete') && p.startsWith(join(homedir(), 'projects') + '/') && existsSync(p)) { const { rmSync } = await import('node:fs'); rmSync(p, { recursive: true, force: true }) }
  console.log(`Project removed: ${p}`); process.exit(0)
}

/* the agents a session can start, run in a login shell so they find their install ; the shell stays after them */
const AGENTS = [
  { id: 'claude', label: 'Claude Code', run: 'claude' }, { id: 'codex', label: 'Codex', run: 'codex' },
  { id: 'gemini', label: 'Gemini CLI', run: 'gemini' }, { id: 'cursor', label: 'Cursor', run: 'cursor-agent' },
  { id: 'copilot', label: 'Copilot', run: 'copilot' }, { id: 'grok', label: 'Grok', run: 'grok' },
  { id: 'antigravity', label: 'Antigravity', run: 'agy' },
  { id: 'shell', label: 'Terminal', run: '' }
]
const SHELL = process.env.SHELL || '/bin/bash'
const KEEP = 400_000   // what a session keeps of its output, to draw it on a phone that opens it

/* projects : the folders added, else the folders in ~/projects, else the home folder */
function projects() {
  const list = conf.projects.filter((p) => existsSync(p))
  const root = join(homedir(), 'projects')
  if (!list.length && existsSync(root)) for (const n of readdirSync(root)) { const p = join(root, n); try { if (statSync(p).isDirectory() && !n.startsWith('.')) list.push(p) } catch { /* unreadable */ } }
  if (!list.length) list.push(homedir())
  // with the agents moved here from a computer, each under its project's name (see adopt)
  return [...list.map((p) => ({ name: basename(p), path: p })), ...[...sessions.values()].filter((s) => s.away).map((s) => ({ name: s.away, path: s.cwd }))]
}

// what a session printed lately : kept as the pieces it came in, joined only when a phone reads it or when it holds twice what is kept
const joined = (s) => { if (s.parts.length > 1 || s.len > KEEP) { const all = s.parts.join('').slice(-KEEP); s.parts = [all]; s.len = all.length } return s.parts[0] ?? '' }
const sessions = new Map()
let seq = 0
const listeners = { data: new Set(), exit: new Set(), list: new Set() }
const on = (k) => (cb) => { listeners[k].add(cb); return () => listeners[k].delete(cb) }
const emit = (k, ...a) => { for (const cb of listeners[k]) try { cb(...a) } catch { /* a closed phone */ } }

// a session : its terminal, and what it printed lately
function keep(id, proc, info) {
  const s = { proc, ...info, parts: [], len: 0, startedAt: Date.now() }
  sessions.set(id, s)
  proc.onData((d) => { s.parts.push(d); s.len += d.length; if (s.len > KEEP * 2) joined(s); emit('data', id, d) })
  proc.onExit(() => { sessions.delete(id); emit('exit', id); emit('list') })
  emit('list')
  return id
}

/* Agents moved here from a computer (Mira's "Switch to your phone", src/main/handoff.ts) : each runs in a tmux session named
   mira-away-<id>, which the computer joins over SSH. mira-serve joins it too, so a phone follows it ; ~/mira-away/<id>.json
   says its project and its conversation. It leaves the list when the computer takes it back (the session ends) */
const AWAY = join(homedir(), 'mira-away')
function adopt() {
  execFile('tmux', ['ls', '-F', '#{session_name}'], { timeout: 5000 }, (e, out) => {
    if (e) return
    for (const name of String(out).split('\n').map((x) => x.trim())) {
      const m = /^mira-away-([a-z0-9]{6,20})$/.exec(name)
      if (!m || sessions.has(`away-${m[1]}`)) continue
      let meta = null
      try { meta = JSON.parse(readFileSync(join(AWAY, `${m[1]}.json`), 'utf8')) } catch { continue }
      if (typeof meta?.cwd !== 'string' || !existsSync(meta.cwd)) continue
      const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'MiraTerminal' }
      delete env.TMUX
      const proc = pty.spawn('tmux', ['attach-session', '-t', name], { name: 'xterm-256color', cols: 100, rows: 32, cwd: meta.cwd, env })
      const project = typeof meta.name === 'string' ? meta.name : basename(meta.cwd)
      keep(`away-${m[1]}`, proc, { agent: 'claude', cwd: meta.cwd, title: `Claude Code · ${project}`, session: typeof meta.session === 'string' ? meta.session : undefined, away: project })
    }
  })
}

const adapter = {
  name: () => hostname(),
  projects,
  agents: () => AGENTS.map(({ id, label }) => ({ id, label })),
  sessions: () => [...sessions].map(([id, s]) => ({ id, agent: s.agent, cwd: s.cwd, title: s.title, chat: s.agent !== 'shell', screen: !CHAT_AGENTS.includes(s.agent), ...(s.away ? { project: s.cwd } : {}) })),
  chat: (id) => { const s = sessions.get(id); return s && CHAT_AGENTS.includes(s.agent) ? readChat({ key: id, agent: s.agent, cwd: s.cwd, session: s.session, startedAt: s.startedAt }) : null },
  snapshot: (id) => { const s = sessions.get(id); return s ? joined(s) : '' },
  size: (id) => { const p = sessions.get(id)?.proc; return p ? { cols: p.cols, rows: p.rows } : null },
  write: (id, data) => sessions.get(id)?.proc.write(data),
  resize: (id, cols, rows) => { const s = sessions.get(id); if (s) try { s.proc.resize(cols, rows) } catch { /* exited */ } },
  release: () => {},
  create: ({ project, agent }) => {
    const a = AGENTS.find((x) => x.id === agent) ?? AGENTS.at(-1)
    const cwd = projects().some((p) => p.path === project) && existsSync(project) ? project : homedir()
    // Claude Code gets its conversation id from here, so the phone reads that conversation
    const session = a.id === 'claude' ? randomUUID() : undefined
    const args = a.run ? ['-l', '-c', `${a.run}${session ? ` --session-id ${session}` : ''}; exec ${SHELL} -l`] : ['-l']
    const proc = pty.spawn(SHELL, args, { name: 'xterm-256color', cols: 100, rows: 32, cwd, env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'MiraTerminal' } })
    return keep(`s${++seq}`, proc, { agent: a.id, cwd, title: `${a.label} · ${basename(cwd)}`, session })
  },
  onData: on('data'), onExit: on('exit'), onSessions: on('list'),
  usage: () => measure(process.pid, [...sessions].map(([id, s]) => ({ id, pid: s.proc.pid }))),
  tasks: (project) => (projects().some((p) => p.path === project) ? listTasks(project) : []),
  moveTask: (project, id, status) => projects().some((p) => p.path === project) && moveTask(project, id, status)
}

adopt(); setInterval(adopt, 4000)
try {
  const r = await startRemote({ adapter, port, host, token: conf.token })
  console.log(`Mira is serving ${hostname()} on port ${r.port}. Projects: ${projects().map((p) => p.name).join(', ')}`)
  // as a service its output goes to a log or the journal, which others may read : the code only on a terminal
  if (process.stdout.isTTY) await printQr(); else console.log(`Listening on port ${port}. Pair a phone from Mira, or with: node serve.mjs pair`)
} catch (e) {
  console.error(e?.code === 'EADDRINUSE' ? `Port ${port} is taken: start with --port <another>` : String(e?.message ?? e)); process.exit(1)
}
// one request or one session going wrong must not end the others : every agent here runs under this process
process.on('uncaughtException', (e) => console.error('mira-serve:', e?.stack ?? e))
process.on('unhandledRejection', (e) => console.error('mira-serve:', e?.stack ?? e))
const stop = () => { for (const s of sessions.values()) try { s.proc.kill() } catch { /* gone */ } process.exit(0) }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
