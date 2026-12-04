/* The dictation shortcut, as the user chose it : modifiers and one key, by its place on the keyboard ("Meta+KeyE"),
   or a modifier key alone ("AltRight"), handy to hold while speaking. The main process reads the same string. */
import { isMac } from './platform'

export const DEFAULT_VOICE_KEY = isMac ? 'Meta+KeyE' : 'Control+Shift+KeyE'
const MODS = ['Control', 'Alt', 'Shift', 'Meta'] as const
const MOD_CODES = /^(Meta|Alt|Control|Shift)(Left|Right)$/

export function parseKey(k: string | undefined): { mods: Set<string>; code: string; alone: boolean } {
  const parts = (k || DEFAULT_VOICE_KEY).split('+')
  const code = parts.pop() || 'KeyE'
  return { mods: new Set(parts), code, alone: MOD_CODES.test(code) && parts.length === 0 }
}

const NAMES: Record<string, string> = { Space: 'Space', Enter: '↵', Backquote: '`', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\' }
const keyName = (code: string) => {
  const side = code.match(MOD_CODES)
  if (side) return `${side[2] === 'Right' ? 'Right ' : 'Left '}${isMac ? { Meta: '⌘', Alt: '⌥', Control: '⌃', Shift: '⇧' }[side[1]] : { Meta: 'Win', Alt: 'Alt', Control: 'Ctrl', Shift: 'Shift' }[side[1]]}`
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  return NAMES[code] ?? code
}
/* "⌘E" on a Mac, "Ctrl+Shift+E" elsewhere */
export function keyLabel(k: string | undefined): string {
  const { mods, code } = parseKey(k)
  const order = MODS.filter((m) => mods.has(m))
  if (isMac) return order.map((m) => ({ Control: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' })[m]).join('') + keyName(code)
  return [...order.map((m) => ({ Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Meta: 'Win' })[m]), keyName(code)].join('+')
}
/* the shortcut a key press makes, or '' while only modifiers are down */
export function keyOf(e: KeyboardEvent): string {
  if (MOD_CODES.test(e.code)) return ''
  return [...MODS.filter((m) => e.getModifierState(m)), e.code].join('+')
}
/* whether a key press is the dictation shortcut */
export function isVoiceKey(e: KeyboardEvent, k: string | undefined): boolean {
  const p = parseKey(k)
  if (p.alone) return e.code === p.code
  return e.code === p.code && MODS.every((m) => e.getModifierState(m) === p.mods.has(m))
}
