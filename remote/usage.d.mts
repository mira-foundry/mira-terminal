/* Types of usage.mjs, for the Mira app (src/main/remote.ts) */
export type Use = { mem: number; cpu: number }
export function measure(root: number, terminals: { id: string; pid?: number }[]): Promise<{ cpu: number; memory: { used: number; total: number }; disk: { used: number; total: number }; mira: Use | null; terminals: Record<string, Use> }>
