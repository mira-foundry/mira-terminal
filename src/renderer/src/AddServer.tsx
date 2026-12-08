/* Add a server : three steps, no command to type. 1. a server, or how to get one. 2. Mira sets it up over SSH, in a
   terminal tab you can see and answer. 3. it is connected : its agents, a project to send, a phone to pair. */
import { useEffect, useState } from 'react'
import { Check, Cloud, X } from 'lucide-react'
import type { ProjectInfo } from '../../preload'
import { PrimaryButton, SecondaryButton } from './ui'

const AGENTS: [string, string, string][] = [['claude', 'Claude Code', 'claude'], ['codex', 'Codex', 'codex'], ['gemini', 'Gemini CLI', 'gemini'], ['cursor', 'Cursor', 'cursor-agent'], ['copilot', 'Copilot', 'copilot'], ['grok', 'Grok', 'grok'], ['antigravity', 'Antigravity', 'agy']]

export function AddServer({ projects, onClose, onRun }: { projects: ProjectInfo[]; onClose: () => void; onRun: (command: string, title: string) => void }) {
  const [step, setStep] = useState<'have' | 'get' | 'address' | 'installing' | 'plain' | 'done'>('have')
  const [onlySsh, setOnlySsh] = useState(false)
  const [ssh, setSsh] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [server, setServer] = useState<{ id: string; name: string; ssh: string; agents: Record<string, boolean> } | null>(null)
  const [qr, setQr] = useState<{ kind: string; url: string; qr: string }[]>([])
  useEffect(() => { if (server) void window.mira.servers.qr(server.id).then(setQr) }, [server])
  useEffect(() => { const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc) }, [onClose])

  const install = async () => {
    setError(''); setBusy(true)
    const r = await window.mira.servers.install(ssh)
    setBusy(false)
    if (r.error || !r.command) { setError(r.error ?? 'Could not prepare the setup'); return }
    onRun(r.command, `Setting up ${ssh.split('@').pop()}`)
    setStep('installing')
  }
  const connect = async () => {
    setError(''); setBusy(true)
    const r = await window.mira.servers.connect(ssh)
    setBusy(false)
    if (r.error || !r.server) { setError(r.error ?? 'Could not connect'); return }
    setServer(r.server); setStep('done')
  }
  // only SSH : nothing installed, Mira opens terminals and agents on it (in tmux when it has it)
  const plain = async () => {
    setError(''); setBusy(true)
    const r = await window.mira.servers.addSsh(ssh)
    setBusy(false)
    if (r.command) onRun(r.command, `Sign in to ${ssh.split('@').pop()}`)
    if (r.error || !r.server) { setError(r.error ?? 'Could not connect'); setStep('plain'); return }
    setServer(r.server); setStep('done'); setOnlySsh(true)
  }
  const shell = async (run?: string, title = 'Server') => { if (!server) return; const c = await window.mira.servers.shell(server.id, run); if (c) onRun(c, title) }
  const send = async (path: string) => {
    if (!server) return
    const r = await window.mira.servers.sendProject(server.id, path)
    if (r.error || !r.command) { setError(r.error ?? 'Could not send it'); return }
    setError(''); onRun(r.command, `Sending ${path.split('/').pop()}`)
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" onMouseDown={onClose}>
      <div className="w-[520px] max-w-[94vw] rounded-md border border-line-strong bg-bg shadow-[var(--mira-shadow-float)]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex h-11 items-center gap-2 border-b border-line px-4">
          <Cloud size={15} className="text-text-2" /><span className="text-title font-semibold text-text">Add a server</span>
          <span className="ml-3 text-meta text-text-3">{step === 'done' ? 'Ready' : step === 'installing' || step === 'plain' || step === 'address' ? 'Step 2 of 3' : 'Step 1 of 3'}</span>
          <button onClick={onClose} className="ml-auto grid h-7 w-7 place-items-center rounded-xs text-text-3 hover:bg-surface-3 hover:text-text" aria-label="Close"><X size={14} /></button>
        </div>
        <div className="p-4 text-body text-text-2">
          {step === 'have' && (
            <>
              <p>A server is a computer you rent online. Mira runs your agents on it, so they keep working while this computer is closed, and you drive them from your phone.</p>
              <div className="mt-4 flex gap-2">
                <PrimaryButton onClick={() => setStep('address')}>I have a server</PrimaryButton>
                <SecondaryButton onClick={() => setStep('get')}>Help me get one</SecondaryButton>
              </div>
            </>
          )}
          {step === 'get' && (
            <>
              <ol className="list-decimal space-y-2 pl-5">
                <li>Rent a small Linux server, a few euros a month: <b>Hetzner</b>, <b>DigitalOcean</b>, <b>OVHcloud</b> or <b>Scaleway</b>. 2 GB of memory is enough.</li>
                <li>Choose <b>Ubuntu 24.04</b>, and add your <b>SSH key</b> when asked (the provider explains how).</li>
                <li>Note its address, like <span className="font-mono text-meta text-text">root@203.0.113.7</span>.</li>
                <li>For your phone from anywhere: install <b>Tailscale</b> on the server, this computer and your phone (free).</li>
              </ol>
              <div className="mt-4 flex gap-2"><PrimaryButton onClick={() => setStep('address')}>I have it</PrimaryButton><SecondaryButton onClick={() => setStep('have')}>Back</SecondaryButton></div>
            </>
          )}
          {step === 'address' && (
            <>
              <p>The server&#39;s SSH address. Mira connects with your SSH key; if the server asks for a password, you type it in the terminal tab Mira opens.</p>
              <input autoFocus value={ssh} onChange={(e) => setSsh(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ssh.trim() && void install()} placeholder="root@203.0.113.7" spellCheck={false}
                className="mt-3 h-9 w-full rounded-sm border border-line-strong bg-transparent px-3 font-mono text-body text-text outline-none placeholder:text-text-3 focus:border-text-3" />
              {error && <div className="mt-2 text-meta text-bad">{error}</div>}
              <div className="mt-4 flex gap-2"><PrimaryButton disabled={!ssh.trim() || busy} onClick={() => void install()}>Set it up</PrimaryButton><SecondaryButton disabled={!ssh.trim() || busy} onClick={() => void plain()}>Only connect over SSH</SecondaryButton><SecondaryButton onClick={() => setStep('have')}>Back</SecondaryButton></div>
              <p className="mt-3 text-meta text-text-3"><b className="font-medium text-text-2">Set it up</b>: Mira installs Node.js if needed and mira-serve in your home folder, keeps it running after a reboot, and lists the agents it finds. You can then follow its agents from your phone and see how full it is.</p>
              <p className="mt-1.5 text-meta text-text-3"><b className="font-medium text-text-2">Only connect over SSH</b>: nothing is installed. The server shows in the sidebar with its projects; its terminals and agents run in tmux there, so they go on when the connection drops.</p>
            </>
          )}
          {step === 'installing' && (
            <>
              <p>Mira is setting up the server in a new terminal tab. Answer there if it asks (trust the server, a password). It ends with <span className="font-mono text-meta text-text">MIRA-SERVER-READY</span>.</p>
              {error && <div className="mt-2 text-meta text-bad">{error}</div>}
              <div className="mt-4 flex gap-2"><PrimaryButton disabled={busy} onClick={() => void connect()}>{busy ? 'Connecting…' : 'Connect'}</PrimaryButton><SecondaryButton onClick={() => setStep('address')}>Back</SecondaryButton></div>
            </>
          )}
          {step === 'plain' && (
            <>
              <p>{error || 'Sign in to the server in its terminal tab, then Connect.'}</p>
              <div className="mt-4 flex gap-2"><PrimaryButton disabled={busy} onClick={() => void plain()}>{busy ? 'Connecting…' : 'Connect'}</PrimaryButton><SecondaryButton onClick={() => { setError(''); setStep('address') }}>Back</SecondaryButton></div>
            </>
          )}
          {step === 'done' && server && onlySsh && (
            <>
              <div className="flex items-center gap-2 text-text"><Check size={15} className="text-ok" />{server.name} is in the sidebar, under Remote projects.</div>
              <p className="mt-2">Open it there to see its projects, and start a terminal or an agent in one. {Object.values(server.agents).some(Boolean) ? `Agents found: ${AGENTS.filter(([id]) => server.agents[id]).map(([, l]) => l).join(', ')}.` : 'No agent is installed on it yet: open a terminal on it to install one.'}</p>
              <div className="mt-4 flex gap-2"><PrimaryButton onClick={onClose}>Done</PrimaryButton></div>
            </>
          )}
          {step === 'done' && server && !onlySsh && (
            <>
              <div className="flex items-center gap-2 text-text"><Check size={15} className="text-ok" />{server.name} is ready.</div>
              <div className="mt-4 text-meta font-medium text-text">Agents on the server</div>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {AGENTS.map(([id, label, cmd]) => server.agents[id]
                  ? <button key={id} onClick={() => void shell(cmd, `${label} on ${server.name}`)} className="h-7 rounded-sm border border-line-strong px-2.5 text-meta text-text hover:bg-surface-2" title="Open it on the server to sign in once">{label} ✓</button>
                  : <span key={id} className="flex h-7 items-center rounded-sm border border-line px-2.5 text-meta text-text-3">{label}</span>)}
              </div>
              <p className="mt-1.5 text-meta text-text-3">Click an agent to open it on the server and sign in once. To install another, open a terminal on the server.</p>
              <div className="mt-4 text-meta font-medium text-text">Send a project</div>
              <div className="mt-1.5 flex flex-wrap gap-2">{projects.filter((p) => p.git).map((p) => <button key={p.id} onClick={() => void send(p.path)} className="h-7 rounded-sm border border-line-strong px-2.5 text-meta text-text-2 hover:bg-surface-2 hover:text-text">{p.name}</button>)}</div>
              <p className="mt-1.5 text-meta text-text-3">Cloned on the server from its git remote (a private repository needs the server signed in to GitHub).</p>
              {qr.length > 0 && (
                <>
                  <div className="mt-4 text-meta font-medium text-text">Your phone</div>
                  <div className="mt-2 flex gap-3">{qr.map((u) => <div key={u.url} className="flex w-32 flex-col items-center gap-1 text-center"><img src={u.qr} alt={`QR code for ${u.url}`} className="h-28 w-28 rounded-sm bg-white p-1" /><span className="text-meta text-text-2">{u.kind === 'tailscale' ? 'From anywhere' : 'Server network'}</span></div>)}</div>
                </>
              )}
              {error && <div className="mt-2 text-meta text-bad">{error}</div>}
              <div className="mt-4 flex gap-2"><PrimaryButton onClick={onClose}>Done</PrimaryButton><SecondaryButton onClick={() => void shell(undefined, server.name)}>Open a terminal on the server</SecondaryButton></div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
