/* Servers : machines you rent, reached over SSH. One is added from its address alone : a key that already opens it, or
   its password typed once in Mira, used to add this computer's SSH key to the server and not kept. Its terminals and
   agents then run there in tmux. mira-serve (remote/), which keeps agents working while this computer is closed and lets
   a phone drive them, is set up afterwards, in a terminal tab you can see and answer. Every SSH call shares one
   connection (ControlMaster). Mira keeps no password. */
import { writeWhole } from './atomic'
import { app, ipcMain, safeStorage } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import QRCode from 'qrcode'
import { isKnown, listProjects } from './projects'

// plain : a server reached over SSH only, nothing installed on it (no mira-serve, no phone) ; its terminals live in tmux
// models : the local models Ollama holds on it, each one a chat to open ; commands : the user's own (another model, another tool), by name
// ssh : user@host (or an alias of ~/.ssh/config) ; sshPort when it is not 22 ; key : the private key that opens it, when Mira added one or the user named one
// pod : a pod rented by the hour (RunPod), by the id it has at its provider : Mira can stop it from the inside, so it is no longer billed.
// ollama : Ollama is to be put back before its models show : 'missing' when its models are kept in /workspace/ollama but the program is gone (a pod
//   started again keeps only /workspace), 'stopped' when it is installed and does not answer
//   relay : its address at the provider's SSH relay (and the key that opens it), which stays the same when the pod starts again on another port
export type Server = { id: string; name: string; ssh: string; sshPort?: number; key?: string; token: string; port: number; urls: { kind: string; name: string; url: string }[]; agents: Record<string, boolean>; models?: string[]; remote?: boolean; commands?: { name: string; run: string }[]; pod?: { id: string; relay?: string; relayKey?: string }; ollama?: 'missing' | 'stopped'; addedAt: number; plain?: boolean }
const file = () => join(app.getPath('userData'), 'servers.json')
const load = (): Server[] => { try { return JSON.parse(readFileSync(file(), 'utf8')) as Server[] } catch { return [] } }
const save = (l: Server[]) => writeWhole(file(), JSON.stringify(l, null, 1), 0o600)
export const listServers = (): Server[] => load()
const shown = ({ token: _t, key: _k, ...s }: Server) => ({ ...s, pod: s.pod && { id: s.pod.id, relay: s.pod.relay } })

const remoteDir = () => (app.isPackaged ? join(process.resourcesPath, 'remote') : join(app.getAppPath(), 'remote'))
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const word = (s: string) => (/^[A-Za-z0-9._/:@-]+$/.test(s) ? s : q(s))
const control = () => { const d = join(homedir(), '.ssh'); mkdirSync(d, { recursive: true, mode: 0o700 }); return join(d, 'mira-%r@%h-%p') }
const opts = () => ['-o', 'ControlMaster=auto', '-o', `ControlPath=${control()}`, '-o', 'ControlPersist=20m', '-o', 'ServerAliveInterval=30', '-o', 'ConnectTimeout=10']
/* where a server is : who@host, its port and its key, as ssh takes them */
type Target = { dest: string; port?: number; key?: string }
const of = (s: Server): Target => ({ dest: s.ssh, port: s.sshPort, key: s.key })
const args = (t: Target) => [...opts(), ...(t.port ? ['-p', String(t.port)] : []), ...(t.key ? ['-i', t.key] : [])]
const argsText = (t: Target) => args(t).map(word).join(' ')
const run = (cmd: string, a: string[], o: { timeout?: number; env?: NodeJS.ProcessEnv } = {}) => new Promise<{ ok: boolean; out: string; err: string }>((resolve) =>
  execFile(cmd, a, { timeout: o.timeout ?? 20000, maxBuffer: 1 << 20, env: o.env }, (e, out, err) => resolve({ ok: !e, out: String(out ?? ''), err: String(err ?? '') })))
/* a command on the server, without asking anything (keys, or the connection a terminal tab opened) */
const sshRun = async (t: Target, command: string, timeout = 20000, more: string[] = []) => {
  const r = await run('ssh', [...args(t), '-o', 'BatchMode=yes', ...more, t.dest, command], { timeout })
  return { ok: r.ok, out: r.out || r.err, err: r.err }
}

/* a tab's command for a session on the server, in tmux when the server has it (see servers:open) */
function tmuxTab(s: Server, path: string | undefined, run: string, name: string): string {
  const dir = path ? q(path) : '~'
  const shell = `MIRA_CD="$PWD" PROMPT_COMMAND='[ -n "$MIRA_CD" ] && { cd "$MIRA_CD" 2>/dev/null; unset MIRA_CD; }' exec "\${SHELL:-/bin/sh}"`
  const then = `cd ${dir} 2>/dev/null; ${run ? `${run}; ` : ''}${shell}`
  const inner = `cd ${dir} 2>/dev/null || cd ~; if command -v tmux >/dev/null 2>&1; then exec tmux new-session -A -s ${name} -c "$PWD" ${q(then)} \\; set-option status off \\; set-option mouse on \\; set-option -s set-clipboard external; else ${run ? `${run}; ` : ''}${shell}; fi`
  return `ssh -t ${argsText(of(s))} ${s.ssh} ${q(`bash -lc ${q(inner)}`)}`
}
/* a command on the server that may read a file on its input and print a long one (a conversation) */
function sshFull(t: Target, command: string, input?: Buffer, timeout = 180000): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((resolve) => {
    const c = spawn('ssh', [...args(t), '-o', 'BatchMode=yes', t.dest, command], { stdio: ['pipe', 'pipe', 'pipe'] })
    const out: Buffer[] = [], err: Buffer[] = []
    let size = 0
    c.stdout.on('data', (b: Buffer) => { size += b.length; if (size > 512 * 2 ** 20) c.kill(); else out.push(b) })
    c.stderr.on('data', (b: Buffer) => err.push(b))
    const end = setTimeout(() => c.kill(), timeout)
    c.on('error', () => { clearTimeout(end); resolve({ ok: false, out: '', err: 'ssh could not start' }) })
    c.on('close', (code) => { clearTimeout(end); resolve({ ok: code === 0, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }) })
    c.stdin.on('error', () => { /* the connection closed first : the exit code says it */ })
    c.stdin.end(input ?? Buffer.alloc(0))
  })
}
/* What Mira needs to move an agent's work to a server and back (handoff.ts) : a command there, git's way there over the same
   SSH connection, and a tab's command for a tmux session there */
export function serverAccess(id: string) {
  const s = load().find((x) => x.id === id)
  if (!s) return null
  const t = of(s)
  return {
    name: s.name,
    sh: (command: string, input?: Buffer) => sshFull(t, `bash -lc ${q(command)}`, input),
    gitUrl: (path: string) => `ssh://${s.ssh}${path}`,
    gitEnv: { GIT_SSH_COMMAND: ['ssh', ...args(t), '-o', 'BatchMode=yes'].map(word).join(' ') },
    tab: (path: string, run: string, name: string) => tmuxTab(s, path, run, name)
  }
}
/* What the user wrote or pasted, read as a server : an address (203.0.113.7), who@address, address:port, or the whole
   ssh command a provider shows (ssh root@203.0.113.7 -p 2222 -i ~/.ssh/key). Nothing a shell would read as more. */
const TAKES_VALUE = new Set(['-o', '-F', '-J', '-L', '-R', '-D', '-b', '-c', '-e', '-m', '-S', '-W', '-w', '-E', '-I', '-Q', '-B'])
const BAD_ADDRESS = 'Write the address your provider gave you, for example 203.0.113.7'
export function parseTarget(input: string): { user?: string; host: string; port?: number; key?: string } | { error: string } {
  const words = input.trim().split(/\s+/).filter(Boolean)
  if (words[0] === 'ssh') words.shift()
  let user: string | undefined, host = '', port: number | undefined, key: string | undefined
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    if (w === '-p' || w === '-i' || w === '-l') { const v = words[++i]; if (!v) return { error: BAD_ADDRESS }; if (w === '-p') port = Number(v); else if (w === '-i') key = v; else user = v }
    else if (/^-p\d+$/.test(w)) port = Number(w.slice(2))
    else if (TAKES_VALUE.has(w)) i++
    else if (!w.startsWith('-') && !host) host = w
  }
  host = host.replace(/^ssh:\/\//, '').replace(/\/$/, '')
  const at = host.lastIndexOf('@')
  if (at >= 0) { user = host.slice(0, at); host = host.slice(at + 1) }
  let m: RegExpExecArray | null
  if ((m = /^\[([0-9A-Fa-f:.]+)\](?::(\d+))?$/.exec(host))) { host = m[1]; if (m[2]) port = Number(m[2]) }
  else if ((m = /^([^:]+):(\d+)$/.exec(host))) { host = m[1]; port = Number(m[2]) }
  const name = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
  if (!(name.test(host) || (host.includes(':') && /^[0-9A-Fa-f:.]+$/.test(host)))) return { error: BAD_ADDRESS }
  if (user !== undefined && !name.test(user)) return { error: BAD_ADDRESS }
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) return { error: 'A port is a number between 1 and 65535' }
  if (key !== undefined) {
    key = resolve(key.startsWith('~/') ? join(homedir(), key.slice(2)) : key)
    if (!/^[A-Za-z0-9._/ @+-]+$/.test(key) || !existsSync(key)) return { error: `Mira does not find the key file ${key} on this computer` }
  }
  return { user, host, port: port === 22 ? undefined : port, key }
}
// the user ssh would take for this host : the one of ~/.ssh/config, or this computer's own
const configUser = async (host: string) => /^user (.+)$/m.exec((await run('ssh', ['-G', host], { timeout: 5000 })).out)?.[1] ?? ''

/* why ssh could not sign in, read from what it says */
type Why = 'relay' | 'notfound' | 'hostkey' | 'refused' | 'silent' | 'password' | 'keyonly' | 'other'
const why = (e: string): Why =>
  /support PTY/i.test(e) ? 'relay'
    : /Could not resolve hostname|Name or service not known|nodename nor servname/i.test(e) ? 'notfound'
    : /HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(e) ? 'hostkey'
    : /Connection refused/i.test(e) ? 'refused'
    : /timed out|No route to host|Network is unreachable/i.test(e) ? 'silent'
    : /Too many authentication failures/i.test(e) ? 'password'
    : /Permission denied/i.test(e) ? (/Permission denied \([^)]*(password|keyboard-interactive)/i.test(e) ? 'password' : 'keyonly')
    : 'other'
// a relay that only opens a terminal typed by hand (RunPod's ssh.runpod.io) : Mira runs commands on a server, which it refuses
const RELAY = "This command goes through your provider's SSH relay, which only opens a terminal typed by hand: Mira cannot work through it. In the pod's Connect tab, copy the other command, SSH over exposed TCP (ssh root@… -p …), and paste it here. If it is not offered, the pod needs a public IP and its port 22 exposed (TCP)."
const isRelay = (host: string) => host === 'ssh.runpod.io'
const explain = (w: Why, host: string, port: number | undefined, err: string) =>
  w === 'relay' ? RELAY
    : w === 'notfound' ? `No server is called ${host}. Use the IP address your provider gave you, like 203.0.113.7: the name after @ in the server's own prompt is not an address.`
    : w === 'hostkey' ? `${host} answers with another identity than the last time, as a reinstalled server does. If you reinstalled it, run ssh-keygen -R ${host} in a terminal, then connect again.`
    : w === 'refused' ? (port ? `Nothing answers SSH on port ${port} of ${host}. On a pod or a container, the SSH server is often not started: start it there (openssh-server), then connect again.` : `${host} refuses SSH on port 22. If your provider gave another port, write it after the address: ${host}:2222.`)
    : w === 'silent' ? `${host} does not answer. Check the address, and that the server is started.`
    : w === 'keyonly' ? `${host} only takes an SSH key, and it knows none of this computer's keys. Add this key in your provider's panel (SSH keys), then connect again.`
    : `Mira could not connect. SSH says: ${err.trim().split('\n').filter((l) => l.trim() && !/^Warning: Permanently added|^\*\* /.test(l)).pop()?.slice(0, 200) || 'nothing'}`

/* This computer's SSH key, the one Mira adds to a server : the user's own when it opens without asking (no passphrase,
   or held by the agent), else one made for it. Mira keeps no secret : the key is in ~/.ssh, like any ssh key. */
async function ownKey(): Promise<{ key: string; pub: string } | null> {
  const dir = join(homedir(), '.ssh')
  const pub = (k: string) => { try { const l = readFileSync(`${k}.pub`, 'utf8').trim().split(/\s+/); return /^[a-z0-9@.-]+$/.test(l[0]) && /^[A-Za-z0-9+/=]+$/.test(l[1] ?? '') ? `${l[0]} ${l[1]}` : '' } catch { return '' } }
  const held = (await run('ssh-add', ['-L'], { timeout: 5000 })).out
  for (const n of ['id_ed25519', 'id_ecdsa', 'id_rsa', 'mira_ed25519']) {
    const k = join(dir, n), p = existsSync(k) ? pub(k) : ''
    if (p && (held.includes(p.split(' ')[1]) || (await run('ssh-keygen', ['-y', '-P', '', '-f', k], { timeout: 5000 })).ok)) return { key: k, pub: p }
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const k = join(dir, existsSync(join(dir, 'id_ed25519')) ? 'mira_ed25519' : 'id_ed25519')
  if (existsSync(k) || !(await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'mira-terminal', '-f', k])).ok) return null
  const p = pub(k)
  return p ? { key: k, pub: p } : null
}
/* Signed in once with the password, to add this computer's key to the server : after that the key opens it and the
   password is never asked again. ssh reads the password from a helper that only this call can answer ; it is not kept. */
async function addKey(t: Target, host: string, password: string): Promise<{ key?: string; error?: string; wrong?: boolean }> {
  if (process.platform === 'win32') return { error: 'On Windows, Mira connects with an SSH key only. Add your key to the server, then connect again.' }
  const own = await ownKey()
  if (!own) return { error: 'Mira could not make an SSH key on this computer (ssh-keygen).' }
  const dir = mkdtempSync(join(tmpdir(), 'mira-ask-')), ask = join(dir, 'ask.sh')
  writeFileSync(ask, '#!/bin/sh\nprintf \'%s\\n\' "$MIRA_SSH_PASSWORD"\n', { mode: 0o700 })
  const blob = own.pub.split(' ')[1]
  const add = `umask 077; mkdir -p ~/.ssh && f=~/.ssh/authorized_keys && touch "$f" && { grep -qF ${q(blob)} "$f" || { [ -z "$(tail -c1 "$f")" ] || echo >> "$f"; echo ${q(`${own.pub} mira-terminal`)} >> "$f"; }; } && echo MIRA-KEY-OK`
  const r = await run('ssh', ['-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'PubkeyAuthentication=no', '-o', 'PreferredAuthentications=password,keyboard-interactive', '-o', 'NumberOfPasswordPrompts=1', '-o', 'ControlPath=none',
    ...(t.port ? ['-p', String(t.port)] : []), t.dest, `sh -c ${q(add)}`],
  { timeout: 30000, env: { ...process.env, SSH_ASKPASS: ask, SSH_ASKPASS_REQUIRE: 'force', DISPLAY: process.env.DISPLAY || ':0', MIRA_SSH_PASSWORD: password } })
  rmSync(dir, { recursive: true, force: true })
  if (r.out.includes('MIRA-KEY-OK')) return { key: own.key }
  if (/Permission denied/i.test(r.err)) return { wrong: true, error: `The server refused this password for ${t.dest}. Check the user name too: some providers sign you in as ubuntu or debian, not root.` }
  return { error: explain(why(r.err), host, t.port, r.err) }
}

/* A pod reached through its provider's relay (RunPod's ssh.runpod.io : the first command its Connect tab shows, opened by
   the key of the account). The relay only gives a terminal, so Mira types into it, once : this computer's key is added
   to the pod, its SSH server is started if it is not, and the pod says where it answers directly (its public address
   and the port given to its port 22). Everything after that goes there. The mark is written in two pieces, so that the
   terminal's echo of what was typed is not read as the answer */
async function viaRelay(dest: string, key?: string): Promise<{ host: string; port: number; pod: string; key: string } | { error: string }> {
  const own = await ownKey()
  if (!own) return { error: 'Mira could not make an SSH key on this computer (ssh-keygen).' }
  const script = `stty -echo 2>/dev/null; ${POD_ENV}; mkdir -p ~/.ssh && chmod 700 ~/.ssh && f=~/.ssh/authorized_keys && touch "$f" && chmod 600 "$f" && { grep -qF ${q(own.pub.split(' ')[1])} "$f" || { [ -z "$(tail -c1 "$f")" ] || echo >> "$f"; echo ${q(`${own.pub} mira-terminal`)} >> "$f"; }; }; pgrep -x sshd >/dev/null 2>&1 || service ssh start >/dev/null 2>&1; echo "MIRA""-DIRECT [$RUNPOD_PUBLIC_IP] [$RUNPOD_TCP_PORT_22] [$RUNPOD_POD_ID]"; exit`
  const out = await new Promise<string>((res) => {
    const c = spawn('ssh', ['-tt', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=10', '-o', 'ControlPath=none', ...(key ? ['-i', key] : []), dest], { stdio: ['pipe', 'pipe', 'pipe'] })
    let o = ''
    const end = setTimeout(() => c.kill(), 30000)
    c.stdout.on('data', (d) => { o += String(d); if (/MIRA-DIRECT \[/.test(o)) setTimeout(() => c.kill(), 500) })
    c.stderr.on('data', (d) => { o += String(d) })
    c.on('error', () => res(o)); c.on('close', () => { clearTimeout(end); res(o) })
    c.stdin.on('error', () => { /* the relay closed first : what it said tells why */ })
    c.stdin.write(`${script}\n`)
  })
  const m = /MIRA-DIRECT \[([0-9.]*)\] \[(\d*)\] \[([A-Za-z0-9-]*)\]/.exec(out)
  if (!m) return { error: /Permission denied/i.test(out) ? "RunPod's relay refuses this computer's SSH key. Add the key to your RunPod account (Settings, SSH Public Keys), then connect again." : /not found|not running|no such|exited/i.test(out) ? 'RunPod says this pod is not running. Start it at RunPod, then connect again.' : 'Mira could not reach this pod through RunPod. Check that it is started.' }
  if (!m[1] || !m[2]) return { error: 'This pod has no public address for SSH. At RunPod, edit the pod and expose its TCP port 22 (and choose a public IP), then connect again.' }
  return { host: m[1], port: Number(m[2]), pod: m[3], key: own.key }
}

// the agents a server can run, by Mira's id : the command that starts each
const SERVER_AGENTS: Record<string, string> = { claude: 'claude', codex: 'codex', gemini: 'gemini', cursor: 'cursor-agent', copilot: 'copilot', grok: 'grok', antigravity: 'agy' }
/* What a RunPod pod knows about itself (its id, the key its own runpodctl uses) is in the environment of the container's
   first process : a shell opened over SSH does not always have it, so it is read from there */
const POD_ENV = `while IFS= read -r -d '' v; do case "$v" in RUNPOD_*) export "$v";; esac; done 2>/dev/null < /proc/1/environ`
// which of them are installed, read in a login shell so they are found where the user installed them ; and the pod's id, when the server is a pod that can stop itself
const FIND_AGENTS = `bash -lc ${q(Object.entries(SERVER_AGENTS).map(([id, c]) => `command -v ${c} >/dev/null 2>&1 && echo ${id}`).join('; ') + `; command -v ollama >/dev/null 2>&1 && ollama list 2>/dev/null | awk 'NR>1{print "MODEL:"$1}'; if command -v ollama >/dev/null 2>&1; then ollama list >/dev/null 2>&1 || echo OLLAMA:stopped; elif [ -d /workspace/ollama ]; then echo OLLAMA:missing; fi; ${POD_ENV}; [ -n "$RUNPOD_POD_ID" ] && command -v runpodctl >/dev/null 2>&1 && { echo "POD:$RUNPOD_POD_ID"; [ -n "$RUNPOD_API_KEY" ] && echo "PODKEY:$RUNPOD_API_KEY"; }; echo MIRA-OK`)}`
// what that answer holds : the agents installed, the models Ollama serves there, and the pod it is
const detect = (out: string) => {
  const found = out.split(/\s+/)
  const pod = found.find((w) => /^POD:[A-Za-z0-9-]{4,60}$/.test(w))?.slice(4)
  // the key the pod itself holds for its provider's API (the one its runpodctl uses) : kept apart, encrypted, never in servers.json
  const podOwnKey = found.find((w) => /^PODKEY:[A-Za-z0-9_.-]{20,300}$/.test(w))?.slice(7)
  return { agents: Object.fromEntries(Object.keys(SERVER_AGENTS).map((id) => [id, found.includes(id)])), models: found.filter((w) => /^MODEL:[A-Za-z0-9][A-Za-z0-9._:/-]{0,80}$/.test(w)).map((w) => w.slice(6)), pod: pod ? { id: pod } : undefined, podOwnKey, ollama: found.includes('OLLAMA:missing') ? ('missing' as const) : found.includes('OLLAMA:stopped') ? ('stopped' as const) : undefined }
}
/* Ollama put back on a server, typed in a tab the user sees : installed with its own script when it is missing, then
   started, and left running after the tab closes. It ends on the models it holds. On a pod, only /workspace is kept when
   it stops : the models live in /workspace/ollama when that volume lets a file's permissions be changed, which Ollama
   needs to record a model. A network volume that does not (seen : RunPod's, an object store) only keeps a copy : the
   models are copied from it to the server's own disk before Ollama starts, and back to it by OLLAMA_KEEP */
const OLLAMA_START = `command -v ollama >/dev/null 2>&1 || curl -fsSL https://ollama.com/install.sh | sh; if ! ollama list >/dev/null 2>&1; then if [ -d /workspace ] && [ -w /workspace ]; then if touch /workspace/.mira-chmod 2>/dev/null && chmod 600 /workspace/.mira-chmod 2>/dev/null; then mkdir -p /workspace/ollama && export OLLAMA_MODELS=/workspace/ollama; elif [ -d /workspace/ollama/blobs ]; then echo "Copying the models kept in /workspace to this server's own disk: a few minutes for a large model..."; mkdir -p ~/.ollama/models && cp -rn /workspace/ollama/. ~/.ollama/models/ 2>/dev/null; fi; rm -f /workspace/.mira-chmod; fi; nohup ollama serve > "$HOME/ollama.log" 2>&1 & disown; for i in $(seq 1 30); do ollama list >/dev/null 2>&1 && break; sleep 1; done; fi; echo; if ollama list >/dev/null 2>&1; then echo "Ollama is running. Its models:"; ollama list; else echo "Ollama did not start: see ~/ollama.log"; fi`
/* the models on the server's own disk copied to /workspace/ollama, where a pod keeps them when it stops : only what is
   not there yet. Nothing to do when Ollama already works in /workspace */
const OLLAMA_KEEP = `if [ -d ~/.ollama/models/blobs ] && [ -d /workspace ] && [ -w /workspace ]; then mkdir -p /workspace/ollama && cp -rn ~/.ollama/models/. /workspace/ollama/ 2>/dev/null; fi; true`

/* mira-serve packed for the server : its files, without node_modules */
function pack(): Promise<{ archive: string; script: string }> {
  const dir = join(tmpdir(), `mira-serve-${randomBytes(4).toString('hex')}`)
  mkdirSync(dir, { recursive: true })
  const archive = join(dir, 'mira-serve.tgz'), script = join(dir, 'mira-install.sh')
  copyFileSync(join(remoteDir(), 'install.sh'), script)
  return new Promise((resolve, reject) => execFile('tar', ['-czf', archive, '-C', remoteDir(), 'core.mjs', 'serve.mjs', 'tasks.mjs', 'transcripts.mjs', 'usage.mjs', 'tailnet.mjs', 'package.json', 'web'], (e) => (e ? reject(e) : resolve({ archive, script }))))
}

// when each pod's relay was last asked where the pod is
const asked = new Map<string, number>()
// the pods Mira has just started, and until when : their relay is asked often, since they are about to answer
const starting = new Map<string, number>()
/* The RunPod API key, the one secret Mira keeps : a pod that is stopped cannot be asked to start itself, only its
   provider can. It is written encrypted by the system's keychain (safeStorage), read only to start a pod, and sent
   nowhere but to RunPod's API */
const podKeyFile = () => join(app.getPath('userData'), 'runpod.key')
const podKey = (): string => { try { return safeStorage.decryptString(readFileSync(podKeyFile())) } catch { return '' } }
/* The key a pod holds itself, read while it runs and kept the same way : tried first to start it again, so that the
   user is asked for a key of their account only if RunPod refuses this one */
const ownPodKeyFile = (id: string) => join(app.getPath('userData'), `runpod-${id.replace(/[^a-z0-9]/gi, '')}.key`)
const keepOwnPodKey = (id: string, key?: string) => { try { if (key && safeStorage.isEncryptionAvailable()) writeFileSync(ownPodKeyFile(id), safeStorage.encryptString(key), { mode: 0o600 }) } catch { /* not kept : the user's key is asked instead */ } }
const ownPodKey = (id: string): string => { try { return safeStorage.decryptString(readFileSync(ownPodKeyFile(id))) } catch { return '' } }

export function registerServers(): void {
  ipcMain.handle('servers:list', () => load().map(shown))
  /* Add a server : the address is tried at once. A key that already opens it : done. If it asks a password, the answer
     says so and the next call brings it ; it is used once, to add this computer's key. A server seen for the first time
     is trusted as it is (what answering "yes" to ssh does) ; one whose identity changed is refused. */
  ipcMain.handle('servers:add', async (_e, input: string, password?: string, remote?: boolean, replace?: string) => {
    if (typeof input !== 'string' || input.length > 600) return { error: BAD_ADDRESS }
    const p = parseTarget(input)
    if ('error' in p) return { error: p.error }
    // a pod's relay command : Mira goes through it once, to be let in at the pod's own address
    let relay: { relay: string; relayKey?: string } | undefined
    if (isRelay(p.host)) {
      if (!p.user) return { error: RELAY }
      const d = await viaRelay(`${p.user}@${p.host}`, p.key)
      if ('error' in d) return { error: d.error }
      relay = { relay: `${p.user}@${p.host}`, relayKey: p.key }
      p.host = d.host; p.user = 'root'; p.port = d.port === 22 ? undefined : d.port; p.key = d.key
    }
    const t: Target = { dest: p.user ? `${p.user}@${p.host}` : (await configUser(p.host)) === userInfo().username ? `root@${p.host}` : p.host, port: p.port, key: p.key }
    const trust = ['-o', 'StrictHostKeyChecking=accept-new']
    let r = await sshRun(t, FIND_AGENTS, 25000, trust)
    if (!r.ok || !r.out.includes('MIRA-OK')) {
      // what ssh said, and what the other end printed in place of an answer
      const said = `${r.out}\n${r.err}`
      const w = why(said)
      if (w !== 'password') return { error: explain(w, p.host, p.port, r.err || r.out), pubkey: w === 'keyonly' ? (await ownKey())?.pub : undefined }
      if (typeof password !== 'string' || !password) return { need: 'password' as const, who: t.dest }
      const k = await addKey(t, p.host, password)
      if (!k.key) return { error: k.error, need: k.wrong ? ('password' as const) : undefined, who: t.dest }
      t.key = k.key
      r = await sshRun(t, FIND_AGENTS, 25000, trust)
      if (!r.ok || !r.out.includes('MIRA-OK')) return { error: `The password is right, but ${p.host} refuses the key Mira added: its SSH settings do not allow keys for ${t.dest}.` }
    }
    const { agents, models, pod, ollama, podOwnKey } = detect(r.out)
    /* The same server as one already kept : same address and port. A pod started again answers on another port of the
       same address : the entry kept for it, which no longer answers, is the one updated (its name and commands stay),
       rather than left out of reach next to a new one */
    const exact = (x: Server) => x.ssh === t.dest && (x.sshPort ?? 22) === (t.port ?? 22)
    let moved: Server | undefined
    if (pod && !load().some(exact)) {
      // replace : the pod this one takes the place of, said by the user (a pod that could not start again, made anew at the provider)
      moved = load().find((x) => x.pod?.id === pod.id || (!!relay && x.pod?.relay === relay.relay) || (typeof replace === 'string' && !!x.pod && x.id === replace))
      if (!moved) for (const x of load().filter((x) => x.ssh === t.dest)) if (!(await sshRun(of(x), 'true', 6000)).ok) { moved = x; break }
    }
    const same = (x: Server) => exact(x) || x.id === moved?.id
    const old = load().find(same)
    const server: Server = { id: old?.id ?? randomBytes(5).toString('hex'), name: old && old.name !== old.ssh.slice(old.ssh.lastIndexOf('@') + 1) ? old.name : p.host, ssh: t.dest, sshPort: t.port, key: t.key ?? old?.key, token: old?.token ?? '', port: old?.port ?? 0, urls: old?.urls ?? [], agents, models, ollama, commands: old?.commands, pod: pod ? { ...pod, ...(relay ?? (old?.pod?.id === pod.id ? { relay: old.pod.relay, relayKey: old.pod.relayKey } : {})) } : undefined, addedAt: old?.addedAt ?? Date.now(), plain: old ? old.plain : true,
      // in Remote projects only when added from there (or chosen later) : a server added for the phone stays out of it
      remote: remote === true || old?.remote === true }
    save([...load().filter((x) => !same(x)), server])
    keepOwnPodKey(server.id, podOwnKey)
    return { server: shown(server) }
  })
  // what the server has now, read again : an agent or a model installed since it was added
  ipcMain.handle('servers:refresh', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return false
    const r = await sshRun(of(s), FIND_AGENTS, 25000)
    if (!r.ok || !r.out.includes('MIRA-OK')) return false
    const now = detect(r.out)
    keepOwnPodKey(id, now.podOwnKey)
    save(load().map((x) => (x.id === id ? { ...x, agents: s.plain ? now.agents : { ...x.agents, ...now.agents }, models: now.models, ollama: now.ollama, pod: now.pod ? { ...now.pod, ...(x.pod?.id === now.pod.id ? { relay: x.pod.relay, relayKey: x.pod.relayKey } : {}) } : x.pod?.relay ? x.pod : undefined } : x)))
    return true
  })
  /* the user's own commands on a server, shown in its menu next to the agents : a model served another way than with
     Ollama, another coding tool. Each runs on the server, in the project chosen, in tmux like the rest */
  ipcMain.handle('servers:setCommands', (_e, id: string, list: { name: string; run: string }[]) => {
    if (!Array.isArray(list) || list.length > 20) return false
    const ok = list.every((c) => c && typeof c.name === 'string' && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,30}$/.test(c.name) && typeof c.run === 'string' && c.run.trim().length > 0 && c.run.length <= 400 && !/[\n\r]/.test(c.run))
    if (!ok || new Set(list.map((c) => c.name)).size !== list.length) return false
    save(load().map((x) => (x.id === id ? { ...x, commands: list.map((c) => ({ name: c.name, run: c.run.trim() })) } : x)))
    return true
  })
  /* mira-serve on a server already added (its agents followed from a phone, how full it is, projects sent to it) : the
     command that installs it, to run in a terminal tab (it may ask for sudo). It leaves a mark when it ends well */
  ipcMain.handle('servers:install', async (_e, id: string, phone?: boolean) => {
    const s = load().find((x) => x.id === id)
    if (!s) return { error: 'Unknown server' }
    const { archive, script } = await pack()
    const t = of(s), at = s.ssh.lastIndexOf('@'), host = s.ssh.slice(at + 1)
    const to = `${s.ssh.slice(0, at + 1)}${host.includes(':') ? `[${host}]` : host}:`
    const scp = [...opts(), ...(t.port ? ['-P', String(t.port)] : []), ...(t.key ? ['-i', t.key] : [])].map(word).join(' ')
    return { command: `scp ${scp} ${q(archive)} ${q(script)} ${word(to)} && ssh -t ${argsText(t)} ${s.ssh} ${q(`rm -f ~/mira-serve/.ready; bash ~/mira-install.sh ~/mira-serve.tgz${phone === true ? ' phone' : ''} && touch ~/mira-serve/.ready; rm -f ~/mira-install.sh ~/mira-serve.tgz`)}` }
  })
  // asked again and again while that tab works : once the mark is there, the server's pairing code, addresses and agents are kept
  ipcMain.handle('servers:connect', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return { error: 'Unknown server' }
    const r = await sshRun(of(s), "bash -lc 'test -f ~/mira-serve/.ready && cd ~/mira-serve && node serve.mjs info'")
    if (!r.ok) return { error: 'mira-serve is not set up on this server yet.' }
    let info: { name: string; port: number; token: string; urls: Server['urls']; agents: Record<string, boolean> }
    try { info = JSON.parse(r.out.slice(r.out.indexOf('{'))) } catch { return { error: 'mira-serve did not answer as expected' } }
    const server: Server = { ...s, name: s.name || info.name, token: info.token, port: info.port, urls: info.urls ?? [], agents: info.agents ?? s.agents, plain: false }
    save(load().map((x) => (x.id === id ? server : x)))
    return { server: shown(server) }
  })
  /* what Switch to your phone needs on a server, each said apart for the setup's checklist : mira-serve, Claude Code
     installed and signed in, tmux and git, Tailscale signed in. Read again while the setup runs */
  ipcMain.handle('servers:phoneCheck', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return null
    const checks = ['test -f ~/mira-serve/.ready', 'command -v claude', 'test -f ~/.claude/.credentials.json', 'command -v tmux && command -v git', 'tailscale status']
    // one Y or N a line, whatever a check prints ; Claude Code's own folder looked in too (its installer's)
    const r = await sshRun(of(s), `bash -lc ${q('export PATH="$HOME/.local/bin:$PATH"; ' + checks.map((c) => `if { ${c}; } >/dev/null 2>&1; then echo Y; else echo N; fi`).join('; '))}`, 20000)
    if (!r.ok && !/[YN]/.test(r.out)) return { reach: false, serve: false, claude: false, signedIn: false, tools: false, tailscale: false }
    const [serve, claude, signedIn, tools, tailscale] = r.out.trim().split(/\s+/).map((x) => x === 'Y')
    return { reach: true, serve, claude, signedIn, tools, tailscale }
  })
  // running, stopped or out of reach ; a plain server is running when it answers
  ipcMain.handle('servers:status', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return 'unknown'
    if (s.plain) {
      if ((await sshRun(of(s), 'true', 12000)).ok) return 'running'
      /* a pod that no longer answers where it did : started again, it has another port and has lost this computer's key.
         Mira asks its relay where it is now, at most every two minutes, and follows it there */
      if (!s.pod?.relay || Date.now() - (asked.get(id) ?? 0) < ((starting.get(id) ?? 0) > Date.now() ? 8000 : 120000)) return 'unreachable'
      asked.set(id, Date.now())
      const d = await viaRelay(s.pod.relay, s.pod.relayKey)
      if ('error' in d) return 'unreachable'
      const next: Server = { ...s, ssh: `root@${d.host}`, sshPort: d.port === 22 ? undefined : d.port, key: d.key, name: s.name === s.ssh.slice(s.ssh.lastIndexOf('@') + 1) ? d.host : s.name, pod: { ...s.pod, id: d.pod || s.pod.id } }
      if (!(await sshRun(of(next), 'true', 12000, ['-o', 'StrictHostKeyChecking=accept-new'])).ok) return 'unreachable'
      save(load().map((x) => (x.id === id ? next : x)))
      starting.delete(id)
      return 'running'
    }
    const r = await sshRun(of(s), "systemctl --user is-active mira-serve 2>/dev/null || (pgrep -f mira-serve/serve.mjs >/dev/null && echo active)", 12000)
    return !r.ok && !/active|inactive|failed/.test(r.out) ? 'unreachable' : /^active/m.test(r.out) ? 'running' : 'stopped'
  })
  /* Where Tailscale stands on this server, read over SSH while it is being set up : not installed, installed but not
     signed in (with the link its sign-in waits on, once it has one), or on. The link is only ever Tailscale's own */
  ipcMain.handle('servers:tailscale', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return { state: 'unknown' as const }
    const r = await sshRun(of(s), "command -v tailscale >/dev/null || { echo MIRA-NO-TAILSCALE; exit 0; }; tailscale status --json 2>/dev/null || sudo -n tailscale status --json 2>/dev/null || echo '{}'", 12000)
    if (/MIRA-NO-TAILSCALE/.test(r.out)) return { state: 'missing' as const }
    let j: { BackendState?: unknown; AuthURL?: unknown } = {}
    try { j = JSON.parse(r.out.slice(r.out.indexOf('{'))) as typeof j } catch { return { state: r.ok ? 'off' as const : 'unknown' as const } }
    if (j.BackendState === 'Running') return { state: 'on' as const }
    const url = typeof j.AuthURL === 'string' && /^https:\/\/login\.tailscale\.com\/[\w/-]+$/.test(j.AuthURL) ? j.AuthURL : undefined
    return url ? { state: 'login' as const, url } : { state: 'off' as const }
  })
  // the QR codes a phone scans to drive this server
  ipcMain.handle('servers:qr', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return []
    // Tailscale only : the pairing code and everything after it travel encrypted (see remote/core.mjs)
    // by name (https://machine.tailnet.ts.net, or http with its port), or by a Tailscale number
    const near = s.urls.filter((u) => /^https?:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net(:\d+)?$/.test(u.url) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(/^http:\/\/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}):\d+$/.exec(u.url)?.[1] ?? ''))
    return Promise.all(near.map(async (u) => ({ ...u, link: `${u.url}/#t=${s.token}`, qr: await QRCode.toDataURL(`${u.url}/#t=${s.token}`, { margin: 1, width: 360 }) })))
  })
  /* A pod stopped from the inside, with the provider's own tool on it : its processor is no longer billed, what is in
     /workspace is kept, the rest of its disk is not. The connection drops as it stops, sometimes before the answer :
     a pod that no longer answers afterwards has stopped. Starting it again is done at the provider */
  ipcMain.handle('servers:stopPod', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s?.pod || !/^[A-Za-z0-9-]{4,60}$/.test(s.pod.id)) return { error: 'Mira does not know this server as a pod it can stop' }
    const t = of(s)
    // its models first : what Ollama holds on the pod's own disk is lost when it stops
    await sshRun(t, `bash -lc ${q(OLLAMA_KEEP)}`, 30 * 60000)
    const r = await sshRun(t, `bash -lc ${q(`${POD_ENV}; runpodctl stop pod ${s.pod.id}`)}`, 45000)
    const gone = async () => { await run('ssh', [...args(t), '-O', 'exit', t.dest], { timeout: 5000 }); return !(await sshRun(t, 'true', 12000)).ok }
    if (/\bstopped\b/i.test(r.out)) { await gone(); return { ok: true } }
    await new Promise((res) => setTimeout(res, 4000))
    if (await gone()) return { ok: true }
    return { error: `The pod did not stop. It says: ${r.out.trim().split('\n').filter((l) => l.trim()).pop()?.slice(0, 200) || 'nothing'}` }
  })
  // whether a RunPod API key is kept ; with a key, it is kept (an empty one forgets it)
  ipcMain.handle('servers:podKey', (_e, key?: string) => {
    if (key === undefined) return !!podKey()
    const k = typeof key === 'string' ? key.trim() : ''
    if (!k) { rmSync(podKeyFile(), { force: true }); return false }
    if (!/^[A-Za-z0-9_.-]{20,300}$/.test(k) || !safeStorage.isEncryptionAvailable()) return false
    writeFileSync(podKeyFile(), safeStorage.encryptString(k), { mode: 0o600 })
    return true
  })
  /* A stopped pod started again, by its provider's API. It comes back on another port, without this computer's key :
     the status check then finds it through its relay (see servers:status), asked often for the next minutes */
  ipcMain.handle('servers:startPod', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s?.pod || !/^[A-Za-z0-9-]{4,60}$/.test(s.pod.id)) return { error: 'Mira does not know this server as a pod it can start' }
    // the user's key when they gave one, then the pod's own
    const keys = [podKey(), ownPodKey(id)].filter(Boolean)
    if (!keys.length) return { need: 'key' as const }
    const call = (key: string, pod: string) => fetch(`https://api.runpod.io/v2/pods/${pod}/action`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'start' }), signal: AbortSignal.timeout(30000) })
    try {
      let r: Response | undefined
      for (const key of keys) {
        r = await call(key, s.pod.id)
        if (r.status === 404) r = await call(key, `pod_${s.pod.id}`)
        if (r.status !== 401 && r.status !== 403) break
      }
      if (!r) return { need: 'key' as const }
      if (r.ok) { starting.set(id, Date.now() + 6 * 60000); asked.delete(id); return { ok: true } }
      if (r.status === 401 || r.status === 403) return { need: 'key' as const, error: podKey() ? 'RunPod refuses this API key. Make one that may manage pods (RunPod, Settings, API Keys) and paste it here.' : undefined }
      if (r.status === 404) return { error: 'RunPod knows no pod with this id on this account: it was deleted, or the key is of another account. Make a new pod at RunPod and paste its SSH command below.' }
      const why = await r.json().then((j: { detail?: unknown; title?: unknown; code?: unknown }) => [j.code, j.detail ?? j.title].filter((x) => typeof x === 'string').join(': ')).catch(() => '')
      return { error: `RunPod did not start the pod${why ? `: ${why.slice(0, 200)}` : ` (${r.status})`}. Its machine may have no free GPU right now: try again later, or make a new pod at RunPod and paste its SSH command below.` }
    } catch { return { error: 'Mira could not reach RunPod. Check the internet connection.' } }
  })
  // the name a server is shown under, the user's own : its address stays what Mira connects to (and shows on hover)
  ipcMain.handle('servers:rename', (_e, id: string, name: string) => {
    const n = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : ''
    // eslint-disable-next-line no-control-regex
    if (!n || n.length > 40 || /[\x00-\x1f\x7f]/.test(n) || !load().some((x) => x.id === id)) return false
    save(load().map((x) => (x.id === id ? { ...x, name: n } : x)))
    return true
  })
  // shown in the sidebar's Remote projects, or not : the user's choice for each server
  ipcMain.handle('servers:setRemote', (_e, id: string, on: boolean) => { save(load().map((x) => (x.id === id ? { ...x, remote: on === true } : x))); return true })
  ipcMain.handle('servers:remove', (_e, id: string) => { save(load().filter((s) => s.id !== id)); if (typeof id === 'string') rmSync(ownPodKeyFile(id), { force: true }); return true })
  // the git projects in the server's home folder and in /workspace, the volume a pod keeps (two levels down), for the sidebar : their full paths
  ipcMain.handle('servers:projects', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return null
    const r = await sshRun(of(s), `sh -c ${q(`for d in ~ /workspace; do [ -d "$d" ] && find "$d" -mindepth 2 -maxdepth 3 -name .git -not -path '*/node_modules/*' -not -path '*/.*/.git' 2>/dev/null; done | sort -u | head -100`)}`, 20000)
    if (!r.ok) return null
    return r.out.split('\n').map((l) => l.trim().replace(/\/\.git$/, '')).filter((l) => /^\/[A-Za-z0-9._/ -]+$/.test(l)).sort((a, b) => basename(a).localeCompare(basename(b)))
  })
  /* What a local model can do, as Ollama says it : whether it sees images. When it does not, "eyes" names a model of
     the same server that does : Mira has that one read an image, and gives what it read to the first as text */
  const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,80}$/
  // a file sent to the server : in its user's own folder, ~/.cache/mira-files (0700)
  const UPLOADED = /^\/[A-Za-z0-9._/-]*\/\.cache\/mira-files\/[A-Za-z0-9._-]+$/
  ipcMain.handle('servers:model', async (_e, id: string, model: string) => {
    const s = load().find((x) => x.id === id)
    if (!s || typeof model !== 'string' || !MODEL.test(model)) return { vision: null, eyes: null }
    const r = await sshRun(of(s), `bash -lc ${q(`for m in $(ollama list 2>/dev/null | awk 'NR>1{print $1}'); do echo "MIRA-MODEL $m"; ollama show "$m" 2>/dev/null; done`)}`, 30000)
    if (!r.ok) return { vision: null, eyes: null }
    const sees = new Map<string, boolean>()
    for (const part of r.out.split(/^MIRA-MODEL /m).slice(1)) {
      const name = part.slice(0, part.indexOf('\n')).trim()
      const caps = /Capabilities\s*\n((?:[ \t]+\S.*\n?)+)/.exec(part)?.[1] ?? ''
      if (MODEL.test(name)) sees.set(name, /^\s*vision\s*$/m.test(caps))
    }
    const vision = sees.get(model) ?? sees.get(`${model}:latest`) ?? null
    return { vision, eyes: vision === false ? [...sees].find(([, v]) => v)?.[0] ?? null : null }
  })
  /* an image already on the server, read by a model that sees : everything written on it, then what it shows. Asked
     once, outside any chat, without the model's thinking */
  ipcMain.handle('servers:describe', async (_e, id: string, model: string, path: string) => {
    const s = load().find((x) => x.id === id)
    if (!s || typeof model !== 'string' || !MODEL.test(model) || typeof path !== 'string' || !UPLOADED.test(path)) return { error: 'Unknown server, model or image' }
    const ask = `${path} Describe this image for someone who cannot see it. First write out every piece of text in it exactly as it is written, in reading order. Then describe what it shows: the layout, the interface elements, tables, charts, colours, and anything notable. Be complete and factual; do not guess what you cannot see.`
    const r = await sshRun(of(s), `bash -lc ${q(`ollama run ${q(model)} --think=false --hidethinking ${q(ask)} 2>/dev/null || ollama run ${q(model)} ${q(ask)}`)}`, 240000)
    // eslint-disable-next-line no-control-regex
    const text = r.out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim()
    return r.ok && text ? { text: text.slice(0, 8000) } : { error: 'The model that sees images did not answer' }
  })
  /* A file of this computer sent to the server (a screenshot dropped or pasted in one of its tabs), so that what runs
     there can read it : a model that sees images, an agent. It goes to ~/.cache/mira-files (this user's only) ; the answer is its path there */
  ipcMain.handle('servers:upload', async (_e, id: string, path: string) => {
    const s = load().find((x) => x.id === id)
    if (!s || typeof path !== 'string') return { error: 'Unknown server' }
    let size = -1
    try { const st = statSync(path); if (st.isFile()) size = st.size } catch { /* not there */ }
    if (size < 0) return { error: 'Mira only sends files, not folders' }
    if (size > 100 * 2 ** 20) return { error: 'This file is over 100 MB: too big to send this way' }
    const name = `${Date.now().toString(36)}-${basename(path).replace(/[^A-Za-z0-9._-]/g, '-').slice(-80)}`
    const t = of(s)
    // the server says the full path it wrote (its home folder) : models and agents there read it as it is
    const to = await new Promise<string>((resolve) => {
      const c = spawn('ssh', [...args(t), '-o', 'BatchMode=yes', t.dest, `umask 077; d="$HOME/.cache/mira-files"; mkdir -p -m 700 "$d" && cat > "$d/${name}" && echo "$d/${name}"`], { stdio: ['pipe', 'pipe', 'ignore'] })
      let out = ''
      c.stdout.on('data', (b: Buffer) => { out += String(b) })
      const end = setTimeout(() => c.kill(), 120000)
      c.on('error', () => resolve('')); c.on('close', (code) => { clearTimeout(end); const p = out.trim().split('\n').pop() ?? ''; resolve(code === 0 && UPLOADED.test(p) ? p : '') })
      c.stdin.on('error', () => { /* the connection closed first : the exit code says it */ })
      createReadStream(path).on('error', () => c.kill()).pipe(c.stdin)
    })
    return to ? { path: to } : { error: 'Mira could not send this file to the server' }
  })
  /* a new project on the server : a folder in /workspace when the server has one (on a pod, the only place kept when it
     stops), else in ~/projects ; with git so it shows among the server's projects */
  ipcMain.handle('servers:newProject', async (_e, id: string, name: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return { error: 'Unknown server' }
    if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(name)) return { error: 'A name of letters, numbers, dots and dashes, without spaces' }
    const r = await sshRun(of(s), `sh -c ${q(`if [ -d /workspace ] && [ -w /workspace ]; then cd /workspace; else mkdir -p ~/projects && cd ~/projects; fi && if [ -e ${name} ]; then echo MIRA-EXISTS; else mkdir ${name} && cd ${name} && { git init -q 2>/dev/null || true; } && pwd; fi`)}`)
    if (r.out.includes('MIRA-EXISTS')) return { error: `A folder called ${name} is already on the server` }
    const path = r.out.trim().split('\n').pop() ?? ''
    if (!r.ok || !/^\/[A-Za-z0-9._/ -]+$/.test(path)) return { error: 'Mira could not make this folder on the server' }
    return { path }
  })
  /* a terminal or an agent on the server, in a project folder, as a command for a tab. It runs in tmux when the server has it :
     the session goes on when the connection drops or this computer sleeps, and opening it again joins it */
  ipcMain.handle('servers:open', (_e, id: string, path?: string, agent?: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return null
    if (path !== undefined && (typeof path !== 'string' || !/^\/[A-Za-z0-9._/ -]*$/.test(path))) return null
    // an agent by its id, a local model (model:name, a chat with it through Ollama, its thinking left out when Ollama can) or one of the user's commands (cmd:name)
    if (agent !== undefined && typeof agent !== 'string') return null
    const run = !agent ? '' : Object.hasOwn(SERVER_AGENTS, agent) ? SERVER_AGENTS[agent]
      : agent === 'ollama-start' ? OLLAMA_START
      : agent.startsWith('model:') && s.models?.includes(agent.slice(6)) ? `if ollama run --help 2>&1 | grep -q hidethinking; then ollama run ${q(agent.slice(6))} --hidethinking; else ollama run ${q(agent.slice(6))}; fi`
      : agent.startsWith('cmd:') ? s.commands?.find((c) => c.name === agent.slice(4))?.run ?? null : null
    if (run === null) return null
    const name = `mira-${(path ? basename(path) : 'home').replace(/[^A-Za-z0-9_-]/g, '-')}-${(agent || 'shell').replace(/[^A-Za-z0-9_-]/g, '-')}`
    /* The folder is entered again inside the session, and once more by the shell itself before its first prompt
       (PROMPT_COMMAND, for bash) : a server's own start files can undo it. A RunPod pod ends its .bashrc with the
       container's saved environment, PWD=/ included, so the prompt said / whatever the folder was */
    /* tmux draws no status line : the tab and the sidebar already say what the session is. It takes the mouse : the
       wheel then scrolls back through the session, where without it each notch reached the program as an arrow key
       (typed into a model's chat while it answered). A drag selects in tmux, and what is selected goes to this
       computer's clipboard (set-clipboard, read by the tab : see TerminalView) */
    return tmuxTab(s, path, run, name)
  })
  // a terminal on the server (to sign in to an agent, or look around), as a command for a tab
  ipcMain.handle('servers:shell', (_e, id: string, run?: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return null
    return `ssh -t ${argsText(of(s))} ${s.ssh}${run && /^[a-z-]+$/.test(run) ? ` ${q(`bash -lc ${run}`)}` : ''}`
  })
  // the server's room and projects, measured now : disk, memory, processors, what the running agents take, each project's size
  ipcMain.handle('servers:details', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return { error: 'Unknown server' }
    if (s.plain) return { plain: true }
    const r = await sshRun(of(s), "bash -lc 'cd ~/mira-serve && node serve.mjs info'", 40000)
    if (!r.ok) return { error: 'Mira cannot reach this server right now.' }
    try { const j = JSON.parse(r.out.slice(r.out.indexOf('{'))); return { machine: j.machine, projects: j.projects ?? [], agents: j.agents ?? {} } }
    catch { return { error: 'The server answered something unexpected (update it: Add a server again with the same address).' } }
  })
  // the live gauge : how full the server is now, in percent (memory, disk, processors), light enough to ask often
  ipcMain.handle('servers:usage', async (_e, id: string) => {
    const s = load().find((x) => x.id === id)
    if (!s) return null
    // read from the system itself (Linux), on every server : one light command, nothing started there
    {
      const r = await sshRun(of(s), "cat /proc/meminfo /proc/loadavg; nproc; df -Pk ~ | tail -1", 12000)
      if (!r.ok) return null
      const num = (re: RegExp) => Number((r.out.match(re) ?? [])[1] ?? NaN)
      const total = num(/MemTotal:\s+(\d+)/), avail = num(/MemAvailable:\s+(\d+)/), load1 = num(/^(\d+\.\d+) \d+\.\d+ \d+\.\d+/m), cpus = num(/^(\d+)\s*$/m)
      const df = r.out.trim().split('\n').pop()?.trim().split(/\s+/) ?? []
      const pct = (x: number) => (Number.isFinite(x) ? Math.max(0, Math.min(100, Math.round(x * 100))) : 0)
      if (!Number.isFinite(total)) return null
      return { memUsed: (total - avail) * 1024, memTotal: total * 1024, memory: pct(1 - avail / total), disk: pct(Number(df[2]) / Number(df[1])), cpu: pct(load1 / (cpus || 1)) }
    }
  })
  // what each project of this computer would take on a server : its files and history, without what is installed or built
  ipcMain.handle('servers:localSizes', async () => {
    const out: Record<string, number> = {}
    await Promise.all(listProjects().map((p) => new Promise<void>((res) => execFile('du', ['-sk', '-I', 'node_modules', '-I', '.venv', '-I', 'venv', '-I', 'dist', '-I', 'build', '-I', '.next', '-I', 'target', '-I', '.turbo', p.path], { timeout: 30000 }, (e, o) => { if (!e) out[p.path] = Number(String(o).split(/\s/)[0]) * 1024; res() }))))
    return out
  })
  // a project taken off the server, its folder deleted there (only inside ~/projects)
  ipcMain.handle('servers:removeProject', async (_e, id: string, path: string) => {
    const s = load().find((x) => x.id === id)
    if (!s || typeof path !== 'string' || !/^[A-Za-z0-9._/~-]+$/.test(path)) return false
    return (await sshRun(of(s), `bash -lc ${q(`cd ~/mira-serve && node serve.mjs remove ${q(path)} --delete`)}`)).ok
  })
  // a project sent to the server : cloned from its own remote, then added to mira-serve's projects
  ipcMain.handle('servers:sendProject', async (_e, id: string, path: string) => {
    const s = load().find((x) => x.id === id)
    if (!s || typeof path !== 'string' || !isKnown(path)) return { error: 'Unknown server or project' }
    const url = await new Promise<string>((res) => execFile('git', ['-C', path, 'remote', 'get-url', 'origin'], (e, out) => res(e ? '' : String(out).trim())))
    if (!url) return { error: 'This project has no git remote to clone from. Push it to GitHub first.' }
    // a remote written as an option or a helper (in the .git/config of a project taken from an archive) is not an address
    if (!/^(https?:\/\/|git@|ssh:\/\/)/.test(url)) return { error: 'This project\'s git remote is not an address Mira can clone from (https, ssh or git@).' }
    const name = basename(path).replace(/[^A-Za-z0-9._-]/g, '-')
    const inner = `mkdir -p ~/projects && { [ -d ~/projects/${name} ] || git clone -- ${q(url)} ~/projects/${name}; } && cd ~/mira-serve && node serve.mjs add ~/projects/${name}`
    return { command: `ssh -t ${argsText(of(s))} ${s.ssh} ${q(`bash -lc ${q(inner)}`)}` }
  })
}
