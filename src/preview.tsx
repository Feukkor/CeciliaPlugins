import { useEffect, useMemo, useState } from 'react'
import { Stack } from '@acidify/cecilia-plugin-sdk/ui'
import type { Extracted } from './attachment.ts'
import { previewFor } from './preview-kind.ts'
import { MediaPreview } from './media-preview.tsx'

export function AttachmentPreview({ file }: { file: Extracted<Uint8Array<ArrayBuffer>> }) {
  const view = useMemo(() => previewFor(file.name, file.data), [file])
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const src = URL.createObjectURL(new Blob([file.data], { type: view.mime ?? 'application/octet-stream' }))
    setFailed(false)
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [file, view])
  const attrs = { className: 'inkfold-preview', src: url, onError: () => setFailed(true) }
  return (
    <Stack gap="sm">
      <Stack direction="horizontal" align="center" justify="between" gap="sm">
        <div className="inkfold-filename">
          <strong dir="auto">{file.name}</strong>
          <div className="inkfold-help">{file.data.length.toLocaleString('zh-CN')} 字节</div>
        </div>
        {url && <a className="inkfold-save" download={file.name} href={url}>保存附件</a>}
      </Stack>
      {failed || view.kind === 'binary' ? (
        <div className="inkfold-help">无法预览，请仅打开可信附件。</div>
      ) : view.kind === 'empty' ? (
        <div className="inkfold-help">空文件</div>
      ) : view.kind === 'text' ? (
        <>
          <pre className="inkfold-note inkfold-text-preview" dir="auto">{view.text}</pre>
          {view.truncated && <div className="inkfold-help">仅预览前 64 KiB</div>}
        </>
      ) : view.kind === 'image' ? url && <img {...attrs} alt="解密附件" /> :
        <MediaPreview bytes={file.data} video={view.kind === 'video'} failed={attrs.onError} />}
    </Stack>
  )
}
