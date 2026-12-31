const media: Record<string, string> = {
  png: 'image/png', apng: 'image/apng', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', weba: 'audio/webm',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  ogv: 'video/ogg', mkv: 'video/x-matroska',
}

export const TEXT_LIMIT = 64 * 1024

export function previewFor(name: string, data: Uint8Array) {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  if (!data.length) return { kind: 'empty' } as const
  if (name.includes('.') && Object.hasOwn(media, ext)) {
    const mime = media[ext]
    const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : 'video'
    return { kind, mime } as const
  }

  // Detect text by content so extensionless files and unfamiliar code formats also work.
  // Never render markup or pass user-supplied MIME types to the browser.
  const encoding = data[0] === 255 && data[1] === 254 ? 'utf-16le' :
    data[0] === 254 && data[1] === 255 ? 'utf-16be' : 'utf-8'
  try {
    const truncated = data.length > TEXT_LIMIT
    const text = new TextDecoder(encoding, { fatal: true }).decode(
      data.subarray(0, TEXT_LIMIT), { stream: truncated },
    )
    if (!/(?![\t\n\r\f])\p{Cc}/u.test(text)) return { kind: 'text', text, truncated } as const
  } catch {
    // Invalid sequences are normal in binary files.
  }
  return { kind: 'binary' } as const
}
