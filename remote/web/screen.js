/* A conversation read from an agent's screen, for the agents that write none a phone can read (Cursor, Copilot, Grok…).
   The phone draws the agent's output, at the size it was printed, in a terminal it never shows, then reads it :
   your messages (a line after the agent's prompt mark, or a text sent from the phone), the agent's words, one short line
   per step, and a menu waiting for a choice. Nothing here knows one agent : the same reading works for all of them.
   What was read is kept on the phone, so the conversation stays when the agent's screen scrolls or is redrawn. */
window.MIRA_SCREEN = (() => {
  const RULE = /^[\s─━═╌┄┈╭╮╰╯┌┐└┘├┤┬┴┼│┃▔▁_=~-]*$/
  // the agents' own bottom lines and hints : not part of what they say
  const FOOT = /shift\+tab|for shortcuts|\? for help|\? for shortcuts|auto mode|accept edits|plan mode|bypass permissions|\/effort|context left|esc to|ctrl\+[a-z]|for agents|f2 to view|tokens?\b.*(used|left)|update available|enter to (confirm|select|send)|↑\/↓|tab to|\/help|type your message|type a message|ask anything/i
  // a spinner or a timing line : "✻ Cooking… (4s)", "⠋ Thinking", "· Done in 3s"
  const SPIN = /^\s*[✻✢✶✽✳⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏◐◓◑◒⣾⣽⣻⢿⡿⣟⣯⣷]\s*\S*/
  const SAYS = /^\s*(⏺|●|•|✦|◆|◇|⬢|▸)\s+/
  const TOOL = /^\s*(⏺|●|•|✦|◆|◇|⬢|▸|✓|✔|→)?\s*(Read|Reading|Bash|Ran|Running|Run|Edit|Edited|Editing|Write|Wrote|Update|Updated|Search|Searched|Grep|Glob|Explored|List|Listed|Fetch|Web\w*|Task|Agent|Create|Created|Delete|Deleted|Shell|\$)\b/
  const ASK = /^\s*(❯|›|>|»)\s+(?!\d+[.)]\s)\S/
  const MENU = /^\s*(❯|›|>|»)?\s*(\d+)[.)]\s+(.+)$/
  const norm = (t) => String(t).replace(/^[\s❯›>»$#:]+/, '').replace(/\s+/g, ' ').trim().toLowerCase()

  // "Update(src/app/page.tsx)" reads "Update page.tsx"
  const step = (t) => t.replace(SAYS, '').replace(/^[✓✔→$]\s*/, '').replace(/^(\w+)\((.*)\)$/, (_, n, a) => `${n} ${a.split(/[\\/]/).pop()}`)

  /* the screen's lines, the wrapped ones joined, the box borders around them taken off */
  function lines(term) {
    const b = term.buffer.active, out = []
    for (let i = 0; i < b.length; i++) {
      const l = b.getLine(i); if (!l) continue
      const t = l.translateToString(true)
      if (l.isWrapped && out.length) out[out.length - 1] += t
      else out.push(t)
    }
    return out.map((l) => l.replace(/^[\s│┃║]+|[\s│┃║]+$/g, ''))
  }

  /* what the screen shows : turns of { q: your message or null, msgs: [{ r, t }] }, and a menu waiting for a choice */
  function read(term, sent) {
    let raw = lines(term)
    let end = raw.length; while (end > 0 && !raw[end - 1].trim()) end--
    raw = raw.slice(0, end)
    // under the conversation : the agent's input box and its hints (borders, shortcuts, an empty or half typed line)
    const chrome = (l) => { const t = l.trim(); return !t || RULE.test(t) || FOOT.test(t) }
    let last = raw.length - 1; while (last >= 0 && chrome(raw[last])) last--
    for (let i = last; i >= Math.max(0, last - 3); i--) {
      // the box's prompt line is the last thing written : nothing but box lines after it
      if (/^\s*(❯|›|>|»)(\s+(?!\d+[.)])|$)/.test(raw[i]) && raw.slice(i + 1, last + 1).every(chrome) && i >= last - 1) {
        // a box only : the line before it is a border or empty
        if (i === 0 || chrome(raw[i - 1])) { raw = raw.slice(0, i); last = i - 1; while (last >= 0 && chrome(raw[last])) last-- }
        break
      }
    }
    raw = raw.slice(0, last + 1)
    // a menu at the end : numbered choices, the last thing on screen
    let menu = null
    let m0 = raw.length
    while (m0 > 0 && (MENU.test(raw[m0 - 1]) || (!raw[m0 - 1].trim() && m0 < raw.length))) m0--
    const opts = raw.slice(m0).map((l) => l.match(MENU)).filter(Boolean).map((m) => ({ n: m[2], t: m[3].trim() }))
    if (opts.length >= 2 && Number(opts[0].n) === 1) menu = opts.slice(0, 6)
    const mine = new Set((sent || []).map(norm).filter(Boolean))
    const isMine = (l) => { const n = norm(l); if (!n) return false; for (const s of mine) if (n === s || (n.length > 12 && s.startsWith(n)) || (s.length > 12 && n.startsWith(s))) return true; return false }
    // a menu's choices : numbered lines in a row, one of them under the selection mark (❯ 2. Yes)
    const choice = new Set()
    for (let i = 0; i < raw.length; i++) {
      if (!MENU.test(raw[i])) continue
      let j = i; while (j + 1 < raw.length && MENU.test(raw[j + 1])) j++
      if (raw.slice(i, j + 1).some((l) => /^\s*(❯|›|>|»)\s*\d/.test(l))) for (let k = i; k <= j; k++) choice.add(k)
      i = j
    }
    if (menu && !choice.has(raw.length - 1)) menu = null
    const turns = []
    let cur = { q: null, msgs: [] }, para = []
    const flush = () => { const t = para.join('\n').replace(/\n{3,}/g, '\n\n').trim(); if (t) cur.msgs.push({ r: 'agent', t }); para = [] }
    for (let i = 0; i < raw.length; i++) {
      const l = raw[i]
      if (choice.has(i)) continue   // the choices of a menu, past or waiting (a numbered list in a reply stays)
      if (ASK.test(l) || isMine(l)) {
        flush(); if (cur.q !== null || cur.msgs.length) turns.push(cur)
        // a long message wraps on several lines : the lines that follow it, up to an empty one
        const q = [l.replace(/^\s*(❯|›|>|»)\s+/, '')]
        while (i + 1 < raw.length && raw[i + 1].trim() && !SAYS.test(raw[i + 1]) && !SPIN.test(raw[i + 1]) && !TOOL.test(raw[i + 1]) && q.join(' ').length < 2000 && isMine(q.join(' ') + ' ' + raw[i + 1])) q.push(raw[++i].trim())
        cur = { q: q.join(' ').trim(), msgs: [] }
        continue
      }
      const t = l.trim()
      if (!t) { para.push(''); continue }
      if (RULE.test(t) || FOOT.test(t) || SPIN.test(t) || /^⎿/.test(t)) continue
      if (TOOL.test(t) && t.length < 160) { flush(); cur.msgs.push({ r: 'step', t: step(t) }); continue }
      if (SAYS.test(t)) flush()
      para.push(t.replace(SAYS, ''))
    }
    flush(); if (cur.q !== null || cur.msgs.length) turns.push(cur)
    // a menu : its question is the agent's last words
    return { turns, menu }
  }

  /* what was read before, with what is read now : a turn found again is replaced by its fuller reading */
  function merge(kept, now) {
    const list = kept.slice()
    for (const t of now.turns) {
      if (t.q === null) {
        // a screen without any message of yours : the end of the last turn, scrolled (else it is the agent's banner)
        if (now.turns.some((x) => x.q !== null)) continue
        const last = list[list.length - 1]
        if (!last || !t.msgs.length) continue
        const at = last.msgs.findIndex((m) => m.t === t.msgs[0].t)
        last.msgs = at >= 0 ? last.msgs.slice(0, at).concat(t.msgs) : t.msgs.length >= last.msgs.length ? t.msgs : last.msgs
        continue
      }
      let found = -1
      for (let k = list.length - 1; k >= Math.max(0, list.length - 12); k--) if (norm(list[k].q) === norm(t.q)) { found = k; break }
      if (found < 0) list.push({ q: t.q, msgs: t.msgs })
      else if (t.msgs.length) list[found] = { q: t.q, msgs: t.msgs }
    }
    return list.slice(-80)
  }

  const flat = (turns) => turns.flatMap((t) => [{ r: 'user', t: t.q }, ...t.msgs])
  return { read, merge, flat }
})()
