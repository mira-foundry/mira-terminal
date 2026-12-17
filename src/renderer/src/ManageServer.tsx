/* Manage a server : is it big enough for what you put on it ? Its disk, memory and processors measured now, how many
   agents fit at once, and the projects of this computer, each one put on the server or taken off with a switch. */
import { useEffect, useRef, useState } from 'react'
import { Check, Cloud, LoaderCircle, RefreshCw, Smartphone, X } from 'lucide-react'
import type { ProjectInfo } from '../../preload'
import { PrimaryButton, SecondaryButton } from './ui'
import { QrCodes } from './WhereAgentsRun'

type Details = Awaited<ReturnType<typeof window.mira.servers.details>>
const AGENT_MEM = 450 * 2 ** 20   // what one coding agent takes, until the server has measured its own
const size = (b: number) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(b >= 10 * 2 ** 30 ? 0 : 1)} GB` : b >= 2 ** 20 ? `${Math.round(b / 2 ** 20)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)

function Bar({ label, used, total, note }: { label: string; used: number; total: number; note: string }) {
  const p = total ? Math.min(100, Math.round((used / total) * 100)) : 0
  const tone = p >= 90 ? 'bg-bad' : p >= 75 ? 'bg-warn' : 'bg-ok'
  return (
    <div className="mt-3 first:mt-0">
      <div className="flex text-meta"><span className="text-text">{label}</span><span className="ml-auto tnum text-text-3">{note}</span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3"><div className={`h-full rounded-full ${tone}`} style={{ width: `${p}%` }} /></div>
    </div>
  )
}

// one line of the setup : done, or going on
function Step({ done, busy, children }: { done?: boolean; busy?: boolean; children: React.ReactNode }) {
  return <div className="flex items-center gap-2 text-text-2">{done ? <Check size={14} className="shrink-0 text-ok" /> : busy ? <LoaderCircle size={14} className="shrink-0 animate-spin text-text-3" /> : null}{children}</div>
}

/* phone : opened from the Phone page to connect a phone, it shows that part alone (the room left and the projects are the
   server's own page) */
export function ManageServer({ server, projects, onClose, onRun }: { server: { id: string; name: string; phone?: boolean }; projects: ProjectInfo[]; onClose: () => void; onRun: (command: string, title: string) => void }) {
  const [d, setD] = useState<Details | null>(null)
  const [local, setLocal] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState('')
  // the project whose folder on the server is about to be deleted : asked first, work not pushed from there would be lost
  const [ask, setAsk] = useState('')
  const [failed, setFailed] = useState('')
  const [qr, setQr] = useState<{ kind: string; url: string; qr: string; link: string; secure?: boolean }[] | null>(null)
  const [forget, setForget] = useState(false)
  const terminal = async () => { const c = await window.mira.servers.shell(server.id); if (c) { onRun(c, server.name); onClose() } }
  // where Tailscale stands on the server : read when the page opens and all along its setup, so each step shows here
  const [ts, setTs] = useState<{ state: 'missing' | 'off' | 'login' | 'on' | 'unknown'; url?: string } | null>(null)
  const readTs = () => void window.mira.servers.tailscale(server.id).then(setTs).catch(() => {})
  const load = () => { readTs(); setD(null); setQr(null); void window.mira.servers.details(server.id).then(setD); void window.mira.servers.connect(server.id).then(() => window.mira.servers.qr(server.id)).then(setQr).catch(() => setQr([])) }
  useEffect(() => { load(); void window.mira.servers.localSizes().then(setLocal) }, [server.id])
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }; window.addEventListener('keydown', esc, true); return () => window.removeEventListener('keydown', esc, true) }, [onClose])

  /* a server Mira only reaches over SSH : mira-serve is set up in a terminal tab, and Mira looks every few seconds
     whether it ended, so nothing is left to click */
  const [setup, setSetup] = useState<'' | 'running' | 'late'>('')
  const [setupError, setSetupError] = useState('')
  const setUp = async () => {
    setSetupError('')
    const r = await window.mira.servers.install(server.id)
    if (r.error || !r.command) { setSetupError(r.error ?? 'Could not prepare the setup'); return }
    onRun(r.command, `Setting up ${server.name}`); setSetup('running')
  }
  const plain = useRef(false); plain.current = !!d?.plain
  // followed every few seconds until the phone's link exists : the server answers first (mira-serve), Tailscale comes after
  useEffect(() => {
    if (setup !== 'running') return
    const since = Date.now()
    let stuck = 0
    const t = setInterval(() => void (async () => {
      const r = await window.mira.servers.connect(server.id)
      const links = r.server ? await window.mira.servers.qr(server.id).catch(() => []) : []
      if (links.length) { setSetup(''); load(); return }
      if (r.server && plain.current) load()
      const now = await window.mira.servers.tailscale(server.id).catch(() => null)
      if (now) setTs(now)
      // Tailscale is on and the server still does not answer as set up : the setup's tab was closed or stopped before its end
      stuck = now?.state === 'on' && !r.server ? stuck + 1 : 0
      if (stuck >= 5 || Date.now() - since > 15 * 60000) setSetup('late')
    })(), 4000)
    return () => clearInterval(t)
  }, [setup, server.id])

  const m = d?.machine
  const onServer = new Map((d?.projects ?? []).map((p) => [p.name, p]))
  const perAgent = m && m.sessions ? Math.max(150 * 2 ** 20, m.agentsMem / m.sessions) : AGENT_MEM
  const fit = m ? Math.max(0, Math.floor(m.memAvailable / perAgent)) + m.sessions : 0
  const diskUsed = m ? m.diskTotal - m.diskFree : 0
  const diskPct = m && m.diskTotal ? diskUsed / m.diskTotal : 0
  // the verdict : enough room, tight, or not enough (the disk, and how many agents fit at once)
  const verdict = !m ? null : diskPct >= 0.9 || fit < 1 ? { tone: 'text-bad', text: diskPct >= 0.9 ? 'Not enough room: the disk is almost full. Take a project off, or choose a bigger server.' : 'Not enough memory to run an agent. Choose a server with more memory.' }
    : diskPct >= 0.75 || fit < 3 ? { tone: 'text-warn', text: `Tight: room for about ${fit} agent${fit === 1 ? '' : 's'} at once${diskPct >= 0.75 ? ', and the disk is filling up' : ''}.` }
    : { tone: 'text-ok', text: `Enough room: about ${fit} agents at once, ${size(m.diskFree)} of disk free.` }

  const toggle = async (p: ProjectInfo) => {
    const there = onServer.get(p.name)
    setBusy(p.id)
    setAsk(''); setFailed('')
    if (there) { const ok = await window.mira.servers.removeProject(server.id, there.path).catch(() => false); if (!ok) setFailed(p.id); load() }
    else { const r = await window.mira.servers.sendProject(server.id, p.path); if (r.command) onRun(r.command, `Sending ${p.name}`) }
    setBusy('')
  }
  const gitProjects = projects.filter((p) => p.git)

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" onMouseDown={onClose}>
      <div className="flex max-h-[86vh] w-[560px] max-w-[94vw] flex-col rounded-md border border-line-strong bg-bg shadow-[var(--mira-shadow-float)]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-4">
          <Cloud size={15} className="text-text-2" /><span className="text-title font-semibold text-text">{server.name}</span>
          <button onClick={load} className="ml-auto grid h-7 w-7 place-items-center rounded-xs text-text-3 hover:bg-surface-3 hover:text-text" title="Measure again"><RefreshCw size={13} className={!d ? 'animate-spin' : ''} /></button>
          <button onClick={onClose} className="grid h-7 w-7 place-items-center rounded-xs text-text-3 hover:bg-surface-3 hover:text-text" aria-label="Close"><X size={14} /></button>
        </div>
        <div className="min-h-0 overflow-y-auto p-4 text-body">
          {!d && <div className="py-6 text-center text-text-3">Measuring the server…</div>}
          {d?.error && <div className="text-bad">{d.error}</div>}
          {d?.plain && (
            <>
              <p className="text-text-2">Mira opens terminals and agents on this server over SSH. Nothing is installed on it.</p>
              <div className="mt-4 text-meta font-medium text-text">Follow it from your phone</div>
              <p className="mt-1 text-meta text-text-3">Installs mira-serve and Tailscale on the server. When its tab shows a link, open it to sign the server in.</p>
              {setup === 'running'
                ? <p className="mt-3 text-text-2">Setting it up in a terminal tab. Answer there if it asks; this window follows by itself when it ends.</p>
                : <div className="mt-3"><SecondaryButton onClick={() => void setUp()}>{setup === 'late' ? 'Set it up again' : 'Set it up'}</SecondaryButton></div>}
              {setup === 'late' && <div className="mt-2 text-meta text-bad">The setup did not end. Look at its terminal tab for what went wrong.</div>}
              {setupError && <div className="mt-2 text-meta text-bad">{setupError}</div>}
            </>
          )}
          {!d?.plain && d && !d.error && (
            <div className={`rounded-md border border-line p-3 ${server.phone ? '' : 'mb-4'}`}>
              <div className="flex items-center gap-2 text-text"><Smartphone size={14} className="text-text-2" />Use it from your phone</div>
              <div className="mt-0.5 text-meta text-text-3">Follow the agents of this server, with this computer closed</div>
              {!qr ? <div className="mt-2 text-meta text-text-3">Looking for its link…</div>
                : qr.length ? <div className="mt-3"><QrCodes urls={qr} server /></div>
                : ts?.state === 'login' && ts.url ? (
                  <div className="mt-3">
                    <Step done>Tailscale is installed on the server</Step>
                    <PrimaryButton className="mt-3 h-9 w-full" onClick={() => { window.open(ts.url); if (setup !== 'running') setSetup('running') }}>Sign the server in to Tailscale</PrimaryButton>
                    <div className="mt-2 text-meta text-text-3">Opens Tailscale in your browser. Use the same account as on your phone; the link shows here right after.</div>
                  </div>
                ) : setup === 'running' ? (
                  <div className="mt-3">
                    <Step busy>{ts?.state === 'off' || ts?.state === 'on' ? 'Tailscale is installed, starting it…' : 'Installing Tailscale on the server…'}</Step>
                    <div className="mt-2 text-meta text-text-3">It runs in a terminal tab behind this window. Nothing to do yet: the next step shows here.</div>
                  </div>
                ) : (
                  <div className="mt-3">
                    <PrimaryButton className="h-9 w-full" onClick={() => void setUp()}>{setup === 'late' ? 'Try again' : ts?.state === 'off' ? 'Sign this server in to Tailscale' : 'Install Tailscale on this server'}</PrimaryButton>
                    <div className="mt-2 text-meta text-text-3">Your phone reaches a server through Tailscale only. You also need its app on your phone, on the same account.</div>
                  </div>
                )}
              {setup === 'late' && <div className="mt-2 text-meta text-bad">The setup stopped before its end. Try again: it picks up where it was.</div>}
              {setupError && <div className="mt-2 text-meta text-bad">{setupError}</div>}
            </div>
          )}
          {m && !server.phone && (
            <>
              <div className="mb-2 flex items-baseline gap-2"><span className="text-meta font-medium text-text">Room left</span><span className="text-meta text-text-3">How many agents it can run</span></div>
              <div className="rounded-md border border-line p-3">
                <Bar label="Disk" used={diskUsed} total={m.diskTotal} note={`${size(diskUsed)} of ${size(m.diskTotal)}`} />
                <Bar label="Memory" used={m.memTotal - m.memAvailable} total={m.memTotal} note={`${size(m.memTotal - m.memAvailable)} of ${size(m.memTotal)}${m.sessions ? ` · agents ${size(m.agentsMem)}` : ''}`} />
                <Bar label="Processors" used={m.load} total={m.cpus} note={`${m.load.toFixed(1)} busy of ${m.cpus}`} />
              </div>
              {verdict && <div className={`mt-3 ${verdict.tone}`}>{verdict.text}</div>}
              {m.sessions > 0 && <div className="mt-1 text-meta text-text-3">{m.sessions} session{m.sessions === 1 ? '' : 's'} running, about {size(perAgent)} each.</div>}
            </>
          )}

          {!d?.plain && !server.phone && (
            <>
          <div className="mt-5 flex items-center"><span className="text-meta font-medium text-text">Projects on this server</span><span className="ml-auto text-meta text-text-3">Turn one on to work on it there</span></div>
          <div className="mt-2 overflow-hidden rounded-md border border-line">
            {gitProjects.map((p) => {
              const there = onServer.get(p.name)
              return (
                <div key={p.id} className="flex h-11 items-center gap-3 border-t border-line px-3 first:border-t-0">
                  <span className="min-w-0 flex-1 truncate text-text">{p.name}</span>
                  {ask === p.id ? (
                    <span className="flex shrink-0 items-center gap-1 text-meta text-text-2">
                      Delete its folder on the server?
                      <button onClick={() => void toggle(p)} className="h-6 rounded-xs bg-bad px-2 text-accent-text">Delete</button>
                      <button autoFocus onClick={() => setAsk('')} className="h-6 rounded-xs px-2 hover:text-text">Cancel</button>
                    </span>
                  ) : <span className={`text-meta tnum ${failed === p.id ? 'text-bad' : 'text-text-3'}`}>{failed === p.id ? 'Could not be removed' : there ? `${size(there.bytes)} there` : local[p.path] ? size(local[p.path]) : ''}</span>}
                  <button disabled={!d || !!d.error || busy === p.id} onClick={() => (there && ask !== p.id ? setAsk(p.id) : void toggle(p))} role="switch" aria-checked={!!there} title={there ? 'Take it off the server (its folder there is deleted)' : 'Put it on the server (cloned from its git remote)'}
                    className={`relative h-[18px] w-8 shrink-0 rounded-full transition-colors disabled:opacity-40 ${there ? 'bg-accent' : 'bg-surface-3'}`}>
                    <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all ${there ? 'left-[16px] bg-accent-text' : 'left-0.5 bg-text-3'}`} />
                  </button>
                </div>
              )
            })}
            {!gitProjects.length && <div className="p-3 text-text-3">No project with git here yet.</div>}
          </div>
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line p-3">
          {forget
            ? <><span className="mr-auto text-meta text-text-2">Forget this server here? It keeps running.</span><SecondaryButton onClick={() => setForget(false)}>Cancel</SecondaryButton><button onClick={() => void window.mira.servers.remove(server.id).then(onClose)} className="h-7 rounded-sm border border-bad-line px-3 text-body text-bad hover:bg-bad-soft">Forget</button></>
            : !server.phone && <><button onClick={() => setForget(true)} className="mr-auto h-7 rounded-sm px-2 text-body text-text-3 hover:text-bad">Remove</button><SecondaryButton onClick={() => void terminal()}>Open a terminal</SecondaryButton></>}
          {server.phone && qr && !qr.length ? <SecondaryButton onClick={onClose}>Not now</SecondaryButton> : <PrimaryButton onClick={onClose}>Done</PrimaryButton>}
        </div>
      </div>
    </div>
  )
}
