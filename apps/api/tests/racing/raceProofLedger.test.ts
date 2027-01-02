import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { RaceProofSessions, MAX_RANKED_ATTEMPTS, MAX_RANKED_SESSIONS_PER_DAY, parseRankedProof, type RaceProofLedger, type RaceProofLedgerStore } from '../../src/racing/raceProofLedger.js'
import { digest } from '../../src/tracks/trackBackup.js'
import type { RaceProofSession } from '../../src/verification/replayVerification.js'

const now = Date.UTC(2026, 11, 6, 12)
const makeSession = (userId = '111', issuedAt = now): RaceProofSession => ({
  sessionId: randomUUID(), userId, trackId: digest('track'), revision: digest('revision'), physicsVersion: digest('physics'),
  issuedAt, expiresAt: issuedAt + 15 * 60_000, setup: { car: 'blue', laps: 1, seed: 123 },
})
const proof = (session: RaceProofSession, controls: unknown = [[120, 0, 1, 0, 0]]) =>
  JSON.stringify({ version: 1, sessionId: session.sessionId, controls })
const receipt = { leaderboardId: digest('board'), timeMicros: 2_000_000 }
function fixture() {
  const rows = new Map<string, { ledger: RaceProofLedger; etag: string }>()
  let version = 0
  const store: RaceProofLedgerStore = {
    async read(userId) { return structuredClone(rows.get(userId) ?? null) },
    async write(ledger, etag) {
      if (rows.get(ledger.userId)?.etag !== etag) return false
      rows.set(ledger.userId, { ledger: structuredClone(ledger), etag: String(++version) })
      return true
    },
  }
  const service = new RaceProofSessions(store)
  async function claim(userId: string, sessionId: string, raw: string, receivedAt: number) {
    const input = parseRankedProof(sessionId, raw)
    const prepared = await service.prepareClaim(userId, input, receivedAt, receivedAt)
    if (prepared.status === 'complete') return prepared
    const acquired = await prepared.claim(receivedAt)
    if (acquired) return { status: 'verify' as const, ...acquired }
    const refreshed = await service.prepareClaim(userId, input, receivedAt, receivedAt)
    if (refreshed.status === 'complete') return refreshed
    throw new Error('Expected the competing claim to be visible.')
  }
  return { service, claim, rows }
}

it('binds one canonical proof, prevents concurrent claims and returns an identical completed receipt', async () => {
  const { service, claim, rows } = fixture()
  const session = makeSession()
  await service.issue(session, now)
  await expect(claim('222', session.sessionId, proof(session), now + 3000)).rejects.toMatchObject({ status: 404 })
  const results = await Promise.allSettled([
    claim('111', session.sessionId, proof(session), now + 3000),
    claim('111', session.sessionId, proof(session), now + 3000),
  ])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(results).toContainEqual({ status: 'rejected', reason: expect.objectContaining({ status: 409, reason: 'verification-in-progress' }) })
  const claimed = results.find(result => result.status === 'fulfilled')
  if (claimed?.value.status !== 'verify') throw new Error('Missing successful claim.')
  await expect(claim('111', session.sessionId, proof(session, [[121, 0, 1, 0, 0]]), now + 4000))
    .rejects.toMatchObject({ status: 409, reason: 'proof-mismatch' })
  await service.finish('111', session.sessionId, claimed.value.leaseId, now + 5000, receipt)
  await service.finish('111', session.sessionId, claimed.value.leaseId, now + 5000, receipt)
  await expect(claim('111', session.sessionId, proof(session, [[60, 0, 1, 0, 0], [60, 0, 1, 0, 0]]), now + 6000))
    .resolves.toEqual({ status: 'complete', receipt })
  await expect(claim('111', session.sessionId, proof(session), session.expiresAt + 1)).resolves.toEqual({ status: 'complete', receipt })
  expect(rows.get('111')?.ledger.entries).toHaveLength(1)
  expect(JSON.stringify(rows.get('111'))).not.toContain('"controls"')
})

it('keeps the first received timestamp on retry and rejects stale workers', async () => {
  const { service, claim } = fixture()
  const session = makeSession()
  await service.issue(session, now)
  const first = await claim('111', session.sessionId, proof(session), now + 3000)
  const second = await claim('111', session.sessionId, proof(session), now + 63_000)
  if (first.status !== 'verify' || second.status !== 'verify') throw new Error('Missing claim.')
  expect(second.receivedAt).toBe(first.receivedAt)
  expect(second.leaseId).not.toBe(first.leaseId)
  await expect(service.finish('111', session.sessionId, first.leaseId, now + 64_000, receipt))
    .rejects.toMatchObject({ status: 409, reason: 'verification-contention' })
  await service.finish('111', session.sessionId, second.leaseId, now + 64_000, 'rejected')
  await expect(claim('111', session.sessionId, proof(session), now + 65_000))
    .rejects.toMatchObject({ status: 409, reason: 'proof-rejected' })
})

it('bounds retries and refuses expired, malformed or unissued proofs', async () => {
  const { service, claim } = fixture()
  const session = makeSession()
  await service.issue(session, now)
  await expect(claim('111', session.sessionId, proof(session, [[1, 2, 0, 0, 0]]), now + 3000)).rejects.toMatchObject({ status: 400 })
  for (let attempt = 0; attempt < MAX_RANKED_ATTEMPTS; attempt++) {
    await expect(claim('111', session.sessionId, proof(session), now + 3000 + attempt * 60_000)).resolves.toMatchObject({ status: 'verify' })
  }
  await expect(claim('111', session.sessionId, proof(session), now + 3000 + MAX_RANKED_ATTEMPTS * 60_000))
    .rejects.toMatchObject({ status: 429, reason: 'attempts-exhausted' })
  await expect(claim('111', session.sessionId, proof(session), session.expiresAt))
    .rejects.toMatchObject({ status: 409, reason: 'session-expired' })
  const unknown = makeSession()
  await expect(claim('111', unknown.sessionId, proof(unknown), now + 3000)).rejects.toMatchObject({ status: 404 })
})

it('enforces daily issuance under contention, preserves midnight sessions and prunes older history', async () => {
  const { service, claim, rows } = fixture()
  const lastMinute = Date.UTC(2026, 11, 6, 23, 59)
  const session = makeSession('111', lastMinute)
  await service.issue(session, lastMinute)
  await service.issue(session, lastMinute)
  for (let i = 1; i < MAX_RANKED_SESSIONS_PER_DAY - 1; i++) await service.issue(makeSession('111', lastMinute), lastMinute)
  const last = await Promise.allSettled([service.issue(makeSession('111', lastMinute), lastMinute), service.issue(makeSession('111', lastMinute), lastMinute)])
  expect(last.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(rows.get('111')?.ledger.entries).toHaveLength(MAX_RANKED_SESSIONS_PER_DAY)
  await expect(service.issue(makeSession('111', lastMinute), lastMinute)).rejects.toMatchObject({ status: 429 })
  const tomorrow = lastMinute + 120_000
  await service.issue(makeSession('111', tomorrow), tomorrow)
  await expect(claim('111', session.sessionId, proof(session), tomorrow)).resolves.toMatchObject({ status: 'verify' })
  expect(rows.get('111')?.ledger.entries).toHaveLength(MAX_RANKED_SESSIONS_PER_DAY + 1)
  const later = tomorrow + 86_400_000
  await service.issue(makeSession('111', later), later)
  expect(rows.get('111')?.ledger.entries).toHaveLength(2)
})

it('persists and claims sessions for a guest player ID while rejecting malformed IDs', async () => {
  const { service, claim } = fixture()
  const userId = `guest_${'a'.repeat(32)}`
  const session = makeSession(userId)
  await service.issue(session, now)
  await expect(claim(userId, session.sessionId, proof(session), now + 3000)).resolves.toMatchObject({ status: 'verify' })
  await expect(service.issue(makeSession('guest_bad'), now)).rejects.toThrow('Invalid race ledger context.')
})

it('keeps a last-second claim recoverable while its receipt is being written without granting a late attempt', async () => {
  const { service, claim, rows } = fixture()
  const session = makeSession()
  await service.issue(session, now)
  const first = await claim('111', session.sessionId, proof(session), session.expiresAt - 1)
  if (first.status !== 'verify') throw new Error('Expected a claim')
  await expect(claim('111', session.sessionId, proof(session), session.expiresAt))
    .rejects.toMatchObject({ reason: 'verification-in-progress' })
  await service.finish('111', session.sessionId, first.leaseId, session.expiresAt + 100, receipt)
  await expect(claim('111', session.sessionId, proof(session), session.expiresAt + 200))
    .resolves.toEqual({ status: 'complete', receipt })
  expect(rows.get('111')?.ledger.entries[0]?.submission?.attempts).toBe(1)
})
