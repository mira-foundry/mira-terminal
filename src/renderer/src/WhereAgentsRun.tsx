/* Where your agents run : a pill in the status bar (this Mac, with a phone, or a server), and its panel, the one place
   to keep this computer awake, pair a phone, or add a server for when this computer is closed. */
import { useEffect, useRef, useState } from 'react'
import { Cloud, Laptop, Smartphone, X } from 'lucide-react'
import type { Settings } from '../../preload'
import { isMac } from './platform'
import { SecondaryButton } from './ui'

type Info = Awaited<ReturnType<typeof window.mira.remote.info>>
const COMPUTER = isMac ? 'Mac' : 'computer'

type Srv = Awaited<ReturnType<typeof window.mira.servers.list>>[number]
type Usage = { memory: number; disk: number; cpu: number }
// how full a server is : its busiest resource, green, then orange from 75 %, red from 90 %
const fullest = (u: Usage) => Math.max(u.memory, u.disk, u.cpu)
const tint = (p: number) => (p >= 90 ? 'bg-bad' : p >= 75 ? 'bg-warn' : 'bg-ok')
const usageText = (u: Usage) => `Memory ${u.memory}% · Disk ${u.disk}% · Processors ${u.cpu}%`
function Gauge({ u, wide }: { u: Usage; wide?: boolean }) {
  const p = fullest(u)
  return (
    <span className="flex items-center gap-1.5" title={usageText(u)}>
      <span className={`${wide ? 'w-16' : 'w-8'} h-1 overflow-hidden rounded-full bg-surface-3`}><span className={`block h-full rounded-full ${tint(p)}`} style={{ width: `${p}%` }} /></span>
      <span className={`tnum ${p >= 90 ? 'text-bad' : p >= 75 ? 'text-warn' : ''}`}>{p}%</span>
    </span>
  )
}

export function WhereAgentsRun({ st, agents, onAddServer, onManage, onRun }: { st: Settings | null; agents: number; onAddServer: () => void; onManage: (s: { id: string; name: string }) => void; onRun: (command: string, title: string) => void }) {
  const [open, setOpen] = useState(false)
  // the servers added, each with its state (running, stopped, out of reach), read again from time to time
  const [servers, setServers] = useState<Srv[]>([])
  const [state, setState] = useState<Record<string, string>>({})
  const [qrOf, setQrOf] = useState<{ id: string; list: { kind: string; url: string; qr: string }[] } | null>(null)
  useEffect(() => {
    const load = async () => {
      const l = await window.mira.servers.list(); setServers(l)
      const st2: Record<string, string> = {}
      await Promise.all(l.map(async (x) => { st2[x.id] = await window.mira.servers.status(x.id) }))
      setState(st2)
    }
    void load(); const t = setInterval(() => void load(), 60000); return () => clearInterval(t)
  }, [open])
  // the live gauge : each running server's usage, read again every 15 s (every 5 s while the panel is open)
  const [usage, setUsage] = useState<Record<string, Usage>>({})
  const running = servers.filter((x) => state[x.id] === 'running').map((x) => x.id).join(',')
  useEffect(() => {
    if (!running) return
    const read = () => void Promise.all(running.split(',').map(async (id) => [id, await window.mira.servers.usage(id)] as const))
      .then((l) => setUsage((u) => { const n = { ...u }; for (const [id, v] of l) if (v) n[id] = v; return n }))
    read(); const t = setInterval(read, open ? 5000 : 15000); return () => clearInterval(t)
  }, [running, open])
  const [info, setInfo] = useState<Info | null>(null)
  const box = useRef<HTMLDivElement>(null)
  // the phone's state : read again while it is on (a phone that connects shows at once)
  useEffect(() => {
    const load = () => void window.mira.remote.info().then(setInfo)
    load()
    if (!st?.phoneAccess && !open) return
    const t = setInterval(load, open ? 3000 : 8000)
    return () => clearInterval(t)
  }, [st?.phoneAccess, st?.phonePort, st?.phoneToken, open])
  // a click outside closes the panel
  useEffect(() => {
    if (!open) return
    const out = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', out); window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('mousedown', out); window.removeEventListener('keydown', esc) }
  }, [open])
  const set = (p: Partial<Settings>) => void window.mira.settings.set(p)
  const phones = info?.phones ?? 0
  const awake = st?.keepAwake ?? 'agents'
  const up = servers.find((x) => state[x.id] === 'running')
  const label = up ? `Server · ${up.name}` : `This ${COMPUTER}${phones ? ` · ${phones} phone${phones === 1 ? '' : 's'}` : ''}`
  const tone = (v?: string) => (v === 'running' ? 'bg-ok' : v === 'stopped' ? 'bg-warn' : v === 'unreachable' ? 'bg-bad' : 'bg-off')

  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen((o) => !o)} className={`flex items-center gap-1.5 hover:text-text ${open ? 'text-text' : ''}`}
        title={up ? `A server keeps your agents working while this ${COMPUTER} is closed.${usage[up.id] ? ` Server used: ${usageText(usage[up.id])}.` : ''}` : `Your agents run on this ${COMPUTER}: they stop when it sleeps or is closed. Click to pair a phone or add a server.`}>
        {up ? <Cloud size={12} className="text-ok" /> : <Laptop size={12} />}{label}
        {up && usage[up.id] && <Gauge u={usage[up.id]} />}
      </button>
      {open && (
        <div className="absolute right-0 bottom-7 z-40 w-[380px] rounded-md border border-line-strong bg-surface-2 text-body shadow-[var(--mira-shadow-float)]">
          <div className="flex h-10 items-center border-b border-line px-3">
            <span className="font-medium text-text">Where your agents run</span>
            <button onClick={() => setOpen(false)} className="ml-auto grid h-6 w-6 place-items-center rounded-xs text-text-3 hover:bg-surface-3 hover:text-text" aria-label="Close"><X size={13} /></button>
          </div>

          {/* this computer */}
          <div className="border-b border-line p-3">
            <div className="flex items-center gap-2 text-text"><Laptop size={14} className="text-text-2" />This {COMPUTER}<span className="ml-auto text-meta text-text-3">{agents} agent{agents === 1 ? '' : 's'} open</span></div>
            <div className="mt-1 text-meta text-text-3">Your agents stop when this {COMPUTER} sleeps or is closed.</div>
            <div className="mt-2.5 flex items-center gap-2">
              <span className="text-meta text-text-2">Keep awake</span>
              <span className="ml-auto flex rounded-sm border border-line-strong p-0.5">
                {([['off', 'Never'], ['agents', 'With agents'], ['always', 'Always']] as const).map(([v, t]) => (
                  <button key={v} onClick={() => set({ keepAwake: v })} className={`h-6 rounded-xs px-2 text-meta ${awake === v ? 'bg-surface-3 text-text' : 'text-text-3 hover:text-text'}`}>{t}</button>
                ))}
              </span>
            </div>
          </div>

          {/* the phone */}
          <div className="border-b border-line p-3">
            <div className="flex items-center gap-2 text-text"><Smartphone size={14} className="text-text-2" />Phone
              <span className="ml-auto">
                <button onClick={() => set({ phoneAccess: !st?.phoneAccess })} role="switch" aria-checked={!!st?.phoneAccess}
                  className={`relative h-[18px] w-8 rounded-full transition-colors ${st?.phoneAccess ? 'bg-accent' : 'bg-surface-3'}`}>
                  <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all ${st?.phoneAccess ? 'left-[16px] bg-accent-text' : 'left-0.5 bg-text-3'}`} />
                </button>
              </span>
            </div>
            {!st?.phoneAccess && <div className="mt-1 text-meta text-text-3">Follow and drive your agents from your phone while this {COMPUTER} is on.</div>}
            {st?.phoneAccess && (
              <>
                <div className="mt-1 text-meta text-text-3">{phones ? `${phones} phone${phones === 1 ? '' : 's'} connected.` : 'Scan a code with your phone, then Add to Home Screen.'}</div>
                {info?.error && <div className="mt-2 text-meta text-bad">{info.error}</div>}
                <div className="mt-2.5 flex gap-3 overflow-x-auto">
                  {info?.urls.map((u) => (
                    <div key={u.url} className="flex w-32 shrink-0 flex-col items-center gap-1 text-center">
                      <img src={u.qr} alt={`QR code for ${u.url}`} className="h-28 w-28 rounded-sm bg-white p-1" />
                      <span className="text-meta text-text-2">{u.kind === 'tailscale' ? 'From anywhere' : 'On this Wi-Fi'}</span>
                    </div>
                  ))}
                </div>
                {info && !info.urls.some((u) => u.kind === 'tailscale') && <div className="mt-2 text-meta text-text-3">Away from this Wi-Fi: install Tailscale on this {COMPUTER} and your phone, a code for anywhere appears here.</div>}
              </>
            )}
          </div>

          {/* servers */}
          <div className="p-3">
            <div className="flex items-center gap-2 text-text"><Cloud size={14} className="text-text-2" />Server<span className="ml-auto text-meta text-text-3">{servers.length ? `${servers.length}` : 'None'}</span></div>
            {!servers.length && <div className="mt-1 text-meta text-text-3">A server you rent keeps your agents working while this {COMPUTER} is closed. Mira sets it up for you.</div>}
            {servers.map((x) => (
              <div key={x.id} className="mt-2.5">
                <div className="flex items-center gap-2">
                  <i className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone(state[x.id])}`} />
                  <span className="min-w-0 flex-1 truncate text-text" title={x.ssh}>{x.name}</span>
                  {usage[x.id] && state[x.id] === 'running' && <span className="text-meta text-text-3"><Gauge u={usage[x.id]} wide /></span>}
                  <span className="text-meta text-text-3">{state[x.id] === 'running' ? 'Running' : state[x.id] === 'stopped' ? 'Stopped' : state[x.id] === 'unreachable' ? 'Out of reach' : '…'}</span>
                </div>
                <div className="mt-1.5 flex gap-1.5 pl-3.5">
                  <button onClick={() => { setOpen(false); onManage({ id: x.id, name: x.name }) }} className="h-6 rounded-xs border border-line-strong px-2 text-meta text-text hover:bg-surface-3" title="Room on the server, and which projects are on it">Manage</button>
                  <button onClick={() => void window.mira.servers.qr(x.id).then((list) => setQrOf(qrOf?.id === x.id ? null : { id: x.id, list }))} className="h-6 rounded-xs border border-line-strong px-2 text-meta text-text-2 hover:text-text">Phone</button>
                  <button onClick={() => void window.mira.servers.shell(x.id).then((c) => { if (c) { setOpen(false); onRun(c, x.name) } })} className="h-6 rounded-xs border border-line-strong px-2 text-meta text-text-2 hover:text-text">Terminal</button>
                  <button onClick={() => void window.mira.servers.remove(x.id).then(() => setServers((l) => l.filter((y) => y.id !== x.id)))} className="h-6 rounded-xs px-2 text-meta text-text-3 hover:text-bad" title="Forget this server here (mira-serve keeps running on it)">Remove</button>
                </div>
                {qrOf?.id === x.id && <div className="mt-2 flex gap-3 pl-3.5">{qrOf.list.map((u) => <div key={u.url} className="flex w-28 flex-col items-center gap-1 text-center"><img src={u.qr} alt={`QR code for ${u.url}`} className="h-24 w-24 rounded-sm bg-white p-1" /><span className="text-meta text-text-2">{u.kind === 'tailscale' ? 'From anywhere' : 'Server network'}</span></div>)}</div>}
              </div>
            ))}
            <div className="mt-3"><SecondaryButton onClick={() => { setOpen(false); onAddServer() }}>Add a server</SecondaryButton></div>
          </div>
        </div>
      )}
    </div>
  )
}
