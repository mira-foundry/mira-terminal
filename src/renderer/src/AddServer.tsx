/* Add a server : one field, the address the provider gave (or its whole ssh command). Mira tries it at once. A key
   that already opens it : it is added. If the server asks a password, it is typed here, once : Mira uses it to add this
   computer's SSH key to the server, and keeps nothing. What cannot work is said as it is (no such address, a closed
   port, a wrong password, keys only). Added for the phone, it is then set up at once (App.tsx, setUpServer). */
import { useEffect, useState } from 'react'
import { Cloud, X } from 'lucide-react'
import { PrimaryButton, SecondaryButton } from './ui'

type Added = NonNullable<Awaited<ReturnType<typeof window.mira.servers.add>>['server']>
const field = 'h-9 w-full rounded-sm border border-line-strong bg-transparent px-3 text-body text-text outline-none placeholder:text-text-3 focus:border-text-3'

export function AddServer({ remote, onClose, onAdded }: { remote?: boolean; onClose: () => void; onAdded: (s: Added) => void }) {
  const [help, setHelp] = useState(false)
  const [address, setAddress] = useState('')
  const [password, setPassword] = useState('')
  // who the password is for, once the server asked for one
  const [who, setWho] = useState('')
  const [error, setError] = useState('')
  const [pubkey, setPubkey] = useState('')
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }; window.addEventListener('keydown', esc, true); return () => window.removeEventListener('keydown', esc, true) }, [onClose])

  const ready = !!address.trim() && (!who || !!password) && !busy
  const connect = async () => {
    if (!ready) return
    setError(''); setPubkey(''); setBusy(true)
    const r = await window.mira.servers.add(address, who ? password : undefined, remote)
    setBusy(false); setPassword('')
    if (r.server) { onAdded(r.server); return }
    setWho(r.need === 'password' ? r.who ?? '' : '')
    setError(r.error ?? ''); setPubkey(r.pubkey ?? '')
  }
  // another address is another server : what was asked or said about the first one goes
  const write = (v: string) => { setAddress(v); setWho(''); setPassword(''); setError(''); setPubkey('') }
  const copy = () => { void navigator.clipboard.writeText(pubkey).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" onMouseDown={onClose}>
      <div className="w-[520px] max-w-[94vw] rounded-md border border-line-strong bg-bg shadow-[var(--mira-shadow-float)]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex h-11 items-center gap-2 border-b border-line px-4">
          <Cloud size={15} className="text-text-2" /><span className="text-title font-semibold text-text">{remote ? 'Add a remote machine' : 'Add a server'}</span>
          <button onClick={onClose} className="ml-auto grid h-7 w-7 place-items-center rounded-xs text-text-3 hover:bg-surface-3 hover:text-text" aria-label="Close"><X size={14} /></button>
        </div>
        <div className="p-4 text-body text-text-2">
          {help ? (
            <>
              <ol className="list-decimal space-y-2 pl-5">
                <li>Rent a small Linux server, a few euros a month: <b>Hetzner</b>, <b>DigitalOcean</b>, <b>OVHcloud</b> or <b>Scaleway</b>. 2 GB of memory is enough.</li>
                <li>Choose <b>Ubuntu 24.04</b>. A password or an SSH key both work.</li>
                <li>Your provider then shows the server&#39;s address, like <span className="font-mono text-meta text-text">203.0.113.7</span>, and its password if you chose one.</li>
              </ol>
              <div className="mt-4 flex gap-2"><PrimaryButton onClick={() => setHelp(false)}>I have it</PrimaryButton></div>
            </>
          ) : (
            <>
              <p>The address your provider gave you for the server. For a RunPod pod, paste the SSH command of its Connect tab (ssh …@ssh.runpod.io): Mira follows the pod when it starts again.</p>
              {!remote && <p className="mt-2 text-meta text-text-3">Once connected, Mira sets it up by itself in a terminal tab: Node.js, mira-serve and Tailscale, which your phone goes through. Open the Tailscale link it shows to sign the server in, with the same account as on your phone.</p>}
              <input autoFocus value={address} onChange={(e) => write(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void connect()} placeholder="203.0.113.7" spellCheck={false} aria-label="Server address" className={`mt-3 font-mono ${field}`} />
              {who && (
                <>
                  <p className="mt-4"><span className="font-mono text-meta text-text">{who}</span> asks for its password.</p>
                  <input autoFocus type="password" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void connect()} placeholder="Password" aria-label="Server password" className={`mt-3 ${field}`} />
                  <p className="mt-2 text-meta text-text-3">Used once, never kept.</p>
                </>
              )}
              {error && <div className="mt-3 text-meta text-bad">{error}</div>}
              {pubkey && (
                <div className="mt-2 flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate rounded-sm border border-line px-2 py-1.5 font-mono text-meta text-text-2" title={pubkey}>{pubkey}</span>
                  <SecondaryButton onClick={copy}>{copied ? 'Copied' : 'Copy the key'}</SecondaryButton>
                </div>
              )}
              <div className="mt-4 flex items-center gap-2">
                <PrimaryButton disabled={!ready} onClick={() => void connect()}>{busy ? 'Connecting…' : 'Connect'}</PrimaryButton>
                <button onClick={() => setHelp(true)} className="ml-auto h-7 rounded-sm px-2 text-meta text-text-3 hover:text-text">I do not have a server yet</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
