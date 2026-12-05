/* Types of transcripts.mjs, for the Mira app (src/main/remote.ts) */
import type { ChatMessage } from './core.mjs'
export const CHAT_AGENTS: string[]
export function readChat(o: { key: string; agent: string; cwd: string; session?: string; startedAt?: number; dirs?: { claude?: string[]; codex?: string[] } }): { v: string; messages: ChatMessage[] } | null
export function forgetChat(key: string): boolean
