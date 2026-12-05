/* Mira on a phone : the sessions of the computer (or server) that served this page, each terminal live, a box to write.
   Paired once with the QR code : the token comes in the address (#t=…), is kept on the phone, and goes with every call. */
(() => {
  const $ = (id) => document.getElementById(id)
  const show = (id) => { for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id }
  const toast = (text) => { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true }, 3200) }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

  // pairing : the QR code's address holds the token ; it is kept, then taken out of the address
  const fromLink = new URLSearchParams(location.hash.slice(1)).get('t')
  if (fromLink) { localStorage.setItem('mira-token', fromLink); history.replaceState(null, '', location.pathname) }
  const token = localStorage.getItem('mira-token')
  if (!token) { show('pair'); return }

  const api = async (path, body) => {
    const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    if (r.status === 401) { localStorage.removeItem('mira-token'); show('pair'); throw new Error('unpaired') }
    const j = await r.json(); if (!r.ok) throw new Error(j.error || r.statusText); return j
  }
  const AGENT = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', cursor: 'Cursor', copilot: 'Copilot', grok: 'Grok', shell: 'Terminal' }
  const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || p
  let state = { name: 'Mira', projects: [], sessions: [], agents: [], tasks: false }

  /* ---------- home : sessions and projects ---------- */
  function drawHome() {
    $('host').textContent = state.name
    const s = $('sessions'); s.dataset.empty = 'No session open. Start an agent below.'
    s.innerHTML = state.sessions.map((x) => `<button class="row" data-id="${esc(x.id)}"><span class="dot on"></span><span class="grow"><div class="name">${esc(x.title || AGENT[x.agent] || 'Terminal')}</div><div class="meta">${esc(base(x.cwd))}</div></span><span class="chev">›</span></button>`).join('')
    const p = $('projects'); p.dataset.empty = 'No project yet.'
    p.innerHTML = state.projects.map((x) => `<button class="row" data-path="${esc(x.path)}"><span class="grow"><div class="name">${esc(x.name)}</div><div class="meta">${esc(x.path)}</div></span><span class="badge">New</span></button>`).join('')
  }
  async function load() {
    try { state = await api('/api/state'); $('status').textContent = `${state.sessions.length} session${state.sessions.length === 1 ? '' : 's'} open`; drawHome() }
    catch (e) { if (e.message !== 'unpaired') $('status').textContent = 'Cannot reach your computer' }
  }
  $('refresh').onclick = load
  $('sessions').onclick = (e) => { const b = e.target.closest('[data-id]'); if (b) open(b.dataset.id) }
  $('projects').onclick = (e) => { const b = e.target.closest('[data-path]'); if (b) pick(b.dataset.path) }

  /* ---------- new session : which agent ---------- */
  function pick(path) {
    $('pick-sub').textContent = base(path)
    $('agentlist').innerHTML = state.agents.map((a) => `<button class="row" data-agent="${esc(a.id)}"><span class="grow"><div class="name">${esc(a.label)}</div></span><span class="chev">›</span></button>`).join('')
    $('agentlist').onclick = async (e) => {
      const b = e.target.closest('[data-agent]'); if (!b) return
      $('pick').hidden = true
      try { const { id } = await api('/api/sessions', { project: path, agent: b.dataset.agent }); await load(); if (id) open(id) } catch (err) { toast(err.message) }
    }
    $('pick').hidden = false
  }
  $('pick-close').onclick = () => { $('pick').hidden = true }

  /* ---------- the live terminal ---------- */
  const term = new Terminal({ fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mira-font-code') || 'Menlo, monospace', fontSize: 12, lineHeight: 1.15, cursorBlink: false, scrollback: 5000, allowProposedApi: true, theme: { background: getComputedStyle(document.documentElement).getPropertyValue('--mira-bg').trim() || '#000' }, disableStdin: false })
  const fit = new FitAddon.FitAddon(); term.loadAddon(fit)
  let opened = false, current = null, ws = null, queue = []
  const send = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); else queue.push(m) }
  function connect() {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?t=${encodeURIComponent(token)}`)
    ws.onopen = () => { $('status').textContent = 'Connected'; if (current) attach(current); for (const m of queue.splice(0)) ws.send(JSON.stringify(m)) }
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data)
      if (m.t === 'snapshot' && m.id === current) { term.reset(); term.write(m.data) }
      else if (m.t === 'data' && m.id === current) term.write(m.data)
      else if (m.t === 'exit') { if (m.id === current) { toast('The session ended'); back() } load() }
      else if (m.t === 'sessions') { state.sessions = m.list; drawHome() }
    }
    ws.onclose = () => { $('status').textContent = 'Reconnecting…'; setTimeout(connect, 1500) }
  }
  const size = () => { fit.fit(); return { cols: term.cols, rows: term.rows } }
  function attach(id) { const s = size(); send({ t: 'attach', id, cols: s.cols, rows: s.rows }) }
  function open(id) {
    const s = state.sessions.find((x) => x.id === id)
    current = id
    $('t-title').textContent = s ? s.title || AGENT[s.agent] || 'Terminal' : 'Terminal'
    $('t-sub').textContent = s ? base(s.cwd) : ''
    $('tasks-open').hidden = !state.tasks
    show('term')
    if (!opened) { term.open($('screen')); opened = true }
    requestAnimationFrame(() => attach(id))
  }
  function back() { send({ t: 'detach' }); current = null; show('home'); load() }
  $('back').onclick = back
  // typing straight in the terminal works too (an external keyboard, a menu that waits for a key)
  term.onData((d) => { if (current) send({ t: 'input', id: current, data: d }) })
  let resizing
  const refit = () => { if (!current) return; clearTimeout(resizing); resizing = setTimeout(() => { const s = size(); send({ t: 'resize', id: current, cols: s.cols, rows: s.rows }) }, 120) }
  addEventListener('resize', refit); visualViewport?.addEventListener('resize', refit)

  // the box : the message, then Enter ; the keys a phone keyboard has not
  const KEYS = { esc: '\x1b', stab: '\x1b[Z', tab: '\t', up: '\x1b[A', down: '\x1b[B', left: '\x1b[D', right: '\x1b[C', ctrlc: '\x03', enter: '\r' }
  $('keys').onclick = (e) => { const b = e.target.closest('[data-k]'); if (b && current) send({ t: 'input', id: current, data: KEYS[b.dataset.k] }) }
  const msg = $('msg')
  const grow = () => { msg.style.height = 'auto'; msg.style.height = `${msg.scrollHeight}px` }
  msg.addEventListener('input', grow)
  $('box').onsubmit = (e) => {
    e.preventDefault()
    const text = msg.value; if (!current) return
    // pasted as one block (bracketed paste), so an agent takes several lines as one message, then sent
    if (text) send({ t: 'input', id: current, data: text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text })
    setTimeout(() => send({ t: 'input', id: current, data: '\r' }), text ? 60 : 0)
    msg.value = ''; grow()
  }

  /* ---------- tasks of the session's project ---------- */
  const STATUS = ['todo', 'progress', 'review', 'done']
  const LABEL = { backlog: 'Backlog', todo: 'Todo', progress: 'In progress', review: 'In review', done: 'Done', canceled: 'Canceled' }
  async function tasks() {
    const s = state.sessions.find((x) => x.id === current); if (!s) return
    const project = state.projects.find((p) => s.cwd === p.path || s.cwd.startsWith(p.path + '/'))?.path || s.cwd
    $('tasks-sub').textContent = base(project)
    $('tasks').hidden = false
    const draw = async () => {
      const { tasks: list } = await api(`/api/tasks?project=${encodeURIComponent(project)}`)
      const el = $('tasklist'); el.dataset.empty = 'No open task.'
      el.innerHTML = list.filter((t) => t.status !== 'done' && t.status !== 'canceled').map((t) => `<div class="row"><span class="grow"><div class="name">${esc(t.title)}</div><div class="meta">${esc(t.id)} · ${esc(LABEL[t.status] || t.status)}</div></span><span class="select">${STATUS.filter((x) => x !== t.status).slice(0, 2).map((x) => `<button data-task="${esc(t.id)}" data-to="${x}">${LABEL[x]}</button>`).join('')}</span></div>`).join('')
      el.onclick = async (e) => { const b = e.target.closest('[data-task]'); if (!b) return; await api('/api/tasks/move', { project, id: b.dataset.task, status: b.dataset.to }); draw() }
    }
    try { await draw() } catch (e) { toast(e.message) }
  }
  $('tasks-open').onclick = tasks
  $('tasks-close').onclick = () => { $('tasks').hidden = true }

  show('home'); load(); connect()
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { load(); if (current) attach(current) } })
})()
