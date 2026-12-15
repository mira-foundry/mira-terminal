/* A terminal: xterm.js wired to a pty in the main process */
import { ModelBox } from './ModelBox'
import { useEffect, useRef, useState } from 'react'
import { settingsNow, useSettings } from './settings'
import { terminalTheme, WEIGHTS } from './appearance'
import { setDictationTarget } from './dictation'
import { exchange, keepScreen, type Exchange } from './peek'
import { Composer, editKey, refOf, statusOf, MODE_CYCLE, MODE_LABEL, type InputView, type ModeChoice, type Status, type Span } from './Composer'
import { MessageSquare } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'

// xterm's WebGL drawing names its font " 400 24px Menlo" (an empty italic first) ; Chromium refuses a font that starts with a space
// and draws in 10px sans-serif instead : tiny, spaced out letters. The font is passed on without the space.
for (const P of [CanvasRenderingContext2D.prototype, OffscreenCanvasRenderingContext2D.prototype]) {
  const d = Object.getOwnPropertyDescriptor(P, 'font')
  if (d?.set) Object.defineProperty(P, 'font', { ...d, set(v: unknown) { d.set!.call(this, typeof v === 'string' ? v.trim() : v) } })
}
import { isMac } from './platform'

// the keys of Mira's shortcuts with Ctrl+Shift on Windows and Linux (see platform.ts)
const APP_KEYS = /^(Key[TWKPBEM]|Comma|BracketLeft|BracketRight|Digit[1-6])$/

// the terminal font chosen in settings, then the design's code font as a fallback
const fontOf = (f?: string) => {
  const base = getComputedStyle(document.documentElement).getPropertyValue('--mira-font-code').trim() || 'Menlo, monospace'
  return f ? `"${f}", ${base}` : base
}

type Props = {
  /* a tab on a server, by the server's id : tmux owns the mouse there and hands what was selected to the clipboard
     (OSC 52) ; a file dropped or an image pasted is sent to the server first, and its path there is what gets typed */
  remote?: string
  // a chat with a local model on that server : Mira's own message box goes under it (see ModelBox)
  chat?: { model: string; label: string }
  composer?: { agent: string; placeholder: string }; onPty?: (id: string) => void; cwd?: string; run?: string; once?: boolean; agent?: string; label?: string; active: boolean; focus?: boolean; onTitle?: (t: string) => void; onExit?: (code: number) => void; onIdle?: () => void
  /* the agent shows on screen that it works ("esc to interrupt", "esc to cancel") and when that goes away : for agents whose hooks
     do not say it (Codex only says when it is done, Gemini, Cursor, Copilot and Grok say nothing) */
  onWorking?: () => void
  onTurnEnd?: () => void
  /* the agent shows a choice and waits (a permission, a menu) : for every agent, its hooks or not */ onNeeds?: () => void
  /* the last exchanges of this tab's previous session, written in the terminal when Mira reopens it */ previous?: Exchange[]; onPreviousClose?: () => void
  /* an agent's turn ended : your message and its answer */ onTurn?: (x: Exchange) => void
  /* the agent's permission mode changed (default, edits, plan, auto, yolo) */ onMode?: (mode: string) => void
  /* the permission button of the message box : the mode the tab was started in (yolo : its prompts are skipped by a flag of
     its command), the modes this agent has, and how to start it again in another one (not for an agent typed by hand in a
     plain terminal : Mira did not write its command) */
  perms?: { mode?: string; yolo?: boolean; modes: string[]; relaunch?: (mode: string) => void
    /* the project is not trusted yet : Mira starts no agent in Auto or without prompts there (see agents:command). Trusts it */ trust?: () => void } }
// the mode the agent's footer shows, as Mira's settings name it
const MODE_KEY: Record<string, string> = { Ask: 'default', 'Accept edits': 'edits', Plan: 'plan', Auto: 'auto', Bypass: 'yolo' }

export function TerminalView({ composer, onPty, cwd, run, once, remote, chat, agent, label, active, focus = active, onTitle, onExit, onIdle, onWorking, onTurnEnd, onNeeds, previous, onPreviousClose, onTurn, onMode, perms }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const api = useRef<{ term: Terminal; fit: FitAddon; id?: string } | null>(null)
  const pasting = useRef(false)
  const remoteRef = useRef(remote); remoteRef.current = remote
  // the message box of a chat with a model takes the images dropped or pasted on the terminal above it
  const boxAdd = useRef<((files: File[]) => void) | null>(null)
  // what happens to a file on its way to the server, said over the terminal for a moment
  const [sending, setSending] = useState('')
  /* local files sent to the tab's server, their paths there typed into the terminal (quoted for a shell is not needed :
     Mira names them without spaces) */
  const sendFiles = async (paths: string[]) => {
    const id = remoteRef.current, pty = api.current?.id
    if (!id || !pty || !paths.length) return
    setSending(paths.length === 1 ? 'Sending the file to the server…' : `Sending ${paths.length} files to the server…`)
    const sent = await Promise.all(paths.map((p) => window.mira.servers.upload(id, p)))
    const ok = sent.map((r) => r.path).filter((p): p is string => !!p)
    if (ok.length) window.mira.term.write(pty, `\x1b[200~${ok.join(' ')} \x1b[201~`)
    const bad = sent.find((r) => r.error)?.error
    setSending(bad ?? ''); if (bad) setTimeout(() => setSending(''), 4000)
    api.current?.term.focus()
  }
  // an image held by the clipboard (a screenshot) : saved, then sent like a dropped file. False when there is none
  const pasteImage = async () => {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'))
        if (!type) continue
        if (boxAdd.current) { boxAdd.current([new File([await item.getType(type)], `screenshot.${type.slice(6)}`, { type })]); return true }
        const local = await window.mira.composer.image(new Uint8Array(await (await item.getType(type)).arrayBuffer()), type.slice(6))
        if (local) { await sendFiles([local]); return true }
      }
    } catch { /* the clipboard cannot be read as items : text it is */ }
    return false
  }
  const [ring, setRing] = useState(false)
  const labelRef = useRef(label)
  const activeRef = useRef(active)
  const previousRef = useRef(previous)
  const onPreviousCloseRef = useRef(onPreviousClose)
  onPreviousCloseRef.current = onPreviousClose
  activeRef.current = active
  labelRef.current = label
  // the agent's input box is back and nothing says it works : its turn is over, even without its "done" (an interrupted turn sends none)
  const onIdleRef = useRef(onIdle)
  onIdleRef.current = onIdle
  const onWorkingRef = useRef(onWorking)
  onWorkingRef.current = onWorking
  const onTurnEndRef = useRef(onTurnEnd)
  onTurnEndRef.current = onTurnEnd
  const wasWorking = useRef(false)
  const onNeedsRef = useRef(onNeeds)
  onNeedsRef.current = onNeeds
  const wasAsking = useRef(false)
  const endTimer = useRef(0)
  const onTurnRef = useRef(onTurn)
  onTurnRef.current = onTurn
  const onModeRef = useRef(onMode)
  onModeRef.current = onMode
  const idleOnScreen = useRef(false)
  const idleTimer = useRef<ReturnType<typeof setTimeout> | 0>(0)
  const [ask, setAsk] = useState<string | null>(null)
  // with a message box (a front on the agent's own input) : the plain terminal can come back at any time
  const [raw, setRaw] = useState(false)
  // a pane too short for the box and a few lines above it : the plain terminal shows instead, the box comes back when there is room
  const wrap = useRef<HTMLDivElement>(null)
  const [short, setShort] = useState(false)
  useEffect(() => {
    const el = wrap.current; if (!el) return
    const ro = new ResizeObserver(() => { const h = el.clientHeight, w = el.clientWidth; if (h && w) setShort((s) => (s ? h < 300 || w < 260 : h < 280 || w < 240)) })
    ro.observe(el); return () => ro.disconnect()
  }, [])
  const front = !!composer && !raw && !short
  const frontRef = useRef<{ agent: string } | null>(null)
  frontRef.current = front && composer ? { agent: composer.agent } : null
  // the agent's input box on screen, covered by Mira's (its rows, in pixels) ; its menus and suggestions stay visible
  const [cover, setCover] = useState<{ top: number; height: number | null } | null>(null)
  // the terminal runs on under Mira's box by the height of the agent's own box and footer (in pixels) :
  // the conversation reaches down to Mira's box, with no empty band where the agent's box was
  const [under, setUnder] = useState(0)
  const [view, setView] = useState<InputView | null>(null)
  // a pane too short to show anything above the agent's box : the last lines before it (from the scrollback) are shown in its place
  const [above, setAbove] = useState<string[] | null>(null)
  const [status, setStatus] = useState<Status>({})
  const statusRef = useRef(status); statusRef.current = status
  // Claude's model picker was opened from the box's button : its pick is for this conversation only ('sent' : until Enter is let go)
  const sessionPick = useRef<boolean | 'sent'>(false)
  const viewRef = useRef(view); viewRef.current = view
  /* prompts skipped by a flag given when the agent started : only Claude Code shows it as a mode of its own and leaves it with
     Shift+Tab. For the others the flag holds whatever mode their footer names, until they are started again without it */
  const flagged = !!perms?.yolo && composer?.agent !== 'claude'
  const flaggedRef = useRef(flagged); flaggedRef.current = flagged
  const [voice, setVoice] = useState<'off' | 'listening' | 'working'>('off')
  const st = useSettings()
  // a theme change made outside settings (macOS switching light or dark) : recolour
  useEffect(() => {
    const re = () => { const t = api.current?.term; if (t) t.options.theme = terminalTheme(settingsNow()) }
    window.addEventListener('mira-theme', re)
    return () => window.removeEventListener('mira-theme', re)
  }, [])
  /* this terminal's own text size, on top of the one in Settings : ⌘+ and ⌘- (Ctrl elsewhere) in it, ⌘0 back to the
     setting. The rest of the window keeps its size */
  const zoom = useRef(0)
  // when the mouse was last let go in this tab : a server's tmux copies a selection to the clipboard just then (OSC 52)
  const mouseUp = useRef(0)
  const sized = (base: number) => Math.min(40, Math.max(7, base + zoom.current))
  const setZoom = (z: number) => {
    const t = api.current?.term
    zoom.current = Math.min(20, Math.max(-8, z))
    if (!t) return
    t.options.fontSize = sized(settingsNow()?.fontSize ?? 13)
    api.current?.fit.fit()
  }
  // hide the mouse while typing, back as soon as it moves
  const [typing, setTyping] = useState(false)
  // settings change : open terminals follow at once
  useEffect(() => {
    const t = api.current?.term
    if (!t || !st) return
    t.options.fontSize = sized(st.fontSize); t.options.lineHeight = st.lineHeight; t.options.cursorStyle = st.cursorStyle
    t.options.cursorBlink = st.cursorBlink; t.options.scrollback = st.scrollback; t.options.macOptionIsMeta = st.optionAsMeta
    t.options.fontFamily = fontOf(st.fontFamily); t.options.letterSpacing = st.letterSpacing; t.options.minimumContrastRatio = st.minContrast
    t.options.scrollSensitivity = st.scrollSpeed; t.options.scrollOnUserInput = st.scrollOnInput
    t.options.theme = terminalTheme(st); t.options.fontWeight = WEIGHTS[st.fontWeight].n; t.options.fontWeightBold = WEIGHTS[st.fontWeight].b
    api.current?.fit.fit()
  }, [st])

  useEffect(() => {
    const el = host.current!
    const st = settingsNow()
    const term = new Terminal({
      fontFamily: fontOf(st?.fontFamily), letterSpacing: st?.letterSpacing ?? 0, minimumContrastRatio: st?.minContrast ?? 1,
      fontSize: st?.fontSize ?? 13, lineHeight: st?.lineHeight ?? 1.25, cursorBlink: st?.cursorBlink ?? true, cursorStyle: st?.cursorStyle ?? 'block',
      scrollback: st?.scrollback ?? 10000, scrollSensitivity: st?.scrollSpeed ?? 1, scrollOnUserInput: st?.scrollOnInput ?? true, macOptionIsMeta: st?.optionAsMeta ?? false, allowProposedApi: true, theme: terminalTheme(st), fontWeight: WEIGHTS[st?.fontWeight ?? 'normal'].n, fontWeightBold: WEIGHTS[st?.fontWeight ?? 'normal'].b
    })
    const fit = new FitAddon()
    /* On a server the session lives in tmux, which takes the mouse : a drag selects there (through what scrolled away
       too) and, on release, tmux sends the text for the clipboard (OSC 52). Only for those tabs, and only to write :
       a program never reads the clipboard this way */
    // taken only just after the user let go of the mouse in this tab : a program printing it (a file, a page, a model's
    // answer) cannot fill the clipboard behind the user's back. Text only, without control characters, 1 MB at most
    if (remote) term.parser.registerOscHandler(52, (data) => {
      const b64 = data.slice(data.indexOf(';') + 1)
      if (!b64 || b64 === '?' || b64.length > 1_400_000 || Date.now() - mouseUp.current > 1500) return true
      // eslint-disable-next-line no-control-regex
      try { void navigator.clipboard.writeText(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')) } catch { /* not base64 : nothing copied */ }
      return true
    })
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri)))
    /* links a program sends as terminal hyperlinks (Claude Code does, localhost included) : xterm's default asks in a dialog,
       then opens an empty window and sets its address after, which the app refuses. Opened like the plain links instead :
       the main process sends web links to the browser and nothing else. */
    term.options.linkHandler = { activate: (_e, uri) => { if (/^https?:\/\//i.test(uri)) window.open(uri) } }
    term.open(el)
    /* the last exchanges of this tab's previous session, written in the terminal itself above the new session, as they
       were on screen : your message, then the agent's answer. Claude Code reopens its own conversation (--resume), so it
       shows them already. */
    const prev = previousRef.current
    if (prev?.length && agent !== 'claude') {
      const nl = (t: string) => t.replace(/\r?\n/g, '\r\n')
      term.write('\x1b[2m── Previous session ──\x1b[0m\r\n\r\n' + prev.map((x) => `\x1b[1m> ${nl(x.q)}\x1b[0m\r\n\r\n${nl(x.a)}\r\n\r\n`).join('') + '\x1b[2m── New session ──\x1b[0m\r\n\r\n')
    }
    if (prev?.length) onPreviousCloseRef.current?.()
    // drawn by the graphics card ; if it is lost or refused, the plain drawing comes back by itself
    try { const gl = new WebglAddon(); gl.onContextLoss(() => gl.dispose()); term.loadAddon(gl) } catch { /* no WebGL : plain drawing */ }
    term.attachCustomKeyEventHandler((ev) => {
      /* Claude's model picker, opened from the box's button : Enter there would also save the pick as the default of every new
         conversation. The pick is for this conversation, so Enter is sent as the picker's own "s" (use this session only).
         Not on a row that opens more models, and not once the picker is gone */
      if (ev.key === 'Enter' && sessionPick.current) {
        if (sessionPick.current === 'sent') { if (ev.type === 'keyup') sessionPick.current = false; return false }
        const b = term.buffer.active, lines: string[] = []
        for (let r = 0; r < term.rows; r++) lines.push(b.getLine(b.baseY + r)?.translateToString(true) ?? '')
        const at = lines.findIndex((l) => /\bs to use this session only\b/.test(l))
        if (at < 0) sessionPick.current = false
        else if (!ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey && !lines.slice(0, at).some((l) => /^\s*❯\s+▸/.test(l))) {
          ev.preventDefault()
          if (ev.type === 'keydown') { term.input('s'); sessionPick.current = 'sent' }
          return false
        }
      }
      if (ev.key === 'Escape') sessionPick.current = false
      // ⌘+ ⌘- ⌘0 (Ctrl elsewhere) : this terminal's text only, not the whole window
      if ((isMac ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey) && !ev.altKey && ['Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract', 'Numpad0'].includes(ev.code)) {
        ev.preventDefault()
        if (ev.type === 'keydown') setZoom(/0$/.test(ev.code) ? 0 : zoom.current + (/Equal|Add/.test(ev.code) ? 1 : -1))
        return false
      }
      // the keys of any text field : a new line with Shift+Enter, ⌘← ⌘→ ⌘⌫ ⌥⌫ on macOS (see editKey)
      const seq = editKey(ev, !!settingsNow()?.optionAsMeta)
      if (seq !== null) { ev.preventDefault(); if (ev.type === 'keydown') term.input(seq); return false }
      /* Windows and Linux, as in Windows Terminal : Ctrl+C copies what is selected (with nothing selected it stays the
         shell's interrupt), Ctrl+V pastes ; Ctrl+Shift+C and Ctrl+Shift+V too. macOS uses ⌘ */
      if (isMac || !ev.ctrlKey || ev.altKey || ev.metaKey) return true
      if (!ev.shiftKey && ev.code !== 'KeyC' && ev.code !== 'KeyV') return true
      if (ev.code === 'KeyC') {
        if (!term.hasSelection()) return true
        ev.preventDefault()
        // copied, and let go : the next Ctrl+C is an interrupt again
        if (ev.type === 'keydown') { void navigator.clipboard.writeText(term.getSelection()); if (!ev.shiftKey) term.clearSelection() }
        return false
      }
      // the browser would paste a second time (Ctrl+V and Ctrl+Shift+V are its own paste too), skipping the multi-line check
      if (ev.code === 'KeyV') {
        ev.preventDefault()
        const text = () => void navigator.clipboard.readText().then((t) => { if (t) { pasting.current = true; term.paste(t) } })
        // on a server, an image in the clipboard (a screenshot) is sent there and its path typed ; anything else is pasted as text
        if (ev.type === 'keydown') { if (remoteRef.current) void pasteImage().then((done) => { if (!done) text() }); else text() }
        return false
      }
      // the app's own shortcuts are not typed into the shell ; every other Ctrl+Shift key (Ctrl+_ undo, Ctrl+^, Ctrl+@) still is
      return !APP_KEYS.test(ev.code)
    })
    fit.fit()
    api.current = { term, fit }
    let id: string | undefined
    let alive = true
    let lastMode = ''
    let unkeep = () => {}
    const offData = window.mira.term.onData((tid, data) => { if (tid === id) term.write(data) })
    const offExit = window.mira.term.onExit((tid, code) => { if (tid === id) onExit?.(code) })
    window.mira.term.create({ cwd, run, once: !!once, agent, cols: term.cols, rows: term.rows }).catch((e: unknown) => {
      // no terminal could be started (the folder is gone, no shell) : said in the tab instead of leaving it blank
      term.write(`\r\nThis terminal could not start: ${String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}\r\n`)
      return null
    }).then((r) => {
      if (!r) return
      if (!alive) { window.mira.term.kill(r.id); return }
      id = r.id; api.current!.id = r.id; onPty?.(r.id)
      unkeep = keepScreen(r.id, term)
      if (!run) onTitle?.(r.shell.split('/').pop() || 'terminal')
    })
    term.onData((d) => {
      if (settingsNow()?.hideMouse) setTyping(true)
      if (!id) return
      // a pasted block of several lines waits for the user's OK (it would run each line as a command).
      // Not when the program asked for bracketed paste (every agent, zsh, fish) : it gets the block as one paste, nothing runs
      if (pasting.current) {
        // no escape inside what is pasted : an ESC[201~ planted in the clipboard would end the paste early and run the rest
        // eslint-disable-next-line no-control-regex
        const clean = (x: string) => x.replace(/\x1b/g, '')
        d = d.startsWith('\x1b[200~') && d.endsWith('\x1b[201~') ? `\x1b[200~${clean(d.slice(6, -6))}\x1b[201~` : clean(d)
      }
      if (settingsNow()?.confirmPaste !== false && !d.startsWith('\x1b[200~') && d.length > 1 && (/[\r\n]./.test(d.replace(/[\r\n]+$/, '')) || /[\r\n]$/.test(d)) && pasting.current) {
        pasting.current = false; setAsk(d); return
      }
      pasting.current = false
      window.mira.term.write(id, d)
    })
    el.addEventListener('paste', () => { pasting.current = true }, true)
    el.addEventListener('mouseup', () => { mouseUp.current = Date.now() }, true)
    // right click pastes, when set (like iTerm and Windows terminals)
    el.addEventListener('contextmenu', (ev) => {
      if (!settingsNow()?.rightClickPaste) return
      ev.preventDefault()
      void navigator.clipboard.readText().then((t) => { if (t) { pasting.current = true; term.paste(t) } })
    })
    // the bell : agents ring it when they finish or need you
    // after each redraw, read the agent's input box on screen : where it is, what is typed in it, where its caret is
    let raf = 0, missed = 0, retry = 0
    // what agents show while they work : Claude and Codex "esc to interrupt", Gemini "esc to cancel", others "ctrl+c to cancel"
    const BUSY = /esc to (interrupt|cancel)|ctrl\+c to (interrupt|cancel|stop)/i
    // the agent's footer, and the list of its background agents it draws there (● main, ○ general-purpose …, ↓ to manage) :
    // all of it goes under Mira's box, so the mode line is always in the same place
    const FOOT = /shift\+tab|for shortcuts|\? for|auto mode|accept edits|plan mode|bypass permissions|\/effort|transcript saving|context left|esc to|ctrl\+|for agents|f2 to view|⚠|·\s+~|tokens|update available|background (tasks?|agents?)|to manage|^[●○◯◉]\s+\S|·\s+(?:none|low|medium|high|xhigh|max)\s*$/i
    const findInput = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const c = frontRef.current
        if (!c) { setCover(null); setUnder(0); return }
        const b = term.buffer.active, rows = term.rows
        // scrolled up into the history : the agent's box is not on screen, nothing to read (each frame of a scroll stays light)
        if (b.viewportY !== b.baseY) { clearTimeout(retry); missed = 0; setCover(null); return }
        const L = (r: number) => b.getLine(b.viewportY + r)
        // each row is read once per frame : the checks below look at the same rows many times
        const seen = new Map<number, string>()
        const line = (r: number) => { let t = seen.get(r); if (t === undefined) { t = L(r)?.translateToString(true) ?? ''; seen.set(r, t) } return t }
        // a rule of Claude's input box ; its top one carries the conversation's name at its end when it has one ("──── name ─")
        const rule = (r: number) => r >= 0 && /^\s*[─━]{8,}(?:\s\S.{0,78}\s[─━]+)?\s*$/.test(line(r))
        // a menu of the agent ("❯ 2. No" among "  1. Yes" and "  3. …") is left alone ; a message that starts with "1." is typed text
        const option = (r: number) => r >= 0 && /^\s+\d+\.\s/.test(line(r))
        const menu = (r: number, mark: string) => new RegExp(`^${mark}\\s*\\d+\\.\\s`).test(line(r).trimStart()) && (option(r - 1) || option(r + 1))
        let start = -1, first = -1, last = -1, end = -1
        // Antigravity writes its placeholder and its hints in grey (the 8th colour), not as dim text
        const grey = c.agent === 'antigravity'
        for (let r = rows - 1; r >= 1 && start < 0; r--) {
          const t = line(r).trimStart()
          // Claude : "❯ …" right under a rule, closed by the next rule ; Antigravity : the same box, its mark a ">" in the first column
          const mark = grey ? '>' : '❯'
          if (c.agent !== 'codex' && (grey ? line(r).startsWith('>') : t.startsWith('❯')) && !menu(r, mark) && rule(r - 1)) {
            let k = r + 1; while (k < rows && !rule(k)) k++
            if (k < rows) { start = r - 1; first = r; last = k - 1; end = k }
          }
          // Codex : "› …" in its shaded box, its footer below
          if (c.agent === 'codex' && t.startsWith('›') && !menu(r, '›')) {
            let k = r + 1; while (k < rows && line(k).trim() && !FOOT.test(line(k))) k++
            // its box starts a row above ; a rule may sit a few rows higher, covered too
            start = r - 1; for (let u = r - 2; u >= Math.max(0, r - 4); u--) if (rule(u)) { start = u; break }
            first = r; last = k - 1; end = Math.min(k, rows - 1)
          }
        }
        /* a long message typed at once (a paste, a dictation) : the agent's box is taller than the screen and its top has
           scrolled off. Found from its closing rule, going up into what scrolled away : the first rule met is its top one,
           the mark right under it. The terminal then grows under Mira's box by that height, and the box fits again */
        if (start < 0 && c.agent !== 'codex') {
          let k = rows - 1; while (k >= 1 && !rule(k)) k--
          const lim = -Math.min(b.viewportY, 400)
          const ruleAt = (r: number) => /^\s*[─━]{8,}(?:\s\S.{0,78}\s[─━]+)?\s*$/.test(line(r))
          let u = k - 1; while (k >= 1 && u >= lim && !ruleAt(u)) u--
          if (k >= 1 && u < 0 && u >= lim && (grey ? line(u + 1).startsWith('>') : line(u + 1).trimStart().startsWith('❯'))) { start = u; first = u + 1; last = k - 1; end = k }
        }
        // the agent's turn on screen : Claude and Codex show "esc to interrupt" while they work
        if (b.viewportY === b.baseY) {
          let working = false
          for (let r = 0; r < rows && !working; r++) if (BUSY.test(line(r))) working = true
          idleOnScreen.current = start >= 0 && !working
          // a turn that starts : the tab shows the agent at work
          if (working && !wasWorking.current) { clearTimeout(endTimer.current); endTimer.current = 0; onWorkingRef.current?.() }
          // the turn ends once the sign stays away a moment (it blinks out between two steps of the same turn)
          if (!working && wasWorking.current) endTimer.current = window.setTimeout(() => { endTimer.current = 0; if (!wasWorking.current && !wasAsking.current) onTurnEndRef.current?.() }, 2500)
          wasWorking.current = working
          // a choice waiting at the bottom : a numbered line under the selection mark (❯ 1. Yes), or a (y/n) question
          let asking = false
          for (let r = rows - 1; r >= Math.max(0, rows - 16) && !asking; r--) { const t = line(r); if (/^\s*[│┃]?\s*(❯|›|»|●|→|▶)\s*\d+[.)]\s+\S/.test(t) || /\(y\/n\)|\[y\/n\]/i.test(t)) asking = true }
          if (asking && !wasAsking.current) onNeedsRef.current?.()
          wasAsking.current = asking
          if (idleOnScreen.current && !idleTimer.current) idleTimer.current = setTimeout(() => { idleTimer.current = 0; if (idleOnScreen.current) { onIdleRef.current?.(); const x = exchange(api.current?.id); if (x) onTurnRef.current?.(x) } }, 3000)
        }
        // the agent redraws its box in several steps (a paste, an image) : a box missing for an instant stays shown,
        // it is only taken away when still missing a moment later (else the input jumps and comes back)
        clearTimeout(retry)
        if (start < 0) {
          if (!missed) missed = Date.now()
          if (Date.now() - missed < 400) { retry = window.setTimeout(findInput, 450); return }
          setCover(null); setView(null); setAbove(null); setUnder(0); return
        }
        missed = 0
        if (start <= 1 && b.viewportY === b.baseY) {
          const out: string[] = []
          for (let i = b.viewportY + start - 1; i >= 0 && out.length < rows; i--) {
            const t = b.getLine(i)?.translateToString(true) ?? ''
            if (!out.length && !t.trim()) continue   // the blank lines right above the box are dropped
            out.unshift(t)
          }
          setAbove((o) => (o && o.length === out.length && o.every((x, k) => x === out[k]) ? o : out))
        } else setAbove(null)
        // what is typed, cell by cell : the agent's own placeholder is dim ; its caret is an inverted cell (or the terminal cursor)
        const lines: Span[][] = []
        let caret: InputView['caret'] = null
        const cell = b.getNullCell()
        for (let r = first; r <= last; r++) {
          const ln = L(r); if (!ln) continue
          const spans: Span[] = []
          const width = ln.translateToString(true).length
          for (let x = 2; x < Math.max(width, 2); x++) {
            ln.getCell(x, cell)
            const ch = cell.getChars() || ' ', dim = !!cell.isDim() || (grey && cell.isFgPalette() && cell.getFgColor() === 8)
            if (cell.isInverse() && !caret) caret = { line: lines.length, col: x - 2 }
            const lastSpan = spans[spans.length - 1]
            if (lastSpan && lastSpan.dim === dim) lastSpan.text += ch; else spans.push({ text: ch, dim })
          }
          if (!caret && b.cursorY === r && b.viewportY === b.baseY) caret = { line: lines.length, col: Math.max(0, b.cursorX - 2) }
          // trailing spaces off
          const lt = spans[spans.length - 1]; if (lt) lt.text = lt.text.replace(/\s+$/, '')
          lines.push(spans.filter((x) => x.text))
        }
        while (lines.length > 1 && !lines[lines.length - 1].length && caret?.line !== lines.length - 1) lines.pop()
        // the footer under the box, cell by cell with its colours (shown under Mira's box when covered)
        const footer: Span[][] = []
        for (let r = end + 1; r < rows; r++) {
          const ln = L(r); if (!ln) continue
          const width = ln.translateToString(true).length
          if (!width) continue
          const spans: Span[] = []
          for (let x = 0; x < width; x++) {
            ln.getCell(x, cell)
            const ch = cell.getChars() || ' ', dim = !!cell.isDim()
            const p = cell.isFgPalette() ? cell.getFgColor() : -1, rgb = cell.isFgRGB() ? cell.getFgColor() : -1
            const yellowish = rgb >= 0 && ((rgb >> 16) & 255) > 180 && ((rgb >> 8) & 255) > 130 && (rgb & 255) < 120
            const tone: Span['tone'] = p === 3 || p === 11 || yellowish ? 'warn' : p === 1 || p === 9 ? 'bad' : p === 2 || p === 10 ? 'ok' : undefined
            const ls = spans[spans.length - 1]
            if (ls && ls.dim === dim && ls.tone === tone) ls.text += ch; else spans.push({ text: ch, dim, tone })
          }
          // the indent the agent gives its footer is dropped, the rest is kept as is
          if (spans[0]) spans[0].text = spans[0].text.replace(/^\s+/, '')
          footer.push(spans.filter((x) => x.text))
        }
        setView({ lines, caret, footer })
        // below the box : only its footer (then covered too), or a menu or suggestions (then left visible)
        let onlyFoot = true
        for (let r = end + 1; r < rows; r++) { const t = line(r).trim(); if (t && !FOOT.test(t) && !rule(r)) onlyFoot = false }
        const core = (term as unknown as { _core?: { _renderService?: { dimensions?: { css?: { cell?: { height?: number } } } } } })._core
        const h = core?._renderService?.dimensions?.css?.cell?.height || (host.current ? host.current.clientHeight / rows : 0)
        const n = h ? { top: Math.round(Math.max(0, start) * h), height: onlyFoot ? null : Math.round((end - start + 1) * h) } : null
        setCover((o) => (o?.top === n?.top && o?.height === n?.height ? o : n))
        // only a box with nothing but its footer below runs on under Mira's ; a menu or suggestions under it stay in sight.
        // Its own rows only (the rule, the input, the footer), never the empty rows of a screen not yet full : the same count whatever the height
        let foot = end; for (let r = end + 1; r < rows; r++) if (line(r).trim()) foot = r
        const u = onlyFoot && h ? Math.round((foot - start + 1) * h) : 0
        setUnder((o) => (o === u ? o : u))
        // the model, effort and mode, from the banner and the last lines
        const all: string[] = []
        for (let i = 0; i < Math.min(12, b.length); i++) all.push(b.getLine(i)?.translateToString(true) ?? '')
        for (let i = Math.max(12, b.length - 80); i < b.length; i++) all.push(b.getLine(i)?.translateToString(true) ?? '')
        const tail = Array.from({ length: rows - end }, (_, i) => line(end + i)).join('\n')
        const ns = statusOf(c.agent, all.join('\n'), tail)
        // the model and its effort stay as last read : the banner that names them scrolls away in a long conversation
        setStatus((o) => { const m = ns.model ?? o.model, e = ns.effort ?? o.effort; return o.model === m && o.effort === e && o.mode === ns.mode ? o : { model: m, effort: e, mode: ns.mode } })
        // the permission mode the agent is in (changed with Shift+Tab) : kept with the tab, so it comes back in it
        const mode = ns.mode && MODE_KEY[ns.mode]
        if (mode && mode !== lastMode && !flaggedRef.current) { lastMode = mode; onModeRef.current?.(mode) }
      })
    }
    term.onRender(findInput)
    term.onBell(() => {
      const b = settingsNow()?.bell ?? 'notify'
      if (b === 'off') return
      setRing(true); setTimeout(() => setRing(false), 600)
      if (b === 'notify') void window.mira.notify(labelRef.current || 'Terminal', 'Needs your attention')
    })
    term.onSelectionChange(() => { if (settingsNow()?.copyOnSelect && term.hasSelection()) void navigator.clipboard.writeText(term.getSelection()) })
    term.onResize(({ cols, rows }) => id && window.mira.term.resize(id, cols, rows))
    // the phone let go of this terminal (it had sized it to its screen) : back to the size of this pane
    const refit = (e: Event) => { if (id && (e as CustomEvent<string>).detail === id) { fit.fit(); window.mira.term.resize(id, term.cols, term.rows) } }
    window.addEventListener('mira-refit', refit)
    term.onTitleChange((t) => t && !run && onTitle?.(t))
    /* the new size reaches the shell once the pane has stopped moving : while a tab is dragged or a pane resized, each frame
       would resize the program inside, and an agent redraws its whole screen each time (text jumping or written twice).
       A hidden tab is not resized at all : it fits again when it comes back on screen. */
    let settle: ReturnType<typeof setTimeout> | undefined
    const ro = new ResizeObserver(() => { clearTimeout(settle); settle = setTimeout(() => { if (el.offsetWidth && activeRef.current) fit.fit() }, 90) })
    ro.observe(el)
    return () => { alive = false; clearTimeout(settle); cancelAnimationFrame(raf); clearTimeout(retry); if (idleTimer.current) clearTimeout(idleTimer.current); unkeep(); ro.disconnect(); offData(); offExit(); if (id) window.mira.term.kill(id); window.removeEventListener('mira-refit', refit); term.dispose() }
    // a terminal lives as long as its tab
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { if (active && api.current) api.current.fit.fit() }, [active])
  // switching front or plain : read the screen again
  useEffect(() => { api.current?.term.refresh(0, (api.current?.term.rows ?? 1) - 1) }, [front])
  // dictation shown on the box's mic while this tab has the focus
  useEffect(() => { if (!focus) return; const h = (e: Event) => setVoice((e as CustomEvent).detail); window.addEventListener('mira-voice', h); return () => { window.removeEventListener('mira-voice', h); setVoice('off') } }, [focus])
  useEffect(() => {
    // the keyboard always stays in the terminal : the message box is only a front.
    // A frame later : a tab is picked on mousedown, and the browser's own mousedown would take the focus back right after
    if (focus) requestAnimationFrame(() => api.current?.term.focus())
    // dictated text is typed into the focused terminal (no Enter : you check it first)
    // (with the message box, the box shows the recording, not the floating pill)
    if (focus) setDictationTarget((t) => { const id = api.current?.id; if (id) window.mira.term.write(id, t) }, front)
  }, [focus, front])
  // a tab clicked again (or picked in the sidebar) gives the keyboard back to its terminal
  useEffect(() => {
    if (!focus || !active) return
    const h = () => requestAnimationFrame(() => api.current?.term.focus())
    window.addEventListener('mira-focus-term', h); return () => window.removeEventListener('mira-focus-term', h)
  }, [focus, active])
  // text typed into the agent's input as one paste (files, dictation) ; no Enter
  const paste = (t: string) => { const i = api.current?.id; if (i) window.mira.term.write(i, `\x1b[200~${t}\x1b[201~`) }
  // files dropped anywhere on the terminal : their paths are typed into the input, as on the message box (an agent reads @path,
  // a shell gets the path quoted)
  const shellQuote = (p: string) => (/^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`)
  const [dropOver, setDropOver] = useState(false)
  const dropFiles = {
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropOver(true) } },
    // only when the files leave the whole terminal, not when they pass from one of its parts to another
    onDragLeave: (e: React.DragEvent) => { if (!wrap.current?.contains(e.relatedTarget as Node)) setDropOver(false) },
    onDrop: (e: React.DragEvent) => {
      setDropOver(false)
      // dropped on the message box : it has typed them already
      if (e.defaultPrevented || !e.dataTransfer.files.length) return
      e.preventDefault()
      const ps = [...e.dataTransfer.files].map((f) => window.mira.composer.pathOf(f)).filter(Boolean)
      if (boxAdd.current) { boxAdd.current([...e.dataTransfer.files]); return }
      // on a server the files do not exist : they are sent there first
      if (remote) { void sendFiles(ps); return }
      const t = ps.map((p) => (composer || agent ? refOf(p, cwd) : shellQuote(p))).join(' ')
      if (t) paste(t + ' ')
      api.current?.term.focus()
    }
  }
  const keys = (seq: string) => { const i = api.current?.id; if (i) window.mira.term.write(i, seq) }

  /* the permission button : the mode in use is the one the agent's footer names, else the one the tab was started in. A mode
     the agent reaches with Shift+Tab is switched to at once, in the same conversation ; any other one starts the agent again */
  const seenMode = () => { const m = statusRef.current.mode; return m ? MODE_KEY[m] : undefined }
  const cycle = composer ? MODE_CYCLE[composer.agent] ?? [] : []
  // Claude Code only has "skip all prompts" among its Shift+Tab modes when it was started with it
  const inCycle = (m: string) => !flagged && !!seenMode() && cycle.includes(m) && (m !== 'yolo' || !!perms?.yolo)
  const modeNow = flagged ? 'yolo' : seenMode() ?? perms?.mode
  const choices: ModeChoice[] = !perms || !composer ? [] : perms.modes.filter((m) => inCycle(m) || !!perms.relaunch).map((m) => ({
    key: m, label: MODE_LABEL[m] ?? m,
    // started by Mira in a mode that works without asking : only in a project the user trusts
    off: !!perms.trust && m !== modeNow && !inCycle(m) && (m === 'yolo' || m === 'auto'),
    hint: m === modeNow || inCycle(m) ? undefined : perms.trust && (m === 'yolo' || m === 'auto') ? 'Only in a project you trust' : composer.agent === 'claude' ? 'Starts again, same conversation' : 'Starts a new conversation'
  }))
  const pickMode = (target: string) => {
    api.current?.term.focus()
    if (target === modeNow) return
    // Shift+Tab is only the mode key while the agent's input is on screen (in a menu it moves the selection)
    if (!inCycle(target) || !viewRef.current) { perms?.relaunch?.(target); return }
    const from = seenMode()
    let presses = 0
    const step = () => {
      const before = seenMode()
      if (before === target) return
      // every mode tried and back where it started : this agent does not have it here (Claude Code's Auto, on some plans)
      if (presses && before === from) { perms?.relaunch?.(target); return }
      if (presses++ >= cycle.length) return
      keys('\x1b[Z')
      let waited = 0
      // the next press waits for the footer to name the new mode ; a footer that does not change stops it there
      const wait = () => { if (seenMode() !== before) step(); else if ((waited += 60) < 1200) setTimeout(wait, 60) }
      setTimeout(wait, 60)
    }
    step()
  }

  const send = () => { const i = api.current?.id; if (i && ask) window.mira.term.write(i, ask); setAsk(null); api.current?.term.focus() }
  const lines = ask ? ask.replace(/[\r\n]+$/, '').split(/\r\n|\r|\n/).length : 0
  return (
    <div ref={wrap} {...dropFiles} className="absolute inset-0 flex flex-col overflow-hidden" style={{ visibility: active ? 'visible' : 'hidden', background: terminalTheme(st).background }}>
      {/* isolate : the terminal runs on under the message box, and xterm's own layers (z-index 5 and up) would otherwise
          cover the box and take its clicks */}
      <div className="relative isolate min-h-0 flex-1">
      <div className="absolute inset-x-0 top-0" onMouseMove={() => typing && setTyping(false)} style={{ bottom: front ? -under : 0, cursor: typing ? 'none' : undefined, background: terminalTheme(st).background, padding: `${st?.padY ?? 10}px ${st?.padX ?? 14}px 0` }}>
        <div ref={host} className="relative h-full w-full" />
        {front && cover && <div className="pointer-events-none absolute inset-x-0 overflow-hidden" style={{ top: (st?.padY ?? 10) + cover.top, ...(cover.height === null ? { bottom: 0 } : { height: cover.height }), background: terminalTheme(st).background }}>
          {above && cover.height === null && <div className="absolute inset-x-0 bottom-0 overflow-hidden whitespace-pre" style={{ padding: `0 ${st?.padX ?? 14}px`, color: terminalTheme(st).foreground, fontFamily: fontOf(st?.fontFamily), fontSize: st?.fontSize ?? 13, lineHeight: st?.lineHeight ?? 1.25, letterSpacing: st?.letterSpacing ?? 0 }}>{above.map((l, i) => <div key={i}>{l || ' '}</div>)}</div>}
        </div>}
        {composer && raw && !short && <button onClick={() => setRaw(false)} title="Back to the message box" className="absolute top-2 right-3 z-10 flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface-2 px-2 text-meta text-text-2 hover:text-text"><MessageSquare size={13} />Message box</button>}
      </div>
      </div>
      {front && composer && <div className="relative z-[1]" style={{ background: terminalTheme(st).background }}><Composer agent={composer.agent} view={view} status={status} mode={choices.length ? modeNow : undefined} modes={choices} onMode={pickMode} onTrust={choices.some((c) => c.off) ? perms?.trust : undefined} showFooter={cover?.height === null} focused={focus && active} paste={paste} keys={keys} onPickModel={composer.agent === 'claude' ? () => { sessionPick.current = true } : undefined} focusTerm={() => api.current?.term.focus()} cwd={cwd} voice={voice} onRaw={() => setRaw(true)} /></div>}
      {remote && chat && <div className="relative z-[1]" style={{ background: terminalTheme(st).background }}><ModelBox server={remote} model={chat.model} label={chat.label} focused={focus && active} write={keys} register={(f) => { boxAdd.current = f }} /></div>}
      {ring && <div className="pointer-events-none absolute inset-0 border border-warn" />}
      {dropOver && <div className="pointer-events-none absolute inset-1.5 z-[2] rounded-md border border-accent-line bg-accent-soft" />}
      {sending && <div className="pointer-events-none absolute right-3 bottom-3 z-[3] rounded-sm border border-line-strong bg-bg px-2.5 py-1.5 text-meta text-text-2 shadow-[var(--mira-shadow-float)]">{sending}</div>}
      {ask && (
        <div className="absolute top-3 right-3 z-10 w-80 rounded-md border border-line-strong bg-bg p-3 shadow-[var(--mira-shadow-float)]">
          <div className="text-body text-text">Paste {lines} lines?</div>
          <pre className="mt-2 max-h-28 overflow-auto rounded-sm border border-line p-2 font-mono text-meta text-text-2">{ask.slice(0, 600)}</pre>
          <div className="mt-3 flex justify-end gap-2">
            <button onClick={() => { setAsk(null); api.current?.term.focus() }} className="h-7 rounded-sm px-3 text-body text-text-2 hover:text-text">Cancel</button>
            <button autoFocus onClick={send} className="h-7 rounded-sm bg-accent px-3 text-body text-accent-text">Paste</button>
          </div>
        </div>
      )}
    </div>
  )
}

