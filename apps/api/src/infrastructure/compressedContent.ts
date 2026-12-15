import { HTTP_STATUS } from '../http/httpStatus.js'
import { gzipSync, gunzipSync } from 'node:zlib'
import { HttpError } from '../http/http.js'

// Leave headroom below Cosmos DB's 2 MB serialized item limit, including metadata.
export const MAX_COSMOS_DOCUMENT_BYTES = 1_800_000
export interface CompressedContent {
  readonly encoding: 'gzip-base64-v1'
  readonly data: string
  readonly bytes: number
}

export function encodeContent(content: string, maximumBytes: number): CompressedContent {
  const raw = Buffer.from(content, 'utf8')
  if (raw.length > maximumBytes) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Content is too large.')
  return { encoding: 'gzip-base64-v1', data: gzipSync(raw).toString('base64'), bytes: raw.length }
}

export function ensureDocumentFits(document: unknown): void {
  if (Buffer.byteLength(JSON.stringify(document), 'utf8') > MAX_COSMOS_DOCUMENT_BYTES) {
    throw new HttpError(HTTP_STATUS.contentTooLarge, 'Compressed content exceeds the cloud document size limit.')
  }
}

export function decodeContent(payload: CompressedContent, maximumBytes: number): string {
  if (payload?.encoding !== 'gzip-base64-v1' || typeof payload.data !== 'string' ||
      payload.data.length > MAX_COSMOS_DOCUMENT_BYTES || !Number.isSafeInteger(payload.bytes) ||
      payload.bytes < 1 || payload.bytes > maximumBytes) throw new Error('Invalid compressed cloud content.')
  const compressed = Buffer.from(payload.data, 'base64')
  if (compressed.toString('base64') !== payload.data) throw new Error('Invalid compressed cloud content.')
  // Never expand untrusted or corrupted storage beyond the declared bounded size.
  const raw = gunzipSync(compressed, { maxOutputLength: payload.bytes })
  if (raw.length !== payload.bytes) throw new Error('Invalid decompressed content size.')
  const content = raw.toString('utf8')
  if (!Buffer.from(content, 'utf8').equals(raw)) throw new Error('Invalid UTF-8 cloud content.')
  return content
}
