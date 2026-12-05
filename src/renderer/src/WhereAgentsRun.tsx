/* Where your agents run : a pill in the status bar (this Mac, with a phone, or a server) and its panel. One line per
   choice : keep this computer awake, use Mira from a phone, run agents on a server. The same pieces show in
   Settings › Phone & servers. */
import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Cloud, Coffee, Laptop, Plus, Smartphone, X } from 'lucide-react'
import type { Settings } from '../../preload'
import { isMac } from './platform'

type Info = Awaited<ReturnType<typeof window.mira.remote.info>>
export type Srv = Awaited<ReturnType<typeof window.mira.servers.list>>[number]
export type Usage = { memory: number; disk: number; cpu: number }
export const COMPUTER = isMac ? 'Mac' : 'computer'

// how full a server is : its busiest resource, green, then orange from 75 %, red from 90 %
const fullest = (u: Usage) => Math.max(u.memory, u.disk, u.cpu)
const tint = (p: number) => (p >= 90 ? 'bg-bad' : p >= 75 ? 'bg-warn' : 'bg-ok')
export const usageText = (u: Usage) => `Memory ${u.memory}% · Disk ${u.disk}% · Processors ${u.cpu}%`
export function Gauge({ u, wide }: { u: Usage; wide?: boolean }) {
  const p = fullest(u)
  return (
    <span className="flex items-center gap-1.5" title={usageText(u)}>
      <span className={`${wide ? 'w-14' : 'w-8'} h-1 overflow-hidden rounded-full bg-surface-3`}><span className={`block h-full rounded-full ${tint(p)}`} style={{ width: `${p}%` }} /></span>
      <span className={`tnum ${p >= 90 ? 'text-bad' : p >= 75 ? 'text-warn' : ''}`}>{p}%</span>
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
    void load(); const t = setInterval(() => void load(), 60000); return () => clearInterval(t)
  }, [fast, tick])
  const running = servers.filter((x) => state[x.id] === 'running').map((x) => x.id).join(',')
  useEffect(() => {
    if (!running) return
    const read = () => void Promise.all(running.split(',').map(async (id) => [id, await window.mira.servers.usage(id)] as const))
      .then((l) => setUsage((u) => { const n = { ...u }; for (const [id, v] of l) if (v) n[id] = v; return n }))
    read(); const t = setInterval(read, fast ? 5000 : 15000); return () => clearInterval(t)
  }, [running, fast])
  return { servers, state, usage, reload: () => setTick((t) => t + 1) }
}

export const stateLabel = (v?: string) => (v === 'running' ? 'Running' : v === 'stopped' ? 'Stopped' : v === 'unreachable' ? 'Out of reach' : 'Checking…')
const dot = (v?: string) => (v === 'running' ? 'bg-ok' : v === 'stopped' ? 'bg-warn' : v === 'unreachable' ? 'bg-bad' : 'bg-off')

/* one server : its state, how full it is, and a click to manage it */
export function ServerRow({ s, state, usage, onManage }: { s: Srv; state?: string; usage?: Usage; onManage: () => void }) {
  return (
    <button onClick={onManage} className="flex h-9 w-full items-center gap-2.5 rounded-sm px-2 text-left hover:bg-surface-3" title={s.ssh}>
      <i className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot(state)}`} />
      <span className="min-w-0 flex-1 truncate text-text">{s.name}</span>
      {state === 'running' && usage ? <span className="text-meta text-text-3"><Gauge u={usage} wide /></span> : <span className="text-meta text-text-3">{stateLabel(state)}</span>}
      <ChevronRight size={13} className="shrink-0 text-text-3" />
    </button>
  )
}

/* the codes a phone scans */
export function QrCodes({ urls, big, server }: { urls: { kind: string; url: string; qr: string }[]; big?: boolean; server?: boolean }) {
  return (
    <div className="flex flex-wrap gap-4">
      {urls.map((u) => (
        <div key={u.url} className={`flex ${big ? 'w-44' : 'w-32'} flex-col items-center gap-1.5 text-center`}>
          <img src={u.qr} alt={`QR code for ${u.url}`} className={`${big ? 'h-40 w-40 p-2' : 'h-28 w-28 p-1'} rounded-sm bg-white`} />
          <span className="text-meta text-text-2">{u.kind === 'tailscale' ? 'From anywhere (Tailscale)' : server ? 'Server network' : 'On this Wi-Fi'}</span>
        </div>
      ))}
    </div>
  )
}

export function WhereAgentsRun({ st, agents, onAddServer, onManage, onSettings }: { st: Settings | null; agents: number; onAddServer: () => void; onManage: (s: { id: string; name: string }) => void; onSettings: () => void }) {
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
    const t = setInterval(load, open ? 3000 : 8000)
    return () => clearInterval(t)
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
  const label = up ? up.name : `This ${COMPUTER}${phones ? ` · ${phones} phone${phones === 1 ? '' : 's'}` : ''}`
  const go = (f: () => void) => () => { setOpen(false); f() }

  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen((o) => !o)} className={`flex items-center gap-1.5 hover:text-text ${open ? 'text-text' : ''}`}
        title={up ? `Your agents can run on ${up.name}, a server that keeps working while this ${COMPUTER} is closed.` : `Your agents run on this ${COMPUTER}: they stop when it sleeps or is closed.`}>
        {up ? <Cloud size={12} className="text-ok" /> : <Laptop size={12} />}{label}
        {up && usage[up.id] && <Gauge u={usage[up.id]} />}
      </button>
      {open && (
        <div className="absolute right-0 bottom-7 z-40 w-[360px] rounded-md border border-line-strong bg-surface-2 text-body shadow-[var(--mira-shadow-float)]">
          {/* where they run now, said once */}
          <div className="flex items-start gap-3 border-b border-line p-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-sm bg-surface-3 text-text-2">{up ? <Cloud size={15} /> : <Laptop size={15} />}</span>
            <div className="min-w-0 flex-1">
              <div className="font-medium text-text">{up ? `On this ${COMPUTER} and on ${up.name}` : `On this ${COMPUTER}`}</div>
              <div className="text-meta text-text-3">{agents} agent{agents === 1 ? '' : 's'} open here. {up ? `${up.name} keeps its agents working while this ${COMPUTER} is closed.` : `They stop if this ${COMPUTER} sleeps or is closed.`}</div>
            </div>
            <button onClick={() => setOpen(false)} className="grid h-6 w-6 shrink-0 place-items-center rounded-xs text-text-3 hover:bg-surface-3 hover:text-text" aria-label="Close"><X size={13} /></button>
          </div>

          {/* keep awake */}
          <div className="flex items-center gap-2.5 border-b border-line px-3 py-2.5">
            <Coffee size={14} className="shrink-0 text-text-2" />
            <span className="flex-1 text-text">Keep awake</span>
            <span className="flex rounded-sm border border-line-strong p-0.5">
              {([['off', 'Never'], ['agents', 'With agents'], ['always', 'Always']] as const).map(([v, t]) => (
                <button key={v} onClick={() => set({ keepAwake: v })} className={`h-6 rounded-xs px-2 text-meta ${awake === v ? 'bg-surface-3 text-text' : 'text-text-3 hover:text-text'}`}>{t}</button>
              ))}
            </span>
          </div>

          {/* phone */}
          <div className="border-b border-line px-3 py-2.5">
            <div className="flex items-center gap-2.5">
              <Smartphone size={14} className="shrink-0 text-text-2" />
              <span className="flex-1 text-text">Phone</span>
              {st?.phoneAccess && <span className="text-meta text-text-3">{phones ? `${phones} connected` : 'Ready'}</span>}
              <Switch on={!!st?.phoneAccess} set={(v) => { set({ phoneAccess: v }); setCodes(v) }} label="Phone access" />
            </div>
            <div className="mt-1 pl-6 text-meta text-text-3">Use Mira from your phone while this {COMPUTER} is on.</div>
            {st?.phoneAccess && (
              <div className="mt-2 pl-6">
                {!codes && <button onClick={() => setCodes(true)} className="text-meta text-text hover:underline">Show the QR code</button>}
                {codes && (
                  <>
                    {info?.error && <div className="mb-2 text-meta text-bad">{info.error}</div>}
                    <QrCodes urls={info?.urls ?? []} />
                    <div className="mt-2 text-meta text-text-3">Scan it with your phone&#39;s camera, then choose Add to Home Screen.</div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* servers */}
          <div className="px-3 py-2.5">
            <div className="flex items-center gap-2.5">
              <Cloud size={14} className="shrink-0 text-text-2" />
              <span className="flex-1 text-text">Servers</span>
              <button onClick={go(onAddServer)} className="flex h-6 items-center gap-1 rounded-xs border border-line-strong px-2 text-meta text-text hover:bg-surface-3"><Plus size={12} />Add</button>
            </div>
            {!servers.length && <div className="mt-1 pl-6 text-meta text-text-3">A server you rent keeps your agents working while this {COMPUTER} is closed.</div>}
            {servers.length > 0 && <div className="mt-1.5 pl-4">{servers.map((x) => <ServerRow key={x.id} s={x} state={state[x.id]} usage={usage[x.id]} onManage={go(() => onManage({ id: x.id, name: x.name }))} />)}</div>}
          </div>

          <button onClick={go(onSettings)} className="flex h-9 w-full items-center border-t border-line px-3 text-meta text-text-3 hover:text-text">Phone and server settings<ChevronRight size={12} className="ml-auto" /></button>
        </div>
      )}
    </div>
  )
}
