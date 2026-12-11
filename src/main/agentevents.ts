/* Agent events : Claude Code and Codex tell Mira when they work, wait for you or finish.
   Their own hooks (added for Mira's sessions only) write a tiny file named after the terminal ; Mira watches the folder. */
import { app, BrowserWindow, ipcMain, powerMonitor } from 'electron'
import { existsSync, mkdirSync, readdirSync, rmSync, watch } from 'node:fs'
import { join } from 'node:path'

export const eventsDir = () => join(app.getPath('userData'), 'events')

// what an event file's name says : <terminal id>.<working | tool | needs | done>. "tool" is a tool call (Claude's PreToolUse) :
// the turn works, unless it already ended : a sub-agent left running in the background calls tools after its Stop, and no
// other Stop follows, so the tab blinked "working" for good. Only a new message (working) starts a turn again.
const KINDS = new Set(['working', 'tool', 'needs', 'done'])
// the last thing each terminal's agent said : a tab that waits for you goes back to work once you answer
const last = new Map<string, string>()
const send = (id: string, kind: string): void => { last.set(id, kind); if (kind === 'working') heard.set(id, Date.now()); for (const w of BrowserWindow.getAllWindows()) w.webContents.send('agent:event', id, kind) }

/* a tab said to work whose terminal prints nothing : Claude Code redraws its spinner and its timer every second while a turn
   runs, so a silent one is not working. It happens when a turn starts with no end told : a compaction or a recap Claude
   runs by itself while idle, or an agent that quit in the middle of a turn. After 20 s of silence the tab goes quiet
   ("idle" : at rest, with no notification and nothing moved). It is not an end : a tool call after it puts the tab back
   to work, and the turn's real end is still told. */
const QUIET = 20_000
const heard = new Map<string, number>()
export function printed(id: string): void { heard.set(id, Date.now()) }
export function closed(id: string): void { heard.delete(id); last.delete(id) }
function watchSilence(): void {
  // the computer slept : the clock jumped while nothing could print, so every terminal gets its 20 s again
  powerMonitor.on('resume', () => { for (const id of heard.keys()) heard.set(id, Date.now()) })
  setInterval(() => {
    for (const [id, kind] of last) if (kind === 'working' && Date.now() - (heard.get(id) ?? 0) > QUIET) send(id, 'idle')
  }, 5000)
}

/* what you typed in a terminal : the answer to an agent that waits for you (Enter, a choice's number, y or n), on the
   computer or the phone, puts its tab back to work at once ; its own next sign could come only when its step ends */
export function answered(id: string, data: string): void {
  if (last.get(id) !== 'needs' || !/\r|^[0-9yn]$/i.test(data)) return
  send(id, 'working')
}

export function registerAgentEvents(): void {
  const dir = eventsDir()
  mkdirSync(dir, { recursive: true })
  for (const f of readdirSync(dir)) rmSync(join(dir, f), { force: true })
  watchSilence()
  watch(dir, (_ev, name) => {
    if (!name) return
    const m = String(name).match(/^(t\d+)\.(working|tool|needs|done)$/)
    if (!m || !KINDS.has(m[2])) return
    // removing the file below is an event too : without this, every event came twice, and a late "working" could follow the "done"
    if (!existsSync(join(dir, String(name)))) return
    rmSync(join(dir, String(name)), { force: true })
    if (m[2] === 'tool') { if (last.get(m[1]) !== 'done') send(m[1], 'working'); return }
    send(m[1], m[2])
  })
  // an agent that shows a choice on its screen (Codex, Gemini, Cursor, Copilot, Grok tell nothing else) : it waits for you
  ipcMain.on('agent:needs', (_e, id: string) => { if (typeof id === 'string' && /^t\d+$/.test(id) && last.get(id) !== 'needs') send(id, 'needs') })
  // the Dock badge : how many agents wait for you or finished while you were away
  ipcMain.handle('app:badge', (_e, n: number) => { if (process.platform === 'darwin') app.dock?.setBadge(n > 0 ? String(Math.min(99, n | 0)) : ''); return true })
}

/* the hook command an agent runs : it only touches a file, it never reads anything */
export const hookCmd = (kind: 'working' | 'tool' | 'needs' | 'done') => `[ -n "$MIRA_PTY" ] && : > "$MIRA_EVENTS/$MIRA_PTY.${kind}"`
