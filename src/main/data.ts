/* Clearing what Mira keeps on this computer */
import { ipcMain } from 'electron'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { clearProjects, listProjects } from './projects'

export function registerData(): void {
  ipcMain.handle('data:clear', (_e, what: string) => {
    if (what === 'projects') { clearProjects(); return true }
    // saved prompts of focused discussions, in each project's .miraterminal/sessions
    if (what === 'sessions') {
      for (const p of listProjects()) { const d = join(p.path, '.miraterminal', 'sessions'); if (existsSync(d)) rmSync(d, { recursive: true, force: true }) }
      return true
    }
    return false
  })
}
