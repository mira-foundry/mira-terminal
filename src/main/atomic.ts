/* A state file written whole : to a file beside it, then renamed over the old one. A crash or a full disk in the middle
   leaves the old file as it was, never half of the new one (which the next launch would read as "nothing saved"). */
import { renameSync, writeFileSync } from 'node:fs'

export function writeWhole(path: string, text: string, mode?: number): void {
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text, mode ? { mode } : undefined)
  renameSync(tmp, path)
}
