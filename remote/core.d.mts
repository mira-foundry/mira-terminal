/* Types of core.mjs, for the Mira app (src/main/remote.ts) */
export type RemoteUrl = { kind: 'tailscale' | 'local'; name: string; url: string }
export type ChatMessage = { r: 'user' | 'agent' | 'step'; t: string }
export type RemoteAdapter = {
  name(): string
  projects(): { name: string; path: string; folder?: string; folderAt?: number }[]
  sessions(): { id: string; agent: string; cwd: string; title: string; chat?: boolean; screen?: boolean; project?: string }[]
  chat?(id: string): { v: string; messages: ChatMessage[] } | null
  agents(): { id: string; label: string }[]
  snapshot(id: string): string
  size?(id: string): { cols: number; rows: number } | null
  write(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  release(id: string): void
  create(o: { project: string; agent: string }): Promise<string> | string
  onData(cb: (id: string, data: string) => void): () => void
  onExit(cb: (id: string) => void): () => void
  onSessions(cb: () => void): () => void
  tasks?(project: string): unknown[]
  moveTask?(project: string, id: string, status: string): boolean
}
export function newToken(): string
export function addresses(port: number): RemoteUrl[]
export function startRemote(o: { adapter: RemoteAdapter; port?: number; host?: string; token: string; webDir?: string; vendor?: Record<string, string> }): Promise<{ port: number; urls: RemoteUrl[]; clients(): number; stop(): Promise<void> }>
