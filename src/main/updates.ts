/* Updates : the installed app looks for a newer release on GitHub (latest*.yml, written by electron-builder) and downloads
   it in the background. Once it is ready, the status bar offers it ; the user restarts when it suits them.
   Windows and Linux : electron-updater installs it. macOS : Apple's updater only accepts an app signed with a Developer ID,
   so Mira replaces itself : the release's .zip, checked against its sha512, is unpacked beside the app, and a small script
   swaps the two once Mira has quit, then opens the new one. Only in a packaged build. */
import { app, BrowserWindow, ipcMain } from 'electron'
import { autoUpdater, type UpdateInfo } from 'electron-updater'
import { spawn, execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const EVERY = 60 * 60 * 1000   // an open Mira looks for a new version every hour
const RELEASES = 'https://github.com/mira-foundry/mira-terminal/releases/download'
const mac = process.platform === 'darwin'

export type UpdateState = { version: string } | null
let ready: UpdateState = null
let staged = ''      // macOS : the new app, unpacked beside the current one
let busy = false
let updating = false
export const isUpdating = (): boolean => updating

const tell = (): void => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('update:state', ready) }
const warn = (e: unknown): void => console.warn('update:', (e as Error)?.message ?? e)
// "0.1.10" is newer than "0.1.9"
const newer = (a: string, b: string): boolean => {
  const x = a.split(/[.-]/).map(Number), y = b.split(/[.-]/).map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  return false
}
// /Applications/Mira Terminal.app, from …/Mira Terminal.app/Contents/MacOS/Mira Terminal
const bundle = (): string => dirname(dirname(dirname(process.execPath)))
// a copy run from the disk image, or moved by macOS to a hidden read-only place, cannot replace itself
const cannotReplace = (): string => {
  const b = bundle()
  if (b.startsWith('/Volumes/') || b.includes('/AppTranslocation/')) return 'Move Mira to Applications first, then open it from there'
  try { accessSync(dirname(b), constants.W_OK) } catch { return `Mira cannot write to ${dirname(b)}` }
  return ''
}
const run = (cmd: string, args: string[]): Promise<void> => new Promise((ok, ko) => execFile(cmd, args, (e) => (e ? ko(e) : ok())))

/* macOS : the release's .zip for this Mac, checked, unpacked beside the app */
async function stageMac(info: UpdateInfo): Promise<void> {
  if (cannotReplace()) return
  const file = info.files.find((f) => f.url.endsWith(`-${process.arch}.zip`))
  if (!file) throw new Error(`no zip for ${process.arch} in ${info.version}`)
  const r = await fetch(`${RELEASES}/v${info.version}/${file.url}`, { signal: AbortSignal.timeout(10 * 60_000) })
  if (!r.ok) throw new Error(`download failed: HTTP ${r.status}`)
  const data = Buffer.from(await r.arrayBuffer())
  if (createHash('sha512').update(data).digest('base64') !== file.sha512) throw new Error('the download does not match the release')
  const dir = join(dirname(bundle()), '.mira-update')
  rmSync(dir, { recursive: true, force: true })
  await run('/bin/mkdir', ['-p', dir])
  const zip = join(dir, 'update.zip')
  writeFileSync(zip, data)
  await run('/usr/bin/ditto', ['-x', '-k', zip, dir])
  rmSync(zip, { force: true })
  const app_ = readdirSync(dir).find((n) => n.endsWith('.app'))
  if (!app_) throw new Error('the update has no app inside')
  staged = join(dir, app_)
}

/* looks for a newer release ; says where it stands : ready (offered), downloading (Windows, Linux), latest, or what went wrong */
async function check(): Promise<string> {
  if (ready) { tell(); return 'ready' }
  if (busy) return 'downloading'
  busy = true
  try {
    const r = await autoUpdater.checkForUpdates()
    const info = r?.updateInfo
    if (!info || !newer(info.version, app.getVersion())) return 'latest'
    // Windows and Linux : electron-updater downloads it ; "update-downloaded" says when it is ready
    if (!mac) return 'downloading'
    await stageMac(info)
    if (staged) { ready = { version: info.version }; tell(); return 'ready' }
    return cannotReplace() || 'The update could not be prepared'
  } catch (e) { warn(e); return 'Mira could not reach GitHub to look for a new version' } finally { busy = false }
}

/* quit and come back on the new version. Returns what went wrong, or '' */
async function restart(): Promise<string> {
  if (!ready) return 'No update is ready'
  if (!mac) { updating = true; setImmediate(() => autoUpdater.quitAndInstall()); return '' }
  const why = cannotReplace()
  if (why) return why
  if (!staged || !existsSync(staged)) return 'The update is gone, it will be downloaded again'
  // once Mira has quit : the old app aside, the new one in its place (the old one back if that fails), then open it
  const script = [
    'while kill -0 "$PID" 2>/dev/null; do sleep 0.2; done',
    'rm -rf "$OLD.old"',
    'if mv "$OLD" "$OLD.old" && mv "$NEW" "$OLD"; then rm -rf "$OLD.old"; else [ -d "$OLD" ] || mv "$OLD.old" "$OLD"; fi',
    'rm -rf "$STAGE"',
    'xattr -dr com.apple.quarantine "$OLD" 2>/dev/null',
    'open "$OLD"'
  ].join('\n')
  spawn('/bin/sh', ['-c', script], {
    detached: true, stdio: 'ignore',
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', PID: String(process.pid), OLD: bundle(), NEW: staged, STAGE: dirname(staged) }
  }).unref()
  updating = true
  app.quit()
  return ''
}

export function registerUpdates(): void {
  ipcMain.handle('update:state', () => ready)
  ipcMain.handle('update:restart', () => restart())
  // Settings, Check for updates : look now (only an installed app updates itself)
  ipcMain.handle('update:check', () => (app.isPackaged ? check() : 'This copy of Mira was not installed from a release : it does not update itself'))
  if (!app.isPackaged) return
  // what a restart left behind (an update unpacked, then not used)
  if (mac) try { rmSync(join(dirname(bundle()), '.mira-update'), { recursive: true, force: true }) } catch { /* read-only folder */ }
  autoUpdater.autoDownload = !mac
  autoUpdater.autoInstallOnAppQuit = !mac
  // a failed check (offline, no release yet) is not worth telling the user about
  autoUpdater.on('error', warn)
  autoUpdater.on('update-downloaded', (info) => { ready = { version: info.version }; tell() })
  setTimeout(() => void check(), 15_000)
  setInterval(() => void check(), EVERY)
}
