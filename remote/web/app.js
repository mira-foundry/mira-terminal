/* Mira on a phone, made like a chat app : the sidebar slides in from the left (each project with its agents, as in
   Mira), the agent you open fills the screen as a conversation (what you asked, what it answered, its steps folded),
   and one tap shows its real terminal instead. Agents that write no conversation a phone can read open as a terminal.
   Paired once with the QR code : the token comes in the address (#t=…), is kept on the phone, and goes with every call. */
(() => {
  const $ = (id) => document.getElementById(id)
  const toast = (text) => { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true }, 3200) }
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

  // pairing : the QR code's address holds the token ; it is kept, then taken out of the address
  const fromLink = new URLSearchParams(location.hash.slice(1)).get('t')
  if (fromLink) { localStorage.setItem('mira-token', fromLink); history.replaceState(null, '', location.pathname) }
  const token = localStorage.getItem('mira-token')
  const unpaired = () => { $('app').hidden = true; $('drawer').hidden = true; $('pair').hidden = false }
  if (!token) { unpaired(); return }
  $('app').hidden = false

  const api = async (path, body) => {
    const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    if (r.status === 401) { localStorage.removeItem('mira-token'); unpaired(); throw new Error('unpaired') }
    const j = await r.json(); if (!r.ok) throw new Error(j.error || r.statusText); return j
  }
  const AGENT = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', cursor: 'Cursor', copilot: 'Copilot', grok: 'Grok', antigravity: 'Antigravity', shell: 'Terminal' }
  const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || p
  const logo = (id) => window.MIRA_ICONS?.[id] || window.MIRA_ICONS?.shell || ''
  let state = { name: 'Mira', projects: [], sessions: [], agents: [], tasks: false, working: [] }
  let working = new Set()
  let online = false
  let current = localStorage.getItem('mira-current')
  const views = JSON.parse(localStorage.getItem('mira-views') || '{}')   // per session : 'chat' or 'term'
  const session = () => state.sessions.find((x) => x.id === current)
  const projectOf = (cwd) => state.projects.filter((p) => cwd === p.path || cwd.startsWith(p.path + '/')).sort((a, b) => b.path.length - a.path.length)[0]
  const viewOf = (s) => (s && s.chat ? views[s.id] || 'chat' : 'term')
  const busy = (id) => working.has(id)

  /* ---------- the sidebar ---------- */
  function drawSide() {
    $('host').textContent = state.name
    $('live').className = `live ${online ? 'on' : ''}`
    $('status').textContent = online ? 'Connected' : 'Reconnecting…'
    const groups = new Map(state.projects.map((p) => [p.path, { name: p.name, path: p.path, sessions: [] }]))
    for (const s of state.sessions) {
      const p = projectOf(s.cwd); const key = p ? p.path : s.cwd
      if (!groups.has(key)) groups.set(key, { name: base(s.cwd), path: s.cwd, sessions: [] })
      groups.get(key).sessions.push(s)
    }
    const all = [...groups.values()].sort((a, b) => (b.sessions.length ? 1 : 0) - (a.sessions.length ? 1 : 0))
    $('projects').innerHTML = all.map((g) => `
      <div class="sp">
        <div class="sp-head"><span class="grow">${esc(g.name)}</span><button class="add" data-new="${esc(g.path)}" data-name="${esc(g.name)}" aria-label="New in ${esc(g.name)}"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button></div>
        ${g.sessions.map((s) => `<button class="sa ${s.id === current ? 'on' : ''}" data-id="${esc(s.id)}"><span class="logo">${logo(s.agent)}</span><span class="grow">${esc(AGENT[s.agent] || 'Terminal')}</span><span class="dot ${busy(s.id) ? 'busy' : ''}"></span></button>`).join('')}
      </div>`).join('')
  }
  const drawer = $('drawer')
  function openSide() { drawSide(); drawer.hidden = false; requestAnimationFrame(() => drawer.classList.add('open')) }
  function closeSide() { drawer.classList.remove('open'); setTimeout(() => { if (!drawer.classList.contains('open')) drawer.hidden = true }, 220) }
  $('menu').onclick = openSide
  $('shade').onclick = closeSide
  $('projects').onclick = (e) => {
    const a = e.target.closest('[data-id]'); if (a) { closeSide(); return openSession(a.dataset.id) }
    const n = e.target.closest('[data-new]'); if (n) pickAgent(n.dataset.new, n.dataset.name)
  }
  $('side-new').onclick = () => { const s = session(); const p = s && projectOf(s.cwd); p ? pickAgent(p.path, p.name) : pickProject() }
  // a swipe from the left edge opens it, a swipe to the left closes it
  let sx = null, sy = 0
  addEventListener('touchstart', (e) => { const t = e.touches[0]; sx = (drawer.hidden && t.clientX < 28) || !drawer.hidden ? t.clientX : null; sy = t.clientY }, { passive: true })
  addEventListener('touchend', (e) => {
    if (sx === null) return
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = Math.abs(t.clientY - sy); sx = null
    if (dy > 60) return
    if (drawer.hidden && dx > 60) openSide(); else if (!drawer.hidden && dx < -60) closeSide()
  }, { passive: true })

  /* ---------- the sheet : choices from the bottom ---------- */
  const sheet = (title, sub, html, onclick) => { $('sheet-title').textContent = title; $('sheet-sub').textContent = sub; $('sheet-body').innerHTML = html; $('sheet-body').onclick = onclick; $('sheet').hidden = false }
  const closeSheet = () => { $('sheet').hidden = true }
  $('sheet').onclick = (e) => { if (e.target.closest('[data-close]')) closeSheet() }
  function pickProject() {
    sheet('New agent', 'Choose a project', `<div class="choices">${state.projects.map((p) => `<button class="choice" data-path="${esc(p.path)}" data-name="${esc(p.name)}"><span class="grow">${esc(p.name)}</span><svg viewBox="0 0 24 24" class="chev"><path d="M9 6l6 6-6 6"/></svg></button>`).join('')}</div>`,
      (e) => { const b = e.target.closest('[data-path]'); if (b) pickAgent(b.dataset.path, b.dataset.name) })
  }
  function pickAgent(path, name) {
    closeSide()
    const agents = state.agents.filter((a) => a.id !== 'shell')
    sheet(name, `New on ${state.name}`,
      `<div class="choices">${agents.map((a) => `<button class="choice" data-agent="${esc(a.id)}"><span class="logo">${logo(a.id)}</span><span class="grow">${esc(a.label)}</span></button>`).join('')}
        <button class="choice" data-agent="shell"><span class="logo">${logo('shell')}</span><span class="grow">Terminal</span></button></div>
        ${state.tasks ? `<div class="choices gap"><button class="choice" data-tasks="1"><span class="logo"><svg viewBox="0 0 24 24" class="line"><path d="M5 12l4 4 10-10"/></svg></span><span class="grow">Tasks of ${esc(name)}</span></button></div>` : ''}`,
      async (e) => {
        if (e.target.closest('[data-tasks]')) return tasks(path)
        const b = e.target.closest('[data-agent]'); if (!b) return
        b.classList.add('wait'); b.querySelector('.grow').textContent = 'Starting…'
        try { const { id } = await api('/api/sessions', { project: path, agent: b.dataset.agent }); closeSheet(); await load(); if (id) openSession(id) }
        catch (err) { closeSheet(); toast(err.message) }
      })
  }
  $('new').onclick = () => { const s = session(); const p = s && projectOf(s.cwd); p ? pickAgent(p.path, p.name) : pickProject() }
  $('head').onclick = () => {
    const s = session(); if (!s) return
    const p = projectOf(s.cwd)
    sheet(p ? p.name : base(s.cwd), `${AGENT[s.agent] || 'Terminal'} on ${state.name}`,
      `<div class="choices">
        ${s.chat ? `<button class="choice" data-do="view"><span class="grow">${viewOf(s) === 'chat' ? 'Show the terminal' : 'Show the conversation'}</span></button>` : ''}
        ${p ? `<button class="choice" data-do="new"><span class="grow">New agent in ${esc(p.name)}</span></button>` : ''}
        ${state.tasks && p ? '<button class="choice" data-do="tasks"><span class="grow">Tasks</span></button>' : ''}
        <button class="choice danger" data-do="stop"><span class="grow">Stop what it is doing</span></button>
      </div>`,
      (e) => {
        const d = e.target.closest('[data-do]')?.dataset.do; if (!d) return
        if (d === 'view') { closeSheet(); toggleView() }
        else if (d === 'new') pickAgent(p.path, p.name)
        else if (d === 'tasks') tasks(p.path)
        else if (d === 'stop') { closeSheet(); send({ t: 'input', id: current, data: '\x1b' }); toast('Asked it to stop') }
      })
  }

  /* ---------- the main screen ---------- */
  function drawHead() {
    const s = session()
    const p = s && projectOf(s.cwd)
    $('title').textContent = s ? (p ? p.name : base(s.cwd)) : state.name
    $('sub').innerHTML = s ? `<span class="dot ${busy(s.id) ? 'busy' : ''}"></span>${esc(AGENT[s.agent] || 'Terminal')} · ${busy(s.id) ? 'Working…' : 'Waiting for you'}` : ''
    $('view').hidden = !s || !s.chat
    $('view').innerHTML = viewOf(s) === 'chat'
      ? '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z"/></svg>'
    $('view').setAttribute('aria-label', viewOf(s) === 'chat' ? 'Show the terminal' : 'Show the conversation')
    $('msg').placeholder = s ? `Message ${AGENT[s.agent] || 'the terminal'}` : 'Message'
  }
  function drawMain() {
    const s = session()
    drawHead()
    $('welcome').hidden = !!s
    $('foot').hidden = !s
    if (!s) {
      $('chat').hidden = true; $('screen').hidden = true
      $('welcome-sub').textContent = state.sessions.length ? `${state.sessions.length} agent${state.sessions.length === 1 ? '' : 's'} open on ${state.name}. Open one from the menu, or start one here.` : `Start an agent on ${state.name}, in one of your projects.`
      $('welcome-list').innerHTML = state.projects.slice(0, 8).map((p) => `<button class="card" data-path="${esc(p.path)}" data-name="${esc(p.name)}"><span class="grow">${esc(p.name)}</span><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>`).join('')
      return
    }
    const v = viewOf(s)
    $('chat').hidden = v !== 'chat'
    $('screen').hidden = v !== 'term'
  }
  $('welcome-list').onclick = (e) => { const b = e.target.closest('[data-path]'); if (b) pickAgent(b.dataset.path, b.dataset.name) }

  async function load() {
    try {
      state = await api('/api/state'); working = new Set(state.working || [])
      if (current && !session()) current = null
      drawSide(); drawMain()
    } catch (e) { if (e.message !== 'unpaired') { online = false; drawSide() } }
  }

  /* ---------- the terminal ---------- */
  const css = getComputedStyle(document.documentElement)
  const term = new Terminal({ fontFamily: css.getPropertyValue('--mira-font-code').trim() || 'Menlo, monospace', fontSize: 12, lineHeight: 1.15, cursorBlink: false, scrollback: 5000, allowProposedApi: true, theme: { background: css.getPropertyValue('--mira-bg').trim() || '#000' } })
  const fit = new FitAddon.FitAddon(); term.loadAddon(fit)
  let opened = false, ws = null, queue = []
  const send = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); else queue.push(m) }
  // the terminal view sizes the agent's terminal to the phone ; the conversation view leaves it as it is on the computer
  function attach() {
    const s = session(); if (!s) return
    if (viewOf(s) === 'term') {
      if (!opened) { term.open($('screen')); opened = true }
      fit.fit(); send({ t: 'attach', id: s.id, cols: term.cols, rows: term.rows })
    } else send({ t: 'attach', id: s.id, cols: 0, rows: 0 })
  }
  function connect() {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?t=${encodeURIComponent(token)}`)
    ws.onopen = () => { online = true; drawSide(); attach(); for (const m of queue.splice(0)) ws.send(JSON.stringify(m)) }
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data)
      if (m.t === 'snapshot' && m.id === current && opened) { term.reset(); term.write(m.data) }
      else if (m.t === 'data' && m.id === current && opened && viewOf(session()) === 'term') term.write(m.data)
      else if (m.t === 'exit') { if (m.id === current) { toast('The agent ended'); current = null; localStorage.removeItem('mira-current') } load() }
      else if (m.t === 'sessions') { state.sessions = m.list; if (current && !session()) current = null; drawSide(); drawMain() }
      else if (m.t === 'working') { const was = busy(current); working = new Set(m.ids); drawSide(); drawHead(); if (was !== busy(current)) { pollSoon(); drawThread() } }
    }
    ws.onclose = () => { online = false; drawSide(); setTimeout(connect, 1500) }
  }
  let resizing
  const refit = () => { const s = session(); if (!s || viewOf(s) !== 'term' || !opened) return; clearTimeout(resizing); resizing = setTimeout(() => { fit.fit(); send({ t: 'resize', id: s.id, cols: term.cols, rows: term.rows }) }, 120) }
  addEventListener('resize', refit); visualViewport?.addEventListener('resize', () => { refit(); keepBottom() })
  term.onData((d) => { if (current) send({ t: 'input', id: current, data: d }) })

  function openSession(id) {
    if (current && current !== id) send({ t: 'detach' })
    current = id; localStorage.setItem('mira-current', id)
    chat = { v: '', messages: [] }; pending = []; folded = new Set()
    drawSide(); drawMain(); drawThread()
    requestAnimationFrame(attach)
    poll(true)
  }
  function toggleView() {
    const s = session(); if (!s || !s.chat) return
    views[s.id] = viewOf(s) === 'chat' ? 'term' : 'chat'; localStorage.setItem('mira-views', JSON.stringify(views))
    drawMain(); requestAnimationFrame(attach); if (viewOf(s) === 'chat') { drawThread(); poll(true) }
  }
  $('view').onclick = toggleView

  /* ---------- the conversation ---------- */
  let chat = { v: '', messages: [] }, pending = [], folded = new Set(), timer = null
  async function poll(now) {
    clearTimeout(timer)
    const s = session()
    if (!s || viewOf(s) !== 'chat' || document.hidden) return
    if (!now) { timer = setTimeout(() => poll(true), busy(s.id) || pending.length ? 1200 : 4000); return }
    try {
      const r = await api(`/api/chat?id=${encodeURIComponent(s.id)}&v=${encodeURIComponent(chat.v)}`)
      if (s.id === current && r.supported && !r.same) {
        chat = { v: r.v, messages: r.messages }
        // what was sent and is now in the conversation is no longer pending
        const said = new Set(chat.messages.filter((m) => m.r === 'user').map((m) => m.t.trim()))
        pending = pending.filter((p) => !said.has(p.trim()))
        drawThread()
      }
    } catch { /* offline : next time */ }
    poll(false)
  }
  const pollSoon = () => { clearTimeout(timer); timer = setTimeout(() => poll(true), 300) }

  // a light Markdown : code blocks, inline code, bold, headings, lists, tables kept as written
  function md(text) {
    const parts = String(text).split(/```[^\n]*\n?/)
    return parts.map((part, i) => {
      if (i % 2) return `<pre><code>${esc(part.replace(/\n$/, ''))}</code></pre>`
      const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      const out = []; let list = null
      const flush = () => { if (list) { out.push(`<${list.k}>${list.items.map((x) => `<li>${inline(x)}</li>`).join('')}</${list.k}>`); list = null } }
      let table = []
      const flushTable = () => { if (table.length) { out.push(`<pre class="table">${esc(table.join('\n'))}</pre>`); table = [] } }
      for (const line of part.split('\n')) {
        const ul = line.match(/^\s*[-*•]\s+(.*)/), ol = line.match(/^\s*\d+[.)]\s+(.*)/), h = line.match(/^#{1,4}\s+(.*)/)
        if (/^\s*\|/.test(line)) { flush(); table.push(line); continue }
        flushTable()
        if (ul || ol) { const k = ul ? 'ul' : 'ol'; if (list && list.k !== k) flush(); list ??= { k, items: [] }; list.items.push((ul || ol)[1]); continue }
        flush()
        if (h) out.push(`<h4>${inline(h[1])}</h4>`)
        else if (line.trim()) out.push(`<p>${inline(line)}</p>`)
      }
      flush(); flushTable()
      return out.join('')
    }).join('')
  }
  const nearBottom = () => { const c = $('chat'); return c.scrollHeight - c.scrollTop - c.clientHeight < 120 }
  const keepBottom = () => { const c = $('chat'); if (!c.hidden) c.scrollTop = c.scrollHeight }
  function drawThread() {
    const s = session(); if (!s || viewOf(s) !== 'chat') return
    const stick = nearBottom()
    const html = []
    const msgs = chat.messages
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i]
      if (m.r === 'user') html.push(`<div class="me"><div class="bubble">${esc(m.t)}</div></div>`)
      else if (m.r === 'agent') html.push(`<div class="it">${md(m.t)}</div>`)
      else {
        // the steps in a row, folded : how many, and the last one
        let j = i; while (j + 1 < msgs.length && msgs[j + 1].r === 'step') j++
        const steps = msgs.slice(i, j + 1), open = folded.has(`o${i}`)
        html.push(`<button class="steps" data-fold="${i}"><svg viewBox="0 0 24 24" class="caret ${open ? 'open' : ''}"><path d="M9 6l6 6-6 6"/></svg><span class="grow">${open ? `${steps.length} step${steps.length === 1 ? '' : 's'}` : esc(steps[steps.length - 1].t)}</span>${!open && steps.length > 1 ? `<span class="n">${steps.length}</span>` : ''}</button>`)
        if (open) html.push(`<div class="steplist">${steps.map((x) => `<div>${esc(x.t)}</div>`).join('')}</div>`)
        i = j
      }
    }
    for (const p of pending) html.push(`<div class="me pending"><div class="bubble">${esc(p)}</div></div>`)
    if (busy(s.id)) html.push('<div class="typing"><i></i><i></i><i></i></div>')
    // it stopped after a step, without a word : it may be waiting for an answer in its terminal (a permission, a choice)
    else if (msgs.length && msgs[msgs.length - 1].r === 'step' && !pending.length) html.push(`<div class="ask"><div>${esc(AGENT[s.agent])} may be waiting for your answer.</div><div class="ask-row"><button data-key="enter">Yes</button><button data-key="esc">No</button><button data-do="term">See the terminal</button></div></div>`)
    if (!msgs.length && !pending.length && !busy(s.id)) html.push(`<div class="hello">${logo(s.agent)}<div>Write to ${esc(AGENT[s.agent])} below.</div></div>`)
    $('thread').innerHTML = html.join('')
    if (stick) keepBottom()
  }
  $('thread').onclick = (e) => {
    const f = e.target.closest('[data-fold]')
    if (f) { const k = `o${f.dataset.fold}`; folded.has(k) ? folded.delete(k) : folded.add(k); drawThread(); return }
    const k = e.target.closest('[data-key]'); if (k) { send({ t: 'input', id: current, data: k.dataset.key === 'enter' ? '\r' : '\x1b' }); pollSoon(); return }
    if (e.target.closest('[data-do="term"]')) toggleView()
  }

  /* ---------- the box ---------- */
  const KEYS = { esc: '\x1b', stab: '\x1b[Z', up: '\x1b[A', down: '\x1b[B', ctrlc: '\x03', enter: '\r' }
  $('keys-toggle').onclick = () => { $('keys').hidden = !$('keys').hidden; $('keys-toggle').classList.toggle('on', !$('keys').hidden); refit() }
  $('keys').onclick = (e) => { const b = e.target.closest('[data-k]'); if (b && current) { send({ t: 'input', id: current, data: KEYS[b.dataset.k] }); pollSoon() } }
  const msg = $('msg')
  const grow = () => { msg.style.height = 'auto'; msg.style.height = `${Math.min(msg.scrollHeight, innerHeight * 0.35)}px`; $('send').classList.toggle('ready', !!msg.value.trim()) }
  msg.addEventListener('input', grow)
  $('box').onsubmit = (e) => {
    e.preventDefault()
    const text = msg.value.trim(); if (!current) return
    // pasted as one block (bracketed paste), so an agent takes several lines as one message, then sent
    if (text) send({ t: 'input', id: current, data: text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text })
    setTimeout(() => send({ t: 'input', id: current, data: '\r' }), text ? 60 : 0)
    if (text && viewOf(session()) === 'chat') { pending.push(text); drawThread(); keepBottom(); pollSoon() }
    msg.value = ''; grow()
  }

  /* ---------- a project's tasks ---------- */
  const NEXT = { backlog: 'todo', todo: 'progress', progress: 'review', review: 'done' }
  const LABEL = { backlog: 'Backlog', todo: 'To do', progress: 'In progress', review: 'In review', done: 'Done', canceled: 'Canceled' }
  async function tasks(project) {
    const draw = async () => {
      const { tasks: list } = await api(`/api/tasks?project=${encodeURIComponent(project)}`)
      const open = list.filter((t) => t.status !== 'done' && t.status !== 'canceled')
      sheet('Tasks', base(project),
        open.length ? `<div class="choices">${open.map((t) => `<div class="task"><span class="grow"><span class="name">${esc(t.title)}</span><span class="meta">${esc(LABEL[t.status] || t.status)}</span></span>${NEXT[t.status] ? `<button class="pill" data-task="${esc(t.id)}" data-to="${NEXT[t.status]}">${LABEL[NEXT[t.status]]}</button>` : ''}</div>`).join('')}</div>` : '<div class="none">No open task.</div>',
        async (e) => { const b = e.target.closest('[data-task]'); if (!b) return; await api('/api/tasks/move', { project, id: b.dataset.task, status: b.dataset.to }); draw() })
    }
    try { await draw() } catch (e) { toast(e.message) }
  }

  drawMain()
  load().then(() => { if (current && session()) openSession(current) })
  connect()
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { load(); attach(); poll(true) } })
})()
