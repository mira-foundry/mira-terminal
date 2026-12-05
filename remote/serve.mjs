#!/usr/bin/env node
/* mira-serve : Mira's sessions on a server you rent, so your agents keep working while your computer is closed.
   It runs the agents installed on this machine (Claude Code, Codex…) in terminals, and serves the phone app : scan the
   QR code it prints, from your phone, on the same network or over your own private network (Tailscale).

     node serve.mjs                 start (prints the addresses and the QR code)
     node serve.mjs add <folder>    add a project folder
     node serve.mjs pair            print the QR code again
     node serve.mjs reset           a new pairing code (phones paired before must scan again)

   Options : --port 3788 --host 0.0.0.0 (MIRA_PORT, MIRA_HOST). Settings in ~/.mira-serve/config.json. */
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { join, resolve, basename } from 'node:path'
import pty from 'node-pty'
import QRCode from 'qrcode'
import { startRemote, newToken, addresses } from './core.mjs'
import { listTasks, moveTask } from './tasks.mjs'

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
  const urls = addresses(port)
  if (!urls.length) { console.log(`No network address found. Open http://<this server>:${port}/#t=${conf.token}`); return }
  for (const u of urls) {
    const link = `${u.url}/#t=${conf.token}`
    console.log(`\n${u.kind === 'tailscale' ? 'Private network (Tailscale)' : `Network ${u.name}`}: ${u.url}`)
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

/* the agents a session can start, run in a login shell so they find their install ; the shell stays after them */
const AGENTS = [
  { id: 'claude', label: 'Claude Code', run: 'claude' }, { id: 'codex', label: 'Codex', run: 'codex' },
  { id: 'gemini', label: 'Gemini CLI', run: 'gemini' }, { id: 'cursor', label: 'Cursor', run: 'cursor-agent' },
  { id: 'copilot', label: 'Copilot', run: 'copilot' }, { id: 'grok', label: 'Grok', run: 'grok' },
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
  return list.map((p) => ({ name: basename(p), path: p }))
}

const sessions = new Map()
let seq = 0
const listeners = { data: new Set(), exit: new Set(), list: new Set() }
const on = (k) => (cb) => { listeners[k].add(cb); return () => listeners[k].delete(cb) }
const emit = (k, ...a) => { for (const cb of listeners[k]) try { cb(...a) } catch { /* a closed phone */ } }

const adapter = {
  name: () => hostname(),
  projects,
  agents: () => AGENTS.map(({ id, label }) => ({ id, label })),
  sessions: () => [...sessions].map(([id, s]) => ({ id, agent: s.agent, cwd: s.cwd, title: s.title })),
  snapshot: (id) => sessions.get(id)?.out ?? '',
  write: (id, data) => sessions.get(id)?.proc.write(data),
  resize: (id, cols, rows) => { const s = sessions.get(id); if (s) try { s.proc.resize(cols, rows) } catch { /* exited */ } },
  release: () => {},
  create: ({ project, agent }) => {
    const a = AGENTS.find((x) => x.id === agent) ?? AGENTS.at(-1)
    const cwd = projects().some((p) => p.path === project) && existsSync(project) ? project : homedir()
    const args = a.run ? ['-l', '-c', `${a.run}; exec ${SHELL} -l`] : ['-l']
    const proc = pty.spawn(SHELL, args, { name: 'xterm-256color', cols: 100, rows: 32, cwd, env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'MiraTerminal' } })
    const id = `s${++seq}`
    const s = { proc, agent: a.id, cwd, title: `${a.label} · ${basename(cwd)}`, out: '' }
    sessions.set(id, s)
    proc.onData((d) => { s.out = (s.out + d).slice(-KEEP); emit('data', id, d) })
    proc.onExit(() => { sessions.delete(id); emit('exit', id); emit('list') })
    emit('list')
    return id
  },
  onData: on('data'), onExit: on('exit'), onSessions: on('list'),
  tasks: (project) => listTasks(project),
  moveTask: (project, id, status) => projects().some((p) => p.path === project) && moveTask(project, id, status)
}

try {
  const r = await startRemote({ adapter, port, host, token: conf.token })
  console.log(`Mira is serving ${hostname()} on port ${r.port}. Projects: ${projects().map((p) => p.name).join(', ')}`)
  await printQr()
} catch (e) {
  console.error(e?.code === 'EADDRINUSE' ? `Port ${port} is taken: start with --port <another>` : String(e?.message ?? e)); process.exit(1)
}
const stop = () => { for (const s of sessions.values()) try { s.proc.kill() } catch { /* gone */ } process.exit(0) }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
