import { generateKeyPairSync } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { describeVerifiedRace, type VerifiedRace } from '../../src/racing/raceRecords.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { configuredGhostSigner, VerifiedGhostSigner, verifyGhostCertificate } from '../../src/verification/verifiedGhostCertificate.js'

const now = 1_800_000_000_000
const race: VerifiedRace = { userId: '111', sessionId: 'server-session-0001', finishedAt: now, timeMicros: 2_000_000,
  category: { trackId: digest('track'), revision: digest('revision'), physicsVersion: digest('physics'), car: 'blue',
    difficulty: 'normal', mode: 'time-trial', routeKind: 'circuit', direction: 'forward', laps: 1, build: 'stock' },
  frames: [{ t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
    { t: 2, x: 100, y: 0, z: 0, angle: 0, structureRunId: null }] }

afterEach(() => vi.unstubAllEnvs())

it('authenticates only exact server-issued ghost, owner, revision, physics and proof', () => {
  const signer = new VerifiedGhostSigner(generateKeyPairSync('ed25519').privateKey)
  const { record, content } = describeVerifiedRace(race, now)
  const certificate = signer.certify(record, digest('controls'))
  const signed = { ...record, certificate }
  const key = signer.publicVerificationKey()
  expect(signer.certify(record, digest('controls'))).toEqual(certificate)
  expect(verifyGhostCertificate(signed, content, key)).toBe(true)
  expect(verifyGhostCertificate(record, content, key)).toBe(false)
  expect(verifyGhostCertificate(signed, content, generateKeyPairSync('ed25519').publicKey)).toBe(false)
  for (const changed of [{ ...signed, userId: '222' }, { ...signed, sessionId: 'server-session-0002' },
    { ...signed, category: { ...signed.category, revision: digest('different') } },
    { ...signed, category: { ...signed.category, physicsVersion: digest('different') } },
    { ...signed, certificate: { ...certificate, proofHash: digest('altered') } },
    { ...signed, ghostDigest: digest(`${content} `), ghostBytes: Buffer.byteLength(`${content} `) }]) {
    expect(verifyGhostCertificate(changed, content, key)).toBe(false)
  }
})

it('requires a provisioned Ed25519 key and never generates an emergency signing key', () => {
  vi.stubEnv('TRACKFORGE_GHOST_SIGNING_KEY', undefined)
  expect(() => configuredGhostSigner()).toThrow('signing is unavailable')
  vi.stubEnv('TRACKFORGE_GHOST_SIGNING_KEY', 'invalid')
  expect(() => configuredGhostSigner()).toThrow('signing is unavailable')
  const pair = generateKeyPairSync('ed25519')
  vi.stubEnv('TRACKFORGE_GHOST_SIGNING_KEY', pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'))
  expect(configuredGhostSigner().id).toBe(new VerifiedGhostSigner(pair.privateKey).id)
})
