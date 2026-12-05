/* An agent's conversation, read from the files the agent writes itself, for the phone's chat view : what you asked,
   what it answered, and one short line per step (a command run, a file edited). Read only, never written.
     Claude Code  <config>/projects/<folder as dashes>/<session>.jsonl
     Codex        <codex home>/sessions/YYYY/MM/DD/rollout-*.jsonl  (its first line names the folder)
     Gemini CLI   ~/.gemini/tmp/<name>/chats/session-*.jsonl        (its first line names the project's hash)
   Other agents write nothing a phone can read : they show as a terminal. Files are read from where the last read
   stopped, so a long conversation costs only its new lines. */
import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { createHash } from 'node:crypto'

export const CHAT_AGENTS = ['claude', 'codex', 'gemini']
const KEEP = 400   // messages kept per conversation

const list = (d) => { try { return readdirSync(d) } catch { return [] } }
const firstLine = (f) => {
  try { const fd = openSync(f, 'r'); const b = Buffer.alloc(65536); const n = readSync(fd, b, 0, b.length, 0); closeSync(fd); return JSON.parse(b.subarray(0, n).toString('utf8').split('\n')[0]) } catch { return null }
}
const short = (s, n = 90) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }
const name = (p) => basename(String(p ?? ''))
// what a person typed, not what the agent's tools put in the conversation (context, reminders, commands)
const human = (t) => { t = String(t ?? '').trim(); return t && !t.startsWith('<') && !t.startsWith('[Request interrupted') && !t.startsWith('Caveat:') ? t : '' }

/* ---------- where each agent writes ---------- */
function claudeFile({ cwd, session, startedAt, dirs }) {
  const folder = cwd.replace(/[^A-Za-z0-9]/g, '-')
  for (const d of dirs.claude) {
    const dir = join(d, 'projects', folder)
    if (session && existsSync(join(dir, `${session}.jsonl`))) return join(dir, `${session}.jsonl`)
  }
  // no session id : the newest conversation of this folder written since the agent started
  let best = null
  for (const d of dirs.claude) for (const f of list(join(d, 'projects', folder))) {
    if (!f.endsWith('.jsonl')) continue
    const p = join(d, 'projects', folder, f); const m = statSync(p).mtimeMs
    if (m >= startedAt - 5000 && (!best || m > best.m)) best = { p, m }
  }
  return best?.p ?? null
}
function codexFile({ cwd, startedAt, dirs }) {
  // the days the agent may have started on (today, and the day before for a session past midnight)
  const days = [0, 1].map((k) => { const d = new Date(startedAt - k * 864e5); return [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')] })
  let best = null
  for (const home of dirs.codex) for (const [y, m, d] of days) {
    const dir = join(home, 'sessions', y, m, d)
    for (const f of list(dir)) {
      if (!f.endsWith('.jsonl')) continue
      const p = join(dir, f); const meta = firstLine(p)?.payload
      if (!meta || meta.cwd !== cwd) continue
      const t = Date.parse(meta.timestamp ?? '') || statSync(p).birthtimeMs
      // the conversation that began closest after the agent started
      if (t >= startedAt - 10000 && (!best || t < best.t)) best = { p, t }
    }
  }
  return best?.p ?? null
}
function geminiFile({ cwd, startedAt }) {
  const hash = createHash('sha256').update(cwd).digest('hex')
  const root = join(homedir(), '.gemini', 'tmp')
  let best = null
  for (const n of list(root)) for (const f of list(join(root, n, 'chats'))) {
    if (!f.endsWith('.jsonl')) continue
    const p = join(root, n, 'chats', f); const head = firstLine(p)
    if (!head || (head.projectHash && head.projectHash !== hash)) continue
    const t = Date.parse(head.startTime ?? '') || 0
    if (t >= startedAt - 10000 && (!best || t < best.t)) best = { p, t }
  }
  return best?.p ?? null
}

/* ---------- one line of each, as messages : { r: 'user' | 'agent' | 'step', t: text } ---------- */
function claudeStep(u) {
  const i = u.input ?? {}
  const n = u.name ?? ''
  if (n === 'Bash') return i.description ? short(i.description) : `Ran ${short(i.command)}`
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(n)) return `${n === 'Write' ? 'Wrote' : 'Edited'} ${name(i.file_path || i.notebook_path)}`
  if (n === 'Read') return `Read ${name(i.file_path)}`
  if (n === 'Grep' || n === 'Glob') return `Searched ${short(i.pattern, 50)}`
  if (n === 'TodoWrite') return 'Updated its plan'
  if (n === 'Task' || n === 'Agent') return `Asked an agent: ${short(i.description, 60)}`
  if (n === 'WebSearch') return `Searched the web: ${short(i.query, 60)}`
  if (n === 'WebFetch') return `Read ${short(i.url, 60)}`
  if (n.startsWith('mcp__')) return `Used ${n.split('__').slice(1).join(' ').replace(/_/g, ' ')}`
  return `Used ${n}`
}
function claudeLine(j, out) {
  if (j.isSidechain || j.isMeta) return
  const c = j.message?.content
  if (j.type === 'user') {
    const t = typeof c === 'string' ? human(c) : Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => human(x.text)).filter(Boolean).join('\n') : ''
    if (t) out.push({ r: 'user', t })
  } else if (j.type === 'assistant' && Array.isArray(c)) {
    for (const x of c) {
      if (x.type === 'text' && x.text?.trim()) out.push({ r: 'agent', t: x.text.trim() })
      else if (x.type === 'tool_use') out.push({ r: 'step', t: claudeStep(x) })
    }
  }
}
function codexStep(p) {
  const s = String(p.input ?? p.arguments ?? '')
  const edit = s.match(/\*\*\* (?:Update|Add) File: ([^\\\n"]+)/)
  if (edit) return `Edited ${name(edit[1])}`
  const cmd = s.match(/cmd\\?"?\s*:\s*\\?"((?:[^"\\]|\\.)*)/) || s.match(/"command"\s*:\s*\[([^\]]*)\]/)
  if (cmd) return `Ran ${short(cmd[1].replace(/\\"/g, '"').replace(/","/g, ' ').replace(/^"|"$/g, ''))}`
  const tool = s.match(/tools\.mcp__\w+?__(\w+)/)
  if (tool) return `Used ${tool[1].replace(/_/g, ' ')}`
  return `Used ${p.name ?? 'a tool'}`
}
function codexLine(j, out) {
  const p = j.payload
  if (j.type !== 'response_item' || !p) return
  if (p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) {
    const t = (p.content ?? []).map((x) => x.text ?? '').map((x) => (p.role === 'user' ? human(x) : x.trim())).filter(Boolean).join('\n')
    if (t) out.push({ r: p.role === 'user' ? 'user' : 'agent', t })
  } else if (p.type === 'custom_tool_call' || p.type === 'function_call' || p.type === 'local_shell_call') out.push({ r: 'step', t: codexStep(p) })
}
function geminiLine(j, out) {
  const text = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x.text ?? '').join('') : '')
  if (j.type === 'user') { const t = human(text(j.content)); if (t) out.push({ r: 'user', t }) }
  else if (j.type === 'gemini') {
    for (const tc of j.toolCalls ?? []) out.push({ r: 'step', t: `Used ${tc.displayName || tc.name || 'a tool'}${tc.args?.command ? `: ${short(tc.args.command, 60)}` : tc.args?.file_path ? ` ${name(tc.args.file_path)}` : ''}` })
    const t = text(j.content).trim(); if (t) out.push({ r: 'agent', t })
  }
}
const READERS = { claude: [claudeFile, claudeLine], codex: [codexFile, codexLine], gemini: [geminiFile, geminiLine] }

/* ---------- the conversation of a session, kept and read on from where it stopped ---------- */
const cache = new Map()   // session key -> { file, offset, rest, messages }
export function readChat({ key, agent, cwd, session, startedAt = 0, dirs = {} }) {
  const r = READERS[agent]
  if (!r) return null
  const d = { claude: [...new Set([...(dirs.claude ?? []), join(homedir(), '.claude')])], codex: [...new Set([...(dirs.codex ?? []), process.env.CODEX_HOME, join(homedir(), '.codex')].filter(Boolean))] }
  let c = cache.get(key)
  if (!c || !c.file || !existsSync(c.file)) {
    const file = r[0]({ cwd, session, startedAt, dirs: d })
    if (!file) return { v: '', messages: [] }
    c = { file, offset: 0, rest: '', messages: [] }; cache.set(key, c)
  }
  const size = statSync(c.file).size
  if (size < c.offset) Object.assign(c, { offset: 0, rest: '', messages: [] })
  // a long conversation : only its last few megabytes the first time, from a whole line
  if (!c.offset && size > 6e6) { c.offset = size - 6e6; c.skip = true }
  if (size > c.offset) {
    const fd = openSync(c.file, 'r'); const b = Buffer.alloc(size - c.offset); readSync(fd, b, 0, b.length, c.offset); closeSync(fd)
    const lines = (c.rest + b.toString('utf8')).split('\n')
    c.rest = lines.pop() ?? ''
    if (c.skip) { lines.shift(); c.skip = false }
    for (const l of lines) { if (!l.trim()) continue; try { r[1](JSON.parse(l), c.messages) } catch { /* a line being written */ } }
    if (c.messages.length > KEEP * 2) c.messages = c.messages.slice(-KEEP)
    c.offset = size
  }
  return { v: `${c.file.length}:${size}`, messages: c.messages.slice(-KEEP) }
}
export const forgetChat = (key) => cache.delete(key)
