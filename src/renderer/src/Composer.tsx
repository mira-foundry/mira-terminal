/* The message box under an agent's terminal : only a front. The keyboard stays in the terminal, so every command,
   shortcut and menu of the agent works as in a plain terminal (/, @, !, history, Esc, Ctrl C, Shift Tab…).
   The box shows, live, what the agent has in its own input line (read from its screen), in the shape of the agent's app
   (Claude's box, ChatGPT's pill for Codex, Gemini's box) and in the colours of Mira's theme.
   Files, screenshots and dictation are typed into the agent's input like a paste. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronDown, LoaderCircle, Mic, Paperclip, Plus, ScanLine, Square, SquareTerminal } from 'lucide-react'
import { isMac } from './platform'
import { useSettings } from './settings'
import { keyLabel } from './voicekey'

export type Span = { text: string; dim: boolean; tone?: 'warn' | 'bad' | 'ok' | 'accent' }
export type InputView = { lines: Span[][]; caret: { line: number; col: number } | null; footer: Span[][] }
export type Status = { model?: string; effort?: string; mode?: string }

// a path as the agent reads it : inside the project as @relative/path, else the full path (quoted when it has spaces)
const IMG = /\.(png|jpe?g|gif|webp)$/i
export const refOf = (p: string, cwd?: string) => (cwd && p.startsWith(cwd + '/') && !IMG.test(p) ? '@' + p.slice(cwd.length + 1) : /\s/.test(p) ? `"${p}"` : p)

/* one line of the agent's input ; every piece says its row and where it starts, so a click can be turned into a cursor move */
function Line({ spans, caret, row }: { spans: Span[]; caret?: number; row: number }) {
  if (caret === undefined) {
    let at = 0
    return <div className="min-h-5" data-r={row}>{spans.map((s, j) => { const c = at; at += [...s.text].length; return <span key={j} data-c={c} className={s.dim ? 'text-text-3' : ''}>{s.text}</span> })}</div>
  }
  // the caret drawn where the agent has it
  const flat = spans.flatMap((s) => [...s.text].map((ch) => ({ ch, dim: s.dim })))
  // the spaces typed at the end are trimmed off the screen's line : put them back up to the caret, or a space would not show until the next letter
  while (flat.length < caret) flat.push({ ch: ' ', dim: false })
  const at = caret
  return (
    <div className="min-h-5" data-r={row}>
      {flat.slice(0, at).map((c, k) => <span key={k} data-c={k} className={c.dim ? 'text-text-3' : ''}>{c.ch}</span>)}
      <span className="relative inline-block w-0 align-top"><span className="mira-caret absolute top-[3px] -left-px h-[15px] w-px bg-text" /></span>
      {flat.slice(at).map((c, k) => <span key={k + at} data-c={k + at} className={c.dim ? 'text-text-3' : ''}>{c.ch}</span>)}
    </div>
  )
}
// the key a typed key stands for in a terminal, for the first key after a selection
const SEQ: Record<string, string> = { Enter: '\r', Backspace: '\x7f', Tab: '\t', Escape: '\x1b', ArrowLeft: '\x1b[D', ArrowRight: '\x1b[C', ArrowUp: '\x1b[A', ArrowDown: '\x1b[B', Delete: '\x1b[3~' }

/* the keys of any text field, in the agent's input (the terminal or the message box) : Shift+Enter or Option+Enter starts a
   new line (Ctrl+J, the line feed every agent reads as one, where Enter would send) ; on macOS ⌘← and ⌘→ go to the start
   and the end of the line, ⌘⌫ deletes to its start and ⌥⌫ the word before. Option set to act as Meta keeps its own keys */
export function editKey(e: KeyboardEvent, optionAsMeta: boolean): string | null {
  const alt = e.altKey && !optionAsMeta
  if (e.key === 'Enter' && (e.shiftKey || alt) && !e.ctrlKey && !e.metaKey) return '\n'
  if (!isMac || e.ctrlKey) return null
  if (e.metaKey && !e.altKey && !e.shiftKey) return e.key === 'ArrowLeft' ? '\x01' : e.key === 'ArrowRight' ? '\x05' : e.key === 'Backspace' ? '\x15' : null
  if (alt && !e.metaKey && e.key === 'Backspace') return '\x17'
  return null
}

const toneCls = (s: Span) => (s.tone === 'warn' ? 'text-warn' : s.tone === 'bad' ? 'text-bad' : s.tone === 'ok' ? 'text-ok' : s.tone === 'accent' ? 'text-text' : s.dim ? 'text-text-3' : 'text-text-2')
/* the agent's footer, word for word (mode, warnings, context left, hints…), its left and right parts kept apart */
function Footer({ lines }: { lines: Span[][] }) {
  return (
    <div className="flex flex-col gap-0.5 px-3 pt-1 pb-0.5 text-meta">
      {lines.map((l, i) => {
        // a run of 3+ spaces splits the line into its left and right parts, as the agent lays them out
        const parts: Span[][] = [[]]
        for (const sp of l) {
          const bits = sp.text.split(/(\s{3,})/)
          bits.forEach((b, k) => { if (k % 2) parts.push([]); else if (b) parts[parts.length - 1].push({ ...sp, text: b }) })
        }
        const kept = parts.filter((p) => p.length)
        return (
          <div key={i} className="flex min-h-4 items-center justify-between gap-4 whitespace-pre">
            {kept.map((p, k) => <span key={k} className="truncate">{p.map((sp, j) => <span key={j} className={toneCls(sp)}>{sp.text}</span>)}</span>)}
          </div>
        )
      })}
    </div>
  )
}

export function Composer({ agent, view, status, focused, showFooter, paste, keys, focusTerm, cwd, voice, onRaw }: {
  agent: string; view: InputView | null; status: Status; focused: boolean; showFooter?: boolean; paste: (t: string) => void; keys: (seq: string) => void
  focusTerm: () => void; cwd?: string; voice: 'off' | 'listening' | 'working'; onRaw: () => void
}) {
  const [menu, setMenu] = useState(false)
  const st = useSettings()
  const voiceKey = keyLabel(st?.voiceKey)
  const [over, setOver] = useState(false)
  // while you dictate : the words heard so far, in grey after what is typed ; gone when the final text is written
  const [heard, setHeard] = useState('')
  useEffect(() => { const h = (e: Event) => setHeard((e as CustomEvent<string>).detail); window.addEventListener('mira-voice-partial', h); return () => window.removeEventListener('mira-voice-partial', h) }, [])
  useEffect(() => { if (voice === 'off') setHeard('') }, [voice])
  const add = (paths: string[]) => { const t = paths.filter(Boolean).map((p) => refOf(p, cwd)).join(' '); if (t) paste(t + ' '); focusTerm() }
  const ready = !!view?.lines.some((l) => l.some((s) => !s.dim && s.text.trim()))
  const codex = agent === 'codex', gemini = agent === 'gemini', pill = codex || gemini
  const lines = view?.lines.length ? view.lines : [[{ text: '', dim: true }]]

  /* the mouse in the text : a click puts the agent's cursor there (as left and right arrows : the up arrow would bring back its history),
     a drag selects, and ⌘C copies ; the next key goes back to the agent */
  const boxRef = useRef<HTMLDivElement>(null)
  const [ghost, setGhost] = useState<{ line: number; col: number; at: number; until: number } | null>(null)
  const real = !!view?.lines.some((l) => l.some((s) => !s.dim && s.text))
  const offsetOf = (row: number, col: number) => (view ? view.lines.slice(0, row).reduce((a, l) => a + l.reduce((b, s) => b + [...s.text].length, 0), 0) + col : 0)
  // keys sent in small bursts : an agent reading a long burst of arrows or deletions at once drops some of them
  const sendKeys = (seqs: string[]) => {
    let i = 0
    const burst = () => { const part = seqs.slice(i, i + 6); i += part.length; if (part.length) keys(part.join('')); if (i < seqs.length) setTimeout(burst, 14) }
    burst()
  }
  /* the part of the agent's input selected in the box, as offsets in it ([from, to)), or null */
  const selected = (): [number, number] | null => {
    const sel = window.getSelection(), box = boxRef.current
    if (!view || !real || !box || !sel || sel.isCollapsed || !sel.rangeCount || !box.contains(sel.anchorNode)) return null
    const r = sel.getRangeAt(0)
    let a = Infinity, b = -1
    box.querySelectorAll<HTMLElement>('[data-r] [data-c]').forEach((span) => {
      const t = span.firstChild
      if (!t || t.nodeType !== 3 || !r.intersectsNode(t)) return
      const base = offsetOf(Number((span.closest('[data-r]') as HTMLElement).dataset.r), Number(span.dataset.c))
      const from = t === r.startContainer ? r.startOffset : 0, to = t === r.endContainer ? r.endOffset : (t.textContent ?? '').length
      if (to > from) { a = Math.min(a, base + from); b = Math.max(b, base + to) }
    })
    return b > a ? [a, b] : null
  }
  /* the selection taken out of the agent's input : its cursor to the end of it, then as many deletions as it has characters */
  const cut = (range: [number, number], then: string[] = []) => {
    const at = view?.caret ? offsetOf(view.caret.line, view.caret.col) : range[1]
    const move = range[1] - at
    sendKeys([...Array(Math.min(2000, Math.abs(move))).fill(move > 0 ? '\x1b[C' : '\x1b[D'), ...Array(range[1] - range[0]).fill('\x7f'), ...then])
  }
  const place = (x: number, y: number) => {
    if (!view?.caret || !real) return
    const r = document.caretRangeFromPoint?.(x, y), node = r?.startContainer
    const span = (node?.nodeType === 3 ? node.parentElement : (node as HTMLElement | null))?.closest('[data-c]') as HTMLElement | null
    const line = span?.closest('[data-r]') as HTMLElement | null
    if (!span || !line || !r) return
    const row = Number(line.dataset.r), col = Number(span.dataset.c) + (node?.nodeType === 3 ? r.startOffset : 0)
    const diff = offsetOf(row, col) - offsetOf(view.caret.line, view.caret.col)
    if (diff) setGhost({ line: row, col, at: offsetOf(row, col), until: Date.now() + 1500 })
    sendKeys(Array(Math.min(2000, Math.abs(diff))).fill(diff > 0 ? '\x1b[C' : '\x1b[D'))
  }
  // the whole text selected, to copy it : ⌘A, or a triple-click
  const selectAll = () => { setPick(null); const r = document.createRange(); r.selectNodeContents(boxRef.current!); const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(r); boxRef.current!.focus({ preventScroll: true }) }
  /* a double-click selects the word under it. Kept as offsets and drawn again after each render : the box is redrawn from the
     agent's screen (its caret moves after the first click), which would drop a selection held by the old text */
  const [pick, setPick] = useState<[number, number] | null>(null)
  const pickWord = (x: number, y: number) => {
    const r = document.caretRangeFromPoint?.(x, y), node = r?.startContainer
    const span = (node?.nodeType === 3 ? node.parentElement : (node as HTMLElement | null))?.closest('[data-c]') as HTMLElement | null
    const line = span?.closest('[data-r]') as HTMLElement | null
    if (!view || !r || !span || !line) return
    const row = Number(line.dataset.r), col = Number(span.dataset.c) + (node?.nodeType === 3 ? r.startOffset : 0)
    const chars = [...(view.lines[row] ?? []).map((s) => s.text).join('')]
    if (col >= chars.length) return
    const w = (c?: string) => !!c && /[\p{L}\p{N}_]/u.test(c)
    let a = col, b = col + 1
    if (w(chars[col])) { while (a > 0 && w(chars[a - 1])) a--; while (b < chars.length && w(chars[b])) b++ }
    setPick([offsetOf(row, a), offsetOf(row, b)])
    boxRef.current?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!pick || !box) return
    const r = document.createRange()
    let start = false, end = false
    box.querySelectorAll<HTMLElement>('[data-r] [data-c]').forEach((span) => {
      const t = span.firstChild
      if (end || !t || t.nodeType !== 3) return
      const base = offsetOf(Number((span.closest('[data-r]') as HTMLElement).dataset.r), Number(span.dataset.c)), len = (t.textContent ?? '').length
      if (!start && pick[0] < base + len) { r.setStart(t, Math.max(0, pick[0] - base)); start = true }
      if (start && pick[1] <= base + len) { r.setEnd(t, Math.max(0, pick[1] - base)); end = true }
    })
    if (!start || !end) return
    const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(r)
  })
  // a drag selects ; a plain click always moves the cursor, even inside an earlier selection (the browser only clears it after the mouseup)
  const down = useRef<{ x: number; y: number } | null>(null)
  const up = (e: React.MouseEvent) => {
    // a double-click selects a word, a triple-click the whole text, as in any text field
    if (e.detail >= 2 && real) { down.current = null; if (e.detail === 2) pickWord(e.clientX, e.clientY); else selectAll(); return }
    setPick(null)
    const from = down.current, dragged = !!from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 3
    down.current = null
    const sel = window.getSelection()
    if (dragged && sel && !sel.isCollapsed && boxRef.current?.contains(sel.anchorNode)) { boxRef.current.focus({ preventScroll: true }); return }
    sel?.removeAllRanges()
    place(e.clientX, e.clientY); focusTerm()
  }
  const onKey = (e: React.KeyboardEvent) => {
    // a modifier alone (⌘ on its way to ⌘C, Shift, Option…) keeps the selection
    if (['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'Fn'].includes(e.key)) return
    setPick(null)
    const cmd = isMac ? e.metaKey : e.ctrlKey
    if (cmd && (e.key === 'c' || e.key === 'C')) return   // the browser copies the selection
    if (cmd && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); selectAll(); return }
    const range = selected()
    // ⌘X : copied, then taken out of the agent's input
    if (cmd && (e.key === 'x' || e.key === 'X')) {
      e.preventDefault()
      if (range) { void navigator.clipboard.writeText(window.getSelection()?.toString() ?? ''); cut(range) }
      window.getSelection()?.removeAllRanges(); focusTerm(); return
    }
    // Shift+Tab is its own key for the agents (Claude Code cycles its modes with it) : not a plain Tab
    const seq = editKey(e.nativeEvent, !!st?.optionAsMeta) ?? (e.key === 'Tab' && e.shiftKey ? '\x1b[Z' : SEQ[e.key]) ?? (e.key.length === 1 && !e.metaKey && !e.ctrlKey ? e.key : null)
    window.getSelection()?.removeAllRanges(); focusTerm()
    if (!seq) return
    e.preventDefault()
    // a selection, then Delete or a letter : the selection goes, as in any text field (the letter takes its place)
    if (range && (e.key === 'Backspace' || e.key === 'Delete' || e.key.length === 1)) { cut(range, e.key.length === 1 ? [seq] : []); return }
    keys(seq)
  }
  // the click's caret stays until the agent's caret reaches it (or a moment has passed)
  const agentAt = view?.caret ? offsetOf(view.caret.line, view.caret.col) : -1
  useEffect(() => {
    if (!ghost) return
    if (agentAt === ghost.at) { setGhost(null); return }
    const t = setTimeout(() => setGhost(null), Math.max(0, ghost.until - Date.now()))
    return () => clearTimeout(t)
  }, [ghost, agentAt])
  const caretAt = ghost ?? view?.caret ?? null
  const text = (
    <div ref={boxRef} tabIndex={-1} onMouseDown={(e) => { down.current = { x: e.clientX, y: e.clientY } }} onMouseUp={up} onKeyDown={onKey} className="min-w-0 flex-1 cursor-text py-[3px] text-body whitespace-pre-wrap break-words text-text outline-none select-text">
      {lines.map((l, i) => <Line key={i} row={i} spans={l} caret={focused && caretAt?.line === i ? caretAt.col : undefined} />)}
      {heard && voice !== 'off' && <div className="min-h-5 text-text-3">{heard}</div>}
    </div>
  )
  const btn = pill ? 'grid h-8 w-8 shrink-0 place-items-center rounded-full text-text-2 hover:bg-surface-3 hover:text-text' : 'grid h-7 w-7 shrink-0 place-items-center rounded-md text-text-2 hover:bg-surface-3 hover:text-text'
  const plus = (
    <div className="relative shrink-0">
      <button onClick={() => setMenu((m) => !m)} title="Add files and more" className={`${btn} ${menu ? 'bg-surface-3 text-text' : ''}`}><Plus size={16} strokeWidth={1.75} /></button>
      {menu && (
        <div onMouseLeave={() => setMenu(false)} className="absolute bottom-10 left-0 z-30 w-64 rounded-lg border border-line-strong bg-surface-2 p-1 shadow-[var(--mira-shadow-float)]">
          <button onClick={() => { setMenu(false); void window.mira.composer.pick(cwd).then(add) }} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-body text-text hover:bg-surface-3">
            <Paperclip size={15} className="text-text-2" />Add files and photos
          </button>
          <button onClick={() => { setMenu(false); void window.mira.composer.screenshot().then((p) => p && add([p])) }} className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-body text-text hover:bg-surface-3">
            <ScanLine size={15} className="text-text-2" />Take a screenshot
          </button>
        </div>
      )}
    </div>
  )
  const dictate = () => { focusTerm(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', metaKey: isMac, ctrlKey: !isMac, shiftKey: !isMac })) }
  const mic = voice === 'listening'
    ? <button onClick={dictate} title={`Stop and write (${voiceKey})`} className="flex h-7 shrink-0 items-center gap-2 rounded-full bg-bad/15 px-2.5 text-meta text-bad hover:bg-bad/25"><span className="relative grid h-2.5 w-2.5 place-items-center"><span className="absolute h-full w-full animate-ping rounded-full bg-bad/60" /><Square size={9} fill="currentColor" /></span>Listening</button>
    : voice === 'working' ? <span title="Writing what you said" className="grid h-7 w-7 shrink-0 place-items-center text-text-2"><LoaderCircle size={15} className="animate-spin" /></span>
    : <button onClick={dictate} title={`Dictate (${voiceKey})`} className={btn}><Mic size={15} strokeWidth={1.75} /></button>
  const raw = <button onClick={onRaw} title="Show the plain terminal" className={btn}><SquareTerminal size={15} strokeWidth={1.75} /></button>
  const send = (
    <button onClick={() => { keys('\r'); focusTerm() }} disabled={!ready} title="Send (↵)"
      className={`grid shrink-0 place-items-center disabled:bg-surface-3 disabled:text-text-3 ${agent === 'claude' ? 'bg-[var(--mira-agent-claude)] text-white hover:brightness-110' : 'bg-accent text-accent-text hover:bg-accent-hover'} ${pill ? 'h-8 w-8 rounded-full' : 'h-7 w-7 rounded-md'}`}><ArrowUp size={16} strokeWidth={2} /></button>
  )
  const model = status.model && (
    <button onClick={() => { paste('/model'); keys('\r'); focusTerm() }} title="Change the model"
      className={`flex shrink-0 items-center gap-1.5 text-body hover:text-text ${pill ? 'h-8 rounded-full pr-2.5 pl-3 text-text-2 hover:bg-surface-3' : 'h-6 rounded-md px-2 text-text hover:bg-surface-2'}`}>
      {status.model}{status.effort && <span className="text-text-3">{status.effort}</span>}{pill && <ChevronDown size={13} />}
    </button>
  )
  const drop = {
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(false); add([...e.dataTransfer.files].map((f) => window.mira.composer.pathOf(f))) }
  }

  // Codex and Gemini : a pill (ChatGPT's and Gemini's shape)
  if (pill) return (
    <div className="shrink-0 px-3 pt-2 pb-3" {...drop}>
      <div className={`flex items-end gap-1 border bg-surface-2 ${gemini ? 'min-h-[52px] p-2.5' : 'min-h-[44px] p-1.5'} ${lines.length > 1 ? 'rounded-[26px]' : 'rounded-full'} ${over || focused ? 'border-line-strong' : 'border-line'}`}>
        {plus}
        <div className="flex min-w-0 flex-1 self-center px-1.5">{text}</div>
        {model}
        {/* Gemini's app : the send button only shows once there is something to send */}
        {raw}{mic}{(!gemini || ready) && send}
      </div>
      {showFooter && !!view?.footer.length && <Footer lines={view.footer} />}
    </div>
  )

  // Claude (and the others) : Claude's box, with the project, the model, its effort and the mode under it
  // the same margin under the box as on its sides, unless the line under it (the model, the mode) takes that place
  const under = !!status.model || (!!showFooter && !!view?.footer.length)
  return (
    <div className={`shrink-0 px-3 pt-2 ${under ? 'pb-1.5' : 'pb-3'}`} {...drop}>
      <div className={`rounded-xl border bg-surface-2 p-1.5 ${over || focused ? 'border-line-strong' : 'border-line'}`}>
        <div className="flex min-h-[40px] px-2 pt-1">{text}</div>
        <div className="flex items-center gap-1 pt-1">
          {plus}
          <span className="ml-auto" />
          {raw}{mic}{send}
        </div>
      </div>
      {under && (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">{showFooter && !!view?.footer.length && <Footer lines={view.footer} />}</div>
          {agent === 'claude' && model && <div className="shrink-0 pt-0.5 pr-1">{model}</div>}
        </div>
      )}
    </div>
  )
}

/* what the agent shows at the bottom of its screen : its model, its effort, its permission mode */
const MODES: [RegExp, string][] = [[/bypass permissions on/i, 'Bypass'], [/auto mode on/i, 'Auto'], [/accept edits on/i, 'Accept edits'], [/plan mode on/i, 'Plan']]
const lastOf = (t: string, re: RegExp) => { let m: RegExpExecArray | null = null, x: RegExpExecArray | null; const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'); while ((x = g.exec(t))) m = x; return m }
const cap = (s?: string) => (s ? s[0].toUpperCase() + s.slice(1) : undefined)
export function statusOf(agent: string, t: string, tail: string): Status {
  if (agent === 'claude') {
    return {
      model: lastOf(t, /\b(Opus|Sonnet|Haiku|Fable) \d+(?:\.\d+)?/)?.[0],
      effort: cap(lastOf(t, /\b(low|medium|high|xhigh|max) · \/effort/)?.[1]),
      mode: MODES.find(([re]) => re.test(tail))?.[1] ?? 'Ask'
    }
  }
  if (agent === 'codex') {
    // its footer : "GPT-6.2-Sol default · ~/project" (older versions : "model: gpt-5 high")
    const m = lastOf(t, /([A-Za-z][\w.-]*)\s+(default|minimal|low|medium|high|xhigh)\s+\S\s+[~/]/) ?? lastOf(t, /model:\s+([\w.-]+)(?:\s+(minimal|low|medium|high|xhigh))?/)
    return { model: m?.[1], effort: m?.[2] && m[2] !== 'default' ? cap(m[2]) : undefined }
  }
  if (agent === 'gemini') {
    // its footer names the model in use, in its own words : "Auto (Gemini 3)", "Auto", or a model id
    const m = lastOf(tail, /\b(Auto(?: \(Gemini [\d.]+\))?|gem(?:ini|ma)-[\w.-]+)(?![-\w])/)
    return { model: m?.[1] }
  }
  return {}
}
