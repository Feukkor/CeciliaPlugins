import type { Peer } from '@acidify/cecilia-plugin-sdk/model'

export type Alphabet = 'compact' | 'compat'
export type Draft = {
  cover: string
  note: string
  alphabet: Alphabet
  locked?: boolean
}
export type SealRequest = Draft & { peer: Peer, self: number, locked: boolean, hideLock?: boolean }
export type OpenRequest = { self: number, text: string } & (
  | { forwarded?: false, peer: Peer, sender: number }
  | { forwarded: true }
)
export type Estimate = { symbols: number, bytes: number, fits: boolean }
export type Result<T> = { data: T } | { error: string }

// Application budgets, not QQ server limits. Includes the cover and delimiters.
export const MAX_BYTES = 3000
export const MAX_NOTE = 4096
export const IV = 12
export const TAG = 16
export const OVERHEAD = 1 + IV + TAG
export const LOCKED = 4
export const COMPAT = 8
export const VERSION = 0x10
export const PORTABLE = 0x20
export const HIDE_LOCK = 0x40
export const CONTEXT_BYTES = 16

// Delimiters keep variation selectors and joiners apart from visible graphemes.
// The two alphabets have independent markers so a filter affecting one needn't affect both.
const start = { compact: '\u2060\ufe01\ufe00\ufe01', compat: '\u2063\u200c\u200b\u200c\u200b\u2063' }
const end = { compact: '\u2060', compat: '\u2063' }
const digits = '\u200b\u200c\u200d\u2060'
const frames = new RegExp(
  start.compact + '([\\ufe00-\\ufe0f\\u{e0100}-\\u{e01ef}]+)' + end.compact + '?|' +
  start.compat + '([' + digits + ']+)' + end.compat + '?', 'gu',
)

export function clean(text: string): string {
  return text.includes('\u2060') || text.includes('\u2063') ? text.replace(frames, '') : text
}

export function estimate(cover: string, size: number, mode: Alphabet): Estimate {
  const base = cover + start[mode] + end[mode]
  const count = size + OVERHEAD
  const symbols = Array.from(base).length + count * (mode === 'compact' ? 1 : 4)
  const bytes = new TextEncoder().encode(base).length + count * (mode === 'compact' ? 4 : 12)
  return { symbols, bytes, fits: bytes <= MAX_BYTES }
}

export function encodeFrame(frame: Uint8Array, mode: Alphabet): string {
  let text = start[mode]
  for (const byte of frame) {
    if (mode === 'compact') {
      text += String.fromCodePoint(byte < 16 ? 0xfe00 + byte : 0xe0100 + byte - 16)
    } else {
      for (const shift of [6, 4, 2, 0]) text += digits[(byte >> shift) & 3]
    }
  }
  return text + end[mode]
}

export function parseFrame(text: string) {
  if (typeof text !== 'string' || text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) return
  const match = text.matchAll(frames).next().value
  if (!match || match.index + match[0].length !== text.length) return
  const cover = text.slice(0, match.index)
  if (!visible(cover) || clean(cover) !== cover) return
  const mode = match[1] ? 'compact' : 'compat'
  if (!match[0].endsWith(end[mode])) return
  const bytes: number[] = []
  if (mode === 'compact') {
    for (const symbol of match[1]) {
      const n = symbol.codePointAt(0)!
      bytes.push(n < 0x10000 ? n - 0xfe00 : n - 0xe0100 + 16)
    }
  } else {
    const data = match[2]
    if (data.length % 4 !== 0) return
    for (let i = 0; i < data.length; i += 4) {
      let byte = 0
      for (let j = 0; j < 4; j++) byte = byte * 4 + digits.indexOf(data[i + j])
      bytes.push(byte)
    }
  }
  const flags = bytes[0]
  const locked = Boolean(flags & LOCKED)
  const header = flags & 0xf0
  const portable = locked && (header & ~HIDE_LOCK) === PORTABLE
  if (!portable && header !== VERSION) return
  if (bytes.length <= OVERHEAD + (portable ? CONTEXT_BYTES : 0) || Boolean(flags & COMPAT) !== (mode === 'compat')) return
  return { cover, flags, locked, portable, hideLock: Boolean(flags & HIDE_LOCK), frame: Uint8Array.from(bytes) }
}

export function visible(text: string): boolean {
  return text.isWellFormed() && /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}]/u.test(text)
}
