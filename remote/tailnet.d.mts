/* Types of tailnet.mjs, for the Mira app (src/main/remote.ts) */
export function tailnet(): Promise<{ name: string; https: boolean } | null>
export function reach(port: number): Promise<{ kind: string; name: string; url: string; secure: boolean }[]>
export function unserve(port: number): Promise<void>
