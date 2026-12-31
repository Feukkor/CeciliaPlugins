import type { Peer } from '@acidify/cecilia-plugin-sdk/model'
import { IV, TAG } from './wire.ts'

export const MAX_PNG = 30_000_000
// File names cross platforms. Accept arbitrary suffixes, never paths or device names.
export function validName(name: string): boolean {
  return typeof name === 'string' && !!name && name.isWellFormed() &&
    new TextEncoder().encode(name).length <= 255 &&
    !/[<>:"/\\|?*\p{Cc}\p{Cf}]|^[ ]|[. ]$/u.test(name) &&
    !/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(name)
}

// 12 bytes of PNG framing, version, IV, tag and a two-byte filename length.
export function packedSize(cover: number, bytes: number, name: string) {
  return cover + bytes + 12 + 1 + IV + TAG + 2 + new TextEncoder().encode(name).length
}

export type Picture<T = Uint8Array> = { data: T, width: number, height: number }
export type Attachment<T = Uint8Array> = { name: string, data: T }
export type Extracted<T = Uint8Array> = Attachment<T> & { sha256: string }
// A public identifier for the transmitted PNG only. Never derive this from a password or account.
export type PictureReport = { imageId: string, imageBytes: number }
export type PictureResult<T> = ({ data: T } | { error: string }) & { report?: PictureReport }
type Scope = { self: number, peer: Peer }
export type PackInput<T = Uint8Array> = Scope & { png: T, file: Attachment<T> }
export type ReadInput<T = Uint8Array> = Scope & { sender: number } & ({ fileId: string } | { png: T })
