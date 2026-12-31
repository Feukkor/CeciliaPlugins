import { useEffect, useRef, useState } from 'react'
import { Button, Stack } from '@acidify/cecilia-plugin-sdk/ui'
import {
  ADTS, FLAC, MATROSKA, MP3, MP4, OGG, QTFF, WAVE, WEBM,
  AudioBufferSink, BufferSource, EncodedPacketSink, Input,
} from 'mediabunny'

const seconds = 15

// Cecilia 0.29.3 does not permit blob: media URLs. Decode only the requested
// excerpt from memory, without external sources, temporary files or autoplay.
async function play(bytes: Uint8Array<ArrayBuffer>, canvas: HTMLCanvasElement | null, signal: AbortSignal) {
  const input = new Input({
    source: new BufferSource(bytes),
    formats: [MP4, QTFF, WEBM, MATROSKA, OGG, WAVE, MP3, FLAC, ADTS],
  })
  let audio: AudioContext | undefined
  let decoder: VideoDecoder | undefined
  const stop = () => {
    if (decoder && decoder.state !== 'closed') decoder.close()
    input.dispose()
    if (audio) void audio.close().catch(() => {})
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const video = canvas && await input.getPrimaryVideoTrack()
    if (canvas && (!video || !await video.canDecode() ||
        await video.getCodedWidth() * await video.getCodedHeight() > 16_777_216)) throw new Error()
    const sound = await input.getPrimaryAudioTrack()
    const audible = sound && await sound.getNumberOfChannels() <= 8 &&
      await sound.getSampleRate() <= 192000 && await sound.canDecode()
    if (!video && !audible) throw new Error()
    const start = await input.getFirstTimestamp()
    const end = start + seconds
    signal.throwIfAborted()
    if (audible) {
      audio = new AudioContext()
      await audio.resume()
    }
    signal.throwIfAborted()
    const now = () => audio?.currentTime ?? performance.now() / 1000
    const origin = now() + 0.1 - start
    // Keep only a small amount of decoded audio queued ahead of playback.
    const wait = async (timestamp: number) => {
      signal.throwIfAborted()
      const ms = (origin + Math.min(end, timestamp) - now()) * 1000
      if (ms > 0) await new Promise<void>(resolve => {
        const id = window.setTimeout(finish, ms)
        function finish() {
          window.clearTimeout(id)
          signal.removeEventListener('abort', finish)
          resolve()
        }
        signal.addEventListener('abort', finish, { once: true })
      })
      signal.throwIfAborted()
    }
    async function pictures() {
      if (!video || !canvas) return
      const context = canvas.getContext('2d')
      if (!context) throw new Error()
      const config = await video.getDecoderConfig()
      const rotation = await video.getRotation()
      signal.throwIfAborted()
      if (!config) throw new Error()
      // Use the color stream only. Transparent WebM otherwise needs a separate
      // alpha-compositing worker unavailable in the host.
      let shown = false
      let failed = false
      const player = decoder = new VideoDecoder({
        error: () => { failed = true },
        output(frame) {
          try {
            if (signal.aborted) return
            const { displayWidth: w, displayHeight: h } = frame
            const scale = Math.min(1, 800 / Math.max(w, h))
            const width = Math.max(1, Math.round(w * scale))
            const height = Math.max(1, Math.round(h * scale))
            const rotated = rotation % 180 !== 0
            if (canvas.width !== (rotated ? height : width)) canvas.width = rotated ? height : width
            if (canvas.height !== (rotated ? width : height)) canvas.height = rotated ? width : height
            context.setTransform(1, 0, 0, 1, canvas.width / 2, canvas.height / 2)
            context.rotate(rotation * Math.PI / 180)
            context.drawImage(frame, -width / 2, -height / 2, width, height)
            canvas.hidden = false
            shown = true
          } finally {
            frame.close()
          }
        },
      })
      player.configure(config)
      for await (const packet of new EncodedPacketSink(video).packets()) {
        if (packet.timestamp >= end) break
        await wait(packet.timestamp)
        if (failed || player.decodeQueueSize > 32) throw new Error()
        player.decode(packet.toEncodedVideoChunk())
      }
      await player.flush()
      if (failed || !shown) throw new Error()
    }
    async function sounds() {
      if (!audio || !sound) return
      let until = start
      for await (const part of new AudioBufferSink(sound).buffers(start, end)) {
        await wait(part.timestamp - 0.35)
        const source = audio.createBufferSource()
        source.buffer = part.buffer
        source.connect(audio.destination)
        const duration = Math.min(end - part.timestamp, part.duration)
        source.start(Math.max(0, origin + part.timestamp), 0, duration)
        until = part.timestamp + duration
      }
      if (until <= start && !video) throw new Error()
      await wait(until)
    }
    await Promise.all([pictures(), sounds()])
  } finally {
    signal.removeEventListener('abort', stop)
    if (!signal.aborted) stop()
  }
}

export function MediaPreview({ bytes, video, failed }: {
  bytes: Uint8Array<ArrayBuffer>, video: boolean, failed: () => void,
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const current = useRef<AbortController | null>(null)
  const [playing, setPlaying] = useState(false)
  useEffect(() => () => current.current?.abort(), [])
  async function toggle() {
    if (current.current) {
      current.current.abort()
      current.current = null
      setPlaying(false)
      return
    }
    const task = new AbortController()
    const timeout = window.setTimeout(() => {
      task.abort()
      failed()
    }, (seconds + 5) * 1000)
    task.signal.addEventListener('abort', () => window.clearTimeout(timeout), { once: true })
    current.current = task
    setPlaying(true)
    try {
      await play(bytes, canvas.current, task.signal)
    } catch {
      if (!task.signal.aborted) failed()
    } finally {
      if (!task.signal.aborted) {
        current.current = null
        setPlaying(false)
        task.abort()
      }
    }
  }
  return (
    <Stack gap="sm">
      {video && <canvas hidden className="inkfold-preview" width={640} height={360} aria-label="视频预览" ref={canvas} />}
      <Stack direction="horizontal" gap="sm" align="center">
        <Button size="sm" variant="ghost" onPress={() => void toggle()}>
          {playing ? '停止预览' : video ? '预览视频' : '试听音频'}
        </Button>
        <span className="inkfold-help">最多播放前 {seconds} 秒</span>
      </Stack>
    </Stack>
  )
}
