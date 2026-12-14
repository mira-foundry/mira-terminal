/* Projects: list kept in the app's data folder, adding a folder, cloning a repository, git init */
import { writeWhole } from './atomic'
import { app, dialog, ipcMain, BrowserWindow } from 'electron'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, watch, type FSWatcher } from 'node:fs'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { ensureStructureMap } from './structure'
import { startAnalysis } from './analyse'
import { noLinks } from './safepath'
import { mergeFolders } from './folderlist'

// trusted: this project may run its own code through Mira (map checks, automatic diagram) and its agents may work without asking,
// for this path, until the user turns it off. The user's own work starts trusted, a repository cloned from elsewhere does not (see isClone)
// folder : the sidebar folder it is filed in, if any
// rule : the "own work starts trusted" rule has been applied to it (once : what the user sets afterwards is kept)
export type Project = { id: string; name: string; path: string; addedAt: number; openedAt: number; trusted?: boolean; folder?: string; rule?: 1 }
// the sidebar's folders, in their order ; open : its projects are shown
export type ProjectFolder = { id: string; name: string; open: boolean }

const file = () => join(app.getPath('userData'), 'projects.json')
const foldersFile = () => join(app.getPath('userData'), 'project-folders.json')

/* Another program may write these two files (a tool that adds projects) : the data folder is watched and the windows are told, so
   the sidebar follows without a restart. The folder and not the files : such a tool writes a temporary file, then renames it.
   seen : each file's text as the windows last heard of it, or as Mira last wrote it, so Mira's own writes tell nobody.
   missed : Mira wrote over a change from outside before the windows heard of it (read, change, write) : they are told all the same */
const seen = new Map<string, string>()
let missed = false
let watcher: FSWatcher | null = null
let timer: NodeJS.Timeout | null = null
const text = (f: string): string => { try { return readFileSync(f, 'utf8') } catch { return '' } }
function write(f: string, data: string): void {
  if (seen.has(f) && text(f) !== seen.get(f)) missed = true
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeWhole(f, data)
  seen.set(f, data)
}
function check(): void {
  timer = null
  let changed = missed
  missed = false
  for (const f of [file(), foldersFile()]) { const t = text(f); if (t !== seen.get(f)) { seen.set(f, t); changed = true } }
  if (changed) for (const w of BrowserWindow.getAllWindows()) w.webContents.send('projects:changed')
}
function watchLists(): void {
  if (watcher) return
  for (const f of [file(), foldersFile()]) seen.set(f, text(f))
  const names = new Set([basename(file()), basename(foldersFile())])
  try {
    mkdirSync(app.getPath('userData'), { recursive: true })
    // a burst of writes (both files, a temporary file then its rename) becomes one message
    watcher = watch(app.getPath('userData'), (_ev, name) => { if ((!name || names.has(String(name))) && !timer) timer = setTimeout(check, 300) })
    watcher.on('error', () => stopProjectsWatch())
  } catch { /* a folder that cannot be watched : the list is read again when Mira starts, as before */ }
}
export function stopProjectsWatch(): void {
  try { watcher?.close() } catch { /* already closed */ }
  watcher = null
  if (timer) clearTimeout(timer)
  timer = null
}
// Settings, Erase : the list and its folders start empty again
export function clearProjects(): void { write(file(), '[]'); write(foldersFile(), '[]') }
// the folder ids each window was last given, or last saved : what tells a folder it removed from one it has not heard of yet
const given = new Map<number, Set<string>>()
export function loadFolders(): ProjectFolder[] {
  try {
    const l = JSON.parse(readFileSync(foldersFile(), 'utf8'))
    return Array.isArray(l) ? l.filter((f) => f && typeof f.id === 'string' && typeof f.name === 'string').map((f) => ({ id: f.id, name: f.name, open: f.open !== false })) : []
  } catch { return [] }
}

function load(): Project[] {
  try {
    // a missing flag means not trusted
    return JSON.parse(readFileSync(file(), 'utf8')) as Project[]
  } catch { return [] }
}
export const listProjects = (): Project[] => load()
// the page may only act on folders the user added through a dialog (open folder, clone)
export const isKnown = (path: string): boolean => load().some((p) => p.path === path)
export function isTrusted(path: string): boolean { return !!load().find((p) => p.path === path)?.trusted }
function save(list: Project[]): void { write(file(), JSON.stringify(list, null, 1)) }
function idOf(path: string): string {
  let h = 0
  for (const c of path) h = (h * 31 + c.charCodeAt(0)) | 0
  return 'p' + (h >>> 0).toString(36)
}

/* Whether a folder may be someone else's code : anything Mira cannot tell to be the user's own work. Trust lets a project run
   its own commands (the diagram's checks) and lets agents work in it without asking, so a doubt counts as someone else's.
   The user's own work is a repository started on this computer : git writes "clone: from <url>" as the first line of HEAD's
   log for a cloned one, and nothing of the kind for git init. Everything else is not trusted by itself (one click trusts it) :
   - a folder with no repository : an archive downloaded and opened looks exactly like that ;
   - a folder macOS marked as downloaded (com.apple.quarantine), whatever it holds, a .git made to look local included ;
   - a repository whose log cannot be read (a worktree, a log emptied). */
export function isClone(path: string): boolean {
  const git = join(path, '.git')
  if (!existsSync(git)) return true
  if (process.platform === 'darwin') { try { execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', path], { stdio: 'ignore', timeout: 3000 }); return true } catch { /* not marked as downloaded */ } }
  try { return /\tclone: from /.test(readFileSync(join(git, 'logs', 'HEAD'), 'utf8').split('\n', 1)[0]) } catch { return true }
}

// trusted : left out, the folder decides (a repository started on this computer is trusted, anything else is not)
export function addProject(path: string, trusted?: boolean): Project {
  const list = load()
  const found = list.find((p) => p.path === path)
  const now = Date.now()
  if (found) { found.openedAt = now; save(list); return found }
  const p: Project = { id: idOf(path), name: basename(path), path, addedAt: now, openedAt: now, trusted: trusted ?? !isClone(path), rule: 1 }
  save([p, ...list])
  return p
}

/* The projects added before that rule all started untrusted : it is applied to them once, when Mira starts. One the user
   turns off afterwards (Settings, Privacy and security) stays off */
function applyTrustRule(): void {
  const list = load()
  if (list.every((p) => p.rule)) return
  for (const p of list) {
    if (p.rule) continue
    if (!p.trusted && existsSync(p.path) && !isClone(p.path)) p.trusted = true
    p.rule = 1
  }
  save(list)
}

export function isGit(path: string): boolean { return existsSync(join(path, '.git')) }

function run(cmd: string, args: string[], cwd: string, onLine?: (l: string) => void): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { windowsHide: true, cwd, env: process.env })
    let out = ''
    const take = (b: Buffer) => { const s = b.toString(); out += s; s.split(/\r|\n/).filter(Boolean).forEach((l) => onLine?.(l)) }
    p.stdout.on('data', take); p.stderr.on('data', take)
    p.on('close', (code) => resolve({ code: code ?? 1, out }))
    p.on('error', (e) => resolve({ code: 1, out: String(e) }))
  })
}

/* the project's own icon, if it has one, found by a short walk of its folders (dependencies and build output skipped) :
   first the favicon a web page of the project points to, then the best-named image (favicon, logo, app icon), the least deep first.
   Read only inside the project, small images only, given to the page as a data URL (an <img> never runs what is in it) */
const MIME: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
const SKIP = new Set(['node_modules', '.git', 'dist', 'out', '.next', '.nuxt', '.svelte-kit', '.output', 'coverage', 'vendor', 'target', 'Pods', 'venv', '.venv', '__pycache__', '.cache', 'tmp', 'release'])
// the lower the better : what the file is called, then how deep it is
const RANK: [RegExp, number][] = [[/^favicon$/, 0], [/^(logo|app-?icon|icon|apple-touch-icon|ic_launcher)$/, 1], [/(^|[-_.])(favicon|logo)([-_.@]|$)/, 2], [/(^|[-_.])(app-?icon|icon)([-_.@]|$)/, 3]]
export function projectIcon(root: string): string {
  const top = resolve(root)
  const inside = (f: string) => { const r = resolve(f); return r.startsWith(top + sep) ? r : null }
  const read = (f: string | null) => {
    try {
      // never through a link : a repository could point its icon at a file elsewhere on this computer
      if (!f || !MIME[extname(f).toLowerCase()] || !existsSync(f) || !noLinks(top, f) || statSync(f).size > 300_000) return ''
      return `data:${MIME[extname(f).toLowerCase()]};base64,${readFileSync(f).toString('base64')}`
    } catch { return '' }
  }
  const pages: string[] = [], found: { f: string; score: number }[] = []
  let left = 3000
  const walk = (dir: string, depth: number) => {
    let items: import('node:fs').Dirent[] = []
    try { items = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const it of items) {
      if (--left < 0) return
      const f = join(dir, it.name)
      if (it.isDirectory()) { if (depth < 4 && !SKIP.has(it.name) && !it.name.startsWith('.')) walk(f, depth + 1); continue }
      if (!it.isFile()) continue
      if (it.name === 'index.html') { pages.push(f); continue }
      if (!MIME[extname(it.name).toLowerCase()]) continue
      const name = basename(it.name, extname(it.name)).toLowerCase().replace(/@\dx$/, '')
      const r = RANK.find(([re]) => re.test(name))
      if (r) found.push({ f, score: r[1] * 10 + depth })
    }
  }
  walk(top, 0)
  // 1. what the web pages say (<link rel="icon" href="…">), the least deep page first
  for (const html of pages.sort((x, y) => x.split(sep).length - y.split(sep).length)) {
    try {
      const m = readFileSync(html, 'utf8').slice(0, 20000).match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]*>/i)
      const href = m?.[0].match(/href=["']([^"'?#]+)/i)?.[1]
      if (!href || /^(https?:|data:|\/\/)/i.test(href)) continue
      // a path from the site's root is looked for next to the page, then in its public folder
      const h = href.replace(/^\//, '')
      for (const base of [dirname(html), join(dirname(html), 'public'), top, join(top, 'public')]) { const r = read(inside(join(base, h))); if (r) return r }
    } catch { /* unreadable page */ }
  }
  // 2. the best-named image
  for (const { f } of found.sort((x, y) => x.score - y.score)) { const r = read(inside(f)); if (r) return r }
  return ''
}

export function registerProjects(): void {
  applyTrustRule()
  watchLists()
  ipcMain.handle('projects:icon', (_e, path: string) => (typeof path === 'string' && isKnown(path) ? projectIcon(path) : ''))
  // the git branch a folder of a known project is on (empty outside git)
  ipcMain.handle('projects:branch', (_e, dir: string) => {
    if (typeof dir !== 'string' || !load().some((p) => dir === p.path || dir.startsWith(p.path + sep))) return ''
    return new Promise<string>((res) => execFile('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], { windowsHide: true, timeout: 3000 }, (e, out) => res(e ? '' : String(out).trim())))
  })
  ipcMain.handle('projects:list', () => load().filter((p) => existsSync(p.path)).map((p) => ({ ...p, git: isGit(p.path) })))

  ipcMain.handle('projects:openFolder', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showOpenDialog(win, { title: 'Open folder', properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    const p = addProject(r.filePaths[0])
    ensureStructureMap(p.path)
    void startAnalysis(p.path, true)
    return { ...p, git: isGit(p.path) }
  })

  ipcMain.handle('projects:touch', (_e, path: string) => {
    if (!isKnown(path) || !existsSync(path) || !statSync(path).isDirectory()) return null
    const p = addProject(path)
    ensureStructureMap(p.path)
    void startAnalysis(p.path, true)
    return { ...p, git: isGit(p.path) }
  })

  // clone: pick the parent folder, the repository lands in <parent>/<repository name>
  ipcMain.handle('projects:clone', async (e, url: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const clean = url.trim()
    if (!/^(https?:\/\/|git@|ssh:\/\/)/.test(clean)) return { error: 'Invalid git URL' }
    const r = await dialog.showOpenDialog(win, { title: 'Choose where to clone', properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    // the folder's name from the URL, plain letters only : it is later passed to editors and shells
    const name = basename(clean).replace(/\.git$/, '').replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[.-]+/, '') || 'repo'
    const dest = join(r.filePaths[0], name)
    if (existsSync(dest)) return { error: `A folder named ${name} already exists here` }
    const res = await run('git', ['clone', '--progress', clean, dest], r.filePaths[0], (l) => e.sender.send('projects:cloneProgress', l))
    if (res.code !== 0) return { error: res.out.split('\n').filter(Boolean).pop() || 'Clone failed' }
    // someone else's code until the user says otherwise
    const p = addProject(dest, false)
    ensureStructureMap(p.path)
    void startAnalysis(p.path, true)
    return { ...p, git: true }
  })

  // a new project from nothing : the user names the folder and picks where it goes ; it starts as a git repository
  ipcMain.handle('projects:create', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)!
    const r = await dialog.showSaveDialog(win, { title: 'New project', buttonLabel: 'Create', nameFieldLabel: 'Project name:', defaultPath: 'new-project', properties: ['createDirectory'] })
    if (r.canceled || !r.filePath) return null
    const dest = r.filePath
    if (existsSync(dest)) return { error: `A folder named ${basename(dest)} already exists here` }
    try { mkdirSync(dest, { recursive: true }) } catch (x) { return { error: (x as Error).message } }
    await run('git', ['init'], dest)
    const p = addProject(dest, true)
    ensureStructureMap(p.path)
    void startAnalysis(p.path, true)
    return { ...p, git: isGit(p.path) }
  })

  ipcMain.handle('projects:gitInit', async (_e, path: string) => {
    if (!isKnown(path)) return false
    const r = await run('git', ['init'], path)
    return r.code === 0
  })

  ipcMain.handle('projects:trust', (_e, path: string, trusted: boolean) => {
    const list = load(), p = list.find((x) => x.path === path)
    if (!p) return false
    p.trusted = !!trusted; save(list); return true
  })
  // the sidebar's order, chosen by dragging : the ids in their new order (unknown ids ignored, missing ones kept at the end)
  ipcMain.handle('projects:reorder', (_e, ids: unknown) => {
    if (!Array.isArray(ids)) return false
    const list = load(), rank = new Map(ids.filter((x): x is string => typeof x === 'string').map((id, i) => [id, i]))
    save([...list].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9)))
    return true
  })
  ipcMain.handle('projects:remove', (_e, id: string) => { save(load().filter((p) => p.id !== id)); return true })

  /* folders, to sort the sidebar's projects : only a name and an order, kept in Mira's data (the project folders on disk are not touched) */
  ipcMain.handle('projects:folders', (e) => { const l = loadFolders(); given.set(e.sender.id, new Set(l.map((f) => f.id))); return l })
  /* the whole list in its new order (added, renamed, opened or closed, removed) ; the projects of a removed folder go back to the list.
     A folder another program added since this window last read the list is kept, with its projects (the window is told of it) */
  ipcMain.handle('projects:saveFolders', (e, folders: unknown) => {
    if (!Array.isArray(folders)) return false
    const own: ProjectFolder[] = folders
      .filter((f): f is ProjectFolder => !!f && typeof f.id === 'string' && /^[\w-]{1,40}$/.test(f.id) && typeof f.name === 'string')
      .map((f) => ({ id: f.id, name: f.name.trim().slice(0, 80) || 'Folder', open: f.open !== false }))
    const clean = mergeFolders(own, loadFolders(), given.get(e.sender.id) ?? new Set())
    given.set(e.sender.id, new Set(own.map((f) => f.id)))
    write(foldersFile(), JSON.stringify(clean, null, 1))
    if (clean.length > own.length) missed = true
    const ids = new Set(clean.map((f) => f.id)), list = load()
    if (list.some((p) => p.folder && !ids.has(p.folder))) save(list.map((p) => (p.folder && !ids.has(p.folder) ? { ...p, folder: undefined } : p)))
    return true
  })
  // files a project in a folder, or takes it out (null)
  ipcMain.handle('projects:setFolder', (_e, id: string, folder: string | null) => {
    if (folder !== null && !loadFolders().some((f) => f.id === folder)) return false
    const list = load(), p = list.find((x) => x.id === id)
    if (!p) return false
    if (folder) p.folder = folder; else delete p.folder
    save(list); return true
  })
}
