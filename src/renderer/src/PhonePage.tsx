/* The Phone page, in the sidebar under Reviews : three parts on the left, each ticked once set up (the phone and its
   code, this computer's terminals kept awake, a server for when it is closed) ; on the right, the phone app itself, live, in a
   phone. The same settings are in Settings › Phone & servers. */
import { useEffect, useState, type ReactNode } from 'react'
import { Check, Cloud, Coffee, Link, QrCode, Smartphone, TriangleAlert } from 'lucide-react'
import { PrimaryButton, SecondaryButton } from './ui'
import { useSettings } from './settings'
import { COMPUTER, QrCodes, ServerRow, TailscaleSteps, Switch, useServers } from './WhereAgentsRun'

type Info = Awaited<ReturnType<typeof window.mira.remote.info>>

// a green dot in a card's row when what it sets is on (the phone access, keeping awake), as each server has its own
const Lit = ({ on }: { on: boolean }) => (on ? <i className="h-1.5 w-1.5 shrink-0 rounded-full bg-ok" /> : null)

/* one part of the page, all three alike : its title, then its card */
function Part({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section>
      <div className="flex items-center gap-2.5">
        <span className="text-body font-medium text-text">{title}</span>
        {hint && <span className="truncate text-meta text-text-3">{hint}</span>}
      </div>
      <div className="mt-2 rounded-lg border border-line px-4">{children}</div>
    </section>
  )
}

/* a recent iPhone : its frame, side buttons, Dynamic Island and status bar ; the phone app runs live inside, below the
   status bar as on a real phone (its header is never under the island), drawn at a phone's width (375) and scaled */
function PhoneFrame({ src, onTurnOn }: { src: string; onTurnOn: () => void }) {
  const metal = 'bg-[linear-gradient(145deg,var(--mira-text-3)_0%,var(--mira-surface-3)_20%,var(--mira-text-2)_40%,var(--mira-surface-3)_58%,var(--mira-text-3)_80%,var(--mira-surface-2)_100%)]'
  const button = `absolute w-[3px] rounded-full ${metal}`
  return (
    <div className="relative h-[650px] w-[300px] shrink-0">
      <div className={`absolute inset-0 rounded-[54px] ${metal} shadow-[var(--mira-shadow-float)] ring-1 ring-black`} />
      <div className="absolute inset-[3px] rounded-[51px] bg-black" />
      {/* action, volume, side and camera buttons */}
      <i className={`${button} top-[16%] -left-[3px] h-[5%]`} /><i className={`${button} top-[24%] -left-[3px] h-[8%]`} /><i className={`${button} top-[34%] -left-[3px] h-[8%]`} />
      <i className={`${button} top-[27%] -right-[3px] h-[12%]`} /><i className={`${button} top-[55%] -right-[3px] h-[7%] w-[2px]`} />
      <div className="absolute inset-[10px] isolate overflow-hidden rounded-[44px] bg-bg">
        {/* the status bar : the time, the signal, Wi-Fi and the battery */}
        <div className="absolute inset-x-0 top-0 z-10 flex h-[50px] items-center justify-between pt-1.5 pr-6 pl-8 text-body font-semibold text-text">
          <span className="tnum">9:41</span>
          <span className="flex items-center gap-1.5">
            <svg width="17" height="11" viewBox="0 0 18 11" fill="currentColor" aria-hidden><rect x="0" y="7" width="3" height="4" rx=".8" /><rect x="5" y="5" width="3" height="6" rx=".8" /><rect x="10" y="2.5" width="3" height="8.5" rx=".8" /><rect x="15" y="0" width="3" height="11" rx=".8" /></svg>
            <svg width="15" height="11" viewBox="0 0 16 11" fill="currentColor" aria-hidden><path d="M8 2.2c2.2 0 4.2.9 5.7 2.3l1.1-1.1A9.6 9.6 0 0 0 8 .6 9.6 9.6 0 0 0 1.2 3.4l1.1 1.1A8 8 0 0 1 8 2.2Zm0 3.2c1.3 0 2.5.5 3.4 1.4l1.1-1.1A6.4 6.4 0 0 0 8 3.8 6.4 6.4 0 0 0 3.5 5.7l1.1 1.1c.9-.9 2.1-1.4 3.4-1.4Zm0 3.2c-.5 0-.9.2-1.2.5L8 10.4l1.2-1.3c-.3-.3-.7-.5-1.2-.5Z" /></svg>
            <svg width="25" height="12" viewBox="0 0 27 12" aria-hidden><rect x=".5" y=".5" width="23" height="11" rx="3.5" stroke="currentColor" strokeOpacity=".4" fill="none" /><rect x="2" y="2" width="17" height="8" rx="2" fill="currentColor" /><path d="M25 4v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2Z" fill="currentColor" fillOpacity=".4" /></svg>
          </span>
        </div>
        <i className="pointer-events-none absolute top-[11px] left-1/2 z-20 h-[28px] w-[92px] -translate-x-1/2 rounded-full bg-black" />
        <div className="absolute inset-x-0 top-[50px] bottom-0">
          {src ? <iframe src={src} title="Mira on a phone" className="border-0 bg-bg" style={{ width: 375, height: 777, zoom: 280 / 375 }} /> : (
            <div className="flex h-full flex-col items-center justify-center gap-4 px-10">
              <Smartphone size={28} className="text-text-3" />
              <SecondaryButton onClick={onTurnOn}>Turn on phone access</SecondaryButton>
            </div>
          )}
        </div>
        <i className="pointer-events-none absolute bottom-[7px] left-1/2 z-20 h-1 w-[110px] -translate-x-1/2 rounded-full bg-text opacity-80" />
        <i className="pointer-events-none absolute inset-0 z-30 rounded-[44px] bg-[linear-gradient(125deg,var(--mira-accent-soft),transparent_32%)]" />
      </div>
    </div>
  )
}

/* under a server's row : the link that opens its agents on a phone, to copy, with its QR code on demand. Read once the
   server answers ; a server without Tailscale says so, with the way to its page, where it is set up */
function ServerLink({ id, onManage }: { id: string; onManage: () => void }) {
  const [qr, setQr] = useState<Parameters<typeof QrCodes>[0]['urls'] | null>(null)
  /* asked from the server itself (its addresses change the day Tailscale is set up on it), when the page opens, when the
     server's window closes, and now and then while the link is still missing */
  useEffect(() => {
    let on = true, has = false
    const read = () => void window.mira.servers.connect(id).then(() => window.mira.servers.qr(id)).then((r) => { if (on) { has = r.length > 0; setQr(r) } }).catch(() => { if (on) setQr((o) => o ?? []) })
    read()
    const t = setInterval(() => { if (!has) read() }, 10000)
    window.addEventListener('mira-servers-changed', read)
    return () => { on = false; clearInterval(t); window.removeEventListener('mira-servers-changed', read) }
  }, [id])
  if (!qr) return null
  // no Tailscale on the server : the phone cannot reach it at all. Said as the step that is left, not as a detail
  if (!qr.length) return (
    <div className="mx-2.5 mb-2 flex items-center gap-3 rounded-sm border border-warn/50 bg-warn/10 px-3 py-2.5">
      <TriangleAlert size={15} className="shrink-0 text-warn" />
      <div className="min-w-0 flex-1">
        <div className="text-body text-text">Your phone cannot reach this server yet</div>
        <div className="text-meta text-text-2">Tailscale is required: it is the only way in.</div>
      </div>
      <PrimaryButton size="sm" onClick={onManage}>Set up Tailscale</PrimaryButton>
    </div>
  )
  return <div className="flex flex-col gap-1.5 px-2.5 pb-2">{qr.map((u) => <PhoneLink key={u.url} u={u} />)}</div>
}
/* a server's link for a phone, on one line under its row : the address, the button that copies it (with the pairing code
   in it) and the one that shows its QR code, which opens under the line */
function PhoneLink({ u }: { u: { url: string; link: string; qr: string } }) {
  const [copied, setCopied] = useState(false)
  const [code, setCode] = useState(false)
  const copy = () => { void navigator.clipboard.writeText(u.link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }
  return (
    <div>
      <div className="flex h-8 items-center gap-2 rounded-sm border border-line bg-surface-1 pr-1 pl-2.5">
        <Smartphone size={13} className="shrink-0 text-text-3" />
        <code className="min-w-0 flex-1 truncate font-mono text-meta text-text-2 select-text" title="Open this link on your phone">{u.url.replace(/^https?:\/\//, '')}</code>
        <button onClick={() => setCode((c) => !c)} title={code ? 'Hide the QR code' : 'Show the QR code'} aria-label="QR code" aria-pressed={code} className={`grid h-6 w-6 shrink-0 place-items-center rounded-xs hover:bg-surface-3 hover:text-text ${code ? 'bg-surface-3 text-text' : 'text-text-2'}`}><QrCode size={13} /></button>
        <button onClick={copy} className={`flex h-6 shrink-0 items-center gap-1.5 rounded-xs px-2 text-meta hover:bg-surface-3 ${copied ? 'text-ok' : 'text-text hover:text-text'}`}>{copied ? <Check size={12} /> : <Link size={12} />}{copied ? 'Copied' : 'Copy link'}</button>
      </div>
      {code && <img src={u.qr} alt={`QR code for ${u.url}`} className="mt-2 h-32 w-32 rounded-sm bg-white p-1.5" />}
    </div>
  )
}

export function PhonePage({ lead, onAddServer, onManage }: { lead?: ReactNode; onAddServer: () => void; onManage: (s: { id: string; name: string; phone?: boolean }) => void; onSettings?: () => void }) {
  const st = useSettings()
  const [info, setInfo] = useState<Info | null>(null)
  // read again often : a phone that connects shows at once
  useEffect(() => { const load = () => void window.mira.remote.info().then(setInfo); load(); const t = setInterval(load, 3000); return () => clearInterval(t) }, [st?.phoneAccess, st?.phonePort, st?.phoneToken])
  const { servers, state, usage } = useServers(true)
  const on = !!st?.phoneAccess, phones = info?.phones ?? 0
  const set = (p: Parameters<typeof window.mira.settings.set>[0]) => void window.mira.settings.set(p)
  const awake = st?.keepAwake ?? 'agents'
  const src = on && st?.phonePort && st?.phoneToken ? `http://127.0.0.1:${st.phonePort}/#t=${st.phoneToken}` : ''
  // the preview in this window counts as a phone : a real one is any beyond it
  const real = Math.max(0, phones - (src ? 1 : 0))

  return (
    <div className="absolute inset-0 z-[15] flex flex-col bg-bg">
      <div className="drag flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        {lead}
        <span className="text-body font-medium text-text">Phone</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex min-h-full items-start gap-10 px-8 pt-7 pb-16">
          <div className="flex min-w-0 max-w-xl flex-1 flex-col gap-6">
            {/* 1. the phone : the switch and the code to scan */}
            <Part title="Your phone" hint={on ? (real ? `${real} connected` : 'Scan a code, then Add to Home Screen') : undefined}>
              <div className="flex min-h-12 items-center gap-3 py-2.5">
                <Lit on={on} />
                <div className="min-w-0 flex-1 text-body text-text">Use Mira from your phone</div>
                <Switch on={on} set={(v) => set({ phoneAccess: v })} label="Phone access" />
              </div>
              {on && (
                <div className="border-t border-line py-4">
                  {info?.error && <div className="pb-3 text-body text-bad">{info.error}</div>}
                  {info && !info.error && !info.urls.length && <div className="pb-3"><TailscaleSteps /></div>}
                  <QrCodes urls={info?.urls ?? []} />
                </div>
              )}
              {on && (
                <div className="flex min-h-12 items-center gap-3 border-t border-line py-2.5">
                  <div className="min-w-0 flex-1 text-body text-text">New pairing code</div>
                  <SecondaryButton size="sm" onClick={() => void window.mira.remote.reset()}>Reset</SecondaryButton>
                </div>
              )}
            </Part>

            {/* 2. this computer's terminals : reached from the phone while it is awake */}
            <Part title={`This ${COMPUTER}'s terminals`} hint="Reached from your phone while it is awake">
              <div className="flex min-h-12 items-center gap-3 py-2.5">
                <Coffee size={16} className="shrink-0 text-text-3" />
                <Lit on={awake !== 'off'} />
                <div className="min-w-0 flex-1 text-body text-text">Keep awake</div>
                <span className="flex rounded-sm border border-line p-0.5">
                  {([['off', 'Never'], ['agents', 'With agents'], ['always', 'Always']] as const).map(([v, t]) => (
                    <button key={v} onClick={() => set({ keepAwake: v })} className={`h-6 rounded-xs px-2 text-meta ${awake === v ? 'bg-surface-2 text-text' : 'text-text-3 hover:text-text'}`}>{t}</button>
                  ))}
                </span>
              </div>
            </Part>

            {/* 3. a server : the agents keep working with this computer closed */}
            <Part title="A server" hint={`Your agents keep working with this ${COMPUTER} closed`}>
              <div className="flex min-h-12 items-center gap-3 py-2.5">
                <Cloud size={16} className="shrink-0 text-text-3" />
                <div className="min-w-0 flex-1 text-body text-text">{servers.length ? `${servers.length} server${servers.length === 1 ? '' : 's'}` : 'Day and night, on a server you rent'}</div>
                <SecondaryButton onClick={onAddServer}>Add a server</SecondaryButton>
              </div>
              {servers.length > 0 && <div className="-mx-2 border-t border-line py-2">{servers.map((x) => (
                <div key={x.id}>
                  <ServerRow s={x} state={state[x.id]} usage={usage[x.id]} onManage={() => onManage({ id: x.id, name: x.name })} />
                  {state[x.id] === 'running' && <ServerLink id={x.id} onManage={() => onManage({ id: x.id, name: x.name, phone: true })} />}
                </div>
              ))}</div>}
            </Part>
          </div>
          {/* the phone, centred across and down beside the parts ; how many phones are connected, under it on the left */}
          <div className="sticky top-0 hidden min-h-[calc(100vh-7rem)] min-w-[320px] flex-1 items-center justify-center self-stretch lg:flex">
            <div className="flex flex-col gap-3">
              <PhoneFrame src={src} onTurnOn={() => set({ phoneAccess: true })} />
              {on && <span className="flex items-center gap-2 pl-2 text-meta text-text-2"><i className={`h-1.5 w-1.5 rounded-full ${real ? 'bg-ok' : 'bg-off'}`} />{real ? `${real} phone${real === 1 ? '' : 's'} connected` : 'No phone connected yet'}</span>}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
