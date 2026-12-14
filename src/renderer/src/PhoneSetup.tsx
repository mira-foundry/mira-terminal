/* Set up Switch to your phone : a few clicks, three ways. Keep this computer on : the phone drives its agents over
   Tailscale, nothing to rent. Or a server, where the agents go on with this computer closed : one already added or bought
   (its address), or how to rent one. For a server : 2. one button sets it
   up in a terminal tab (mira-serve, Claude Code, tmux and git, Tailscale), where the user signs in to Tailscale and to
   Claude Code ; the checklist follows it. 3. done : this server is the one Switch to your phone uses. */
import { useEffect, useState } from 'react'
import { Check, ChevronRight, Circle, Cloud, Laptop, Loader2, Smartphone, X } from 'lucide-react'
import { PrimaryButton, SecondaryButton } from './ui'
import type { Srv } from './WhereAgentsRun'
import { COMPUTER, QrCodes } from './WhereAgentsRun'
import type { Settings } from '../../preload'

type Checks = NonNullable<Awaited<ReturnType<typeof window.mira.servers.phoneCheck>>>
// the server Switch to your phone sends the agents to
export const PHONE_SERVER = 'mira-leave-server'
// a server ready for it : mira-serve there, and Claude Code
export const phoneReady = (s: Srv) => !s.plain && !!s.agents?.claude
// 'mac' : the user chose to keep this computer on rather than use a server
export const PHONE_MODE = 'mira-phone-mode'
type Info = Awaited<ReturnType<typeof window.mira.remote.info>>

export function PhoneSetup({ start, onClose, onAddServer, onRun }: { start?: string; onClose: () => void; onAddServer: () => void; onRun: (id: string, command: string, title: string) => void }) {
  const [servers, setServers] = useState<Srv[]>([])
  const [picked, setPicked] = useState<Srv | null>(null)
  const [step, setStep] = useState<'choose' | 'mac' | 'have' | 'buy' | 'setup'>(() => (!start && localStorage.getItem(PHONE_MODE) === 'mac' ? 'mac' : 'choose'))
  // keep this computer on : phone access, Tailscale, staying awake, read again while that step shows
  const [st, setSt] = useState<Settings | null>(null)
  const [info, setInfo] = useState<Info | null>(null)
  useEffect(() => {
    if (step !== 'mac') return
    const read = () => { void window.mira.settings.get().then(setSt); void window.mira.remote.info().then(setInfo) }
    read(); const t = setInterval(read, 3000); return () => clearInterval(t)
  }, [step])
  const tailnet = !!info?.urls.some((u) => u.kind === 'tailscale')
  const macReady = !!st?.phoneAccess && st.keepAwake === 'always' && tailnet
  const [checks, setChecks] = useState<Checks | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { void window.mira.servers.list().then((l) => {
    setServers(l)
    const s = l.find((x) => x.id === start)
    if (s) { setPicked(s); setStep('setup') }
  }) }, [start])
  // Escape belongs to the terminal while the setup runs in it
  useEffect(() => { if (running) return; const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }; window.addEventListener('keydown', esc, true); return () => window.removeEventListener('keydown', esc, true) }, [onClose, running])

  // the checklist : read at once, then every few seconds while the setup runs in its tab
  useEffect(() => {
    if (!picked || step !== 'setup') return
    let gone = false
    const read = () => void window.mira.servers.phoneCheck(picked.id).then((c) => {
      if (gone || !c) return
      setChecks(c)
      if (c.serve) void window.mira.servers.connect(picked.id)
    })
    read()
    const t = setInterval(read, running ? 4000 : 15000)
    return () => { gone = true; clearInterval(t) }
  }, [picked, step, running])
  const side = running && step === 'setup'
  const done = !!checks && checks.serve && checks.claude && checks.signedIn && checks.tools && checks.tailscale
  useEffect(() => {
    if (!done || !picked) return
    setRunning(false)
    localStorage.setItem(PHONE_SERVER, picked.id); localStorage.removeItem(PHONE_MODE)
    void window.mira.servers.refresh(picked.id).then(() => window.dispatchEvent(new Event('mira-servers-changed')))
  }, [done, picked])

  const setUp = async () => {
    if (!picked) return
    setError('')
    const r = await window.mira.servers.install(picked.id, true)
    if (r.error || !r.command) { setError(r.error ?? 'Could not prepare the setup'); return }
    onRun(picked.id, r.command, `Setting up ${picked.name}`)
    setRunning(true)
  }

  // manual : a step done away from Mira (the phone), never shown as waiting
  const item = (ok: boolean | undefined, text: string, sub?: string, manual?: boolean) => (
    <li className="flex items-start gap-2.5 py-1">
      {ok ? <Check size={14} className="mt-0.5 shrink-0 text-ok" /> : running && checks && !manual ? <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin text-text-3" /> : <Circle size={14} className="mt-0.5 shrink-0 text-text-3" />}
      <span><span className={ok ? 'text-text' : 'text-text-2'}>{text}</span>{sub && <span className="block text-meta text-text-3">{sub}</span>}</span>
    </li>
  )

  return (
    // while the setup runs, a card in a corner : the tab under it is where the user signs in
    <div className={side ? 'pointer-events-none fixed right-4 bottom-10 z-50' : 'fixed inset-0 z-50 grid place-items-center bg-black/50'} onMouseDown={side ? undefined : onClose}>
      <div className={`${side ? 'pointer-events-auto w-[360px]' : 'w-[540px]'} max-w-[94vw] rounded-md border border-line-strong bg-bg shadow-[var(--mira-shadow-float)]`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex h-11 items-center gap-2 border-b border-line px-4">
          <Smartphone size={15} className="text-text-2" /><span className="text-title font-semibold text-text">Switch to your phone</span>
          {step !== 'choose' && step !== 'mac' && <span className="ml-2 text-meta text-text-3">{step === 'setup' ? 'Step 2 of 2' : 'Step 1 of 2'}</span>}
          <button onClick={onClose} className="ml-auto grid h-7 w-7 place-items-center rounded-xs text-text-3 hover:bg-surface-3 hover:text-text" aria-label="Close"><X size={14} /></button>
        </div>
        <div className={`${side ? 'p-3' : 'p-4'} text-body text-text-2`}>
          {step === 'choose' && (
            <>
              <p>How do you want to follow your agents from your phone?</p>
              <div className="mt-3 flex flex-col gap-2">
                {([
                  ['mac', `Keep my ${COMPUTER} on`, `The simplest: nothing to rent. Your phone drives the agents here. Your ${COMPUTER} must stay on.`],
                  ['have', 'I have a server', `Your agents move to it when you leave, and keep working with your ${COMPUTER} closed.`],
                  ['buy', 'I want a server', 'Mira shows you how to rent one: about 4 € a month, ready in 2 minutes.']
                ] as const).map(([k, t, d]) => (
                  <button key={k} onClick={() => setStep(k)} className="flex items-center gap-3 rounded-sm border border-line px-3 py-2.5 text-left hover:bg-surface-1">
                    {k === 'mac' ? <Laptop size={16} className="shrink-0 text-text-3" /> : <Cloud size={16} className="shrink-0 text-text-3" />}
                    <span className="flex-1"><span className="block text-text">{t}</span><span className="block text-meta text-text-3">{d}</span></span>
                    <ChevronRight size={13} className="shrink-0 text-text-3" />
                  </button>
                ))}
              </div>
            </>
          )}

          {step === 'mac' && (
            <>
              <p>Your phone reaches this {COMPUTER} through Tailscale, a free app that links your devices privately and encrypted. Your agents stay here.</p>
              <ul className="mt-3">
                <li className="flex items-start gap-2.5 py-1">
                  {tailnet ? <Check size={14} className="mt-0.5 shrink-0 text-ok" /> : <Circle size={14} className="mt-0.5 shrink-0 text-text-3" />}
                  <span className="flex-1"><span className={tailnet ? 'text-text' : 'text-text-2'}>Tailscale on this {COMPUTER}, signed in</span>
                    {!tailnet && <span className="block text-meta text-text-3"><a href="https://tailscale.com/download" target="_blank" rel="noreferrer" className="text-text underline">Download Tailscale</a>, open it and sign in. This list follows.</span>}</span>
                </li>
                <li className="flex items-start gap-2.5 py-1">
                  {st?.phoneAccess ? <Check size={14} className="mt-0.5 shrink-0 text-ok" /> : <Circle size={14} className="mt-0.5 shrink-0 text-text-3" />}
                  <span className="flex-1"><span className={st?.phoneAccess ? 'text-text' : 'text-text-2'}>Phone access on</span></span>
                  {!st?.phoneAccess && <SecondaryButton onClick={() => void window.mira.settings.set({ phoneAccess: true }).then(setSt)}>Turn on</SecondaryButton>}
                </li>
                <li className="flex items-start gap-2.5 py-1">
                  {st?.keepAwake === 'always' ? <Check size={14} className="mt-0.5 shrink-0 text-ok" /> : <Circle size={14} className="mt-0.5 shrink-0 text-text-3" />}
                  <span className="flex-1"><span className={st?.keepAwake === 'always' ? 'text-text' : 'text-text-2'}>This {COMPUTER} stays awake</span>
                    <span className="block text-meta text-text-3">Closing the lid still puts it to sleep, unless it is plugged in to a screen.</span></span>
                  {st?.keepAwake !== 'always' && <SecondaryButton onClick={() => void window.mira.settings.set({ keepAwake: 'always' }).then(setSt)}>Keep awake</SecondaryButton>}
                </li>
                <li className="flex items-start gap-2.5 py-1">
                  <Circle size={14} className="mt-0.5 shrink-0 text-text-3" />
                  <span className="flex-1 text-text-2">Tailscale on your phone<span className="block text-meta text-text-3">From the App Store or Google Play, signed in to the same account</span></span>
                </li>
              </ul>
              {macReady && info && info.urls.length > 0 && (
                <div className="mt-3 rounded-sm border border-line p-3">
                  <QrCodes urls={info.urls} />
                  <div className="mt-2 text-meta text-text-3">Scan with your phone&#39;s camera, then Add to Home Screen</div>
                </div>
              )}
              <div className="mt-4 flex items-center gap-2">
                <PrimaryButton disabled={!macReady} onClick={() => { localStorage.setItem(PHONE_MODE, 'mac'); onClose() }}>Done</PrimaryButton>
                <button onClick={() => setStep('choose')} className="ml-auto h-7 rounded-sm px-2 text-meta text-text-3 hover:text-text">Use a server instead</button>
              </div>
            </>
          )}

          {step === 'have' && (
            <>
              {servers.length > 0 ? (
                <>
                  <div className="mira-label mb-1">Your servers</div>
                  <div className="flex flex-col gap-1">
                    {servers.map((s) => (
                      <button key={s.id} onClick={() => { setPicked(s); setStep('setup') }} className="flex h-9 items-center gap-2.5 rounded-sm border border-line px-3 text-left hover:bg-surface-1">
                        <Cloud size={14} className="shrink-0 text-text-3" /><span className="flex-1 truncate text-text">{s.name}</span>
                        {phoneReady(s) ? <span className="text-meta text-ok">Ready</span> : <span className="text-meta text-text-3">To set up</span>}
                      </button>
                    ))}
                  </div>
                </>
              ) : <p>Type the address and password your provider gave you: Mira connects to it, then sets it up.</p>}
              <div className="mt-4 flex items-center gap-2">
                <PrimaryButton onClick={onAddServer}>{servers.length ? 'Connect another server' : 'Connect my server'}</PrimaryButton>
                <SecondaryButton onClick={() => setStep('choose')}>Back</SecondaryButton>
              </div>
            </>
          )}

          {step === 'buy' && (
            <>
              <p>Mira suggests Hetzner: cheap, in Europe, and a server is ready in a minute.</p>
              <ol className="mt-3 list-decimal space-y-2 pl-5">
                <li>Open <a href="https://console.hetzner.com/" target="_blank" rel="noreferrer" className="text-text underline">Hetzner Cloud</a> and create an account (an ID check may be asked).</li>
                <li>Create a project, then <b>Add Server</b>: a location near you, image <b>Ubuntu 24.04</b>, type <b>CX22</b> (2 processors, 4 GB, about 4 € a month).</li>
                <li>Leave SSH keys empty: Hetzner then emails you the <b>root password</b>. Click <b>Create &amp; Buy now</b>.</li>
                <li>Copy the server&#39;s <b>IPv4</b> address, like <span className="font-mono text-meta text-text">203.0.113.7</span>.</li>
              </ol>
              <p className="mt-3 text-meta text-text-3">Another provider works the same way (DigitalOcean, OVHcloud, Scaleway): a Linux server, Ubuntu, 2 GB of memory or more.</p>
              <div className="mt-4 flex gap-2">
                <PrimaryButton onClick={onAddServer}>I have the address</PrimaryButton>
                <SecondaryButton onClick={() => setStep('choose')}>Back</SecondaryButton>
              </div>
            </>
          )}

          {step === 'setup' && picked && (
            <>
              {!side && <p>{done ? <><b className="text-text">{picked.name}</b> is ready. Switch to your phone sends your agents there.</> : <>Mira sets up <b className="text-text">{picked.name}</b> in a terminal tab. You will be asked twice to sign in: to Tailscale (the private, encrypted link between your phone and the server) and to Claude Code.</>}</p>}
              {side && !done && <p className="text-meta">Follow the tab: sign in to Tailscale, then to Claude Code, when it asks.</p>}
              <ul className="mt-3">
                {item(checks?.reach, 'Mira reaches the server', checks && !checks.reach ? 'It does not answer: is it on?' : undefined)}
                {item(checks?.serve, 'Mira installed on the server')}
                {item(checks?.tools, 'git and tmux')}
                {item(checks?.claude, 'Claude Code installed')}
                {item(checks?.tailscale, 'Tailscale signed in', 'The same Tailscale account as your phone')}
                {item(checks?.signedIn, 'Claude Code signed in', 'With your Claude account, in the tab')}
                {item(undefined, 'Tailscale on your phone', 'From the App Store or Google Play, signed in to the same account', true)}
              </ul>
              {error && <div className="mt-2 text-meta text-bad">{error}</div>}
              <div className="mt-4 flex items-center gap-2 whitespace-nowrap">
                {done ? <PrimaryButton onClick={onClose}>Done</PrimaryButton>
                  : running ? (
                    <>
                      <span className="flex items-center gap-1.5 text-meta text-text-3"><Loader2 size={12} className="animate-spin" />Setting up</span>
                      <SecondaryButton onClick={() => void setUp()} className="ml-auto">Start again</SecondaryButton>
                    </>
                  ) : <PrimaryButton onClick={() => void setUp()}>{checks && (checks.serve || checks.claude) ? 'Finish the setup' : 'Set it up'}</PrimaryButton>}
                {!start && !done && !running && <button onClick={() => { setStep('have'); setChecks(null) }} className="ml-auto h-7 rounded-sm px-2 text-meta text-text-3 hover:text-text">Another server</button>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
