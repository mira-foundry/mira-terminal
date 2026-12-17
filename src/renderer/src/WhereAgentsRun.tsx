/* Where your agents run : a pill in the status bar (this Mac, with a phone, or a server) and its panel. One line per
   choice : keep this computer awake, use Mira from a phone, run agents on a server. The same pieces show in
   Settings › Phone & servers. */
import { every } from './every'
import { useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, Cloud, Coffee, Laptop, Link, Loader2, Plus, QrCode, Settings2, Smartphone } from 'lucide-react'
import { PHONE_MODE, PHONE_SERVER, phoneReady } from './PhoneSetup'
import type { Settings } from '../../preload'
import { isMac } from './platform'

type Info = Awaited<ReturnType<typeof window.mira.remote.info>>
export type Srv = Awaited<ReturnType<typeof window.mira.servers.list>>[number]
export type Usage = { memory: number; disk: number; cpu: number; memUsed?: number; memTotal?: number }
export const COMPUTER = isMac ? 'Mac' : 'computer'

// how full a server is : its busiest resource, orange from 75 %, red from 90 % (the whole status bar item takes the colour)
const fullest = (u: Usage) => Math.max(u.memory, u.disk, u.cpu)
export const usageLevel = (u?: Usage) => (!u ? '' : fullest(u) >= 90 ? 'bad' : fullest(u) >= 75 ? 'warn' : '')
// whole class names, so Tailwind finds them
const TEXT = { bad: 'text-bad', warn: 'text-warn', '': '' } as const
const FILL = { bad: 'bg-bad', warn: 'bg-warn', '': 'bg-text-2' } as const
const gb = (b: number) => { const g = b / 2 ** 30; return g >= 10 || Number.isInteger(Math.round(g * 10) / 10) ? String(Math.round(g)) : g.toFixed(1) }
const memText = (u: Usage) => (u.memUsed && u.memTotal ? `${gb(u.memUsed)} / ${gb(u.memTotal)} GB` : `${u.memory}%`)
export const usageText = (u: Usage) => `Memory ${u.memUsed && u.memTotal ? `${gb(u.memUsed)} of ${gb(u.memTotal)} GB (${u.memory}%)` : `${u.memory}%`} · Disk ${u.disk}% · Processors ${u.cpu}%`
export function Gauge({ u, wide }: { u: Usage; wide?: boolean }) {
  // the memory used on the total : what fills first on a server
  const l = usageLevel(u)
  return (
    <span className={`flex items-center gap-1.5 ${TEXT[l]}`} title={usageText(u)}>
      <span className={`${wide ? 'w-14' : 'w-10'} h-1 overflow-hidden rounded-full bg-surface-3`}><span className={`block h-full rounded-full ${FILL[l]}`} style={{ width: `${u.memory}%` }} /></span>
      <span className="tnum">{memText(u)}</span>
    </span>
  )
}

export function Switch({ on, set, label }: { on: boolean; set: (v: boolean) => void; label: string }) {
  return (
    <button onClick={() => set(!on)} role="switch" aria-checked={on} aria-label={label} className={`relative h-[18px] w-8 shrink-0 rounded-full transition-colors ${on ? 'bg-accent' : 'bg-surface-3'}`}>
      <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all ${on ? 'left-[16px] bg-accent-text' : 'left-0.5 bg-text-3'}`} />
    </button>
  )
}

/* the servers added, their state (running, stopped, out of reach) and, when running, how full they are */
export function useServers(fast: boolean) {
  const [servers, setServers] = useState<Srv[]>([])
  const [state, setState] = useState<Record<string, string>>({})
  const [usage, setUsage] = useState<Record<string, Usage>>({})
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const load = async () => {
      const l = await window.mira.servers.list(); setServers(l)
      const next: Record<string, string> = {}
      await Promise.all(l.map(async (x) => { next[x.id] = await window.mira.servers.status(x.id) }))
      setState(next)
    }
    void load(); return every(() => void load(), 60000)
  }, [fast, tick])
  const running = servers.filter((x) => state[x.id] === 'running').map((x) => x.id).join(',')
  useEffect(() => {
    if (!running) return
    const read = () => void Promise.all(running.split(',').map(async (id) => [id, await window.mira.servers.usage(id)] as const))
      .then((l) => setUsage((u) => { const n = { ...u }; for (const [id, v] of l) if (v) n[id] = v; return n }))
    read(); return every(read, fast ? 5000 : 15000)
  }, [running, fast])
  return { servers, state, usage, reload: () => setTick((t) => t + 1) }
}

export const stateLabel = (v?: string) => (v === 'running' ? 'Running' : v === 'stopped' ? 'Stopped' : v === 'unreachable' ? 'Out of reach' : 'Checking…')
// one line of the panel, like the other status bar panels
const row = 'flex h-9 items-center gap-2.5 rounded-sm px-2.5 hover:bg-surface-1'

/* one server : its state, how full it is, and a click to manage it */
export function ServerRow({ s, state, usage, onManage }: { s: Srv; state?: string; usage?: Usage; onManage: () => void }) {
  return (
    <button onClick={onManage} className="flex h-9 w-full items-center gap-2.5 rounded-sm px-2.5 text-left hover:bg-surface-1" title={s.ssh}>
      <span className="min-w-0 flex-1 truncate text-text-2">{s.name}</span>
      {/* the state in words, in its colour : no dot before the name, which would push the name off the edge the rest lines up on */}
      <span className={`text-meta ${state === 'running' ? 'text-ok' : state === 'stopped' ? 'text-warn' : state === 'unreachable' ? 'text-bad' : 'text-text-3'}`}>{state === 'running' ? 'Connected' : stateLabel(state)}</span>
      {state === 'running' && usage && <span className="text-meta text-text-3"><Gauge u={usage} wide /></span>}
      <ChevronRight size={13} className="shrink-0 text-text-3" />
    </button>
  )
}

/* How a phone is paired : one block per address, never two codes side by side. Each has its link to copy (it holds the
   pairing code : opened on the phone, it pairs it) and its QR code. For a server the link comes first and the code is
   shown on demand : a server is often set up away from the phone */
function PairLink({ u, big, server }: { u: { kind: string; url: string; qr: string; link: string; secure?: boolean }; big?: boolean; server?: boolean }) {
  const [copied, setCopied] = useState(false)
  const [code, setCode] = useState(!server)
  const copy = () => { void navigator.clipboard.writeText(u.link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }
  return (
    <div className="flex items-center gap-4">
      {code && <img src={u.qr} alt={`QR code for ${u.url}`} className={`${big ? 'h-40 w-40 p-2' : 'h-28 w-28 p-1'} shrink-0 rounded-sm bg-white`} />}
      <div className="min-w-0 flex-1">
        {/* what this link reaches, and when it works : the one thing to tell the two apart */}
        {!server && <div className="text-body text-text">Agents on this {COMPUTER}</div>}
        {!server && <div className="text-meta text-text-3">Works while this {COMPUTER} is on</div>}
        <div className={`flex items-center gap-1.5 ${server ? '' : 'mt-1.5'}`}>
          <code className="min-w-0 flex-1 truncate rounded-sm border border-line bg-surface-1 px-2 py-1 font-mono text-meta text-text select-text" title={u.url}>{u.url}</code>
          <button onClick={copy} title={copied ? 'Copied' : 'Copy the link that pairs a phone'} aria-label="Copy the link that pairs a phone" className={`grid h-7 w-7 shrink-0 place-items-center rounded-sm border border-line-strong hover:bg-surface-3 ${copied ? 'text-ok' : 'text-text-2 hover:text-text'}`}>{copied ? <Check size={13} /> : <Link size={13} />}</button>
        </div>
        {server && <button onClick={() => setCode((c) => !c)} className="mt-1.5 flex items-center gap-1.5 text-meta text-text-2 hover:text-text"><QrCode size={12} />{code ? 'Hide the QR code' : 'Show the QR code'}</button>}
      </div>
    </div>
  )
}
/* no Tailscale on this computer yet : what to install, with the pages that do it (opened in the browser) */
export function TailscaleSteps() {
  const link = 'text-text underline decoration-line-strong underline-offset-2 hover:decoration-text'
  return (
    <div className="text-body text-text-2">
      <p>Your phone reaches this {COMPUTER} through Tailscale, which encrypts everything, from any network.</p>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5">
        <li>Install Tailscale on this {COMPUTER} and sign in. <a href="https://tailscale.com/download" target="_blank" rel="noreferrer" className={link}>Get Tailscale</a></li>
        <li>Install the Tailscale app on your phone and sign in to the same account.</li>
        <li>For an https:// address, turn on <b className="font-medium text-text">HTTPS Certificates</b> in Tailscale&#39;s DNS settings (optional). <a href="https://login.tailscale.com/admin/dns" target="_blank" rel="noreferrer" className={link}>Open them</a></li>
      </ol>
      <p className="mt-2 text-meta text-text-3">The link and the QR code show here once Tailscale is on.</p>
    </div>
  )
}
export function QrCodes({ urls, big, server }: { urls: { kind: string; url: string; qr: string; link: string; secure?: boolean }[]; big?: boolean; server?: boolean }) {
  return <div className="flex flex-col gap-4">{urls.map((u) => <PairLink key={u.url} u={u} big={big} server={server} />)}</div>
}

/* movable : the Claude tabs that can leave for a server ; away : those on a server now (Leave, handoff.ts) ; busy : one is moving */
export function WhereAgentsRun({ st, agents, movable = 0, away = 0, busy = false, going = null, onLeave, onCancelLeave, onBack, onSetupPhone, onAddServer, onManage, onSettings }: { st: Settings | null; agents: number; movable?: number; away?: number; busy?: boolean; going?: { name: string; waiting: number } | null; onLeave?: (server: string, name: string) => void; onCancelLeave?: () => void; onBack?: () => void; onSetupPhone?: () => void; onAddServer: () => void; onManage: (s: { id: string; name: string }) => void; onSettings: () => void }) {
  const [open, setOpen] = useState(false)
  const [codes, setCodes] = useState(false)
  const [info, setInfo] = useState<Info | null>(null)
  const { servers, state, usage } = useServers(open)
  const box = useRef<HTMLDivElement>(null)
  // the phone's state : read again while it is on, so a phone that connects shows at once
  useEffect(() => {
    const load = () => void window.mira.remote.info().then(setInfo)
    load()
    if (!st?.phoneAccess && !open) return
    return every(load, open ? 3000 : 8000)
  }, [st?.phoneAccess, st?.phonePort, st?.phoneToken, open])
  useEffect(() => {
    if (!open) { setCodes(false); return }
    const out = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', out); window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('mousedown', out); window.removeEventListener('keydown', esc) }
  }, [open])
  const set = (p: Partial<Settings>) => void window.mira.settings.set(p)
  const phones = info?.phones ?? 0
  const awake = st?.keepAwake ?? 'agents'
  const up = servers.find((x) => state[x.id] === 'running')
  const label = `${up ? up.name : `This ${COMPUTER}${phones ? ` · ${phones} phone${phones === 1 ? '' : 's'}` : ''}`}${away ? ` · ${away} away` : ''}`
  const go = (f: () => void) => () => { setOpen(false); f() }
  // the servers ready for Switch to your phone, and the one it uses (chosen last, else the first)
  const [pick, setPick] = useState(() => localStorage.getItem(PHONE_SERVER) ?? '')
  const ready = servers.filter(phoneReady)
  const target = ready.find((x) => x.id === pick) ?? ready[0]

  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen((o) => !o)} className={`flex items-center gap-1.5 ${up && usageLevel(usage[up.id]) ? TEXT[usageLevel(usage[up.id])] : `hover:text-text ${open ? 'text-text' : ''}`}`}
        title={up ? `Your agents can run on ${up.name}, a server that keeps working while this ${COMPUTER} is closed.` : `Your agents run on this ${COMPUTER}: they stop when it sleeps or is closed.`}>
        {up ? <Cloud size={12} className={usageLevel(usage[up.id]) ? '' : 'text-ok'} /> : <Laptop size={12} />}{label}
        {up && usage[up.id] && <Gauge u={usage[up.id]} />}
      </button>
      {open && (
        <div className="absolute right-0 bottom-7 z-40 w-80 rounded-md border border-line-strong bg-bg p-1 text-body shadow-[var(--mira-shadow-float)]">
          {/* where they run now */}
          <div className="flex items-center gap-2 px-2.5 pt-2 pb-1">
            <span className="mira-label">{up ? `This ${COMPUTER} and ${up.name}` : `This ${COMPUTER}`}</span>
            <span className="ml-auto text-meta text-text-3 tnum" title={up ? `${up.name} keeps its agents working while this ${COMPUTER} is closed.` : `Agents stop if this ${COMPUTER} sleeps or is closed.`}>{agents} agent{agents === 1 ? '' : 's'}</span>
          </div>

          {/* Switch to your phone : one button. Every Claude agent goes on on the server chosen for it, and the phone follows
              them ; back here, they come back. No server ready for it yet : the button sets one up (PhoneSetup) */}
          <div className="px-1 pt-1 pb-1.5">
            {going ? (
              <div className="flex items-center gap-2.5 rounded-sm bg-surface-1 px-2.5 py-2">
                <Loader2 size={14} className="shrink-0 animate-spin text-text-3" />
                <span className="flex-1 text-text-2">{going.waiting ? `${going.waiting} agent${going.waiting === 1 ? '' : 's'} finishing ${going.waiting === 1 ? 'its' : 'their'} turn, then moving to ${going.name}` : `Moving your agents to ${going.name}…`}</span>
                {onCancelLeave && <button onClick={onCancelLeave} className="h-6 rounded-xs px-1.5 text-meta text-text-3 hover:bg-surface-2 hover:text-text">Cancel</button>}
              </div>
            ) : away > 0 && onBack ? (
              <button disabled={busy} onClick={go(onBack)} className="flex w-full items-center gap-2.5 rounded-sm bg-accent px-2.5 py-2 text-left text-accent-text hover:bg-accent-hover disabled:opacity-50" title={`Their work and their conversation come back to this ${COMPUTER}. If the project changed here meanwhile, nothing here is overwritten: the server's work goes on a branch of its own.`}>
                <Laptop size={14} className="shrink-0" />
                <span className="flex-1">Bring {away} agent{away === 1 ? '' : 's'} back here</span>
              </button>
            ) : target ? (
              <div className="flex items-center gap-1">
                <button disabled={busy || !movable} onClick={go(() => onLeave?.(target.id, target.name))} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-sm bg-accent px-2.5 py-2 text-left text-accent-text hover:bg-accent-hover disabled:opacity-50"
                  title={`Every Claude agent goes on on ${target.name}, with its work and its conversation: it keeps working with this ${COMPUTER} closed, and your phone follows it. One that is working goes as soon as its turn is over.`}>
                  <Smartphone size={14} className="shrink-0" />
                  <span className="flex-1">Switch to your phone</span>
                  <span className="text-meta opacity-80 tnum">{movable ? `${movable} agent${movable === 1 ? '' : 's'}` : 'No Claude agent'}</span>
                </button>
                {ready.length > 1 && (
                  <select value={target.id} onChange={(e) => { localStorage.setItem(PHONE_SERVER, e.target.value); setPick(e.target.value) }} aria-label="Server your agents go to" title="The server your agents go to"
                    className="h-[34px] max-w-28 truncate rounded-sm border border-line bg-transparent px-1.5 text-meta text-text-2 outline-none hover:text-text">
                    {ready.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>
                )}
              </div>
            ) : onSetupPhone && (
              <button onClick={go(onSetupPhone)} className="flex w-full items-center gap-2.5 rounded-sm border border-line-strong px-2.5 py-2 text-left hover:bg-surface-1" title={`Your agents go on on a server while this ${COMPUTER} is closed, and you follow them from your phone.`}>
                <Smartphone size={14} className="shrink-0 text-text-3" />
                <span className="flex-1"><span className="block text-text">Switch to your phone</span><span className="block text-meta text-text-3">{localStorage.getItem(PHONE_MODE) === 'mac' ? `Your agents stay on this ${COMPUTER}: show the QR code` : 'Set it up in a few clicks'}</span></span>
                <ChevronRight size={13} className="shrink-0 text-text-3" />
              </button>
            )}
            {target && !going && !(away > 0) && ready.length === 1 && <div className="px-2.5 pt-1 text-meta text-text-3">Your agents go to {target.name}</div>}
          </div>

          <div className={row}>
            <Coffee size={14} className="shrink-0 text-text-3" />
            <span className="flex-1 text-text-2">Keep awake</span>
            <span className="flex rounded-sm border border-line p-0.5">
              {([['off', 'Never'], ['agents', 'With agents'], ['always', 'Always']] as const).map(([v, t]) => (
                <button key={v} onClick={() => set({ keepAwake: v })} className={`h-5 rounded-xs px-1.5 text-meta ${awake === v ? 'bg-surface-2 text-text' : 'text-text-3 hover:text-text'}`}>{t}</button>
              ))}
            </span>
          </div>

          <div className={row}>
            <Smartphone size={14} className="shrink-0 text-text-3" />
            <span className="flex-1 text-text-2" title={`Use Mira from your phone while this ${COMPUTER} is on.`}>Phone</span>
            {st?.phoneAccess && (
              <button onClick={() => setCodes((c) => !c)} className={`flex h-6 items-center gap-1 rounded-xs px-1.5 text-meta hover:bg-surface-2 hover:text-text ${codes ? 'text-text' : 'text-text-3'}`}>
                <QrCode size={12} />{phones ? `${phones} connected` : 'QR code'}
              </button>
            )}
            <Switch on={!!st?.phoneAccess} set={(v) => { set({ phoneAccess: v }); setCodes(v) }} label="Phone access" />
          </div>
          {st?.phoneAccess && codes && (
            <div className="px-2.5 pt-1 pb-2.5 pl-8">
              {info?.error && <div className="mb-2 text-meta text-bad">{info.error}</div>}
              {info && !info.error && !info.urls.length ? <div className="text-meta text-text-3">Install Tailscale on this computer and on your phone: Mira reaches a phone over Tailscale only.</div> : <>
              <QrCodes urls={info?.urls ?? []} />
              <div className="mt-2 text-meta text-text-3">Scan with the camera, then Add to Home Screen</div></>}
            </div>
          )}

          <div className="my-1 h-px bg-line" />
          <div className="flex items-center px-2.5 pt-1 pb-1">
            <span className="mira-label">Servers</span>
            <button onClick={go(onAddServer)} className="ml-auto flex h-6 items-center gap-1 rounded-xs px-1.5 text-meta text-text-3 hover:bg-surface-2 hover:text-text"><Plus size={12} />Add</button>
          </div>
          {!servers.length && (
            <button onClick={go(onAddServer)} className={`${row} w-full text-left`} title={`A server keeps your agents working while this ${COMPUTER} is closed.`}>
              <Cloud size={14} className="shrink-0 text-text-3" />
              <span className="flex-1 text-text-3">No server yet</span>
            </button>
          )}
          {servers.map((x) => <ServerRow key={x.id} s={x} state={state[x.id]} usage={usage[x.id]} onManage={go(() => onManage({ id: x.id, name: x.name }))} />)}
          <div className="my-1 h-px bg-line" />
          <button onClick={go(onSettings)} className={`${row} w-full text-left text-text-2 hover:text-text`}>
            <Settings2 size={14} className="shrink-0 text-text-3" />
            <span className="flex-1">Phone and server settings</span>
            <ChevronRight size={13} className="text-text-3" />
          </button>
        </div>
      )}
    </div>
  )
}
