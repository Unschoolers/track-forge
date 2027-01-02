import type { HttpRequest } from '@azure/functions'
import { HttpError } from './httpError.js'
import { HTTP_STATUS } from './httpStatus.js'

type BodyLimit = { maxChars: number } | { maxBytes: number }

const MAX_UTF8_BYTES_PER_CODE_UNIT = 3
const UTF8_BOM_BYTES = 3

/** Preserve UTF-16 length limits and Request.text() decoding for existing routes. */
export async function readBoundedText(request: HttpRequest, limit: BodyLimit, message = 'Request too large.'): Promise<string> {
  const maxChars = 'maxChars' in limit ? limit.maxChars : Infinity
  // A leading BOM consumes wire bytes without adding to the decoded length.
  const maxBytes = 'maxBytes' in limit ? limit.maxBytes : maxChars * MAX_UTF8_BYTES_PER_CODE_UNIT + UTF8_BOM_BYTES
  const declared = request.headers.get('content-length')
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
    throw new HttpError(HTTP_STATUS.contentTooLarge, message)
  }

  const body = request.body
  if (body === null) return ''
  if (request.bodyUsed) throw new TypeError('Request body has already been read.')

  const reader: ReadableStreamDefaultReader<unknown> = body.getReader()
  try {
    const raw = await decodeBody(reader, maxChars, maxBytes, message)
    // Invalid UTF-8 can expand when the replacement character is encoded again.
    if ('maxBytes' in limit && Buffer.byteLength(raw) > maxBytes) throw new HttpError(HTTP_STATUS.contentTooLarge, message)
    return raw
  } catch (error) {
    await reader.cancel(error).catch(cancelError => {
      if (error instanceof Error && cancelError !== error) error.cause ??= cancelError
    })
    throw error
  } finally {
    reader.releaseLock()
  }
}

async function decodeBody(reader: ReadableStreamDefaultReader<unknown>, maxChars: number, maxBytes: number, message: string) {
  const decoder = new TextDecoder()
  const parts: string[] = []
  let bytes = 0
  let chars = 0
  let next = await reader.read()
  while (!next.done) {
    if (!(next.value instanceof Uint8Array)) throw new TypeError('Request body must contain bytes.')
    bytes += next.value.byteLength
    if (bytes > maxBytes) throw new HttpError(HTTP_STATUS.contentTooLarge, message)
    const part = decoder.decode(next.value, { stream: true })
    chars += part.length
    if (chars > maxChars) throw new HttpError(HTTP_STATUS.contentTooLarge, message)
    if (part) parts.push(part)
    next = await reader.read()
  }

  const tail = decoder.decode()
  if (chars + tail.length > maxChars) throw new HttpError(HTTP_STATUS.contentTooLarge, message)
  return parts.join('') + tail
}
