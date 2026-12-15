import { expect, it } from 'vitest'
import { gzipSync } from 'node:zlib'
import { randomBytes } from 'node:crypto'
import { encodeContent, decodeContent, ensureDocumentFits, MAX_COSMOS_DOCUMENT_BYTES } from '../../src/infrastructure/compressedContent.js'

it('round trips exact UTF-8 content without reserializing signed exports', () => {
  const text = ' { "name": "Épingle 🏁", "points": [1,2] }\r\n'.repeat(500)
  const payload = encodeContent(text, 100_000)
  expect(payload.data.length).toBeLessThan(Buffer.byteLength(text))
  expect(decodeContent(payload, 100_000)).toBe(text)
})

it('rejects oversized raw input and oversized serialized Cosmos documents', () => {
  expect(() => encodeContent('é'.repeat(10), 19)).toThrow('too large')
  const content = randomBytes(1_500_000).toString('base64')
  const payload = encodeContent(content, 3_000_000)
  expect(() => ensureDocumentFits({ payload })).toThrow('document size limit')
  expect(() => ensureDocumentFits({ data: 'x'.repeat(MAX_COSMOS_DOCUMENT_BYTES) })).toThrow('document size limit')
})

it('bounds decompression and rejects corrupted, noncanonical or mismatched payloads', () => {
  const payload = encodeContent('hello', 100)
  expect(() => decodeContent({ ...payload, bytes: 4 }, 100)).toThrow()
  expect(() => decodeContent({ ...payload, bytes: 6 }, 100)).toThrow()
  expect(() => decodeContent({ ...payload, bytes: 101 }, 100)).toThrow()
  expect(() => decodeContent({ ...payload, data: `${payload.data}!` }, 100)).toThrow()
  expect(() => decodeContent({ ...payload, data: 'AAAA' }, 100)).toThrow()
  expect(() => decodeContent({ ...payload, data: gzipSync(Buffer.from([255])).toString('base64'), bytes: 1 }, 100)).toThrow('UTF-8')
})
