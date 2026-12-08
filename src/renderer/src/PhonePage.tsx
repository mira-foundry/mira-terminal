/* The Phone page, in the sidebar under Reviews : the switch, the codes to scan, what keeps this computer reachable and the
   servers, on the left ; the phone app itself, live, on the right. The same settings are in Settings › Phone & servers. */
import { useEffect, useState, type ReactNode } from 'react'
import { Cloud, Coffee, RotateCw, Smartphone } from 'lucide-react'
import { SecondaryButton } from './ui'
import { useSettings } from './settings'
import { COMPUTER, QrCodes, ServerRow, Switch, useServers } from './WhereAgentsRun'

type Info = Awaited<ReturnType<typeof window.mira.remote.info>>

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6 first:mt-0">
      <div className="mira-label text-text-3">{title}</div>
      <div className="mt-2 rounded-lg border border-line px-4">{children}</div>
    </section>
  )
}

/* the phone app itself, live, in a phone's frame : the page a phone opens, talking to this Mira */
function PhonePreview({ on, port, token, phones, onTurnOn }: { on: boolean; port?: number; token?: string; phones: number; onTurnOn: () => void }) {
  const [key, setKey] = useState(0)
  const src = on && port && token ? `http://127.0.0.1:${port}/#t=${token}` : ''
  return (
    <div className="flex flex-col items-center gap-2">
      {/* an iPhone's screen (390 × 844), its frame and its island */}
      <div className="relative h-[844px] w-[390px] shrink-0 overflow-hidden rounded-[56px] border-[10px] border-surface-3 bg-bg shadow-[var(--mira-shadow-float)] ring-1 ring-line-strong" style={{ zoom: 0.78 }}>
        <i className="pointer-events-none absolute top-2.5 left-1/2 z-10 h-[30px] w-[110px] -translate-x-1/2 rounded-full bg-black" />
        {src ? <iframe key={key} src={src} title="Mira on a phone" className="h-full w-full border-0 bg-bg" /> : (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-10">
            <Smartphone size={28} className="text-text-3" />
            <SecondaryButton onClick={onTurnOn}>Turn on phone access</SecondaryButton>
          </div>
        )}
      </div>
      {on && <span className="flex items-center gap-1.5 text-meta text-text-3"><i className={`h-1.5 w-1.5 rounded-full ${phones ? 'bg-ok' : 'bg-off'}`} />{phones ? `${phones} connected` : 'None connected'}</span>}
      {src && <button onClick={() => setKey((k) => k + 1)} className="flex h-7 items-center gap-1.5 rounded-sm px-2 text-meta text-text-3 hover:bg-surface-2 hover:text-text"><RotateCw size={12} />Live preview · reload</button>}
    </div>
  )
}

export function PhonePage({ lead, onAddServer, onManage, onSettings }: { lead?: ReactNode; onAddServer: () => void; onManage: (s: { id: string; name: string }) => void; onSettings: () => void }) {
  const st = useSettings()
  const [info, setInfo] = useState<Info | null>(null)
  // read again often : a phone that connects shows at once
  useEffect(() => { const load = () => void window.mira.remote.info().then(setInfo); load(); const t = setInterval(load, 3000); return () => clearInterval(t) }, [st?.phoneAccess, st?.phonePort, st?.phoneToken])
  const { servers, state, usage } = useServers(true)
  const on = !!st?.phoneAccess, phones = info?.phones ?? 0
  const set = (p: Parameters<typeof window.mira.settings.set>[0]) => void window.mira.settings.set(p)
  const awake = st?.keepAwake ?? 'agents'

  return (
    <div className="absolute inset-0 z-[15] flex flex-col bg-bg">
      <div className="drag flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
        {lead}
        <span className="text-body font-medium text-text">Phone</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex min-h-full items-start gap-8 px-6 pt-6 pb-16">
          <div className="min-w-0 max-w-xl flex-1">
            <Card title="Phone access">
              <div className="flex min-h-12 items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1 text-body text-text">Use Mira from your phone</div>
                <Switch on={on} set={(v) => set({ phoneAccess: v })} label="Phone access" />
              </div>
              {on && (
                <div className="border-t border-line py-4">
                  {info?.error && <div className="pb-3 text-body text-bad">{info.error}</div>}
                  {info && !info.error && !info.urls.length && <div className="pb-3 text-body text-text-3">No network address: connect to Wi-Fi.</div>}
                  <QrCodes urls={info?.urls ?? []} big />
                  <div className="mt-3 text-meta text-text-3">Scan with the camera, then Add to Home Screen.</div>
                </div>
              )}
              {on && (
                <div className="flex min-h-12 items-center gap-3 border-t border-line py-2.5">
                  <div className="min-w-0 flex-1 text-body text-text">New pairing code</div>
                  <SecondaryButton onClick={() => void window.mira.remote.reset()}>Reset</SecondaryButton>
                </div>
              )}
            </Card>

            <Card title={`This ${COMPUTER}`}>
              <div className="flex min-h-12 items-center gap-3 py-2.5">
                <Coffee size={16} className="shrink-0 text-text-3" />
                <div className="min-w-0 flex-1 text-body text-text">Keep awake</div>
                <span className="flex rounded-sm border border-line p-0.5">
                  {([['off', 'Never'], ['agents', 'With agents'], ['always', 'Always']] as const).map(([v, t]) => (
                    <button key={v} onClick={() => set({ keepAwake: v })} className={`h-6 rounded-xs px-2 text-meta ${awake === v ? 'bg-surface-2 text-text' : 'text-text-3 hover:text-text'}`}>{t}</button>
                  ))}
                </span>
              </div>
            </Card>

            {/* the server : the most useful piece, so the agents keep working with this computer closed */}
            <section className="mt-6">
              <div className="mira-label text-text-3">Servers</div>
              <div className="mt-2 rounded-lg border border-line-strong bg-surface-1 px-4">
                <div className="flex items-center gap-3 py-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-surface-2 text-text"><Cloud size={20} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="text-body font-medium text-text">Keep working with this {COMPUTER} closed</div>
                    <div className="text-meta text-text-3">Your agents run on a server and stay on your phone, day and night.</div>
                  </div>
                  {!servers.length && <SecondaryButton onClick={onAddServer}>Add a server</SecondaryButton>}
                </div>
                {servers.length > 0 && <div className="-mx-2 border-t border-line py-2">{servers.map((x) => <ServerRow key={x.id} s={x} state={state[x.id]} usage={usage[x.id]} onManage={() => onManage({ id: x.id, name: x.name })} />)}</div>}
                {servers.length > 0 && (
                  <div className="flex gap-2 border-t border-line py-3">
                    <SecondaryButton onClick={onAddServer}>Add a server</SecondaryButton>
                    <SecondaryButton onClick={onSettings}>Settings</SecondaryButton>
                  </div>
                )}
              </div>
            </section>
          </div>
          {/* the phone, centred across and down in the space beside the settings */}
          <div className="sticky top-0 hidden min-h-[calc(100vh-7rem)] min-w-[320px] flex-1 items-center justify-center self-stretch lg:flex">
            <PhonePreview on={on} port={st?.phonePort} token={st?.phoneToken} phones={phones} onTurnOn={() => set({ phoneAccess: true })} />
          </div>
        </div>
      </div>
    </div>
  )
}
