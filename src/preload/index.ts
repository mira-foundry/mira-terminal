/* Bridge between the UI and the main process: only these functions are exposed */
import { contextBridge, ipcRenderer, webUtils } from 'electron'

export type AgentInfo = { id: string; label: string; cmd: string; installed: boolean; path: string | null; retired?: boolean }
export type UsageWindow = { used: number; resetsAt: number | null }
export type AgentUsage = { id: string; session: UsageWindow | null; weekly: UsageWindow | null; account?: string; switched?: { from: string; to: string; at: number }; groups?: { name: string; models: string; limits: { label: string; used: number; resetsAt: number | null }[] }[] }
export type ProjectInfo = { id: string; name: string; path: string; addedAt: number; openedAt: number; git: boolean; trusted?: boolean; folder?: string }
export type ProjectFolder = { id: string; name: string; open: boolean }

export type AgentConf = { show: boolean; mode: 'inherit' | 'default' | 'edits' | 'plan' | 'auto' | 'yolo'; args: string; model: string }
export type Account = { id: string; agent: string; dir: string | null; system: boolean; signedIn: boolean; email: string; plan: string; active: boolean; login: string; single: boolean; key: string; same: string }
export type Analysis = { state: 'idle' | 'running' | 'done' | 'error' | 'stopped'; placeholder: boolean; agent: string; step: string; phase: number; startedAt: number; error: string }
export type TaskStatus = 'backlog' | 'todo' | 'progress' | 'review' | 'done' | 'canceled'
export type Task = { id: string; title: string; description: string; status: TaskStatus; priority: 0 | 1 | 2 | 3 | 4; labels: string[]; part: string; parent: string; branch: string; order: number; createdAt: number; updatedAt: number; agent: string }
export type Idea = { id: string; title: string; description: string; createdAt: number }
export type Pull = { number: number; title: string; author: string; branch: string; url: string; draft: boolean; decision: string; updatedAt: string }
export type Reviews = { state: 'ok' | 'nogh' | 'signedout' | 'nogithub' | 'error'; pulls: Pull[] }
export type CopyInfo = { cwd: string; branch: string; base: string; root: string }
export type Settings = {
  usageMeters: boolean; confirmPaste: boolean; lockYolo: boolean; hideEmail: boolean; switchAtLimit: boolean; gpu: boolean; protectSecrets: boolean; keepAwake: 'off' | 'agents' | 'always'
  defaultAgent: string; agentMode: 'default' | 'edits' | 'plan' | 'auto' | 'yolo'; blockWritesOutside: boolean; blockReadsOutside: boolean; askBeforeDelete: boolean
  proxyUrl: string; noProxy: string; http1: boolean
  voiceModel: string; voiceLanguage: string; voiceMode: 'toggle' | 'hold'; voiceKey: string; phoneAccess: boolean; phonePort: number; phoneToken: string; voiceFillers: boolean; voiceVocabulary: string; voiceMic: string
  restoreSession: boolean; resumeAgents: boolean; keepRecap: boolean; tabOrder: 'recent' | 'fixed'; openIn: 'Finder' | 'Visual Studio Code' | 'Cursor' | 'Zed' | 'Terminal' | 'iTerm'
  confirmCloseRunning: boolean; launchAtLogin: boolean; menuBarIcon: boolean; summonShortcut: 'off' | 'Alt+Space' | 'Control+`' | 'Command+Shift+Space'
  editorAutoSave: 'off' | 'delay' | 'focus'; editorFontSize: number; editorTabSize: number; editorWordWrap: boolean; editorMinimap: boolean; editorLineNumbers: boolean; editorWhitespace: boolean; showExplorer: boolean; rightPanel: 'off' | 'map' | 'files' | 'tasks'; rightWidth: number
  markCommits: boolean; taskBoard: boolean; agentCopies: boolean; copiesFetch: boolean; copiesMerge: 'auto' | 'ask'; startPage: 'welcome' | 'last'; confirmQuit: boolean; newTerminalDir: 'project' | 'home'; shell: string
  theme: 'system' | 'light' | 'mira' | 'dim' | 'contrast'; tint: 'none' | 'mint' | 'amber' | 'violet' | 'rose' | 'cyan' | 'custom'; tintColor: string; tintAmount: number
  fontSmoothing: boolean; scrollSpeed: number; scrollOnInput: boolean; hideMouse: boolean
  uiFont: 'Geist' | 'System' | 'Inter' | 'Atkinson Hyperlegible'; reduceMotion: boolean; showAppName: boolean
  termPalette: 'mira' | 'ghostty' | 'onedark' | 'dracula' | 'solarized' | 'gruvbox'; tabWorking: 'ring' | 'breathe' | 'light' | 'shimmer' | 'timer'; tabDone: 'markg' | 'ringg' | 'ringw' | 'markw' | 'bold' | 'word' | 'green'; tabNeeds: 'mark' | 'name' | 'both'; taskPalette: 'mira' | 'pastel' | 'vivid' | 'sunset' | 'forest' | 'mono'; termBg: string; termFg: string; termCursor: string
  fontWeight: 'light' | 'normal' | 'medium' | 'bold'; padX: number; padY: number; inactiveDim: number; dividerWidth: number
  uiZoom: number; showUsage: boolean; usageAs: 'used' | 'left'; showPorts: boolean; showAwake: boolean; showTheme: boolean
  fontFamily: 'Menlo' | 'SF Mono' | 'Monaco' | 'JetBrains Mono' | 'Fira Code' | 'Geist Mono'; letterSpacing: number; rightClickPaste: boolean; bell: 'off' | 'visual' | 'notify'; minContrast: number
  notifyOnlyAway: boolean; notifySound: boolean; notifyEnabled: boolean; notifyDone: boolean; notifyNeeds: boolean; notifySoundName: string; dockBadge: boolean
  fontSize: number; lineHeight: number; cursorStyle: 'block' | 'bar' | 'underline'; cursorBlink: boolean; scrollback: number; copyOnSelect: boolean; optionAsMeta: boolean
  mapEnabled: boolean; mapAuto: boolean; mapOnRight: boolean; mapFollow: boolean
  agents: Record<string, AgentConf>
}

export type CustomItem = { kind: 'plugin' | 'mcp' | 'skill' | 'subagent' | 'rule' | 'command' | 'hook'; name: string; agent: 'claude' | 'codex'; scope: string; status: 'ok' | 'auth' | 'off'; detail: string; path?: string }

const mira = {
  // macOS, Windows or Linux : shortcut labels and the title bar follow it
  platform: process.platform as string,
  settings: {
    get: () => ipcRenderer.invoke('settings:get') as Promise<Settings>,
    set: (patch: Partial<Omit<Settings, 'agents'>> & { agents?: Record<string, Partial<AgentConf>> }) => ipcRenderer.invoke('settings:set', patch) as Promise<Settings>,
    reset: () => ipcRenderer.invoke('settings:reset') as Promise<Settings>,
    onChanged: (fn: (s: Settings) => void) => {
      const h = (_: unknown, s: Settings) => fn(s)
      ipcRenderer.on('settings:changed', h)
      return () => { ipcRenderer.off('settings:changed', h) }
    }
  },
  files: {
    list: (dir: string) => ipcRenderer.invoke('files:list', dir) as Promise<{ name: string; path: string; dir: boolean }[]>,
    all: (root: string) => ipcRenderer.invoke('files:all', root) as Promise<string[]>,
    read: (path: string) => ipcRenderer.invoke('files:read', path) as Promise<{ text?: string; mtime?: number; error?: string }>,
    write: (path: string, text: string) => ipcRenderer.invoke('files:write', path, text) as Promise<boolean>
  },
  accounts: {
    list: (agent: string) => ipcRenderer.invoke('accounts:list', agent) as Promise<Account[]>,
    add: (agent: string) => ipcRenderer.invoke('accounts:add', agent) as Promise<{ id: string; command: string } | null>,
    use: (agent: string, id: string) => ipcRenderer.invoke('accounts:use', agent, id) as Promise<boolean>,
    remove: (agent: string, id: string) => ipcRenderer.invoke('accounts:remove', agent, id) as Promise<boolean>
  },
  customize: {
    list: (project?: string) => ipcRenderer.invoke('customize:list', project) as Promise<CustomItem[]>,
    open: (path: string) => ipcRenderer.invoke('customize:open', path) as Promise<string>
  },
  ports: {
    list: () => ipcRenderer.invoke('ports:list') as Promise<{ port: number; pid: number; command: string; host: string; cwd: string; project: string | null; mine: boolean; lan: boolean }[]>,
    stop: (pid: number) => ipcRenderer.invoke('ports:stop', pid) as Promise<boolean>,
    phone: (port: number) => ipcRenderer.invoke('ports:phone', port) as Promise<{ url: string; qr: string } | null>
  },
  awake: { set: (on: boolean) => ipcRenderer.invoke('awake:set', on) as Promise<boolean> },
  data: { clear: (what: 'projects' | 'sessions') => ipcRenderer.invoke('data:clear', what) as Promise<boolean> },
  session: {
    load: () => ipcRenderer.invoke('session:load') as Promise<unknown>,
    save: (state: unknown) => ipcRenderer.invoke('session:store', state) as Promise<boolean>
  },
  // servers : machines where mira-serve keeps agents working while this computer is closed
  // a Claude tab moved to a server and back (src/main/handoff.ts)
  handoff: {
    leave: (o: { server: string; cwd: string; root: string; session: string; mode?: string }) => ipcRenderer.invoke('handoff:leave', o) as Promise<{ id: string; path: string; server: string; phone: boolean; run: string } | { error: string }>,
    open: (id: string) => ipcRenderer.invoke('handoff:open', id) as Promise<string | null>,
    back: (id: string) => ipcRenderer.invoke('handoff:back', id) as Promise<({ state: 'applied' } | { state: 'kept'; branch: string; why: string }) & { cwd: string; session: string; mode: string } | { error: string }>
  },
  servers: {
    list: () => ipcRenderer.invoke('servers:list') as Promise<{ id: string; name: string; ssh: string; sshPort?: number; port: number; urls: { kind: string; name: string; url: string }[]; agents: Record<string, boolean>; models?: string[]; commands?: { name: string; run: string }[]; pod?: { id: string; relay?: string }; ollama?: 'missing' | 'stopped'; addedAt: number; plain?: boolean; remote?: boolean }[]>,
    // mira-serve on a server already added : the command that installs it, for a terminal tab
    install: (id: string, phone?: boolean) => ipcRenderer.invoke('servers:install', id, phone) as Promise<{ command?: string; error?: string }>,
    phoneCheck: (id: string) => ipcRenderer.invoke('servers:phoneCheck', id) as Promise<{ reach: boolean; serve: boolean; claude: boolean; signedIn: boolean; tools: boolean; tailscale: boolean } | null>,
    connect: (id: string) => ipcRenderer.invoke('servers:connect', id) as Promise<{ server?: { id: string; name: string; ssh: string; sshPort?: number; port: number; urls: { kind: string; name: string; url: string }[]; agents: Record<string, boolean>; models?: string[]; commands?: { name: string; run: string }[]; pod?: { id: string; relay?: string }; ollama?: 'missing' | 'stopped'; addedAt: number; plain?: boolean; remote?: boolean }; error?: string }>,
    status: (id: string) => ipcRenderer.invoke('servers:status', id) as Promise<'running' | 'stopped' | 'unreachable' | 'unknown'>,
    tailscale: (id: string) => ipcRenderer.invoke('servers:tailscale', id) as Promise<{ state: 'missing' | 'off' | 'login' | 'on' | 'unknown'; url?: string }>,
    qr: (id: string) => ipcRenderer.invoke('servers:qr', id) as Promise<{ kind: string; name: string; url: string; qr: string; link: string; secure?: boolean }[]>,
    remove: (id: string) => ipcRenderer.invoke('servers:remove', id) as Promise<boolean>,
    // a pod rented by the hour, stopped from the inside so it is no longer billed (what is outside /workspace is lost)
    // a stopped pod started again by RunPod's API ; need: 'key' asks for the API key first (podKey keeps it encrypted ; without an argument, says whether one is kept)
    startPod: (id: string) => ipcRenderer.invoke('servers:startPod', id) as Promise<{ ok?: boolean; need?: 'key'; error?: string }>,
    podKey: (key?: string) => ipcRenderer.invoke('servers:podKey', key) as Promise<boolean>,
    stopPod: (id: string) => ipcRenderer.invoke('servers:stopPod', id) as Promise<{ ok?: boolean; error?: string }>,
    shell: (id: string, run?: string) => ipcRenderer.invoke('servers:shell', id, run) as Promise<string | null>,
    sendProject: (id: string, path: string) => ipcRenderer.invoke('servers:sendProject', id, path) as Promise<{ command?: string; error?: string }>,
    details: (id: string) => ipcRenderer.invoke('servers:details', id) as Promise<{ error?: string; plain?: boolean; remote?: boolean; machine?: { cpus: number; load: number; memTotal: number; memAvailable: number; diskTotal: number; diskFree: number; agentsMem: number; sessions: number }; projects?: { path: string; name: string; bytes: number }[]; agents?: Record<string, boolean> }>,
    localSizes: () => ipcRenderer.invoke('servers:localSizes') as Promise<Record<string, number>>,
    usage: (id: string) => ipcRenderer.invoke('servers:usage', id) as Promise<{ memory: number; disk: number; cpu: number; memUsed?: number; memTotal?: number } | null>,
    removeProject: (id: string, path: string) => ipcRenderer.invoke('servers:removeProject', id, path) as Promise<boolean>,
    // an address, or the ssh command a provider shows ; need: 'password' asks for it (used once, to add this computer's key) ; pubkey : the key to add at the provider when the server takes keys only
    // remote : shown in Remote projects (added from there) ; from the phone page it is not. replace : the id of the pod this new pod takes the place of
    rename: (id: string, name: string) => ipcRenderer.invoke('servers:rename', id, name) as Promise<boolean>,
    setRemote: (id: string, on: boolean) => ipcRenderer.invoke('servers:setRemote', id, on) as Promise<boolean>,
    add: (input: string, password?: string, remote?: boolean, replace?: string) => ipcRenderer.invoke('servers:add', input, password, remote, replace) as Promise<{ server?: { id: string; name: string; ssh: string; sshPort?: number; port: number; urls: { kind: string; name: string; url: string }[]; agents: Record<string, boolean>; models?: string[]; commands?: { name: string; run: string }[]; pod?: { id: string; relay?: string }; ollama?: 'missing' | 'stopped'; addedAt: number; plain?: boolean; remote?: boolean }; error?: string; need?: 'password'; who?: string; pubkey?: string }>,
    refresh: (id: string) => ipcRenderer.invoke('servers:refresh', id) as Promise<boolean>,
    setCommands: (id: string, list: { name: string; run: string }[]) => ipcRenderer.invoke('servers:setCommands', id, list) as Promise<boolean>,
    // whether a local model of the server sees images (null : the server did not say)
    // eyes : when it does not, a model of the same server that does, to read images for it
    model: (id: string, model: string) => ipcRenderer.invoke('servers:model', id, model) as Promise<{ vision: boolean | null; eyes: string | null }>,
    // an image on the server read by that model : what is written on it and what it shows
    describe: (id: string, model: string, path: string) => ipcRenderer.invoke('servers:describe', id, model, path) as Promise<{ text?: string; error?: string }>,
    // a local file sent to the server's /tmp/mira-files : its path there
    upload: (id: string, path: string) => ipcRenderer.invoke('servers:upload', id, path) as Promise<{ path?: string; error?: string }>,
    newProject: (id: string, name: string) => ipcRenderer.invoke('servers:newProject', id, name) as Promise<{ path?: string; error?: string }>,
    projects: (id: string) => ipcRenderer.invoke('servers:projects', id) as Promise<string[] | null>,
    open: (id: string, path?: string, agent?: string) => ipcRenderer.invoke('servers:open', id, path, agent) as Promise<string | null>
  },
  // the phone : the addresses this computer serves Mira on, each with its QR code, and a new pairing code
  remote: {
    info: () => ipcRenderer.invoke('remote:info') as Promise<{ on: boolean; port: number; error: string; urls: { kind: 'tailscale' | 'local'; name: string; url: string; qr: string; link: string; secure?: boolean }[]; phones: number }>,
    reset: () => ipcRenderer.invoke('remote:reset') as Promise<boolean>,
    // the look of the window (theme, tint), which the phone takes
    theme: (vars: Record<string, string>, light: boolean) => ipcRenderer.send('remote:theme', { vars, light })
  },
  voice: {
    models: () => ipcRenderer.invoke('voice:models') as Promise<{ id: string; label: string; detail: string; quality: string; mb: number; installed: boolean; recommended?: boolean }[]>,
    download: (id: string) => ipcRenderer.invoke('voice:download', id) as Promise<string>,
    remove: (id: string) => ipcRenderer.invoke('voice:remove', id) as Promise<boolean>,
    transcribe: (samples: Float32Array) => ipcRenderer.invoke('voice:transcribe', samples) as Promise<{ text?: string; error?: string }>,
    onProgress: (fn: (p: { id: string; done: number; total: number; unpacking?: boolean } | null) => void) => {
      const h = (_: unknown, p: { id: string; done: number; total: number; unpacking?: boolean } | null) => fn(p)
      ipcRenderer.on('voice:progress', h)
      return () => { ipcRenderer.off('voice:progress', h) }
    }
  },
  netCheck: () => ipcRenderer.invoke('net:check') as Promise<{ name: string; host: string; ok: boolean; ms: number; detail: string }[]>,
  openIn: (path: string) => ipcRenderer.invoke('app:openIn', path) as Promise<string>,
  composer: {
    pick: (cwd?: string) => ipcRenderer.invoke('composer:pick', cwd) as Promise<string[]>,
    image: (data: Uint8Array, ext: string) => ipcRenderer.invoke('composer:image', data, ext) as Promise<string>,
    screenshot: () => ipcRenderer.invoke('composer:screenshot') as Promise<string>,
    // the path of a file dropped from Finder
    pathOf: (f: File) => webUtils.getPathForFile(f)
  },
  micAccess: () => ipcRenderer.invoke('app:micAccess') as Promise<string>,
  fullscreen: () => ipcRenderer.invoke('app:fullscreen') as Promise<boolean>,
  newWindow: () => ipcRenderer.invoke('app:newWindow') as Promise<boolean>,
  onMenu: (fn: (action: string) => void) => {
    const h = (_: unknown, a: string) => fn(a)
    ipcRenderer.on('app:menu', h)
    return () => { ipcRenderer.off('app:menu', h) }
  },
  notify: (title: string, body: string, force?: boolean) => ipcRenderer.invoke('app:notify', title, body, force) as Promise<boolean | string>,
  sound: (name: string) => ipcRenderer.invoke('app:sound', name) as Promise<boolean>,
  diagnostics: () => ipcRenderer.invoke('app:diagnostics') as Promise<string>,
  advanced: {
    exportSettings: () => ipcRenderer.invoke('advanced:export') as Promise<string>,
    importSettings: () => ipcRenderer.invoke('advanced:import') as Promise<{ ok?: boolean; error?: string }>,
    terminals: () => ipcRenderer.invoke('advanced:terminals') as Promise<number>,
    stopTerminals: () => ipcRenderer.invoke('advanced:stopTerminals') as Promise<number>,
    devtools: () => ipcRenderer.invoke('advanced:devtools') as Promise<boolean>,
    relaunch: () => ipcRenderer.invoke('advanced:relaunch') as Promise<void>,
    removeAll: () => ipcRenderer.invoke('advanced:removeAll') as Promise<boolean>
  },
  tasks: {
    list: (root: string) => ipcRenderer.invoke('tasks:list', root) as Promise<{ prefix: string; tasks: Task[]; exists: boolean } | null>,
    save: (root: string, t: Partial<Task>) => ipcRenderer.invoke('tasks:save', root, t) as Promise<Task | null>,
    remove: (root: string, id: string) => ipcRenderer.invoke('tasks:delete', root, id) as Promise<boolean>,
    // who created a task, worked on it and moved it, and when (.miraterminal/activity.log)
    history: (root: string, id: string) => ipcRenderer.invoke('tasks:history', root, id) as Promise<{ at: string; who: string; id: string; what: string; title?: string }[]>,
    onChanged: (fn: (root: string) => void) => {
      const h = (_: unknown, r: string) => fn(r)
      ipcRenderer.on('tasks:changed', h)
      return () => { ipcRenderer.off('tasks:changed', h) }
    }
  },
  ideas: {
    list: () => ipcRenderer.invoke('ideas:list') as Promise<Idea[]>,
    save: (i: Partial<Idea>) => ipcRenderer.invoke('ideas:save', i) as Promise<Idea | null>,
    remove: (id: string) => ipcRenderer.invoke('ideas:delete', id) as Promise<boolean>,
    start: (id: string) => ipcRenderer.invoke('ideas:start', id) as Promise<{ project: ProjectInfo; idea: Idea } | null>,
    onChanged: (fn: () => void) => { const h = () => fn(); ipcRenderer.on('ideas:changed', h); return () => { ipcRenderer.off('ideas:changed', h) } }
  },
  reviews: {
    list: (root: string) => ipcRenderer.invoke('reviews:list', root) as Promise<Reviews>,
    recheck: () => ipcRenderer.invoke('reviews:recheck') as Promise<boolean>
  },
  badge: (n: number) => ipcRenderer.invoke('app:badge', n) as Promise<boolean>,
  // the task tools for Gemini CLI, Cursor CLI and Grok CLI, written once in their own settings
  // an agent's own copy of the project (a git worktree), kept up to date with the main branch (src/main/copies.ts)
  copies: {
    prepare: (root: string, agent: string) => ipcRenderer.invoke('copies:prepare', root, agent) as Promise<CopyInfo | null>,
    status: (cwd: string) => ipcRenderer.invoke('copies:status', cwd) as Promise<(CopyInfo & { ahead: number; behind: number; dirty: boolean }) | null>,
    merge: (cwd: string) => ipcRenderer.invoke('copies:merge', cwd) as Promise<{ ok: boolean; message: string }>,
    discard: (cwd: string) => ipcRenderer.invoke('copies:discard', cwd) as Promise<{ ok: boolean; message: string }>,
    follow: (cwd: string) => ipcRenderer.invoke('copies:follow', cwd) as Promise<void>,
    finished: (cwd: string) => ipcRenderer.invoke('copies:finished', cwd) as Promise<void>,
    onEvent: (fn: (e: { cwd: string; text: string; kind: 'updated' | 'conflict' | 'merged' | 'ready' }) => void) => {
      const h = (_: unknown, e: { cwd: string; text: string; kind: 'updated' | 'conflict' | 'merged' | 'ready' }) => fn(e)
      ipcRenderer.on('copies:event', h)
      return () => { ipcRenderer.off('copies:event', h) }
    }
  },
  board: {
    agents: () => ipcRenderer.invoke('board:agents') as Promise<{ id: string; installed: boolean; on: boolean }[]>,
    set: (id: string, on: boolean) => ipcRenderer.invoke('board:set', id, on) as Promise<string>
  },
  // a new version downloaded and ready : the status bar offers it, a restart installs it
  update: {
    state: () => ipcRenderer.invoke('update:state') as Promise<{ version: string } | null>,
    restart: () => ipcRenderer.invoke('update:restart') as Promise<string>,
    check: () => ipcRenderer.invoke('update:check') as Promise<string>,
    onState: (fn: (s: { version: string } | null) => void) => {
      const h = (_: unknown, s: { version: string } | null) => fn(s)
      ipcRenderer.on('update:state', h)
      return () => { ipcRenderer.off('update:state', h) }
    }
  },
  agentNeeds: (pty: string) => ipcRenderer.send('agent:needs', pty),
  // Mira put another account of an agent in use itself (one just added, the next one at the limit)
  onAccountSwitched: (fn: (agent: string) => void) => {
    const h = (_: unknown, agent: string) => fn(agent)
    ipcRenderer.on('accounts:switched', h)
    return () => { ipcRenderer.off('accounts:switched', h) }
  },
  // idle : a tab said to work went silent, its turn is over without a word (src/main/agentevents.ts)
  onAgentEvent: (fn: (pty: string, kind: 'working' | 'needs' | 'done' | 'idle') => void) => {
    const h = (_: unknown, pty: string, kind: 'working' | 'needs' | 'done' | 'idle') => fn(pty, kind)
    ipcRenderer.on('agent:event', h)
    return () => { ipcRenderer.off('agent:event', h) }
  },
  openPath: (what: 'settings' | 'data' | 'claude' | 'codex' | 'notifications' | 'microphone') => ipcRenderer.invoke('app:open', what) as Promise<string>,
  info: () => ipcRenderer.invoke('app:info') as Promise<{ name: string; version: string; home: string; platform: string }>,
  projects: {
    list: () => ipcRenderer.invoke('projects:list') as Promise<ProjectInfo[]>,
    branch: (dir: string) => ipcRenderer.invoke('projects:branch', dir) as Promise<string>,
    icon: (path: string) => ipcRenderer.invoke('projects:icon', path) as Promise<string>,
    openFolder: () => ipcRenderer.invoke('projects:openFolder') as Promise<ProjectInfo | null>,
    touch: (path: string) => ipcRenderer.invoke('projects:touch', path) as Promise<ProjectInfo | null>,
    create: () => ipcRenderer.invoke('projects:create') as Promise<ProjectInfo | { error: string } | null>,
    clone: (url: string) => ipcRenderer.invoke('projects:clone', url) as Promise<ProjectInfo | { error: string } | null>,
    gitInit: (path: string) => ipcRenderer.invoke('projects:gitInit', path) as Promise<boolean>,
    trust: (path: string, trusted: boolean) => ipcRenderer.invoke('projects:trust', path, trusted) as Promise<boolean>,
    remove: (id: string) => ipcRenderer.invoke('projects:remove', id) as Promise<boolean>,
    reorder: (ids: string[]) => ipcRenderer.invoke('projects:reorder', ids) as Promise<boolean>,
    folders: () => ipcRenderer.invoke('projects:folders') as Promise<ProjectFolder[]>,
    saveFolders: (folders: ProjectFolder[]) => ipcRenderer.invoke('projects:saveFolders', folders) as Promise<boolean>,
    setFolder: (id: string, folder: string | null) => ipcRenderer.invoke('projects:setFolder', id, folder) as Promise<boolean>,
    // the list or its folders were changed by another program
    onChanged: (fn: () => void) => {
      const h = () => fn()
      ipcRenderer.on('projects:changed', h)
      return () => { ipcRenderer.off('projects:changed', h) }
    },
    onCloneProgress: (fn: (line: string) => void) => {
      const h = (_: unknown, l: string) => fn(l)
      ipcRenderer.on('projects:cloneProgress', h)
      return () => { ipcRenderer.off('projects:cloneProgress', h) }
    }
  },
  agents: {
    list: () => ipcRenderer.invoke('agents:list') as Promise<AgentInfo[]>,
    usage: (force?: boolean) => ipcRenderer.invoke('agents:usage', force) as Promise<AgentUsage[]>,
    mcp: () => ipcRenderer.invoke('agents:mcp') as Promise<string[]>,
    command: (id: string, root?: string, session?: { id?: string; resume?: boolean; mode?: string; copy?: string }) => ipcRenderer.invoke('agents:command', id, root, session) as Promise<{ command: string; mode: string; note?: string } | null>
  },
  notes: {
    create: (root?: string) => ipcRenderer.invoke('notes:create', root) as Promise<string>,
    read: (file: string) => ipcRenderer.invoke('notes:read', file) as Promise<string>,
    write: (file: string, text: string) => ipcRenderer.invoke('notes:write', file, text) as Promise<boolean>
  },
  map: {
    open: (root: string) => ipcRenderer.invoke('map:open', root) as Promise<{ url?: string; error?: string }>,
    close: () => ipcRenderer.invoke('map:close') as Promise<boolean>,
    restart: (root: string) => ipcRenderer.invoke('map:restart', root) as Promise<{ url?: string; error?: string }>,
    blocks: (root: string) => ipcRenderer.invoke('map:blocks', root) as Promise<{ id: string; label: string; kind: string; summary: string; parent: string | null }[]>,
    saveSession: (root: string, key: string, prompt: string) => ipcRenderer.invoke('session:save', root, key, prompt) as Promise<string>,
    onActivity: (fn: (root: string, files: string[]) => void) => {
      const h = (_: unknown, root: string, files: string[]) => fn(root, files)
      ipcRenderer.on('project:activity', h)
      return () => { ipcRenderer.off('project:activity', h) }
    }
  },
  analysis: {
    get: (root: string) => ipcRenderer.invoke('analysis:get', root) as Promise<Analysis | null>,
    start: (root: string) => ipcRenderer.invoke('analysis:start', root) as Promise<Analysis | null>,
    stop: (root: string) => ipcRenderer.invoke('analysis:stop', root) as Promise<boolean>,
    onState: (fn: (root: string, a: Analysis) => void) => {
      const h = (_: unknown, root: string, a: Analysis) => fn(root, a)
      ipcRenderer.on('analysis:state', h)
      return () => { ipcRenderer.off('analysis:state', h) }
    }
  },
  term: {
    create: (opts: { cwd?: string; cols: number; rows: number; command?: string; args?: string[]; run?: string; agent?: string; once?: boolean }) =>
      ipcRenderer.invoke('term:create', opts) as Promise<{ id: string; cwd: string; shell: string }>,
    write: (id: string, data: string) => ipcRenderer.send('term:write', id, data),
    resize: (id: string, cols: number, rows: number) => ipcRenderer.send('term:resize', id, cols, rows),
    kill: (id: string) => ipcRenderer.send('term:kill', id),
    busy: (id: string) => ipcRenderer.invoke('term:busy', id) as Promise<string | null>,
    onData: (fn: (id: string, data: string) => void) => {
      const h = (_: unknown, id: string, data: string) => fn(id, data)
      ipcRenderer.on('term:data', h)
      return () => { ipcRenderer.off('term:data', h) }
    },
    onExit: (fn: (id: string, code: number) => void) => {
      const h = (_: unknown, id: string, code: number) => fn(id, code)
      ipcRenderer.on('term:exit', h)
      return () => { ipcRenderer.off('term:exit', h) }
    }
  }
}

contextBridge.exposeInMainWorld('mira', mira)
export type MiraApi = typeof mira
