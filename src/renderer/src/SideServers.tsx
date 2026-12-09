/* Remote projects : the machines you work on over SSH (a VPS, a virtual machine), like folders above the local projects : each one with its state (a dot), its git projects once opened,
   and the tabs open on it. A terminal or an agent on a server runs there in tmux (when the server has it), so it goes on
   when the connection drops or this computer sleeps ; opening it again joins it. Checking each server once a minute keeps
   its SSH connection open. */
import { useEffect, useRef, useState } from 'react'
import { Bot, Cloud, FolderGit2, Plus, Power, Settings2, SquareTerminal, TerminalSquare, X } from 'lucide-react'
import { AgentIcon } from './agents'
import { modelMark } from './modelMarks'
import { useServers, stateLabel, type Srv } from './WhereAgentsRun'

export type ServerTab = { key: number; title: string; remote: { server: string; path?: string; agent?: string; job?: boolean } }

const AGENT_LABEL: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', cursor: 'Cursor', copilot: 'Copilot', grok: 'Grok', antigravity: 'Antigravity' }
/* what runs in a tab on a server, said as the user knows it : an agent by its name and logo, a local model by its own
   name (qwen3:8b reads Qwen3 8b), one of the user's commands by the name they gave it, else a terminal */
export const remoteLabel = (agent?: string) => {
  if (!agent) return 'Terminal'
  if (agent === 'ollama-start') return 'Ollama'
  if (agent.startsWith('cmd:')) return agent.slice(4)
  if (!agent.startsWith('model:')) return AGENT_LABEL[agent] ?? agent
  const [name, tag] = (agent.slice(6).split('/').pop() ?? '').split(':')
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}${tag && tag !== 'latest' ? ` ${tag}` : ''}`
}
export function RemoteIcon({ agent, size = 14 }: { agent?: string; size?: number }) {
  if (!agent) return <SquareTerminal size={size} className="shrink-0 text-text-3" />
  if (agent.startsWith('model:')) {
    // its family's own mark when Mira knows it (Qwen, Llama, Mistral…), in the text's colour
    const mark = modelMark(agent.slice(6))
    return mark ? <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" fillRule="evenodd" className="shrink-0 text-text" aria-hidden>{mark.map((d) => <path key={d.slice(0, 16)} d={d} />)}</svg> : <Bot size={size} className="shrink-0 text-text-2" />
  }
  if (agent.startsWith('cmd:') || agent === 'ollama-start') return <TerminalSquare size={size} className="shrink-0 text-text-2" />
  return <AgentIcon id={agent} size={size} />
}
const dot = (v?: string) => (v === 'running' ? 'bg-ok' : v === 'stopped' ? 'bg-warn' : v === 'unreachable' ? 'bg-bad' : 'bg-off')
const base = (p: string) => p.split('/').filter(Boolean).pop() ?? p
const OPEN = 'mira.servers.open', FOLDED = 'mira.servers.folded'

export function SideServers({ tabs, active, onOpen, onTab, onClose, onAdd, onManage }: {
  tabs: ServerTab[]; active: number
  // a terminal (agent undefined) or an agent on the server, in one of its projects or its home folder
  onOpen: (s: Srv, path?: string, agent?: string) => void
  onTab: (key: number) => void; onClose: (key: number) => void
  onAdd: () => void; onManage: (s: { id: string; name: string }) => void
}) {
  const { servers: all, state, reload } = useServers(false)
  /* only the machines the user put in Remote projects : a server added for the phone stays out, even with a terminal open
     on it (that terminal shows in the tabs only) */
  const servers = all.filter((s) => s.remote)
  // which servers are open, kept between launches
  const [open, setOpen] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(OPEN) ?? '[]')) } catch { return new Set() } })
  useEffect(() => { try { localStorage.setItem(OPEN, JSON.stringify([...open])) } catch { /* private mode */ } }, [open])
  const [fold, setFold] = useState(false)
  /* the folders of a server that are folded (server id, then the folder's path), kept between launches : a folder shows
     the tabs open in it under its name, and its arrow hides them. The folder of the tab in front is always unfolded */
  const [folded, setFolded] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(FOLDED) ?? '[]')) } catch { return new Set() } })
  useEffect(() => { try { localStorage.setItem(FOLDED, JSON.stringify([...folded])) } catch { /* private mode */ } }, [folded])
  const foldKey = (id: string, path: string) => `${id}\n${path}`
  const flip = (k: string) => setFolded((f) => { const n = new Set(f); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const front = tabs.find((t) => t.key === active)?.remote
  const frontKey = front?.path ? foldKey(front.server, front.path) : ''
  useEffect(() => { if (frontKey) setFolded((f) => { if (!f.has(frontKey)) return f; const n = new Set(f); n.delete(frontKey); return n }) }, [frontKey, active])
  // each open server's projects, read once it is opened (and again with the menu's Refresh)
  const [projects, setProjects] = useState<Record<string, string[] | null | undefined>>({})
  const read = (id: string) => { setProjects((p) => ({ ...p, [id]: undefined })); void window.mira.servers.projects(id).then((l) => setProjects((p) => ({ ...p, [id]: l }))); void window.mira.servers.refresh(id).then((ok) => ok && reload()) }
  useEffect(() => { for (const s of servers) if (open.has(s.id) && !(s.id in projects)) read(s.id) }, [servers, open])
  // the + menu of a server or of one of its projects
  const [menu, setMenu] = useState<{ s: Srv; path?: string; top: number; left: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  // a new project on the server : its name, written in the menu ; the folder is made there and a terminal opens in it
  const [naming, setNaming] = useState<{ name: string; error?: string; busy?: boolean } | null>(null)
  useEffect(() => { if (!menu) { setNaming(null); setCommand(null); setStop(null); setStart(null); setRenaming(null) } }, [menu])
  // the server's own name, written in its menu : what the sidebar shows ; its address stays on hover
  const [renaming, setRenaming] = useState<{ name: string; error?: boolean } | null>(null)
  const rename = async (s: Srv) => {
    if (!renaming?.name.trim()) return
    if (!(await window.mira.servers.rename(s.id, renaming.name))) { setRenaming({ ...renaming, error: true }); return }
    setMenu(null); reload()
  }
  /* a pod rented by the hour, stopped from here once the work is done : asked first, since what runs on it ends and
     only /workspace is kept */
  const [stop, setStop] = useState<{ busy?: boolean; error?: string } | null>(null)
  /* a stopped pod started again from here, by its provider's API : the API key is asked the first time and kept. The
     pod then shows as starting until it answers ; Mira looks every few seconds, for a few minutes */
  const [start, setStart] = useState<{ busy?: string; error?: string; key?: string; cmd?: string } | null>(null)
  const [booting, setBooting] = useState<Set<string>>(new Set())
  const startPod = async (s: Srv, key?: string) => {
    setStart({ busy: 'Asking RunPod to start the pod…' })
    if (key !== undefined && !(await window.mira.servers.podKey(key))) { setStart({ key, error: 'This does not look like a RunPod API key' }); return }
    const r = await window.mira.servers.startPod(s.id)
    if (r.need === 'key') { setStart({ key: '', error: r.error }); return }
    if (!r.ok) { setStart({ error: r.error ?? 'The pod did not start' }); return }
    setMenu(null); setBooting((b) => new Set(b).add(s.id))
    let n = 0
    const t = setInterval(async () => {
      const up = (await window.mira.servers.status(s.id)) === 'running'
      if (up || ++n >= 36) { clearInterval(t); setBooting((b) => { const x = new Set(b); x.delete(s.id); return x }); reload(); if (up) read(s.id) }
    }, 10000)
  }
  /* a pod that cannot start again (its GPU taken, or deleted) is made anew at RunPod : the new one's SSH command, pasted
     here, puts it in the place of the old one, with its name and commands */
  const replacePod = async (s: Srv, cmd: string) => {
    setStart({ busy: 'Connecting to the new pod…' })
    const r = await window.mira.servers.add(cmd, undefined, true, s.id)
    if (!r.server) { setStart({ error: r.error ?? 'Mira could not connect to this pod', cmd }); return }
    setMenu(null); reload(); read(r.server.id)
  }
  const stopPod = async (s: Srv) => {
    setStop({ busy: true })
    const r = await window.mira.servers.stopPod(s.id)
    if (!r.ok) { setStop({ error: r.error ?? 'The pod did not stop' }); return }
    setMenu(null); setProjects((p) => ({ ...p, [s.id]: null })); reload()
  }
  // one of the user's own commands for this server, being written : its name in the menu and what it runs there
  const [command, setCommand] = useState<{ name: string; run: string; error?: string } | null>(null)
  // the menu shows the server as it is now (a command added or removed), not as it was when it opened
  const menuServer = menu ? servers.find((x) => x.id === menu.s.id) ?? menu.s : null
  const saveCommands = async (s: Srv, list: { name: string; run: string }[]) => {
    if (!(await window.mira.servers.setCommands(s.id, list))) { setCommand((c) => c && { ...c, error: 'A short name (letters, numbers), not already used, and a command' }); return }
    setCommand(null); reload()
  }
  const create = async () => {
    if (!menu || !naming?.name.trim() || naming.busy) return
    const s = menu.s, name = naming.name.trim()
    setNaming({ name, busy: true })
    const r = await window.mira.servers.newProject(s.id, name)
    if (!r.path) { setNaming({ name, error: r.error ?? 'Could not make it' }); return }
    setMenu(null); setOpen((o) => new Set(o).add(s.id)); read(s.id); onOpen(s, r.path)
  }
  useEffect(() => {
    if (!menu) return
    const out = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setMenu(null) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null) }
    window.addEventListener('mousedown', out); window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('mousedown', out); window.removeEventListener('keydown', esc) }
  }, [menu])
  // a server added or forgotten elsewhere (Add a server, Manage) shows here at once ; the one just added, open
  useEffect(() => { const f = (e: Event) => { reload(); const id = (e as CustomEvent<string>).detail; if (typeof id === 'string') setOpen((o) => new Set(o).add(id)) }; window.addEventListener('mira-servers-changed', f); return () => window.removeEventListener('mira-servers-changed', f) }, [])
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n })
  /* Ollama put back on a server, in a tab : Mira reads the server again every few seconds while it works, so its models
     show in the menu as soon as it answers */
  const startOllama = (s: Srv) => {
    onOpen(s, undefined, 'ollama-start'); setOpen((o) => new Set(o).add(s.id))
    let n = 0
    const t = setInterval(() => void window.mira.servers.refresh(s.id).then(async () => { reload(); if (++n >= 60 || !(await window.mira.servers.list()).find((x) => x.id === s.id)?.ollama) clearInterval(t) }), 5000)
  }
  const showMenu = (e: React.MouseEvent, s: Srv, path?: string) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMenu({ s, path, top: r.bottom + 4, left: r.left }) }
  const plus = 'hidden h-4 w-4 shrink-0 place-items-center rounded-xs text-text-3 hover:bg-surface-3 hover:text-text'

  // one tab open on a server : under the server, or under its project with the project's name left out
  const tabRow = (t: ServerTab, label: string) => (
    <div key={t.key} className="group/t relative">
      <div onClick={() => onTab(t.key)} className={`flex h-7 cursor-default items-center gap-2 rounded-sm pr-7 pl-2 text-body ${t.key === active ? 'bg-surface-1 text-text' : 'text-text-2 hover:bg-surface-1'}`}>
        <RemoteIcon agent={t.remote.job ? undefined : t.remote.agent} /><span className="min-w-0 truncate">{label}</span>
      </div>
      <button onClick={() => onClose(t.key)} title="Close (it goes on running on the server, in tmux)"
        className="absolute top-1/2 right-1.5 grid h-4 w-4 -translate-y-1/2 place-items-center rounded-xs text-text-3 opacity-0 hover:bg-surface-3 hover:text-text group-hover/t:opacity-100"><X size={12} /></button>
    </div>
  )
  return (
    <>
      <div className="group mt-4 flex h-8 items-center gap-1 pr-2 pl-[17px]">
        <button onClick={() => setFold((f) => !f)} className="flex items-center gap-2 text-body text-text">
          Remote projects
          <svg width="8" height="8" viewBox="0 0 8 8" className={`text-text-2 transition-transform ${fold ? '-rotate-90' : ''}`} aria-hidden><path d="M1 2.2h6L4 6.2z" fill="currentColor" /></svg>
        </button>
        <button onClick={onAdd} title="Add a remote machine" className="nodrag ml-auto inline-grid h-6 w-6 place-items-center rounded-sm text-text-2 hover:bg-surface-2 hover:text-text"><Plus size={14} /></button>
      </div>
      {!fold && (
        <div className="flex max-h-[40%] shrink-0 flex-col gap-0.5 overflow-y-auto px-2">
          {!servers.length && <button onClick={onAdd} className="flex h-8 items-center gap-2 rounded-sm px-2 text-left text-body text-text-3 hover:bg-surface-1 hover:text-text-2"><Cloud size={15} />Add a remote machine (VPS)</button>}
          {servers.map((s) => {
            const on = open.has(s.id)
            const own = tabs.filter((t) => t.remote.server === s.id)
            const list = projects[s.id]
            // its folders : its git projects, and any other folder a tab is open in (one just made, one without git)
            const folders = [...new Set([...(list ?? []), ...own.map((t) => t.remote.path).filter((p): p is string => !!p)])].sort((a, b) => base(a).localeCompare(base(b)))
            return (
              <div key={s.id} className="group/s mb-0.5">
                <div onClick={() => toggle(s.id)} title={`${s.ssh}${s.sshPort ? `, port ${s.sshPort}` : ''} · ${stateLabel(state[s.id])}`}
                  className="flex h-8 cursor-default items-center gap-2 rounded-sm pr-2 pl-2 text-body hover:bg-surface-1">
                  <span className="relative shrink-0 text-text-2"><Cloud size={15} /><i className={`absolute -right-0.5 -bottom-0.5 h-1.5 w-1.5 rounded-full ring-2 ring-chrome ${dot(state[s.id])}`} /></span>
                  <span className="min-w-0 truncate text-text">{s.name}</span>
                  <svg width="8" height="8" viewBox="0 0 8 8" className={`shrink-0 text-text-3 transition-transform ${on ? '' : '-rotate-90'}`} aria-hidden><path d="M1 2.2h6L4 6.2z" fill="currentColor" /></svg>
                  <span className="flex-1" />
                  {booting.has(s.id) ? <span className="shrink-0 text-meta text-text-3 group-hover/s:hidden">Starting…</span> : own.length > 0 && <span className="shrink-0 text-meta text-text-3 tnum group-hover/s:hidden">{own.length}</span>}
                  {s.pod && state[s.id] === 'unreachable' && !booting.has(s.id) && <button onClick={(e) => { showMenu(e, s); void startPod(s) }} title="Start this pod again" className={`${plus} group-hover/s:grid`}><Power size={12} /></button>}
                  {s.pod && state[s.id] === 'running' && <button onClick={(e) => { showMenu(e, s); setStop({}) }} title="Stop this pod, so it is no longer billed" className={`${plus} group-hover/s:grid`}><Power size={12} /></button>}
                  <button onClick={(e) => showMenu(e, s)} title="Open a terminal or an agent on it" className={`${plus} group-hover/s:grid`}><Plus size={12} /></button>
                </div>
                {on && (
                  <div className="ml-3">
                    {/* the tabs open on this server itself ; those open in a folder show under that folder */}
                    {own.filter((t) => !t.remote.path).map((t) => tabRow(t, t.title))}
                    {/* its folders : a click opens a terminal in one that has none, + an agent ; the arrow folds the tabs open in it */}
                    {list === undefined && <div className="flex h-7 items-center pl-2 text-meta text-text-3">Reading its projects…</div>}
                    {list === null && !folders.length && <div className="flex h-7 items-center pl-2 text-meta text-text-3">{state[s.id] === 'unreachable' ? 'Out of reach' : 'Could not read its projects'}</div>}
                    {folders.map((p) => {
                      const inside = own.filter((t) => t.remote.path === p)
                      const k = foldKey(s.id, p), shut = folded.has(k)
                      return (
                        <div key={p}>
                          <div className="group/p flex h-7 cursor-default items-center gap-2 rounded-sm pr-2 pl-2 text-body hover:bg-surface-1" onClick={() => (inside.length ? flip(k) : onOpen(s, p))} title={inside.length ? `${p} · click to ${shut ? 'show' : 'hide'} what is open in it` : `${p} · click for a terminal in it`}>
                            <FolderGit2 size={14} className="shrink-0 text-text-3" /><span className="min-w-0 truncate text-text-2">{base(p)}</span>
                            {inside.length > 0 && <svg width="8" height="8" viewBox="0 0 8 8" className={`shrink-0 text-text-3 transition-transform ${shut ? '-rotate-90' : ''}`} aria-hidden><path d="M1 2.2h6L4 6.2z" fill="currentColor" /></svg>}
                            <span className="flex-1" />
                            {shut && inside.length > 0 && <span className="shrink-0 text-meta text-text-3 tnum group-hover/p:hidden">{inside.length}</span>}
                            <button onClick={(e) => showMenu(e, s, p)} title="Open a terminal or an agent in it" className={`${plus} group-hover/p:grid`}><Plus size={12} /></button>
                          </div>
                          {!shut && <div className="ml-4">{inside.map((t) => tabRow(t, t.remote.job ? t.title : remoteLabel(t.remote.agent)))}</div>}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      {menu && (
        <div ref={box} style={{ top: Math.max(8, Math.min(menu.top, window.innerHeight - 440)), left: menu.left }} className={`fixed z-50 max-h-[80vh] w-60 overflow-y-auto rounded-md border border-line-strong bg-bg p-1 text-body shadow-[var(--mira-shadow-float)] ${start || stop ? '[&>:not([data-keep])]:hidden' : ''}`}>
          <div data-keep className="truncate px-2.5 pt-1.5 pb-1 text-meta text-text-3">{menu.path ? `${base(menu.path)} on ${menu.s.name}` : menu.s.name}</div>
          <button onClick={() => { onOpen(menu.s, menu.path); setMenu(null) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><SquareTerminal size={14} />Terminal</button>
          {Object.keys(AGENT_LABEL).filter((a) => menu.s.agents[a]).map((a) => (
            <button key={a} onClick={() => { onOpen(menu.s, menu.path, a); setMenu(null) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><AgentIcon id={a} size={14} />{AGENT_LABEL[a]}</button>
          ))}
          {/* the local models Ollama holds on the server : a chat with one, in the terminal */}
          {menuServer?.models?.map((m) => (
            <button key={m} onClick={() => { onOpen(menu.s, menu.path, `model:${m}`); setMenu(null) }} title={`Chat with ${m}, run by Ollama on this server`} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><RemoteIcon agent={`model:${m}`} /><span className="min-w-0 truncate">{remoteLabel(`model:${m}`)}</span></button>
          ))}
          {/* Ollama gone or stopped, its models kept on the server : put back in one click */}
          {!menu.path && menuServer?.ollama && (
            <button onClick={() => { startOllama(menuServer); setMenu(null) }} title={menuServer.ollama === 'missing' ? 'The models are kept in /workspace/ollama, but Ollama itself is no longer on this server: Mira installs it and starts it on them, in a tab' : 'Ollama is installed and does not answer: Mira starts it, in a tab'}
              className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><Bot size={14} className="shrink-0" /><span className="min-w-0 truncate">{menuServer.ollama === 'missing' ? 'Install Ollama and start it' : 'Start Ollama'}</span></button>
          )}
          {menuServer?.commands?.map((c) => (
            <div key={c.name} className="group/c relative">
              <button onClick={() => { onOpen(menu.s, menu.path, `cmd:${c.name}`); setMenu(null) }} title={c.run} className="flex h-8 w-full items-center gap-2 rounded-sm pr-7 pl-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><TerminalSquare size={14} className="shrink-0" /><span className="min-w-0 truncate">{c.name}</span></button>
              <button onClick={() => void saveCommands(menuServer, menuServer.commands!.filter((x) => x.name !== c.name))} title="Remove this command" className="absolute top-1/2 right-1.5 hidden h-4 w-4 -translate-y-1/2 place-items-center rounded-xs text-text-3 hover:bg-surface-3 hover:text-text group-hover/c:grid"><X size={12} /></button>
            </div>
          ))}
          {!menu.path && (
            <>
              <div className="my-1 h-px bg-line" />
              {command
                ? <div className="px-1.5 py-1">
                    <input autoFocus value={command.name} onChange={(e) => setCommand({ ...command, name: e.target.value, error: undefined })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setCommand(null) }} placeholder="Name, like Qwen" spellCheck={false} aria-label="Command name"
                      className="h-7 w-full rounded-sm border border-line-strong bg-transparent px-2 text-body text-text outline-none placeholder:text-text-3 focus:border-text-3" />
                    <input value={command.run} onChange={(e) => setCommand({ ...command, run: e.target.value, error: undefined })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && menuServer) void saveCommands(menuServer, [...(menuServer.commands ?? []), { name: command.name.trim(), run: command.run }]); if (e.key === 'Escape') setCommand(null) }} placeholder="Command on the server" spellCheck={false} aria-label="Command to run on the server"
                      className="mt-1 h-7 w-full rounded-sm border border-line-strong bg-transparent px-2 font-mono text-meta text-text outline-none placeholder:text-text-3 focus:border-text-3" />
                    <div className={`mt-1 px-1 text-meta ${command.error ? 'text-bad' : 'text-text-3'}`}>{command.error ?? 'What you would type on the server to start it. Enter to keep it in this menu.'}</div>
                  </div>
                : <button onClick={() => { setNaming(null); setCommand({ name: '', run: '' }) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><Plus size={14} />Add a command…</button>}
              {naming
                ? <div className="px-1.5 py-1">
                    <input autoFocus value={naming.name} onChange={(e) => setNaming({ name: e.target.value })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') void create(); if (e.key === 'Escape') setNaming(null) }} placeholder="Project name" spellCheck={false} aria-label="New project name" disabled={naming.busy}
                      className="h-7 w-full rounded-sm border border-line-strong bg-transparent px-2 text-body text-text outline-none placeholder:text-text-3 focus:border-text-3" />
                    <div className={`mt-1 px-1 text-meta ${naming.error ? 'text-bad' : 'text-text-3'}`}>{naming.error ?? (naming.busy ? 'Making it on the server…' : 'A new folder on this server (in /workspace on a pod, else in ~/projects). Enter to make it.')}</div>
                  </div>
                : <button onClick={() => { setCommand(null); setNaming({ name: '' }) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><FolderGit2 size={14} />New project…</button>}
              {renaming
                ? <div className="px-1.5 py-1">
                    <input autoFocus value={renaming.name} onChange={(e) => setRenaming({ name: e.target.value })} onFocus={(e) => e.target.select()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && menuServer) void rename(menuServer); if (e.key === 'Escape') setRenaming(null) }} placeholder="Name" maxLength={40} spellCheck={false} aria-label="Server name"
                      className="h-7 w-full rounded-sm border border-line-strong bg-transparent px-2 text-body text-text outline-none placeholder:text-text-3 focus:border-text-3" />
                    <div className={`mt-1 px-1 text-meta ${renaming.error ? 'text-bad' : 'text-text-3'}`}>{renaming.error ? 'A name of 1 to 40 characters' : `Enter to keep it. Its address, ${menuServer?.ssh.slice(menuServer.ssh.lastIndexOf('@') + 1)}, shows when the mouse is on it.`}</div>
                  </div>
                : <button onClick={() => { setNaming(null); setCommand(null); setRenaming({ name: menuServer?.name ?? '' }) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text">Rename…</button>}
              <button onClick={() => { read(menu.s.id); reload(); setOpen((o) => new Set(o).add(menu.s.id)); setMenu(null) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text">Refresh</button>
              <button onClick={() => { void window.mira.servers.setRemote(menu.s.id, false).then(reload); setMenu(null) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text">Remove from Remote projects</button>
              <button onClick={() => { onManage({ id: menu.s.id, name: menu.s.name }); setMenu(null) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><Settings2 size={14} />Manage</button>
              {menuServer?.pod && state[menuServer.id] === 'unreachable' && (start
                ? <div data-keep className="px-2.5 py-1.5">
                    {start.key !== undefined && <input autoFocus type="password" value={start.key} onChange={(e) => setStart({ key: e.target.value })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && start.key?.trim()) void startPod(menuServer, start.key); if (e.key === 'Escape') setStart(null) }} placeholder="RunPod API key" spellCheck={false} aria-label="RunPod API key"
                      className="mb-1.5 h-7 w-full rounded-sm border border-line-strong bg-transparent px-2 font-mono text-meta text-text outline-none placeholder:text-text-3 focus:border-text-3" />}
                    <div className={`text-meta ${start.error ? 'text-bad' : 'text-text-2'}`}>{start.error ?? start.busy ?? 'Paste a RunPod API key that may manage pods, then Enter. Asked once: Mira keeps it encrypted on this computer, to start your pods.'}</div>
                    {start.key !== undefined && <a href="https://console.runpod.io/user/settings" target="_blank" rel="noreferrer" className="mt-1.5 inline-block text-meta text-text underline">Open RunPod&#39;s API keys</a>}
                    {start.error && start.key === undefined && (
                      <>
                        <input value={start.cmd ?? ''} onChange={(e) => setStart({ ...start, cmd: e.target.value })} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && start.cmd?.trim()) void replacePod(menuServer, start.cmd); if (e.key === 'Escape') setStart(null) }} placeholder="New pod's SSH command" spellCheck={false} aria-label="SSH command of the new pod"
                          className="mt-2 h-7 w-full rounded-sm border border-line-strong bg-transparent px-2 font-mono text-meta text-text outline-none placeholder:text-text-3 focus:border-text-3" />
                        <div className="mt-2 flex items-center gap-1.5">
                          <a href="https://console.runpod.io/pods" target="_blank" rel="noreferrer" className="mr-auto text-meta text-text underline">Open RunPod</a>
                          <button onClick={() => void startPod(menuServer)} className="h-7 rounded-sm px-2.5 text-body text-text-2 hover:bg-surface-1 hover:text-text">Try again</button>
                        </div>
                      </>
                    )}
                  </div>
                : <button onClick={() => void startPod(menuServer)} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><Power size={14} />Start the pod</button>)}
              {menuServer?.pod && state[menuServer.id] !== 'unreachable' && (stop
                ? <div data-keep className="px-2.5 py-1.5">
                    <div className={`text-meta ${stop.error ? 'text-bad' : 'text-text-2'}`}>{stop.error ?? (stop.busy ? 'Keeping its models in /workspace, then stopping the pod…' : 'Stop this pod? What runs on it ends, and only /workspace is kept. It is no longer billed for its processor; you start it again at RunPod.')}</div>
                    {!stop.busy && <div className="mt-2 flex justify-end gap-1.5">
                      <button onClick={() => setStop(null)} className="h-7 rounded-sm px-2.5 text-body text-text-2 hover:bg-surface-1 hover:text-text">Cancel</button>
                      <button autoFocus onClick={() => void stopPod(menuServer)} className="h-7 rounded-sm border border-bad-line px-2.5 text-body text-bad hover:bg-bad-soft">{stop.error ? 'Try again' : 'Stop the pod'}</button>
                    </div>}
                  </div>
                : <button onClick={() => { setNaming(null); setCommand(null); setStop({}) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><Power size={14} />Stop the pod…</button>)}
            </>
          )}
        </div>
      )}
    </>
  )
}
