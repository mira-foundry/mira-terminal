/* Leave and come back : an agent's work moved from this computer to a server and back, kept apart from Electron so it can
   be tested with a server that is only a folder.

   Leaving : the project as it is now (its commits, and the files changed and not committed, new ones included, ignored ones
   left out) is taken as a snapshot commit, without touching the user's branch, index or files. It is pushed over SSH to a
   store of Mira's own on the server (~/mira-away/<name>.git) ; a folder of its own there (~/mira-away/<name>-<id>) is given
   the same commit and the same changed files, not committed, as here. The agent's conversation goes with it.

   Coming back : the server's folder is taken as a snapshot the same way and fetched. If nothing moved here meanwhile, this
   branch is brought forward to the commits made there, and the files are made what they are there. If something moved, the
   files here are left alone and the server's work is kept on a branch of its own. Nothing here is ever overwritten. */
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// how Mira reaches the server : a shell command there (bash), and git's way to push to it and fetch from it
export type Remote = {
  sh: (command: string, input?: Buffer) => Promise<{ ok: boolean; out: string; err: string }>
  gitUrl: (path: string) => string
  gitEnv?: NodeJS.ProcessEnv
}
// what is kept while an agent is away, to bring it back
export type Away = {
  id: string
  cwd: string          // the folder the agent worked in here
  head: string         // the commit it was on
  branch: string       // the branch it was on ('' : no branch)
  snap: string         // the snapshot commit taken when it left
  tree: string         // what the files were then
  store: string        // the server's store, an absolute path there
  worktree: string     // the agent's folder there
}

// the snapshot commits are Mira's own : they never reach the user's history unless the user keeps a branch of them
const SELF = { GIT_AUTHOR_NAME: 'Mira Terminal', GIT_AUTHOR_EMAIL: 'mira@localhost', GIT_COMMITTER_NAME: 'Mira Terminal', GIT_COMMITTER_EMAIL: 'mira@localhost' }
export const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
// Claude Code keeps a folder's conversations under the folder's path with every other character made a dash
export const claudeDir = (path: string) => path.replace(/[^A-Za-z0-9]/g, '-')

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<string> {
  return new Promise((resolve, reject) => execFile('git', ['-C', cwd, ...args], { env: { ...process.env, ...env }, maxBuffer: 1 << 24, timeout: 300000 }, (e, out, err) => {
    if (e) reject(new Error(String(err || e.message).trim().split('\n').pop() || 'git failed')); else resolve(String(out).trim())
  }))
}
const tryGit = (cwd: string, args: string[], env?: NodeJS.ProcessEnv) => git(cwd, args, env).catch(() => '')

/* the files as they are now, as a tree, in an index of its own : the user's index is not touched */
async function treeNow(cwd: string, head: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'mira-away-'))
  const env = { GIT_INDEX_FILE: join(dir, 'index') }
  try {
    if (head) await git(cwd, ['read-tree', head], env)
    await git(cwd, ['add', '-A', '--', ':/'], env)
    return await git(cwd, ['write-tree'], env)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

// where this folder is : its commit and branch ('' when it has no commit yet)
async function position(cwd: string): Promise<{ head: string; branch: string }> {
  return { head: await tryGit(cwd, ['rev-parse', '--verify', '-q', 'HEAD']), branch: await tryGit(cwd, ['symbolic-ref', '-q', '--short', 'HEAD']) }
}

/* Leaving. id : a short id of letters and digits ; name : the project's name, letters, digits, dots and dashes.
   Returns what is kept until it comes back, and the server's home folder */
export async function leave(remote: Remote, cwd: string, id: string, name: string): Promise<Away> {
  if (!/^[a-z0-9]{6,20}$/.test(id) || !/^[A-Za-z0-9._-]{1,80}$/.test(name)) throw new Error('Bad id or name')
  if (!(await tryGit(cwd, ['rev-parse', '--git-dir']))) throw new Error('This folder is not a git repository: Mira moves an agent\'s work with git')
  const { head, branch } = await position(cwd)
  if (!head) throw new Error('This repository has no commit yet: make a first one, then try again')
  const tree = await treeNow(cwd, head)
  const snap = await git(cwd, ['commit-tree', tree, '-p', head, '-m', 'Mira: the work in progress when you left'], SELF)
  // kept here until it comes back, so git never throws it away
  await git(cwd, ['update-ref', `refs/mira/away/${id}`, snap])
  // the store and the folder on the server ; its home, to know the absolute paths
  const made = await remote.sh(`set -e; mkdir -p ~/mira-away; [ -d ~/mira-away/${name}.git ] || git init -q --bare ~/mira-away/${name}.git; cd ~/mira-away/${name}.git && pwd`)
  const store = made.out.trim().split('\n').pop() ?? ''
  // an absolute path : /home/… on a Linux server (C:/… when the tests play the server on Windows)
  if (!made.ok || !/^(\/|[A-Za-z]:\/)/.test(store)) throw new Error(`The server could not make a place for the project: ${made.err.trim() || made.out.trim()}`.trim())
  const worktree = store.replace(/\.git$/, `-${id}`)
  await git(cwd, ['push', '-q', remote.gitUrl(store), `${snap}:refs/mira/away/${id}`], remote.gitEnv)
  /* the folder there : on the same commit, with the files changed here changed there too, not committed (read-tree goes
     from the commit's files to the snapshot's, deleted files included ; reset leaves them as changes) */
  const set = await remote.sh(`set -e; git -C ${q(store)} worktree add -q --detach ${q(worktree)} ${head}; cd ${q(worktree)}; git read-tree -m -u ${head} ${snap}; git reset -q`)
  if (!set.ok) throw new Error(`The server could not set up the project's folder: ${set.err.trim() || set.out.trim()}`.trim())
  return { id, cwd, head, branch, snap, tree, store, worktree }
}

export type Back = { state: 'applied' } | { state: 'kept'; branch: string; why: string }

/* Coming back : the work done on the server is brought here. stamp : how the kept branch is named when it cannot be put in place */
export async function comeBack(remote: Remote, a: Away, stamp: string): Promise<Back> {
  // the server's folder as it is now : its last commit, and a snapshot of its files over it
  const r = await remote.sh(`set -e; cd ${q(a.worktree)}; I=$(mktemp); trap 'rm -f "$I"' EXIT; export GIT_INDEX_FILE="$I"; git read-tree HEAD; git add -A -- :/; T=$(git write-tree); unset GIT_INDEX_FILE; `
    + `H=$(git rev-parse HEAD); F=$(GIT_AUTHOR_NAME='Mira Terminal' GIT_AUTHOR_EMAIL=mira@localhost GIT_COMMITTER_NAME='Mira Terminal' GIT_COMMITTER_EMAIL=mira@localhost git commit-tree "$T" -p "$H" -m 'Mira: the work in progress on the server'); git update-ref refs/mira/back/${a.id} "$F"; echo "MIRA $H $F"`)
  const m = /MIRA ([0-9a-f]{40}) ([0-9a-f]{40})/.exec(r.out)
  if (!r.ok || !m) throw new Error(`The server could not take its work: ${r.err.trim() || r.out.trim()}`.trim())
  const [, last, snap] = m
  await git(a.cwd, ['fetch', '-q', remote.gitUrl(a.store), `+refs/mira/back/${a.id}:refs/mira/back/${a.id}`], remote.gitEnv)
  const now = await position(a.cwd)
  const moved = now.head !== a.head || now.branch !== a.branch || (await treeNow(a.cwd, now.head)) !== a.tree
  const forward = last === a.head || !!(await git(a.cwd, ['merge-base', '--is-ancestor', a.head, last]).then(() => 'yes', () => ''))
  if (moved || !forward) {
    // the server's work, commits and changed files, on a branch of its own ; nothing here is touched
    const branch = `mira/back-${stamp}`
    await git(a.cwd, ['branch', '-f', branch, snap])
    await tryGit(a.cwd, ['update-ref', '-d', `refs/mira/back/${a.id}`])
    return { state: 'kept', branch, why: moved ? 'The project changed here while the agent was away' : 'The server\'s commits do not follow this branch' }
  }
  // the branch goes forward to the server's commits (checked against where it was : nothing else moves it)
  if (last !== a.head) {
    if (a.branch) await git(a.cwd, ['update-ref', `refs/heads/${a.branch}`, last, a.head])
    else await git(a.cwd, ['update-ref', '--no-deref', 'HEAD', last, a.head])
  }
  // the files go from what they were when it left to what they are on the server, in an index of their own ; then the index follows the commit
  const dir = mkdtempSync(join(tmpdir(), 'mira-back-'))
  const env = { GIT_INDEX_FILE: join(dir, 'index') }
  try {
    await git(a.cwd, ['read-tree', a.tree], env)
    await git(a.cwd, ['update-index', '-q', '--refresh'], env).catch(() => '')
    await git(a.cwd, ['read-tree', '-m', '-u', a.tree, `${snap}^{tree}`], env)
  } finally { rmSync(dir, { recursive: true, force: true }) }
  await git(a.cwd, ['read-tree', last])
  await tryGit(a.cwd, ['update-ref', '-d', `refs/mira/back/${a.id}`])
  return { state: 'applied' }
}

// once back : the folder and the refs on the server, and the ref kept here
export async function clean(remote: Remote, a: Away): Promise<void> {
  await remote.sh(`git -C ${q(a.store)} worktree remove --force ${q(a.worktree)}; git -C ${q(a.store)} update-ref -d refs/mira/away/${a.id}; git -C ${q(a.store)} update-ref -d refs/mira/back/${a.id}; true`)
  await tryGit(a.cwd, ['update-ref', '-d', `refs/mira/away/${a.id}`])
}
