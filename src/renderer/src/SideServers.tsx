/* Remote projects : the machines you work on over SSH (a VPS, a virtual machine), like folders above the local projects : each one with its state (a dot), its git projects once opened,
   and the tabs open on it. A terminal or an agent on a server runs there in tmux (when the server has it), so it goes on
   when the connection drops or this computer sleeps ; opening it again joins it. Checking each server once a minute keeps
   its SSH connection open. */
import { useEffect, useRef, useState } from 'react'
import { Cloud, FolderGit2, MessageSquare, Plus, Settings2, SquareTerminal, TerminalSquare, X } from 'lucide-react'
import { useServers, stateLabel, type Srv } from './WhereAgentsRun'

export type ServerTab = { key: number; title: string; remote: { server: string; path?: string; agent?: string; job?: boolean } }

const AGENT_LABEL: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', cursor: 'Cursor', copilot: 'Copilot', grok: 'Grok', antigravity: 'Antigravity' }
const dot = (v?: string) => (v === 'running' ? 'bg-ok' : v === 'stopped' ? 'bg-warn' : v === 'unreachable' ? 'bg-bad' : 'bg-off')
const base = (p: string) => p.split('/').filter(Boolean).pop() ?? p
const OPEN = 'mira.servers.open'

export function SideServers({ tabs, active, onOpen, onTab, onClose, onAdd, onManage }: {
  tabs: ServerTab[]; active: number
  // a terminal (agent undefined) or an agent on the server, in one of its projects or its home folder
  onOpen: (s: Srv, path?: string, agent?: string) => void
  onTab: (key: number) => void; onClose: (key: number) => void
  onAdd: () => void; onManage: (s: { id: string; name: string }) => void
}) {
  const { servers, state, reload } = useServers(false)
  // which servers are open, kept between launches
  const [open, setOpen] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(OPEN) ?? '[]')) } catch { return new Set() } })
  useEffect(() => { try { localStorage.setItem(OPEN, JSON.stringify([...open])) } catch { /* private mode */ } }, [open])
  const [fold, setFold] = useState(false)
  // each open server's projects, read once it is opened (and again with the menu's Refresh)
  const [projects, setProjects] = useState<Record<string, string[] | null | undefined>>({})
  const read = (id: string) => { setProjects((p) => ({ ...p, [id]: undefined })); void window.mira.servers.projects(id).then((l) => setProjects((p) => ({ ...p, [id]: l }))); void window.mira.servers.refresh(id).then((ok) => ok && reload()) }
  useEffect(() => { for (const s of servers) if (open.has(s.id) && !(s.id in projects)) read(s.id) }, [servers, open])
  // the + menu of a server or of one of its projects
  const [menu, setMenu] = useState<{ s: Srv; path?: string; top: number; left: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  // a new project on the server : its name, written in the menu ; the folder is made there and a terminal opens in it
  const [naming, setNaming] = useState<{ name: string; error?: string; busy?: boolean } | null>(null)
  useEffect(() => { if (!menu) { setNaming(null); setCommand(null) } }, [menu])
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
  const showMenu = (e: React.MouseEvent, s: Srv, path?: string) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMenu({ s, path, top: r.bottom + 4, left: r.left }) }
  const plus = 'hidden h-4 w-4 shrink-0 place-items-center rounded-xs text-text-3 hover:bg-surface-3 hover:text-text'

  return (
    <>
      <div className="group mt-6 flex h-8 items-center gap-1 pr-2 pl-[17px]">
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
            return (
              <div key={s.id} className="group/s mb-0.5">
                <div onClick={() => toggle(s.id)} title={`${s.ssh} · ${stateLabel(state[s.id])}`}
                  className="flex h-8 cursor-default items-center gap-2 rounded-sm pr-2 pl-2 text-body hover:bg-surface-1">
                  <span className="relative shrink-0 text-text-2"><Cloud size={15} /><i className={`absolute -right-0.5 -bottom-0.5 h-1.5 w-1.5 rounded-full ring-2 ring-chrome ${dot(state[s.id])}`} /></span>
                  <span className="min-w-0 truncate text-text">{s.name}</span>
                  <svg width="8" height="8" viewBox="0 0 8 8" className={`shrink-0 text-text-3 transition-transform ${on ? '' : '-rotate-90'}`} aria-hidden><path d="M1 2.2h6L4 6.2z" fill="currentColor" /></svg>
                  <span className="flex-1" />
                  {own.length > 0 && <span className="shrink-0 text-meta text-text-3 tnum group-hover/s:hidden">{own.length}</span>}
                  <button onClick={(e) => showMenu(e, s)} title="Open a terminal or an agent on it" className={`${plus} group-hover/s:grid`}><Plus size={12} /></button>
                </div>
                {on && (
                  <div className="ml-3">
                    {/* the tabs open on this server */}
                    {own.map((t) => (
                      <div key={t.key} className="group/t relative">
                        <div onClick={() => onTab(t.key)} className={`flex h-7 cursor-default items-center gap-2 rounded-sm pr-7 pl-2 text-body ${t.key === active ? 'bg-surface-1 text-text' : 'text-text-2 hover:bg-surface-1'}`}>
                          <SquareTerminal size={14} className="shrink-0 text-text-3" /><span className="min-w-0 truncate">{t.title}</span>
                        </div>
                        <button onClick={() => onClose(t.key)} title="Close (it goes on running on the server, in tmux)"
                          className="absolute top-1/2 right-1.5 grid h-4 w-4 -translate-y-1/2 place-items-center rounded-xs text-text-3 opacity-0 hover:bg-surface-3 hover:text-text group-hover/t:opacity-100"><X size={12} /></button>
                      </div>
                    ))}
                    {/* its git projects : a click opens a terminal in it, + an agent */}
                    {list === undefined && <div className="flex h-7 items-center pl-2 text-meta text-text-3">Reading its projects…</div>}
                    {list === null && <div className="flex h-7 items-center pl-2 text-meta text-text-3">{state[s.id] === 'unreachable' ? 'Out of reach' : 'Could not read its projects'}</div>}
                    {list?.length === 0 && <div className="flex h-7 items-center pl-2 text-meta text-text-3">No git project in its home folder</div>}
                    {list?.map((p) => (
                      <div key={p} className="group/p flex h-7 cursor-default items-center gap-2 rounded-sm pr-2 pl-2 text-body hover:bg-surface-1" onClick={() => onOpen(s, p)} title={`${p} · click for a terminal in it`}>
                        <FolderGit2 size={14} className="shrink-0 text-text-3" /><span className="min-w-0 flex-1 truncate text-text-2">{base(p)}</span>
                        <button onClick={(e) => showMenu(e, s, p)} title="Open a terminal or an agent in it" className={`${plus} group-hover/p:grid`}><Plus size={12} /></button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      {menu && (
        <div ref={box} style={{ top: Math.max(8, Math.min(menu.top, window.innerHeight - 440)), left: menu.left }} className="fixed z-50 max-h-[80vh] w-60 overflow-y-auto rounded-md border border-line-strong bg-bg p-1 text-body shadow-[var(--mira-shadow-float)]">
          <div className="truncate px-2.5 pt-1.5 pb-1 text-meta text-text-3">{menu.path ? `${base(menu.path)} on ${menu.s.name}` : menu.s.name}</div>
          <button onClick={() => { onOpen(menu.s, menu.path); setMenu(null) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><SquareTerminal size={14} />Terminal</button>
          {Object.keys(AGENT_LABEL).filter((a) => menu.s.agents[a]).map((a) => (
            <button key={a} onClick={() => { onOpen(menu.s, menu.path, a); setMenu(null) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><Plus size={14} />{AGENT_LABEL[a]}</button>
          ))}
          {/* the local models Ollama holds on the server : a chat with one, in the terminal */}
          {menuServer?.models?.map((m) => (
            <button key={m} onClick={() => { onOpen(menu.s, menu.path, `model:${m}`); setMenu(null) }} title={`Chat with ${m}, run by Ollama on this server`} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><MessageSquare size={14} className="shrink-0" /><span className="min-w-0 truncate">{m}</span></button>
          ))}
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
                    <div className={`mt-1 px-1 text-meta ${naming.error ? 'text-bad' : 'text-text-3'}`}>{naming.error ?? (naming.busy ? 'Making it on the server…' : 'A new folder in ~/projects on this server. Enter to make it.')}</div>
                  </div>
                : <button onClick={() => { setCommand(null); setNaming({ name: '' }) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><FolderGit2 size={14} />New project…</button>}
              <button onClick={() => { read(menu.s.id); reload(); setOpen((o) => new Set(o).add(menu.s.id)); setMenu(null) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text">Refresh</button>
              <button onClick={() => { onManage({ id: menu.s.id, name: menu.s.name }); setMenu(null) }} className="flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left text-text-2 hover:bg-surface-1 hover:text-text"><Settings2 size={14} />Manage</button>
            </>
          )}
        </div>
      )}
    </>
  )
}
