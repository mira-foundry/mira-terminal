/* The message box under a chat with a local model on a server (Ollama's own prompt, in the terminal above) : a text
   field of Mira's, where a message is written, images are added (dropped, pasted or picked) and shown as images, and
   Enter sends. The images are sent to the server first ; the message typed into the model's prompt then names them by
   their path there, which is how Ollama takes an image. Mira asks the server what the model can do : one that does not
   see images borrows the eyes of a model of the same server that does. That one reads each image (its text word for
   word, then what it shows) and what it read is given to the first as text. With no such model, the box says so
   before anything is sent. */
import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Paperclip, Square, X } from 'lucide-react'
import { remoteLabel } from './SideServers'

type Shot = { key: number; name: string; url: string; remote?: string; error?: string }
let nextShot = 1

export function ModelBox({ server, model, label, write, focused, register }: {
  server: string; model: string; label: string
  // typed into the model's prompt
  write: (data: string) => void
  focused: boolean
  // lets the terminal above hand over what is dropped or pasted on it
  register: (add: ((files: File[]) => void) | null) => void
}) {
  const [text, setText] = useState('')
  const [shots, setShots] = useState<Shot[]>([])
  const [over, setOver] = useState(false)
  // whether the model sees images : unknown until the server has answered
  const [vision, setVision] = useState<boolean | null>(null)
  // a model of the same server that sees, when this one does not
  const [eyes, setEyes] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [note, setNote] = useState('')
  const area = useRef<HTMLTextAreaElement>(null)
  const pick = useRef<HTMLInputElement>(null)
  useEffect(() => { void window.mira.servers.model(server, model).then((r) => { setVision(r.vision); setEyes(r.eyes) }) }, [server, model])
  useEffect(() => { if (focused) { const t = setTimeout(() => area.current?.focus(), 60); return () => clearTimeout(t) } }, [focused])
  // as tall as its text, up to eight lines
  useEffect(() => { const a = area.current; if (a) { a.style.height = '0'; a.style.height = `${Math.min(a.scrollHeight, 168)}px` } }, [text])

  const blind = `${label} reads text only: it does not see images. Install a model with vision on the server to send it some.`
  const add = (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith('image/'))
    if (!images.length) { setNote('Only images can be added to a message.'); return }
    if (vision === false && !eyes) { setNote(blind); return }
    setNote('')
    for (const f of images) {
      const shot: Shot = { key: nextShot++, name: f.name || 'image', url: URL.createObjectURL(f) }
      setShots((l) => [...l, shot])
      const set = (more: Partial<Shot>) => setShots((l) => l.map((x) => (x.key === shot.key ? { ...x, ...more } : x)))
      void (async () => {
        // a file from the Finder has its path ; an image from the clipboard is saved first
        const local = window.mira.composer.pathOf(f) || await window.mira.composer.image(new Uint8Array(await f.arrayBuffer()), f.type.slice(6))
        const r = local ? await window.mira.servers.upload(server, local) : { error: 'Mira could not read this image' }
        set(r.path ? { remote: r.path } : { error: r.error ?? 'Not sent' })
      })()
    }
  }
  const addRef = useRef(add); addRef.current = add
  useEffect(() => { register((f) => addRef.current(f)); return () => register(null) }, [])
  const remove = (s: Shot) => { URL.revokeObjectURL(s.url); setShots((l) => l.filter((x) => x.key !== s.key)) }

  const waiting = shots.some((s) => !s.remote && !s.error)
  const ready = !waiting && !reading && (!!text.trim() || shots.some((s) => s.remote))
  const eyesLabel = eyes ? remoteLabel(`model:${eyes}`) : ''
  const send = async () => {
    if (!ready) return
    const sent = shots.map((s) => s.remote).filter((p): p is string => !!p)
    let message = [...sent, text.trim()].join(' ').trim()
    // a model that does not see : the other one reads each image, and this one gets what it read
    if (vision === false && eyes && sent.length) {
      setReading(true); setNote('')
      const read = await Promise.all(sent.map((p) => window.mira.servers.describe(server, eyes, p)))
      setReading(false)
      const bad = read.find((r) => !r.text)
      if (bad) { setNote(bad.error ?? `${eyesLabel} could not read the image`); return }
      // Ollama's mark for a message of several lines must not appear inside one
      const parts = read.map((r, i) => `[Image ${i + 1}, which you cannot see yourself. ${eyesLabel} looked at it for you and reports:]\n${(r.text ?? '').replace(/"{3,}/g, '"')}\n[End of image ${i + 1}]`)
      message = `${parts.join('\n\n')}\n\n${text.trim() || 'Tell me what matters in this.'}`
    }
    // several lines go between Ollama's own marks for a message of several lines
    write(message.includes('\n') ? `\"\"\"${message.replace(/\r?\n/g, '\r')}\"\"\"\r` : `${message}\r`)
    for (const s of shots) URL.revokeObjectURL(s.url)
    setText(''); setShots([]); setNote('')
  }

  return (
    <div className="shrink-0 px-3 pt-2 pb-2"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); add([...e.dataTransfer.files]) }}>
      <div className={`rounded-xl border bg-surface-2 p-1.5 ${over ? 'border-accent-line' : 'border-line focus-within:border-line-strong'}`}>
        {shots.length > 0 && (
          <div className="flex flex-wrap gap-2 px-1.5 pt-1.5">
            {shots.map((s) => (
              <div key={s.key} className="group/i relative" title={s.error ?? s.name}>
                <img src={s.url} alt={s.name} className={`h-16 w-16 rounded-md border object-cover ${s.error ? 'border-bad-line opacity-50' : 'border-line'} ${!s.remote && !s.error ? 'animate-pulse' : ''}`} />
                <button onClick={() => remove(s)} aria-label={`Remove ${s.name}`} className="absolute -top-1.5 -right-1.5 hidden h-4 w-4 place-items-center rounded-full border border-line-strong bg-bg text-text-2 hover:text-text group-hover/i:grid"><X size={10} /></button>
              </div>
            ))}
          </div>
        )}
        <textarea ref={area} value={text} rows={1} spellCheck={false} placeholder={`Message ${label}`} aria-label={`Message ${label}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }}
          onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); add(f) } }}
          className="block max-h-[168px] min-h-[28px] w-full resize-none bg-transparent px-2 pt-1.5 text-body text-text outline-none placeholder:text-text-3" />
        <div className="flex items-center gap-1 pt-1">
          <input ref={pick} type="file" accept="image/*" multiple hidden onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = '' }} />
          <button onClick={() => (vision === false && !eyes ? setNote(blind) : pick.current?.click())} title={vision === false ? (eyes ? `Add an image: ${eyesLabel} reads it for ${label}` : `${label} does not see images`) : 'Add an image'}
            className={`grid h-7 w-7 place-items-center rounded-md hover:bg-surface-3 ${vision === false && !eyes ? 'text-text-3' : 'text-text-2 hover:text-text'}`}><Paperclip size={15} /></button>
          {vision === false && eyes && <span className="min-w-0 truncate pl-1 text-meta text-text-3">{reading ? `${eyesLabel} is reading the image…` : `Images are read by ${eyesLabel}`}</span>}
          <span className="ml-auto" />
          <button onClick={() => write('\x03')} title="Stop the answer (Ctrl+C)" className="grid h-7 w-7 place-items-center rounded-md text-text-3 hover:bg-surface-3 hover:text-text"><Square size={12} /></button>
          <button onClick={() => void send()} disabled={!ready} title={waiting ? 'The image is on its way to the server' : reading ? 'The image is being read' : 'Send (Enter)'} aria-label="Send"
            className="grid h-7 w-7 place-items-center rounded-full bg-accent text-accent-text disabled:bg-surface-3 disabled:text-text-3"><ArrowUp size={15} /></button>
        </div>
      </div>
      {(note || shots.some((s) => s.error)) && <div className="px-2 pt-1 text-meta text-bad">{note || shots.find((s) => s.error)?.error}</div>}
    </div>
  )
}
