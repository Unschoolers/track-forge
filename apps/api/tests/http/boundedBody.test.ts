import { expect, it, vi } from 'vitest'
import { readBoundedText } from '../../src/http/boundedBody.js'
import { readBody } from '../../src/http/http.js'

const { HttpRequest } = await vi.importActual<typeof import('@azure/functions')>('@azure/functions')
const url = 'https://example.test/api/trackforge'
const encoder = new TextEncoder()

function request(raw: string | Uint8Array, headers?: Record<string, string>) {
  const bytes = typeof raw === 'string' ? encoder.encode(raw) : raw
  return new HttpRequest({ method: 'POST', url, body: { bytes }, headers })
}

function streamingRequest(body: ReadableStream<Uint8Array>, headers?: Record<string, string>) {
  const init = { method: 'POST', body, headers, duplex: 'half' as const }
  // This is the wrapper used by the SDK's streaming path around a native Request.
  const wrapped = { method: init.method, url, nativeRequest: new Request(url, init) }
  return new HttpRequest(wrapped)
}

it('rejects an oversized declared length before consuming the Azure body', async () => {
  const input = request('{}', { 'content-length': '100' })
  await expect(readBody(input, 2)).rejects.toMatchObject({ status: 413, message: 'Request too large.' })
  expect(input.bodyUsed).toBe(false)
})

it.each([undefined, '0', 'unknown'])('checks actual length with a content-length of %s', async declared => {
  const input = request('{}  ', declared === undefined ? undefined : { 'content-length': declared })
  await expect(readBody(input, 2)).rejects.toMatchObject({ status: 413 })
})

it('preserves the UTF-16 limit for a JSON body with multibyte text and a leading BOM', async () => {
  const object = { name: '世界🌱' }
  const json = JSON.stringify(object)
  const bytes = encoder.encode(`\uFEFF${json}`)
  const headers = { 'content-length': String(bytes.byteLength) }
  const input = request(bytes, headers)
  await expect(readBody(input, json.length)).resolves.toEqual(object)
  expect(input.bodyUsed).toBe(true)
  expect(input.body?.locked).toBe(false)
  await expect(readBody(input, json.length)).rejects.toThrow(TypeError)
  await expect(readBody(request(bytes, headers), json.length - 1)).rejects.toMatchObject({ status: 413 })
})

it('matches Azure text decoding across split BOMs, multibyte characters and malformed UTF-8', async () => {
  const prefix = encoder.encode('\uFEFF私🌱')
  const bytes = Uint8Array.of(...prefix, 0xff, 0xf0, 0x90)
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  const expected = await request(bytes).text()
  expect(expected).toBe('私🌱��')
  await expect(readBoundedText(streamingRequest(body), { maxChars: expected.length })).resolves.toBe(expected)
})

it('enforces the character limit after flushing a truncated UTF-8 sequence', async () => {
  const incomplete = Uint8Array.of(0xf0, 0x90, 0x80)
  await expect(readBoundedText(request(incomplete), { maxChars: 0 })).rejects.toMatchObject({ status: 413 })
})

it('applies byte caps to the wire length of raw text', async () => {
  const raw = '世'
  await expect(readBoundedText(request(raw), { maxBytes: 3 })).resolves.toBe(raw)
  await expect(readBoundedText(request(raw, { 'content-length': '1' }), { maxBytes: 2 }, 'Text too large.'))
    .rejects.toMatchObject({ status: 413, message: 'Text too large.' })
})

it('counts wire BOM bytes and preserves decoded byte caps for UTF-8 replacements', async () => {
  await expect(readBoundedText(request('\uFEFFx'), { maxBytes: 3 })).rejects.toMatchObject({ status: 413 })
  const malformed = Uint8Array.of(0xff)
  await expect(readBoundedText(request(malformed), { maxBytes: 3 })).resolves.toBe('�')
  await expect(readBoundedText(request(malformed), { maxBytes: 2 })).rejects.toMatchObject({ status: 413 })
})

it('stops reading an oversized stream and releases the lock even if cancellation fails', async () => {
  const failure = new Error('Cancellation failed')
  const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
    controller.enqueue(encoder.encode(' abc'))
  })
  const cancel = vi.fn(() => { throw failure })
  const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 })
  const input = streamingRequest(body)
  await expect(readBody(input, 2)).rejects.toMatchObject({ status: 413, cause: failure })
  expect(pull).toHaveBeenCalledTimes(1)
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(body.locked).toBe(false)
})

it.each([
  { raw: '', message: 'Invalid JSON.' },
  { raw: '{', message: 'Invalid JSON.' },
  { raw: 'null', message: 'Expected an object.' },
  { raw: '[]', message: 'Expected an object.' },
])('preserves the JSON error for "$raw"', async ({ raw, message }) => {
  await expect(readBody(request(raw))).rejects.toMatchObject({ status: 400, message })
})
