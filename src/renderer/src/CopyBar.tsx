/* The bar over an agent that works in its own copy of the project (a git worktree, src/main/copies.ts) : its branch, what it
   would bring to the main branch, the last word from Mira (copy updated, conflict), and Merge or Delete. */
import { every } from './every'
import { useEffect, useState } from 'react'
import { GitBranch } from 'lucide-react'

type State = Awaited<ReturnType<typeof window.mira.copies.status>>

export function CopyBar({ cwd, onGone }: { cwd: string; onGone: () => void }) {
  const [s, setS] = useState<State>(null)
  const [word, setWord] = useState<{ text: string; bad: boolean; ask?: boolean } | null>(null)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = () => void window.mira.copies.status(cwd).then(setS)
  useEffect(() => {
    load()
    void window.mira.copies.follow(cwd)
    const stop = every(load, 5000)
    const off = window.mira.copies.onEvent((e) => { if (e.cwd === cwd) { setWord({ text: e.text, bad: e.kind === 'conflict', ask: e.kind === 'ready' }); load() } })
    return () => { stop(); off() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd])
  if (!s) return null
  const merge = async () => {
    setBusy(true)
    const r = await window.mira.copies.merge(cwd)
    setBusy(false); setWord({ text: r.message, bad: !r.ok }); load()
  }
  const discard = async () => {
    setBusy(true)
    const r = await window.mira.copies.discard(cwd)
    setBusy(false); setAsking(false)
    if (r.ok) onGone(); else setWord({ text: r.message, bad: true })
  }
  const state = s.dirty ? 'changes not committed' : s.ahead ? `${s.ahead} commit${s.ahead > 1 ? 's' : ''} to merge` : 'nothing to merge yet'
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-line px-3 text-meta text-text-3">
      <GitBranch size={13} className="shrink-0" />
      <span className="shrink-0 text-text-2" title={s.cwd}>Own copy · {s.branch}</span>
      <span className="shrink-0">from {s.base} · {state}{s.behind ? ` · ${s.behind} behind` : ''}</span>
      {word && <span className={`min-w-0 truncate ${word.bad ? 'text-warn' : word.ask ? 'text-text' : ''}`} title={word.text}>{word.text}</span>}
      <span className="flex-1" />
      {asking ? (
        <>
          <span className="shrink-0 text-text-2">Delete this copy and its branch? Work not merged is lost.</span>
          <button className="h-6 shrink-0 rounded-sm px-2 text-meta text-text-2 hover:text-text" onClick={() => setAsking(false)}>Cancel</button>
          <button className="h-6 shrink-0 rounded-sm bg-bad px-2 text-meta text-accent-text disabled:opacity-50" disabled={busy} onClick={discard}>Delete</button>
        </>
      ) : (
        <>
          <button className="h-6 shrink-0 rounded-sm px-2 text-meta text-text-2 hover:text-text" onClick={() => setAsking(true)}>Delete</button>
          <button className="h-6 shrink-0 rounded-sm bg-accent px-2 text-meta text-accent-text disabled:opacity-50" disabled={busy || !s.ahead || s.dirty}
            title={s.dirty ? 'Ask the agent to commit its changes first' : `Merge ${s.branch} into ${s.base}`} onClick={merge}>Merge into {s.base}</button>
        </>
      )}
    </div>
  )
}
