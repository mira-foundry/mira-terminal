/* Types of tasks.mjs, for the Mira app (src/main/remote.ts) */
export function listTasks(root: string): { id: string; title: string; status: string; priority: number }[]
export function moveTask(root: string, id: string, status: string, who?: string): boolean
