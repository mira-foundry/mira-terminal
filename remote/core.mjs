/* Mira's phone server : the web app a phone opens (from a QR code), and the live terminals of the computer it runs on.
   The same server runs in two places : inside the Mira app on your computer (src/main/remote.ts), and on its own on a
   server you rent (serve.mjs), so your agents keep working when your computer is closed. Nothing goes through a Mira
   server : the phone talks to this one directly, on the same Wi-Fi or over your own private network (Tailscale).

   The host gives an adapter :
     name()                         the computer's name, shown on the phone
     projects()                     [{ name, path }]
     sessions()                     [{ id, agent, cwd, title, chat }]  the terminals open now (chat : a conversation view exists)
     chat(id)                       { v, messages } or null      the agent's conversation (transcripts.mjs)
     agents()                       [{ id, label }]  the agents a new session can start
     snapshot(id)                   what the terminal printed lately (raw), to draw it on the phone
     size(id)                       its columns and rows, to read that output at the size it was printed
     write(id, data)                keys typed on the phone
     resize(id, cols, rows)         the phone's size, while it drives the terminal
     release(id)                    the phone let go : the computer takes its own size back
     create({ project, agent })     a new session ; resolves to its id
     onData(cb(id, data)) / onExit(cb(id)) / onSessions(cb())   events ; each returns a function that stops listening
     tasks(project) / moveTask(project, id, status)              the project's task board (optional)
     icon(path)                     the project's own icon as a data: URL, or '' (optional)
     theme()                        { vars, light } the look chosen in Mira, which the phone takes (optional : else the phone's own)
     usage()                        what the machine, Mira and each terminal use now (usage.mjs) (optional)
   Every request carries the pairing token ; without it the server answers nothing but the page itself. */
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { join, extname, dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { timingSafeEqual, randomBytes } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { WebSocketServer } from 'ws'

const HERE = dirname(fileURLToPath(import.meta.url))
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' }

export const newToken = () => randomBytes(24).toString('base64url')

/* A private address : this machine (127.x), a home or office network (10.x, 172.16-31.x, 192.168.x) or Tailscale
   (100.64.0.0/10). The phone server answers only there : on a public address (a server you rent) the pairing code and
   every key typed would cross the internet unencrypted. Tailscale encrypts ; a Wi-Fi is as private as its owners. */
export function privateIp(ip) {
  const a = String(ip ?? '').replace(/^::ffff:/, '')
  if (a === '::1') return true
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(a)
  if (!m) return false
  const [x, y] = [Number(m[1]), Number(m[2])]
  return x === 127 || x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127)
}

/* the addresses a phone can reach : the private network (Tailscale, 100.64.0.0/10) first, then the local network.
   Never a public one (see privateIp) */
export function addresses(port) {
  const out = []
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal || !privateIp(a.address)) continue
      const ts = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address)
      out.push({ kind: ts ? 'tailscale' : 'local', name, url: `http://${a.address}:${port}` })
    }
  }
  return out.sort((x, y) => (x.kind === y.kind ? 0 : x.kind === 'tailscale' ? -1 : 1))
}

export function startRemote({ adapter, port = 3788, host = '0.0.0.0', token, webDir = join(HERE, 'web'), vendor }) {
  const require = createRequire(import.meta.url)
  // the terminal drawing on the phone : xterm.js, the same as in the app, served from this server (no CDN)
  const lib = vendor ?? {
    'xterm.js': require.resolve('@xterm/xterm/lib/xterm.js'),
    'xterm.css': require.resolve('@xterm/xterm/css/xterm.css'),
    'addon-fit.js': require.resolve('@xterm/addon-fit/lib/addon-fit.js')
  }
  const ok = (given) => {
    if (typeof given !== 'string' || !token) return false
    const a = Buffer.from(given), b = Buffer.from(token)
    return a.length === b.length && timingSafeEqual(a, b)
  }
  const tokenOf = (req, url) => (req.headers.authorization ?? '').replace(/^Bearer /, '') || url.searchParams.get('t') || ''
  const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(body)) }
  const readBody = (req) => new Promise((resolve) => { let s = ''; req.on('data', (c) => { s += c; if (s.length > 1e5) req.destroy() }); req.on('end', () => { try { resolve(JSON.parse(s || '{}')) } catch { resolve({}) } }) })

  const server = createServer(async (req, res) => {
    // reached on a public address : nothing, not even the page (see privateIp)
    // and from a private address : a cloud server's public IP reaches it on a private one (NAT), so both ends are checked
    if (!privateIp(req.socket.localAddress) || !privateIp(req.socket.remoteAddress)) { req.socket.destroy(); return }
    // an address that cannot be read (//, a broken escape) : answered as wrong, the server goes on
    let url
    try { url = new URL(req.url ?? '/', 'http://x') } catch { res.writeHead(400); res.end(); return }
    const path = url.pathname
    // the app itself : public, it holds nothing (the data needs the token)
    if (req.method === 'GET' && !path.startsWith('/api/')) {
      let file
      if (path.startsWith('/vendor/')) file = lib[path.slice(8)]
      else { let p = '/index.html'; try { if (path !== '/') p = decodeURIComponent(path) } catch { /* a broken address : the app */ } file = resolve(webDir, '.' + p) }
      // only the app's own files : nothing outside its folder
      if (!file || (!path.startsWith('/vendor/') && !file.startsWith(resolve(webDir) + sep)) || !existsSync(file)) { res.writeHead(404); res.end(); return }
      // a file only : a folder of the app (/agents) is not one
      let body
      try { body = readFileSync(file) } catch { res.writeHead(404); res.end(); return }
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' })
      res.end(body); return
    }
    if (!ok(tokenOf(req, url))) { json(res, 401, { error: 'Pair this phone again: scan the QR code in Mira' }); return }
    try {
      if (req.method === 'GET' && path === '/api/state') return json(res, 200, { name: adapter.name(), projects: adapter.projects(), sessions: adapter.sessions(), agents: adapter.agents(), tasks: !!adapter.tasks, working: working(), theme: adapter.theme ? adapter.theme() : null, usage: !!adapter.usage })
      if (req.method === 'POST' && path === '/api/sessions') { const b = await readBody(req); return json(res, 200, { id: await adapter.create({ project: String(b.project ?? ''), agent: String(b.agent ?? '') }) }) }
      // an agent's conversation, for the chat view ; v : the version the phone has, answered with same when nothing is new
      if (req.method === 'GET' && path === '/api/chat') {
        const r = adapter.chat ? adapter.chat(url.searchParams.get('id') ?? '') : null
        if (!r) return json(res, 200, { supported: false })
        return json(res, 200, r.v && r.v === url.searchParams.get('v') ? { supported: true, v: r.v, same: true } : { supported: true, ...r })
      }
      // the agent's screen as it printed it, with its size : the phone reads the conversation from it (every agent)
      if (req.method === 'GET' && path === '/api/screen') {
        const id = url.searchParams.get('id') ?? ''
        const data = adapter.snapshot(id) ?? ''
        const size = adapter.size ? adapter.size(id) : null
        let h = 0; for (let i = Math.max(0, data.length - 256); i < data.length; i++) h = (h * 31 + data.charCodeAt(i)) | 0
        const v = `${data.length}:${h}:${size?.cols ?? 0}x${size?.rows ?? 0}`
        return json(res, 200, v === url.searchParams.get('v') ? { v, same: true } : { v, cols: size?.cols ?? 100, rows: size?.rows ?? 32, data })
      }
      if (req.method === 'GET' && path === '/api/usage' && adapter.usage) return json(res, 200, await adapter.usage())
      if (req.method === 'GET' && path === '/api/icon') return json(res, 200, { icon: adapter.icon ? String(adapter.icon(url.searchParams.get('path') ?? '') || '') : '' })
      if (req.method === 'GET' && path === '/api/tasks' && adapter.tasks) return json(res, 200, { tasks: adapter.tasks(url.searchParams.get('project') ?? '') })
      if (req.method === 'POST' && path === '/api/tasks/move' && adapter.moveTask) { const b = await readBody(req); return json(res, 200, { ok: adapter.moveTask(String(b.project), String(b.id), String(b.status)) }) }
      json(res, 404, { error: 'Not found' })
    } catch (e) { json(res, 500, { error: String(e?.message ?? e) }) }
  })

  /* which sessions are working : output in the last 4 seconds, told to every phone when it changes (the dots of the list) */
  const last = new Map()
  const offAll = adapter.onData((id) => { last.set(id, Date.now()) })
  const working = () => [...last].filter(([, t]) => Date.now() - t < 4000).map(([id]) => id).sort()
  let said = ''
  const pulse = setInterval(() => {
    const now = working(); const key = now.join(',')
    if (key === said) return
    said = key
    for (const c of wss.clients) if (c.readyState === 1) c.send(JSON.stringify({ t: 'working', ids: now }))
  }, 1500)

  /* live terminals : one socket per phone ; it follows one session at a time */
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 })
  server.on('upgrade', (req, socket, head) => {
    if (!privateIp(socket.localAddress) || !privateIp(socket.remoteAddress)) { socket.destroy(); return }
    let url
    try { url = new URL(req.url ?? '/', 'http://x') } catch { socket.destroy(); return }
    if (url.pathname !== '/ws' || !ok(url.searchParams.get('t'))) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws))
  })
  wss.on('connection', (ws) => {
    // watching : the phone shows the terminal itself (it gave its size) ; in the conversation view it reads /api/chat or
    // /api/screen and needs none of the terminal's output : nothing is sent, which spares its data plan
    let current = null, watching = false, sized = false
    const send = (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)) }
    const offData = adapter.onData((id, data) => { if (id === current && watching) send({ t: 'data', id, data }) })
    const offExit = adapter.onExit((id) => { send({ t: 'exit', id }); if (id === current) current = null })
    const offList = adapter.onSessions(() => send({ t: 'sessions', list: adapter.sessions() }))
    // the computer takes its own size back only if this phone had changed it
    const leave = () => { if (current && sized) { try { adapter.release(current) } catch { /* gone */ } } current = null; watching = false; sized = false }
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(String(raw)) } catch { return }
      if (m.t === 'attach' && typeof m.id === 'string') {
        if (current && current !== m.id) leave()
        current = m.id
        watching = m.cols > 1 && m.rows > 1
        if (watching) { adapter.resize(m.id, m.cols | 0, m.rows | 0); sized = true; send({ t: 'snapshot', id: m.id, data: adapter.snapshot(m.id) ?? '' }) }
      } else if (m.t === 'input' && m.id === current && typeof m.data === 'string') adapter.write(m.id, m.data)
      else if (m.t === 'resize' && m.id === current && m.cols > 1 && m.rows > 1) { adapter.resize(m.id, m.cols | 0, m.rows | 0); sized = true }
      else if (m.t === 'detach') leave()
    })
    // a socket that stops answering is closed (a phone that went to sleep)
    let alive = true
    ws.on('pong', () => { alive = true })
    const beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; try { ws.ping() } catch { /* closed */ } }, 30000)
    ws.on('close', () => { clearInterval(beat); leave(); offData(); offExit(); offList() })
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => resolve({
      port,
      urls: addresses(port),
      clients: () => wss.clients.size,
      stop: () => new Promise((done) => { clearInterval(pulse); offAll(); for (const c of wss.clients) c.terminate(); server.close(() => done()) })
    }))
  })
}
