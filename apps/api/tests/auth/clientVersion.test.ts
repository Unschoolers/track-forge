import { afterEach, expect, it, vi } from 'vitest'
import { HttpRequest } from '@azure/functions'
import { clientVersion, requireCurrentClient } from '../../src/auth/clientVersion.js'

const minimums = { github: '3648.2', play: '10050' }
afterEach(() => vi.unstubAllEnvs())

it.each(['github/3648.1', 'github/3647.99', 'play/10049', null, 'malformed'])('rejects an outdated or unidentified client: %s', header => {
  expect(clientVersion(header, minimums).required).toBe(true)
})

it.each(['github/3648.2', 'github/3648.10', 'github/3649.1', 'play/10050', 'play/10051'])('accepts the published minimum or newer: %s', header => {
  expect(clientVersion(header, minimums).required).toBe(false)
})

it('keeps release channels independent and identifies an unreleased Play channel', () => {
  expect(clientVersion('play/1', { github: '3648.2' })).toEqual({ required: true, unreleased: true })
  expect(clientVersion('github/1.1', { play: '10050' }).required).toBe(false)
  expect(clientVersion(null, {}).required).toBe(false)
  expect(() => clientVersion('github/3648.2', { github: 'garbage' })).toThrow('Invalid release policy.')
})

it('returns HTTP 426 for an old client at the authenticated API boundary', () => {
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', '3648.2')
  const request = new HttpRequest({ method: 'GET', url: 'https://example.test', headers: { 'x-trackforge-client': 'github/3648.1' } })
  expect(() => requireCurrentClient(request)).toThrow(expect.objectContaining({ status: 426 }))
})

it('blocks unreleased Play online access without affecting GitHub APK or EXE, then enforces the first real Play minimum', () => {
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', '4040.1')
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', '')
  const requestFor = (header: string) => new HttpRequest({ method: 'GET', url: 'https://example.test', headers: { 'x-trackforge-client': header } })
  expect(() => requireCurrentClient(requestFor('github/4040.1'))).not.toThrow()
  expect(() => requireCurrentClient(requestFor('play/10050'))).toThrow(expect.objectContaining({ status: 503 }))
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', '10050')
  expect(() => requireCurrentClient(requestFor('play/10049'))).toThrow(expect.objectContaining({ status: 426 }))
  expect(() => requireCurrentClient(requestFor('play/10050'))).not.toThrow()
})

it('keeps Steam online release and version enforcement independent of GitHub and Play', () => {
  const configured = { ...minimums, steam: '3700.1' }
  expect(clientVersion('steam/3700.1', minimums)).toEqual({ required: true, unreleased: true })
  expect(clientVersion('steam/3700.1', {})).toEqual({ required: true, unreleased: true })
  expect(clientVersion('steam/3700.1', configured)).toEqual({ required: false, minimum: '3700.1' })
  expect(clientVersion('steam/3699.99', configured).required).toBe(true)
  expect(clientVersion('github/3648.2', configured).required).toBe(false)
  expect(clientVersion('play/10050', configured).required).toBe(false)
  expect(() => clientVersion('steam/3700.1', { steam: 'invalid' })).toThrow('Invalid release policy.')
})
