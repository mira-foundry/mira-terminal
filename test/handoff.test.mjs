// Leave and come back (src/main/handoff-core.ts), with a "server" that is a folder on this computer : its home is a folder of
// the test, and git reaches its store by path instead of over SSH
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { leave, comeBack, clean } from '../src/main/handoff-core.ts'

/* the server is a Linux machine, played here by a shell on this one. On Windows : Git's own bash (the bash found first
   may be WSL's, which sees other paths), with pwd giving Windows paths (D:/…) that git and Node read here too */
const WIN = process.platform === 'win32'
const BASH = WIN ? join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe') : 'bash'
const PRE = WIN ? 'pwd() { builtin pwd -W; }; ' : ''
// files as they are written, whatever git is set to do with line ends (Windows checks them out with CRLF)
Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'false' })

const ME = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@t' }
const sh = (cwd, cmd) => execFileSync(BASH, ['-c', cmd], { cwd, env: { ...process.env, ...ME }, encoding: 'utf8' }).trim()

function world() {
  const root = mkdtempSync(join(tmpdir(), 'mira-handoff-test-'))
  const home = join(root, 'server-home'), mac = join(root, 'mac', 'proj')
  mkdirSync(home, { recursive: true }); mkdirSync(mac, { recursive: true })
  sh(mac, 'git init -q -b main && printf "node_modules/\\n" > .gitignore && echo one > a.txt && echo keep > b.txt && echo gone > c.txt && git add -A && git commit -qm first')
  const remote = {
    sh: (command) => new Promise((resolve) => {
      const p = spawn(BASH, ['-c', PRE + command], { cwd: home, env: { ...process.env, HOME: home } })
      let out = '', err = ''
      p.stdout.on('data', (b) => { out += b }); p.stderr.on('data', (b) => { err += b })
      p.on('close', (code) => resolve({ ok: code === 0, out, err }))
    }),
    gitUrl: (path) => path
  }
  return { root, home, mac, remote, done: () => rmSync(root, { recursive: true, force: true }) }
}
const read = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : null)

test('leaving : the server gets the same commit and the same changed files, the user\'s project is untouched', async () => {
  const w = world()
  try {
    // changed, new, deleted, and an ignored folder
    writeFileSync(join(w.mac, 'a.txt'), 'one changed\n'); writeFileSync(join(w.mac, 'new.txt'), 'new\n'); rmSync(join(w.mac, 'c.txt'))
    mkdirSync(join(w.mac, 'node_modules')); writeFileSync(join(w.mac, 'node_modules', 'x.js'), 'x')
    sh(w.mac, 'git add a.txt')
    const before = sh(w.mac, 'git status --porcelain; git rev-parse HEAD; git stash list')
    const a = await leave(w.remote, w.mac, 'abc123', 'proj')
    assert.equal(sh(w.mac, 'git status --porcelain; git rev-parse HEAD; git stash list'), before, 'the project here is as it was, staged file included')
    assert.equal(read(join(a.worktree, 'a.txt')), 'one changed\n')
    assert.equal(read(join(a.worktree, 'new.txt')), 'new\n')
    assert.equal(read(join(a.worktree, 'c.txt')), null)
    assert.equal(existsSync(join(a.worktree, 'node_modules')), false, 'ignored files stay here')
    assert.equal(sh(a.worktree, 'git rev-parse HEAD'), a.head, 'same commit')
    assert.match(sh(a.worktree, 'git status --porcelain'), /a\.txt/, 'the changes are changes there too, not a commit')
  } finally { w.done() }
})

test('coming back with nothing changed here : the branch takes the server\'s commits, the files are the server\'s', async () => {
  const w = world()
  try {
    writeFileSync(join(w.mac, 'new.txt'), 'new\n'); rmSync(join(w.mac, 'c.txt'))
    mkdirSync(join(w.mac, 'node_modules')); writeFileSync(join(w.mac, 'node_modules', 'x.js'), 'x')
    const a = await leave(w.remote, w.mac, 'def456', 'proj')
    // the agent on the server : a commit, then more changes left uncommitted, a file deleted
    sh(a.worktree, 'echo two > a.txt && git add a.txt && git commit -qm "server work"')
    sh(a.worktree, 'echo more >> new.txt && echo fresh > fresh.txt && rm b.txt')
    const serverCommit = sh(a.worktree, 'git rev-parse HEAD')
    const r = await comeBack(w.remote, a, 'test')
    assert.deepEqual(r, { state: 'applied' })
    assert.equal(sh(w.mac, 'git rev-parse HEAD'), serverCommit, 'main moved forward to the server\'s commit')
    assert.equal(sh(w.mac, 'git symbolic-ref --short HEAD'), 'main')
    assert.equal(read(join(w.mac, 'a.txt')), 'two\n')
    assert.equal(read(join(w.mac, 'new.txt')), 'new\nmore\n')
    assert.equal(read(join(w.mac, 'fresh.txt')), 'fresh\n')
    assert.equal(read(join(w.mac, 'b.txt')), null)
    assert.equal(read(join(w.mac, 'c.txt')), null)
    assert.equal(read(join(w.mac, 'node_modules', 'x.js')), 'x', 'ignored files here are left alone')
    // what was not committed on the server is not committed here either
    const st = sh(w.mac, 'git status --porcelain')
    assert.match(st, /new\.txt/); assert.match(st, /fresh\.txt/); assert.match(st, /b\.txt/)
    await clean(w.remote, a)
    assert.equal(existsSync(a.worktree), false, 'the server\'s folder is gone')
    assert.equal(sh(w.mac, 'git for-each-ref refs/mira'), '', 'no ref of Mira left here')
  } finally { w.done() }
})

test('coming back after the project changed here : nothing here is touched, the server\'s work is on a branch', async () => {
  const w = world()
  try {
    const a = await leave(w.remote, w.mac, 'ghi789', 'proj')
    sh(a.worktree, 'echo server > a.txt && git commit -qam "server work" && echo loose > loose.txt')
    writeFileSync(join(w.mac, 'a.txt'), 'mine, meanwhile\n')
    const r = await comeBack(w.remote, a, 'test')
    assert.equal(r.state, 'kept')
    assert.equal(r.branch, 'mira/back-test')
    assert.equal(read(join(w.mac, 'a.txt')), 'mine, meanwhile\n', 'the user\'s file is as they left it')
    assert.equal(read(join(w.mac, 'loose.txt')), null)
    assert.equal(sh(w.mac, 'git rev-parse HEAD'), a.head, 'the branch did not move')
    assert.equal(sh(w.mac, 'git show mira/back-test:loose.txt'), 'loose', 'the server\'s uncommitted work is on the branch')
    assert.equal(sh(w.mac, 'git show mira/back-test^:a.txt'), 'server', 'and its commit under it')
  } finally { w.done() }
})

test('a folder that is not a repository, or has no commit, cannot leave', async () => {
  const w = world()
  try {
    const plain = join(w.root, 'plain'); mkdirSync(plain)
    await assert.rejects(leave(w.remote, plain, 'jkl012', 'plain'), /not a git repository/)
    const empty = join(w.root, 'empty'); mkdirSync(empty); sh(empty, 'git init -q')
    await assert.rejects(leave(w.remote, empty, 'mno345', 'empty'), /no commit yet/)
  } finally { w.done() }
})
