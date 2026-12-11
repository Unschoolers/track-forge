import { afterEach, expect, it, vi } from 'vitest'
import { HttpRequest } from '@azure/functions'
import { clientVersion, requireCurrentClient } from './clientVersion.js'

const minimums = { github: '3648.2', play: '10050' }
afterEach(() => vi.unstubAllEnvs())

it.each(['github/3648.1', 'github/3647.99', 'play/10049', null, 'malformed'])('rejects an outdated or unidentified client: %s', header => {
  expect(clientVersion(header, minimums).required).toBe(true)
})

it.each(['github/3648.2', 'github/3648.10', 'github/3649.1', 'play/10050', 'play/10051'])('accepts the published minimum or newer: %s', header => {
  expect(clientVersion(header, minimums).required).toBe(false)
})

it('does not compare independent release channels or enforce an unpublished minimum', () => {
  expect(clientVersion('play/1', { github: '3648.2' }).required).toBe(false)
  expect(clientVersion('github/1.1', { play: '10050' }).required).toBe(false)
  expect(clientVersion(null, {}).required).toBe(false)
  expect(() => clientVersion('github/3648.2', { github: 'garbage' })).toThrow('Invalid release policy.')
})

it('returns HTTP 426 for an old client at the authenticated API boundary', () => {
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', '3648.2')
  const request = new HttpRequest({ method: 'GET', url: 'https://example.test', headers: { 'x-trackforge-client': 'github/3648.1' } })
  expect(() => requireCurrentClient(request)).toThrow(expect.objectContaining({ status: 426 }))
})
