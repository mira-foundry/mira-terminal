/* Where your agents run : a pill in the status bar (this Mac, with a phone, or a server) and its panel. One line per
   choice : keep this computer awake, use Mira from a phone, run agents on a server. The same pieces show in
   Settings › Phone & servers. */
import { every } from './every'
import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Cloud, Coffee, Laptop, Plus, QrCode, Settings2, Smartphone } from 'lucide-react'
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
const dot = (v?: string) => (v === 'running' ? 'bg-ok' : v === 'stopped' ? 'bg-warn' : v === 'unreachable' ? 'bg-bad' : 'bg-off')

/* one server : its state, how full it is, and a click to manage it */
export function ServerRow({ s, state, usage, onManage }: { s: Srv; state?: string; usage?: Usage; onManage: () => void }) {
  return (
    <button onClick={onManage} className="flex h-9 w-full items-center gap-2.5 rounded-sm px-2.5 text-left hover:bg-surface-1" title={s.ssh}>
      <i className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot(state)}`} />
      <span className="min-w-0 flex-1 truncate text-text-2">{s.name}</span>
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
          <span className="text-meta text-text-2">{u.kind === 'tailscale' ? 'From anywhere (Tailscale)' : server ? 'Server network' : 'On a Wi-Fi you trust'}</span>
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
  const label = up ? up.name : `This ${COMPUTER}${phones ? ` · ${phones} phone${phones === 1 ? '' : 's'}` : ''}`
  const go = (f: () => void) => () => { setOpen(false); f() }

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
              <QrCodes urls={info?.urls ?? []} />
              <div className="mt-2 text-meta text-text-3">Scan with the camera, then Add to Home Screen</div>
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
