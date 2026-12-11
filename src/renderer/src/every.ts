/* A check repeated while Mira is on screen : it rests while the window is hidden or minimized (no program started every
   few seconds for nobody), and runs once as soon as the window shows again. Returns what stops it. */
export function every(fn: () => void, ms: number): () => void {
  const t = setInterval(() => { if (!document.hidden) fn() }, ms)
  const back = () => { if (!document.hidden) fn() }
  document.addEventListener('visibilitychange', back)
  return () => { clearInterval(t); document.removeEventListener('visibilitychange', back) }
}
