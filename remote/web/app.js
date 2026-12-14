/* Mira on a phone, made like a chat app : the sidebar slides in from the left (each project with its agents, as in
   Mira), the agent you open fills the screen as a conversation (what you asked, what it answered, its steps folded),
   and one tap shows its real terminal instead. Agents that write no conversation a phone can read open as a terminal.
   Paired once with the QR code : the token comes in the address (#t=…), is kept on the phone, and goes with every call. */
(() => {
  const $ = (id) => document.getElementById(id)
  const toast = (text) => { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true }, 3200) }
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

  /* pairing : the QR code's address holds the token ; it is kept on the phone. An app added to an iPhone's home screen does
     not share the browser's storage : in the browser the token stays in the address, and the manifest is asked with it
     (core.mjs), so whichever address the phone gives the app, it starts paired. Inside the app it is taken out of the address */
  const alone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
  const tokenIn = (text) => { try { return new URLSearchParams(new URL(String(text).trim(), location.href).hash.slice(1)).get('t') || '' } catch { return '' } }
  const fromLink = tokenIn(location.href)
  if (fromLink) { localStorage.setItem('mira-token', fromLink); if (alone) history.replaceState(null, '', location.pathname) }
  const token = localStorage.getItem('mira-token')
  if (token) document.querySelector('link[rel=manifest]').href = `/manifest.webmanifest?t=${encodeURIComponent(token)}`
  const unpaired = () => { $('app').hidden = true; $('drawer').hidden = true; $('pair').hidden = false; pairing() }
  if (!token) { unpaired(); return }
  $('app').hidden = false

  /* paired from inside the app : a link pasted (or typed), or the QR code read by the camera where the phone can read one
     (BarcodeDetector : Android ; an iPhone's browser has none, so there the link is copied from the Camera app) */
  function pairing() {
    const use = async (text) => {
      const t = tokenIn(text)
      if (!t) return toast('That is not a pairing link from Mira')
      try {
        const r = await fetch('/api/state', { headers: { authorization: `Bearer ${t}` } })
        if (!r.ok) return toast(r.status === 401 ? 'This link is out of date: show the QR code in Mira again' : `Mira answered ${r.status}`)
      } catch { return toast('Mira cannot be reached from this phone') }
      localStorage.setItem('mira-token', t); location.replace('/')
    }
    $('pair-paste').onclick = async () => {
      try { const text = await navigator.clipboard.readText(); if (tokenIn(text)) return use(text) } catch { /* no clipboard : the field */ }
      $('pair-form').hidden = false; $('pair-input').focus()
    }
    $('pair-form').onsubmit = (e) => { e.preventDefault(); use($('pair-input').value) }
    const can = 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia
    $('pair-scan').hidden = !can
    if (can) $('pair-tip').hidden = true
    let stream = null
    const stop = () => { stream?.getTracks().forEach((x) => x.stop()); stream = null; $('pair-cam').hidden = true }
    $('pair-stop').onclick = stop
    $('pair-scan').onclick = async () => {
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] })
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        const v = $('pair-video'); v.srcObject = stream; await v.play(); $('pair-cam').hidden = false
        const look = async () => {
          if (!stream) return
          try { const found = (await detector.detect(v)).find((c) => tokenIn(c.rawValue)); if (found) { stop(); return use(found.rawValue) } } catch { /* the next frame */ }
          setTimeout(look, 250)
        }
        look()
      } catch { stop(); toast('The camera could not be opened: paste the link instead') }
    }
  }

  /* Where the agents are : this computer (home, the address this app came from), or a server its agents went to when you
     switched to your phone (elsewhere : the servers the computer named, with their own address and token). The app shows
     one at a time ; it goes to the server when the computer cannot be reached and its agents are there, and back home when
     the computer answers again with its agents back */
  const home = { base: '', token, name: '' }
  let host = home
  let elsewhere = (() => { try { return JSON.parse(localStorage.getItem('mira-elsewhere') || '[]').filter((e) => e && /^https?:\/\//.test(e.url) && typeof e.token === 'string') } catch { return [] } })()
  const keepElsewhere = (l) => { elsewhere = (l || []).filter((e) => e && /^https?:\/\/[A-Za-z0-9.:-]+$/.test(e.url) && typeof e.token === 'string'); localStorage.setItem('mira-elsewhere', JSON.stringify(elsewhere)) }
  const call = (h, path, body, ms) => fetch(h.base + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${h.token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: ms ? AbortSignal.timeout(ms) : undefined })
  const api = async (path, body) => {
    const h = host
    const r = await call(h, path, body)
    if (r.status === 401) {
      if (h === home) { localStorage.removeItem('mira-token'); unpaired(); throw new Error('unpaired') }
      // a server whose pairing changed : forgotten, back to the computer
      keepElsewhere(elsewhere.filter((e) => e.url !== h.base)); goTo(home); throw new Error('That server no longer knows this phone')
    }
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
  // a session's project : the one Mira names (an agent in its own copy works out of the project's folder), else by its folder
  const projectFor = (s) => (s.project && state.projects.find((p) => p.path === s.project)) || projectOf(s.cwd)
  // each project's own icon (its favicon or logo), asked once ; the views draw again when it comes
  const icons = {}
  const pic = (path, cls = '') => {
    if (!path) return ''
    if (!(path in icons)) {
      icons[path] = ''
      api(`/api/icon?path=${encodeURIComponent(path)}`).then((r) => { if (/^data:image\/(png|svg\+xml|x-icon|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(r.icon || '')) { icons[path] = r.icon; drawSide(); drawHead(); if (!session()) drawMain() } }).catch(() => {})
    }
    return icons[path] ? `<img class="${cls}" src="${icons[path]}" alt="">` : ''
  }
  const projectOf = (cwd) => state.projects.filter((p) => cwd === p.path || cwd.startsWith(p.path + '/')).sort((a, b) => b.path.length - a.path.length)[0]
  const viewOf = (s) => (s && s.chat ? views[s.id] || 'chat' : 'term')
  const busy = (id) => working.has(id)

  /* ---------- the sidebar : as in Mira's, each project with its agents joined to it by thin rounded lines ---------- */
  const ICON = { folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/></svg>', tri: '<svg viewBox="0 0 8 8" class="tri"><path d="M1 2.2h6L4 6.2z"/></svg>', plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>' }
  const shut = new Set(JSON.parse(localStorage.getItem('mira-shut') || '[]'))   // projects folded
  let fold = localStorage.getItem('mira-fold') === '1'                          // the whole list folded
  const ic = (id) => `<span class="ic a-${esc(id)}">${logo(id)}</span>`
  function drawSide() {
    drawHosts()
    $('host').textContent = state.name
    $('live').className = `live ${online ? 'on' : ''}`
    $('status').textContent = online ? 'Connected' : 'Reconnecting…'
    $('side-new-ic').innerHTML = logo((state.agents.find((a) => a.id !== 'shell') || {}).id || 'claude')
    $('side-new-ic').className = `ic a-${(state.agents.find((a) => a.id !== 'shell') || {}).id || 'claude'}`
    $('side-fold').classList.toggle('shut', fold)
    const groups = new Map(state.projects.map((p) => [p.path, { name: p.name, path: p.path, folder: p.folder, folderAt: p.folderAt, sessions: [] }]))
    for (const s of state.sessions) {
      const p = projectFor(s); const key = p ? p.path : s.cwd
      if (!groups.has(key)) groups.set(key, { name: base(s.cwd), path: s.cwd, sessions: [] })
      groups.get(key).sessions.push(s)
    }
    // the sidebar's folders first, in their order, then the projects in none ; those with agents first in each
    const all = [...groups.values()].sort((a, b) => (a.folder ? a.folderAt : 1e9) - (b.folder ? b.folderAt : 1e9) || (b.sessions.length ? 1 : 0) - (a.sessions.length ? 1 : 0))
    const cur = session(), here = cur && (projectFor(cur)?.path ?? cur.cwd)
    $('projects').hidden = fold
    $('projects').innerHTML = all.length ? all.map((g, i) => {
      const closed = shut.has(g.path)
      const head = g.folder && g.folder !== all[i - 1]?.folder ? `<div class="fold-name"><span class="ic">${ICON.folder}</span><span class="nm">${esc(g.folder)}</span></div>` : ''
      return `${head}
      <div class="sp ${g.folder ? 'filed' : ''}">
        <div class="prow ${g.path === here ? 'here' : ''}">
          <button class="pname" data-fold="${esc(g.path)}"><span class="ic">${pic(g.path) || ICON.folder}</span><span class="nm">${esc(g.name)}</span>${g.sessions.length ? `<span class="caret2 ${closed ? 'shut' : ''}">${ICON.tri}</span>` : ''}</button>
          <button class="add" data-new="${esc(g.path)}" data-name="${esc(g.name)}" aria-label="New in ${esc(g.name)}">${ICON.plus}</button>
        </div>
        ${closed || !g.sessions.length ? '' : `<div class="tree">${g.sessions.map((s, i) => `
          <div class="tw ${i === g.sessions.length - 1 ? 'last' : ''}"><i class="vl"></i><i class="el"></i>
            <button class="trow ${s.id === current ? 'on' : ''} ${busy(s.id) ? 'work' : ''}" data-id="${esc(s.id)}">${ic(s.agent)}<span class="nm">${esc(AGENT[s.agent] || 'Terminal')}</span>${useOf(s.id)}</button>
          </div>`).join('')}</div>`}
      </div>`
    }).join('') : '<div class="empty">No projects yet</div>'
  }
  /* ---------- what the machine uses : its processors, memory and disk, then Mira and each terminal (while the sidebar is open) ---------- */
  let usage = null, useTimer = null
  const size = (b) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GB` : `${Math.round(b / 2 ** 20)} MB`)
  const useOf = (id) => { const u = usage?.terminals?.[id]; return u ? `<span class="tuse">${size(u.mem)}${u.cpu ? ` · ${u.cpu} %` : ''}</span>` : '' }
  const bar = (label, pct, note) => `<div class="ubar"><div class="ul"><span>${label}</span><span>${esc(note)}</span></div><div class="track"><i class="${pct > 95 ? 'bad' : pct > 85 ? 'warn' : ''}" style="width:${Math.max(0, Math.min(100, pct))}%"></i></div></div>`
  function drawUse() {
    const u = usage; $('use').hidden = !u
    if (!u) return
    const pct = (x) => (x.total ? Math.round((100 * x.used) / x.total) : 0)
    $('use').innerHTML = `<div class="use-t">Usage on ${esc(state.name)}</div>
      ${bar('Processors', u.cpu, `${u.cpu} %`)}
      ${bar('Memory', pct(u.memory), `${size(u.memory.used)} of ${size(u.memory.total)}`)}
      ${u.disk.total ? bar('Disk', pct(u.disk), `${size(u.disk.used)} of ${size(u.disk.total)}`) : ''}
      ${u.mira ? `<div class="urow"><span>Mira</span><span>${size(u.mira.mem)} · ${u.mira.cpu} %</span></div>` : ''}
      ${Object.keys(u.terminals).length ? `<div class="urow"><span>Terminals</span><span>${size(Object.values(u.terminals).reduce((a, t) => a + t.mem, 0))} · ${Object.values(u.terminals).reduce((a, t) => a + t.cpu, 0)} %</span></div>` : ''}`
  }
  async function readUse(first) {
    clearTimeout(useTimer)
    if (!state.usage || drawer.hidden || document.hidden) return
    try { usage = await api('/api/usage'); drawUse(); drawSide() } catch { /* offline : next time */ }
    // the processors are measured between two readings : the second comes soon
    useTimer = setTimeout(() => readUse(false), first ? 1000 : 3000)
  }
  const drawer = $('drawer')
  function openSide() { drawSide(); drawer.hidden = false; requestAnimationFrame(() => drawer.classList.add('open')); readUse(true) }
  function closeSide() { drawer.classList.remove('open'); setTimeout(() => { if (!drawer.classList.contains('open')) drawer.hidden = true }, 220) }
  $('menu').onclick = openSide
  $('shade').onclick = closeSide
  $('projects').onclick = (e) => {
    const a = e.target.closest('[data-id]'); if (a) { closeSide(); return openSession(a.dataset.id) }
    const f = e.target.closest('[data-fold]'); if (f) { const k = f.dataset.fold; shut.has(k) ? shut.delete(k) : shut.add(k); localStorage.setItem('mira-shut', JSON.stringify([...shut])); return drawSide() }
    const n = e.target.closest('[data-new]'); if (n) pickAgent(n.dataset.new, n.dataset.name)
  }
  $('side-new').onclick = () => { const s = session(); const p = s && projectFor(s); p ? pickAgent(p.path, p.name) : pickProject() }
  // a terminal in the project open now, or in the one chosen
  const startIn = async (path, agent) => { try { const { id } = await api('/api/sessions', { project: path, agent }); closeSheet(); closeSide(); await load(); if (id) openSession(id) } catch (err) { closeSheet(); toast(err.message) } }
  $('side-term').onclick = () => { const s = session(); const p = s && projectFor(s); p ? startIn(p.path, 'shell') : pickProject((path) => startIn(path, 'shell'), 'New terminal') }
  $('side-fold').onclick = () => { fold = !fold; localStorage.setItem('mira-fold', fold ? '1' : '0'); drawSide() }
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
  function pickProject(then, title = 'New agent') {
    sheet(title, 'Choose a project', `<div class="choices">${state.projects.map((p) => `<button class="choice" data-path="${esc(p.path)}" data-name="${esc(p.name)}"><span class="grow">${esc(p.name)}</span><svg viewBox="0 0 24 24" class="chev"><path d="M9 6l6 6-6 6"/></svg></button>`).join('')}</div>`,
      (e) => { const b = e.target.closest('[data-path]'); if (b) (then ? then(b.dataset.path) : pickAgent(b.dataset.path, b.dataset.name)) })
  }
  function pickAgent(path, name) {
    closeSide()
    const agents = state.agents.filter((a) => a.id !== 'shell')
    sheet(name, `New on ${state.name}`,
      `<div class="choices">${agents.map((a) => `<button class="choice" data-agent="${esc(a.id)}"><span class="logo a-${esc(a.id)}">${logo(a.id)}</span><span class="grow">${esc(a.label)}</span></button>`).join('')}
        <button class="choice" data-agent="shell"><span class="logo a-shell">${logo('shell')}</span><span class="grow">Terminal</span></button></div>
        ${state.tasks ? `<div class="choices gap"><button class="choice" data-tasks="1"><span class="logo"><svg viewBox="0 0 24 24" class="line"><path d="M5 12l4 4 10-10"/></svg></span><span class="grow">Tasks of ${esc(name)}</span></button></div>` : ''}`,
      async (e) => {
        if (e.target.closest('[data-tasks]')) return tasks(path)
        const b = e.target.closest('[data-agent]'); if (!b) return
        b.classList.add('wait'); b.querySelector('.grow').textContent = 'Starting…'
        try { const { id } = await api('/api/sessions', { project: path, agent: b.dataset.agent }); closeSheet(); await load(); if (id) openSession(id) }
        catch (err) { closeSheet(); toast(err.message) }
      })
  }
  $('new').onclick = () => { const s = session(); const p = s && projectFor(s); p ? pickAgent(p.path, p.name) : pickProject() }
  $('head').onclick = () => {
    const s = session(); if (!s) return
    const p = projectFor(s)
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
    const p = s && projectFor(s)
    $('title').innerHTML = s ? `${p ? pic(p.path, 'pic') : ''}${esc(p ? p.name : base(s.cwd))}` : esc(state.name)
    $('sub').innerHTML = s ? `<span class="dot ${busy(s.id) ? 'busy' : ''}"></span>${esc(AGENT[s.agent] || 'Terminal')} · ${busy(s.id) ? 'Working…' : 'Waiting for you'}` : ''
    $('view').hidden = !s || !s.chat
    $('view').innerHTML = viewOf(s) === 'chat'
      ? '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z"/></svg>'
    // as on the computer : Claude's box (and the others), ChatGPT's pill for Codex, Gemini's pill
    $('box').className = `box ${s && (s.agent === 'codex' || s.agent === 'gemini') ? 'round' : 'card'} ${s?.agent === 'claude' ? 'claude' : ''}`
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
      $('welcome-list').innerHTML = state.projects.slice(0, 8).map((p) => `<button class="card" data-path="${esc(p.path)}" data-name="${esc(p.name)}">${pic(p.path, 'pic')}<span class="grow">${esc(p.name)}</span><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>`).join('')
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
      if (host === home) { home.name = state.name; keepElsewhere(state.elsewhere) }
      look(state.theme)
      if (current && !session()) current = null
      drawSide(); drawMain()
    } catch (e) { if (e.message !== 'unpaired') { online = false; drawSide() } }
  }

  /* ---------- the look : the theme and tint chosen in Mira, else (a rented server) the phone's own light or dark ---------- */
  let lookKey
  function look(t) {
    const key = JSON.stringify(t || null)
    if (key === lookKey) return
    lookKey = key
    const root = document.documentElement
    for (const k of [...root.style]) if (k.startsWith('--mira-')) root.style.removeProperty(k)
    root.classList.toggle('themed', !!t)
    for (const [k, v] of Object.entries(t?.vars || {})) root.style.setProperty(`--mira-${k}`, v)
    root.style.colorScheme = t ? (t.light ? 'light' : 'dark') : ''
    paint()
  }
  // a plain colour from any CSS colour (a tint is a color-mix) : the browser's bar and the terminal need one
  const plain = (c) => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); const [r, g, b] = x.getImageData(0, 0, 1, 1).data; return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}` }
  function paint() {
    const body = getComputedStyle(document.body), bg = plain(body.backgroundColor), fg = plain(body.color)
    document.querySelector('meta[name=theme-color]').content = bg
    try { term.options.theme = { ...term.options.theme, background: bg, foreground: fg, cursor: fg } } catch { /* the terminal is not made yet : it is painted when it is */ }
  }
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', paint)

  /* ---------- the terminal ---------- */
  const css = getComputedStyle(document.documentElement)
  const term = new Terminal({ fontFamily: css.getPropertyValue('--mira-font-code').trim() || 'Menlo, monospace', fontSize: 12, lineHeight: 1.15, cursorBlink: false, scrollback: 5000, allowProposedApi: true, theme: { background: css.getPropertyValue('--mira-bg').trim() || '#000' } })
  const fit = new FitAddon.FitAddon(); term.loadAddon(fit)
  paint()
  let opened = false, ws = null, queue = [], downSince = null
  // typed while the connection is away : kept a few seconds only (an Enter or an Esc sent a minute late would land on another question)
  const send = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); else queue.push({ m, at: Date.now() }) }
  let wait = 1500
  // the terminal view sizes the agent's terminal to the phone ; the conversation view leaves it as it is on the computer
  function attach() {
    const s = session(); if (!s) return
    if (viewOf(s) === 'term') {
      if (!opened) { term.open($('screen')); opened = true }
      fit.fit(); send({ t: 'attach', id: s.id, cols: term.cols, rows: term.rows })
    } else send({ t: 'attach', id: s.id, cols: 0, rows: 0 })
  }
  function connect() {
    const h = host
    ws = new WebSocket(h.base ? `${h.base.replace(/^http/, 'ws')}/ws?t=${encodeURIComponent(h.token)}` : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?t=${encodeURIComponent(token)}`)
    const mine = ws
    // back : the list of sessions is read again (it may have changed while away)
    ws.onopen = () => { online = true; wait = 1500; if (h === home) downSince = null; load(); attach(); for (const q of queue.splice(0)) if (Date.now() - q.at < 5000) ws.send(JSON.stringify(q.m)) }
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data)
      if (m.t === 'snapshot' && m.id === current && opened) { term.reset(); term.write(m.data) }
      else if (m.t === 'data' && m.id === current && opened && viewOf(session()) === 'term') term.write(m.data)
      else if (m.t === 'exit') { if (m.id === current) { toast('The agent ended'); current = null; localStorage.removeItem('mira-current') } load() }
      else if (m.t === 'sessions') { state.sessions = m.list; if (current && !session()) current = null; drawSide(); drawMain() }
      else if (m.t === 'working') { const was = busy(current); working = new Set(m.ids); drawSide(); drawHead(); if (was !== busy(current)) { pollSoon(); drawThread() } }
    }
    // tried again a little later each time (up to 15 s), and no more once this phone is unpaired
    ws.onclose = () => {
      if (ws !== mine) return   // a socket left behind when the app went to another machine
      online = false; drawSide(); if (!localStorage.getItem('mira-token')) return
      // the computer is not answering (asleep, closed) and its agents went to a server : the app follows them there
      if (h === home && elsewhere.some((e) => e.away > 0)) { downSince ??= Date.now(); if (Date.now() - downSince > 5000) { const e = elsewhere.find((x) => x.away > 0); toast(`Your agents are on ${e.name}`); return goTo({ base: e.url, token: e.token, name: e.name }) } }
      setTimeout(connect, wait); wait = Math.min(15000, wait * 1.6)
    }
  }
  let resizing
  const refit = () => { const s = session(); if (!s || viewOf(s) !== 'term' || !opened) return; clearTimeout(resizing); resizing = setTimeout(() => { fit.fit(); send({ t: 'resize', id: s.id, cols: term.cols, rows: term.rows }) }, 120) }
  // the keyboard : on an iPhone it covers the page instead of making it shorter, so the app follows the visible part
  // (the box and its send button stay just above the keyboard)
  const fitView = () => {
    const v = window.visualViewport; if (!v) return
    const root = document.documentElement.style
    root.setProperty('--vvh', `${v.height}px`); root.setProperty('--vvy', `${v.offsetTop}px`)
  }
  addEventListener('resize', refit)
  visualViewport?.addEventListener('resize', () => { fitView(); refit(); keepBottom() })
  visualViewport?.addEventListener('scroll', fitView)
  fitView()
  term.onData((d) => { if (current) send({ t: 'input', id: current, data: d }) })

  function openSession(id) {
    if (current && current !== id) send({ t: 'detach' })
    current = id; localStorage.setItem('mira-current', id)
    const was = state.sessions.find((x) => x.id === id)
    chat = { v: '', messages: was?.screen ? MIRA_SCREEN.flat(kept('screen', id)) : [] }; pending = []; folded = new Set()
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
      if (s.screen) { await readScreen(s); return poll(false) }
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

  /* the agents that write no conversation a phone can read : it is read from their screen (screen.js), the same for all.
     What was read is kept on the phone, with what was sent from it. */
  const kept = (k, id) => { try { return JSON.parse(localStorage.getItem(`mira-${k}-${id}`) || '[]') } catch { return [] } }
  const keep = (k, id, v) => { try { localStorage.setItem(`mira-${k}-${id}`, JSON.stringify(v)) } catch { /* full : kept for now only */ } }
  let shadow = null
  async function readScreen(s) {
    const r = await api(`/api/screen?id=${encodeURIComponent(s.id)}&v=${encodeURIComponent(chat.v)}`)
    if (s.id !== current || r.same) return
    if (!shadow) shadow = new Terminal({ cols: r.cols, rows: r.rows, scrollback: 4000, allowProposedApi: true })
    shadow.reset(); shadow.resize(Math.max(20, r.cols), Math.max(5, r.rows))
    await new Promise((done) => shadow.write(r.data, done))
    if (s.id !== current) return
    const seen = MIRA_SCREEN.read(shadow, kept('sent', s.id))
    const turns = MIRA_SCREEN.merge(kept('screen', s.id), seen)
    keep('screen', s.id, turns)
    chat = { v: r.v, messages: MIRA_SCREEN.flat(turns), menu: seen.menu }
    const said = new Set(chat.messages.filter((m) => m.r === 'user').map((m) => m.t.trim().toLowerCase()))
    pending = pending.filter((p) => !said.has(p.trim().replace(/\s+/g, ' ').toLowerCase()))
    drawThread()
  }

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
    if (chat.menu && !busy(s.id) && !pending.length) html.push(`<div class="ask"><div>${esc(AGENT[s.agent])} asks you to choose.</div><div class="ask-col">${chat.menu.map((o) => `<button data-pick="${esc(o.n)}">${esc(o.n)}. ${esc(o.t)}</button>`).join('')}</div><div class="ask-row"><button data-do="term">See the terminal</button></div></div>`)
    else if (busy(s.id)) html.push('<div class="typing"><i></i><i></i><i></i></div>')
    // it stopped after a step, without a word : it may be waiting for an answer in its terminal (a permission, a choice)
    else if (!s.screen && msgs.length && msgs[msgs.length - 1].r === 'step' && !pending.length) html.push(`<div class="ask"><div>${esc(AGENT[s.agent])} may be waiting for your answer.</div><div class="ask-row"><button data-key="enter">Yes</button><button data-key="esc">No</button><button data-do="term">See the terminal</button></div></div>`)
    if (!msgs.length && !pending.length && !busy(s.id)) html.push(`<div class="hello">${logo(s.agent)}<div>Write to ${esc(AGENT[s.agent])} below.</div></div>`)
    $('thread').innerHTML = html.join('')
    if (stick) keepBottom()
  }
  $('thread').onclick = (e) => {
    const f = e.target.closest('[data-fold]')
    if (f) { const k = `o${f.dataset.fold}`; folded.has(k) ? folded.delete(k) : folded.add(k); drawThread(); return }
    const o = e.target.closest('[data-pick]'); if (o) { send({ t: 'input', id: current, data: o.dataset.pick }); chat.menu = null; drawThread(); pollSoon(); return }
    const k = e.target.closest('[data-key]'); if (k) { send({ t: 'input', id: current, data: k.dataset.key === 'enter' ? '\r' : '\x1b' }); pollSoon(); return }
    if (e.target.closest('[data-do="term"]')) toggleView()
  }

  /* ---------- the box ---------- */
  const KEYS = { esc: '\x1b', stab: '\x1b[Z', up: '\x1b[A', down: '\x1b[B', ctrlc: '\x03', enter: '\r' }
  $('keys-toggle').onclick = () => { $('keys').hidden = !$('keys').hidden; $('keys-toggle').classList.toggle('on', !$('keys').hidden); refit() }
  $('keys').onclick = (e) => { const b = e.target.closest('[data-k]'); if (b && current) { send({ t: 'input', id: current, data: KEYS[b.dataset.k] }); pollSoon() } }
  const msg = $('msg')
  let one = 0   // the box's height with one line : a pill grows into a rounded box past it
  const grow = () => { msg.style.height = 'auto'; msg.style.height = `${Math.min(msg.scrollHeight, innerHeight * 0.35)}px`; $('send').classList.toggle('ready', !!msg.value.trim()); one = one || msg.scrollHeight; $('box').classList.toggle('tall', msg.scrollHeight > one * 1.4) }
  msg.addEventListener('input', grow)
  $('box').onsubmit = (e) => {
    e.preventDefault()
    const text = msg.value.trim(); if (!current) return
    // pasted as one block (bracketed paste), so an agent takes several lines as one message, then sent
    if (text) send({ t: 'input', id: current, data: text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text })
    setTimeout(() => send({ t: 'input', id: current, data: '\r' }), text ? 60 : 0)
    if (text) keep('sent', current, [...kept('sent', current), text].slice(-40))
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

  /* ---------- this computer, or a server its agents went to ---------- */
  function goTo(h) {
    if (h.base === host.base) return
    host = h
    const old = ws; ws = null; try { old?.close() } catch { /* closed */ }
    current = null; state = { name: h.name || state.name, projects: [], sessions: [], agents: [], tasks: false, working: [] }; working = new Set()
    drawSide(); drawMain(); load(); connect()
  }
  // away on a server : the computer is asked now and then ; once it answers with its agents back, the app goes home
  setInterval(async () => {
    if (host === home || document.hidden) return
    try {
      const r = await call(home, '/api/state', null, 4000); if (!r.ok) return
      const s = await r.json(); home.name = s.name; keepElsewhere(s.elsewhere); drawHosts()
      if (!elsewhere.some((e) => e.url === host.base && e.away > 0)) { toast(`Back on ${s.name}`); goTo(home) }
    } catch { /* still asleep */ }
  }, 15000)
  function drawHosts() {
    $('side-leave').hidden = host !== home || !state.leave || elsewhere.some((e) => e.away > 0)
    const list = elsewhere.filter((e) => e.away > 0 || e.url === host.base)
    $('hosts').hidden = !list.length
    $('hosts').innerHTML = [{ base: '', name: home.name || 'This computer', away: 0 }, ...list.map((e) => ({ base: e.url, name: e.name, away: e.away }))].map((x) =>
      `<button class="srow ${x.base === host.base ? 'on' : ''}" data-host="${esc(x.base)}"><span class="ic">${x.base ? '<svg viewBox="0 0 24 24"><path d="M17.5 19a4.5 4.5 0 100-9h-1.8A7 7 0 104 16.3"/></svg>' : '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/></svg>'}</span><span class="nm">${esc(x.name)}</span>${x.away ? `<span class="meta">${x.away} agent${x.away === 1 ? '' : 's'}</span>` : ''}</button>`).join('')
  }
  $('hosts').onclick = (e) => {
    const b = e.target.closest('[data-host]'); if (!b) return
    const x = elsewhere.find((y) => y.url === b.dataset.host)
    closeSide(); goTo(x ? { base: x.url, token: x.token, name: x.name } : home)
  }
  // the phone says it takes over : the computer moves its agents to its server, and the app goes there once they all are
  $('side-leave').onclick = async () => {
    closeSide()
    try { const r = await api('/api/leave', {}); if (!r.ok) return toast(r.error || 'Mira could not switch') } catch (e) { return toast(e.message) }
    toast('Moving your agents to the server…')
    let seen = '', same = 0
    for (let i = 0; i < 60 && host === home; i++) {
      await new Promise((r) => setTimeout(r, 3000))
      try {
        const s = await api('/api/state'); keepElsewhere(s.elsewhere)
        const key = JSON.stringify(elsewhere.map((e) => [e.url, e.away]))
        same = key === seen ? same + 1 : 0; seen = key
        // the agents there, and no more arriving for a few seconds : the app follows them
        const e = elsewhere.find((x) => x.away > 0)
        if (e && same >= 2) { toast(`Your agents are on ${e.name}: you can close your computer`); return goTo({ base: e.url, token: e.token, name: e.name }) }
      } catch { /* the computer went to sleep : the socket's end takes the app there */ }
    }
  }

  drawMain()
  load().then(() => { if (current && session()) openSession(current) })
  connect()
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { load(); attach(); poll(true) } })
})()
