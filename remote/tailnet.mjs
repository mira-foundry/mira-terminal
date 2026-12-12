/* Tailscale, asked on this machine with its own command (tailscale status, tailscale serve) : no network call of Mira's.
   It gives the phone server a name and HTTPS :
     https://<machine>.<tailnet>.ts.net          Tailscale Serve answers there with a real certificate and hands the
                                                 requests to the phone server on 127.0.0.1 (when the tailnet has HTTPS on)
     http://<machine>.<tailnet>.ts.net:<port>    else, by name (MagicDNS)
     http://100.x.y.z:<port>                     else, by address
   All three stay inside Tailscale, encrypted (WireGuard). Serve only, never Funnel : Funnel would open it to the internet. */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { addresses } from './core.mjs'

const PLACES = ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/bin/tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe']
const cli = () => PLACES.find((p) => existsSync(p)) ?? 'tailscale'
// never waits for an answer on the keyboard (stdin closed), never longer than its time
const run = (args, timeout = 8000) => new Promise((resolve) => {
  const c = execFile(cli(), args, { timeout, windowsHide: true, maxBuffer: 4 << 20 }, (e, out, err) => resolve({ ok: !e, out: String(out ?? ''), err: String(err ?? '') }))
  c.stdin?.end()
})

/* this machine in its tailnet : null when Tailscale is not installed or not signed in.
   name : its full name ; https : the tailnet gives certificates (HTTPS turned on in its admin console) */
export async function tailnet() {
  const r = await run(['status', '--json'])
  if (!r.ok) return null
  try {
    const s = JSON.parse(r.out)
    if (s.BackendState !== 'Running') return null
    const name = String(s.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase()
    const ok = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name)
    return { name: ok ? name : '', https: ok && Array.isArray(s.CertDomains) && s.CertDomains.some((d) => String(d).toLowerCase() === name) }
  } catch { return null }
}

// the HTTPS ports Serve takes ; 443 first : no port in the address
const PORTS = [443, 8443, 10000]
/* Serve hands https://<name>[:p] to the phone server on this port. Uses a port already ours, else the first free one ;
   null when it cannot (an older Tailscale, a user who may not change Serve : sudo tailscale set --operator=$USER) */
async function serve(name, port) {
  const target = `http://127.0.0.1:${port}`
  let web = {}
  try { web = JSON.parse((await run(['serve', 'status', '--json'])).out || '{}').Web ?? {} } catch { /* nothing served yet */ }
  const at = (p) => web[`${name}:${p}`]
  const ours = (p) => JSON.stringify(at(p) ?? '').includes(target)
  const p = PORTS.find(ours) ?? PORTS.find((x) => !at(x))
  if (!p) return null
  if (!ours(p)) { const r = await run(['serve', '--bg', `--https=${p}`, target], 20000); if (!r.ok) return null }
  return `https://${name}${p === 443 ? '' : `:${p}`}`
}
// what serve() set up is taken away (the phone turned off)
export async function unserve(port) {
  const t = await tailnet()
  if (!t?.name) return
  const target = `http://127.0.0.1:${port}`
  let web = {}
  try { web = JSON.parse((await run(['serve', 'status', '--json'])).out || '{}').Web ?? {} } catch { return }
  for (const p of PORTS) if (JSON.stringify(web[`${t.name}:${p}`] ?? '').includes(target)) await run(['serve', `--https=${p}`, 'off'], 15000)
}

/* the address a phone opens for the phone server on this port : one, the best this machine has (see the top).
   [] : no Tailscale here. secure : HTTPS, with a certificate */
export async function reach(port, ips = addresses(port)) {
  const t = await tailnet()
  if (!t || !ips.length) return ips.slice(0, 1).map((u) => ({ ...u, secure: false }))
  if (t.name && t.https) { const url = await serve(t.name, port); if (url) return [{ kind: 'tailscale', name: 'Tailscale', url, secure: true }] }
  if (t.name) return [{ kind: 'tailscale', name: 'Tailscale', url: `http://${t.name}:${port}`, secure: false }]
  return ips.slice(0, 1).map((u) => ({ ...u, secure: false }))
}
