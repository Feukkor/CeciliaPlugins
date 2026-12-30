import type { ChatMessage, Segment } from '@acidify/cecilia-plugin-sdk/model'
import { clean, parseFrame } from './wire.ts'

export function forwardedNote(segments: readonly Segment[]) {
  let text = ''
  for (const segment of segments) {
    if (segment.type !== 'text') return
    text += segment.text
  }
  const frame = parseFrame(text)
  if (frame) return { text, ...frame }
}

export type Projection = { display: ChatMessage, text?: string }

// Only the view model sent to renderBubble is replaced. The host uses this same
// object for its copy menu, Ctrl+C, selection, and message.beside slot.
export function project(message: ChatMessage): Projection | undefined {
  if (message.status === 'recalled' || !message.segments.some(s => s.type === 'text' && /[\u2060\u2063]/u.test(s.text))) return
  const segments: Segment[] = []
  let changed = false
  let text: string | undefined
  for (let i = 0; i < message.segments.length; i++) {
    const s = message.segments[i]
    if (s.type !== 'text') {
      segments.push(s)
      continue
    }
    let run = s.text
    while (i + 1 < message.segments.length) {
      const next = message.segments[i + 1]
      if (next.type !== 'text') break
      run += next.text
      i++
    }
    const visible = clean(run)
    if (visible !== run) {
      changed = true
      if (!segments.length && i === message.segments.length - 1) text = run
    }
    segments.push({ type: 'text', text: visible })
  }
  if (changed) return { display: { ...message, segments }, text }
}
