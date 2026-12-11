/* Copies : an agent that joins a project where another agent already works gets its own copy of the project (a git
   worktree, on its own branch), so that two agents never write over each other. Mira keeps every copy up to date : when
   the main branch moves (a copy merged into it, a push), each copy takes the new commits at once and its agent hears it.
   A copy whose changes touch the same lines is left as it is, and its agent is told what to merge. */
import { app, BrowserWindow, ipcMain } from 'electron'
import { execFile } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, readFileSync, writeFileSync, watch, type FSWatcher } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { getSettings } from './settings'
import { agentTerminals } from './terminals'
import { eventsDir } from './agentevents'
import { addNote } from './agentrules'

export type Copy = { cwd: string; branch: string; base: string; root: string }
type Res = { ok: boolean; out: string; err: string }

const git = (cwd: string, args: string[]): Promise<Res> => new Promise((res) => {
  // core.fsmonitor off : a project's own .git/config (a folder from an archive) never runs a program when Mira looks
  execFile('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, timeout: 60_000, maxBuffer: 8_000_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no' } },
    (e, out, err) => res({ ok: !e, out: String(out).trim(), err: String(err).trim() }))
})
const same = (a: string, b: string) => resolve(a) === resolve(b)
const inside = (p: string, dir: string) => same(p, dir) || resolve(p).startsWith(resolve(dir) + sep)

// the copies of a project live with Mira's data, out of the project : its file tree, its diagram and its searches stay as they are
export const copiesHome = (root: string) => join(app.getPath('userData'), 'copies', `${basename(root).replace(/[^\w.-]+/g, '-')}-${createHash('sha1').update(resolve(root)).digest('hex').slice(0, 8)}`)

/* the copies of a project, from git itself : its worktrees that Mira made */
async function copiesOf(root: string): Promise<Copy[]> {
  const r = await git(root, ['worktree', 'list', '--porcelain'])
  if (!r.ok) return []
  const base = await baseOf(root)
  const out: Copy[] = []
  for (const block of r.out.split(/\n\n+/)) {
    const path = /^worktree (.+)$/m.exec(block)?.[1], branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1]
    // the branch the copy was made from, kept with it : the project's folder may be on another one today
    if (path && branch && inside(path, copiesHome(root)) && existsSync(path)) out.push({ cwd: path, branch, base: (await git(root, ['config', '--get', `branch.${branch}.mira-base`])).out || base || 'main', root })
  }
  return out
}
// the branch the project's own folder is on : the one every copy is made from and merged into
async function baseOf(root: string): Promise<string | null> {
  const r = await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  return r.ok && r.out ? r.out : null
}
/* the copy a folder is, when it is one (the project it belongs to is found from git) */
export async function copyAt(cwd: string): Promise<Copy | null> {
  if (!cwd || !inside(cwd, join(app.getPath('userData'), 'copies'))) return null
  const common = await git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (!common.ok) return null
  const root = resolve(common.out, '..')
  return (await copiesOf(root)).find((c) => same(c.cwd, cwd)) ?? null
}

/* a new agent in a project : its own copy when another agent already works there (and the setting is on), else null and it
   works in the project's folder. The copy also gets the project's .env files, which git does not carry. */
async function prepare(root: string, agent: string): Promise<Copy | null> {
  if (!getSettings().agentCopies || !root) return null
  const busy = agentTerminals().some((t) => inside(t.cwd, root))
  if (!busy) return null
  const top = await git(root, ['rev-parse', '--show-toplevel'])
  if (!top.ok || !same(top.out, root)) return null
  if (!(await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])).ok) return null
  const base = await baseOf(root)
  if (!base) return null
  const dir = copiesHome(root)
  mkdirSync(dir, { recursive: true })
  const name = agent.replace(/[^\w-]+/g, '') || 'agent'
  let n = 2
  while (existsSync(join(dir, `${name}-${n}`)) || (await git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/mira/${name}-${n}`])).ok) n++
  const cwd = join(dir, `${name}-${n}`), branch = `mira/${name}-${n}`
  const r = await git(root, ['worktree', 'add', '-b', branch, cwd, base])
  if (!r.ok) return null
  await git(root, ['config', `branch.${branch}.mira-base`, base])
  try { for (const f of readdirSync(root)) if (/^\.env(\..+)?$/.test(f) && !existsSync(join(cwd, f))) copyFileSync(join(root, f), join(cwd, f)) } catch { /* no .env : nothing to bring */ }
  follow(root)
  return { cwd, branch, base, root }
}

/* what an agent in a copy is told when it starts */
export const copyRules = (c: Copy) => [
  `Mira gave you your own copy of the project, so that several agents can work on it at once without writing over each other: the folder ${c.cwd}, on the branch ${c.branch}, made from ${c.base}. The project's own folder is ${c.root}: do not edit files there.`,
  `Commit your work on ${c.branch} as you go, and do not switch branches. Mira keeps this copy up to date: when ${c.base} moves, its new commits are merged into your branch and you are told. If they touch the same lines as your changes, Mira leaves the copy as it is and tells you: then merge ${c.base} yourself and resolve the conflict, with the user if needed.`,
  `Files git does not track (dependencies, build output) are not in this copy: install or build them here if you need them.`,
  `When the user approves your work, they merge it with Merge in Mira, or ask you to: commit everything, then run git -C ${JSON.stringify(c.root)} merge --no-edit ${c.branch}.`
].join('\n')

/* a word for the agents working in a folder : Claude hears it through its hooks (with its next message, or after its next
   action), and the window shows it on the copy's bar */
function notify(cwd: string, text: string, kind: 'updated' | 'conflict' | 'merged'): void {
  // every agent of the folder finds it in its notes file ; Claude and Gemini also hear it through their hooks
  void addNote(cwd, text)
  for (const t of agentTerminals()) {
    if (!same(t.cwd, cwd)) continue
    try {
      const f = join(eventsDir(), `${t.id}.copy`)
      appendFileSync(f, `- ${text}\n`)
      const ctx = `Mira, about your copy of the project:\n${readFileSync(f, 'utf8')}`
      writeFileSync(f + '.tmp', JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: ctx } }))
      renameSync(f + '.tmp', f + '.json')
    } catch { /* the note is lost, the copy is not */ }
  }
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('copies:event', { cwd, text, kind })
}
// read by Claude's hooks : the notes waiting for this terminal, given once
export const copyHookCmd = () => `[ -n "$MIRA_PTY" ] && f="$MIRA_EVENTS/$MIRA_PTY.copy" && [ -f "$f" ] && { echo "Mira, about your copy of the project:"; cat "$f"; rm -f "$f" "$f.json"; } || true`
export const copyToolHookCmd = () => `[ -n "$MIRA_PTY" ] && f="$MIRA_EVENTS/$MIRA_PTY.copy" && [ -f "$f.json" ] && { cat "$f.json"; rm -f "$f" "$f.json"; } || true`

const tip = async (cwd: string, ref: string) => { const r = await git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]); return r.ok ? r.out : '' }
const contains = async (cwd: string, sha: string, ref = 'HEAD') => (await git(cwd, ['merge-base', '--is-ancestor', sha, ref])).ok
const subject = async (cwd: string, sha: string) => (await git(cwd, ['log', '-1', '--format=%h %s', sha])).out

/* the main branch moved : every copy of the project takes its new commits, and the project's folder takes a push made from a copy */
const tried = new Map<string, Set<string>>()
const running = new Set<string>()
async function sync(root: string): Promise<void> {
  if (running.has(root)) return
  running.add(root)
  try {
    const base = await baseOf(root)
    if (!base) return
    const local = await tip(root, base), remote = await tip(root, `origin/${base}`)
    // a copy pushed to the main branch : the project's folder follows, when it can without a merge
    if (remote && local && remote !== local && (await contains(root, local, remote))) {
      const r = await git(root, ['merge', '--ff-only', remote])
      if (r.ok) notify(root, `${base} moved on GitHub or was pushed from a copy, and this folder now has it (${await subject(root, remote)}).`, 'updated')
    }
    const head = await tip(root, base)
    for (const c of await copiesOf(root)) {
      // made from another branch than the one this folder is on now : left alone
      if (c.base !== base) continue
      // a merge already under way there (the agent is resolving one) is the agent's : Mira starts none over it
      if ((await git(c.cwd, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'])).ok) continue
      for (const sha of [...new Set([head, remote].filter(Boolean))]) {
        if (await contains(c.cwd, sha)) continue
        // a merge that failed is not tried again for the same commit : the agent was told once
        if (tried.get(c.cwd)?.has(sha)) continue
        const r = await git(c.cwd, ['merge', '--no-edit', '-m', `Merge the latest ${base} into ${c.branch} (Mira)`, sha])
        if (r.ok) { tried.delete(c.cwd); notify(c.cwd, `${base} moved and your copy is up to date with it (${await subject(c.cwd, sha)}).`, 'updated'); continue }
        tried.set(c.cwd, (tried.get(c.cwd) ?? new Set()).add(sha))
        const merging = (await git(c.cwd, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'])).ok
        if (merging) {
          const files = (await git(c.cwd, ['diff', '--name-only', '--diff-filter=U'])).out.split('\n').filter(Boolean)
          await git(c.cwd, ['merge', '--abort'])
          notify(c.cwd, `${base} moved, but its changes touch the same lines as yours (${files.slice(0, 8).join(', ') || 'several files'}). Your copy was left as it was: commit your work, then run git merge ${base} and resolve the conflict.`, 'conflict')
        } else {
          notify(c.cwd, `${base} moved, but your changes not committed yet touch the same files, so your copy was left as it was. Commit your work, then run git merge ${base}.`, 'conflict')
        }
      }
    }
  } finally { running.delete(root) }
}

/* a project with copies is watched : its branches (git's refs) change when a copy merges, commits or pushes */
const watched = new Map<string, { w: FSWatcher[]; poll: NodeJS.Timeout }>()
const following = new Set<string>()
async function follow(root: string): Promise<void> {
  if (watched.has(root) || following.has(root)) return
  // several tabs restored at once ask together : one follows
  following.add(root)
  const common = await git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  following.delete(root)
  if (!common.ok || watched.has(root)) return
  let t: NodeJS.Timeout | undefined
  const soon = () => { clearTimeout(t); t = setTimeout(() => void sync(root), 700) }
  const w: FSWatcher[] = []
  for (const p of [join(common.out, 'refs'), common.out]) {
    try { w.push(watch(p, { recursive: p.endsWith('refs') }, (_e, f) => { if (!f || /refs|packed-refs|HEAD/.test(String(f))) soon() })) } catch { /* the poll below still runs */ }
  }
  // a change the watcher missed is caught within half a minute ; what was pushed to GitHub (a pull request merged on the site)
  // is fetched every two minutes, then the watcher sees origin move and every copy takes it
  let n = 0
  watched.set(root, { w, poll: setInterval(() => { void sync(root); if (++n % 4 === 0) void fetchBase(root) }, 30_000) })
  void fetchBase(root)
}

/* the main branch from GitHub (or the project's own remote), with the user's own git sign-in : only for a project with copies,
   when Settings allows it, never asking for a password (a remote that needs one is skipped) */
async function fetchBase(root: string): Promise<void> {
  if (!getSettings().copiesFetch || !(await copiesOf(root)).length) return
  const base = await baseOf(root)
  if (!base || !(await git(root, ['remote', 'get-url', 'origin'])).ok) return
  await git(root, ['fetch', '--quiet', '--no-tags', 'origin', `${base}:refs/remotes/origin/${base}`])
}

/* the state of a copy, for its bar : what it would bring to the main branch, what it lacks of it, work not committed */
async function status(cwd: string) {
  const c = await copyAt(cwd)
  if (!c) return null
  const head = await tip(c.root, c.base)
  const count = async (range: string) => Number((await git(c.cwd, ['rev-list', '--count', range])).out) || 0
  return { ...c, ahead: head ? await count(`${head}..HEAD`) : 0, behind: head ? await count(`HEAD..${head}`) : 0, dirty: !!(await git(c.cwd, ['status', '--porcelain'])).out }
}

/* the copy's work goes into the main branch, in the project's folder ; then every other copy takes it */
async function merge(cwd: string): Promise<{ ok: boolean; message: string }> {
  const c = await copyAt(cwd)
  if (!c) return { ok: false, message: 'This folder is not a copy any more.' }
  if ((await git(c.cwd, ['status', '--porcelain'])).out) return { ok: false, message: 'Some changes are not committed yet: ask the agent to commit them first.' }
  if ((await baseOf(c.root)) !== c.base) return { ok: false, message: `The project's folder is not on ${c.base} any more.` }
  // a merge already under way in the project's folder is not Mira's to abort
  if ((await git(c.root, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'])).ok) return { ok: false, message: `A merge is already under way in the project's folder: finish it or abort it first.` }
  const r = await git(c.root, ['merge', '--no-edit', '-m', `Merge ${c.branch} (Mira)`, c.branch])
  if (r.ok) { notify(c.cwd, `Your work was merged into ${c.base}.`, 'merged'); notify(c.root, `The work of the copy ${c.branch} was merged into ${c.base}, in this folder.`, 'updated'); void sync(c.root); return { ok: true, message: `Merged into ${c.base}.` } }
  if ((await git(c.root, ['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'])).ok) {
    const files = (await git(c.root, ['diff', '--name-only', '--diff-filter=U'])).out.split('\n').filter(Boolean)
    await git(c.root, ['merge', '--abort'])
    return { ok: false, message: `It conflicts with ${c.base} in ${files.slice(0, 6).join(', ') || 'some files'}. Ask the agent to merge ${c.base} into its copy first.` }
  }
  return { ok: false, message: /overwritten|local changes/i.test(r.err) ? `Changes not committed in the project's folder touch the same files: commit them first.` : (r.err.split('\n')[0] || 'The merge did not go through.') }
}

/* the agent of a copy finished its turn : its committed work goes into the main branch by itself, or Mira asks first (Settings) */
async function finished(cwd: string): Promise<void> {
  const s = await status(cwd)
  if (!s || !s.ahead) return
  const say = (text: string, kind: 'ready' | 'conflict') => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('copies:event', { cwd, text, kind }) }
  if (getSettings().copiesMerge === 'ask') { say(`${s.ahead} commit${s.ahead > 1 ? 's' : ''} ready: merge into ${s.base}?`, 'ready'); return }
  if (s.dirty) { say(`The agent finished with changes not committed: ask it to commit them, then merge.`, 'conflict'); return }
  const r = await merge(cwd)
  if (!r.ok) say(r.message, 'conflict')
}

/* the copy is thrown away : its folder and its branch (the work not merged is lost, the window asks first) */
async function discard(cwd: string): Promise<{ ok: boolean; message: string }> {
  const c = await copyAt(cwd)
  if (!c) return { ok: false, message: 'This folder is not a copy any more.' }
  const r = await git(c.root, ['worktree', 'remove', '--force', c.cwd])
  if (!r.ok) return { ok: false, message: r.err.split('\n')[0] || 'The copy could not be removed.' }
  await git(c.root, ['branch', '-D', c.branch])
  return { ok: true, message: 'Copy deleted.' }
}

export function registerCopies(): void {
  ipcMain.handle('copies:prepare', (_e, root: string, agent: string) => prepare(root, agent).catch(() => null))
  ipcMain.handle('copies:status', (_e, cwd: string) => status(cwd).catch(() => null))
  ipcMain.handle('copies:merge', (_e, cwd: string) => merge(cwd))
  ipcMain.handle('copies:finished', (_e, cwd: string) => finished(cwd))
  ipcMain.handle('copies:discard', (_e, cwd: string) => discard(cwd))
  // a reopened Mira follows the projects whose copies came back with their tabs
  ipcMain.handle('copies:follow', async (_e, cwd: string) => { const c = await copyAt(cwd); if (c) void follow(c.root) })
}
