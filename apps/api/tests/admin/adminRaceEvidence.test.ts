import { expect, it } from 'vitest'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { emptyDriverProgress, issueDriverRace, finishDriverRace, type DriverRaceSetup, type DriverReceipt } from '../../src/progression/driverProgress.js'
import { listRaceEvidence, raceEvidence } from '../../src/admin/races/raceEvidence.js'

const course = 'v3:0123456789abcdef'
const now = 100_000
const setup: DriverRaceSetup = { course, masteryEligible: true, car: 'red', difficulty: 'hard', mode: 'ghost',
  personalGhost: false, ghostOrigin: 'creator', ghostTime: 30, personalGhostTime: 25 }
const owner = '12345'

it('projects the actual ghost reward and mastery decision without re-awarding XP', () => {
  const issued = issueDriverRace(emptyDriverProgress(), setup, now)
  const raceId = issued.active?.id ?? ''
  const progress = finishDriverRace(issued, raceId, { elapsedMs: 20_000, playerTime: 20,
    competitiveWin: false, recoveryFree: true, ghostBeaten: true }, now + 25_000)
  const receipt = requireFixture(progress.receipts[0])
  const before = structuredClone(progress)
  const evidence = raceEvidence(progress, raceId, now + 26_000)
  expect(evidence).toMatchObject({ status: 'confirmed', verification: 'authorization-and-sanity-check',
    xp: receipt.xp, newStars: receipt.newStars, breakdown: receipt.breakdown,
    finish: { ghostMastery: 'awarded', ghostTime: 30, personalGhostTime: 25, playerTime: 20,
      masteryBefore: receipt.details?.masteryBefore, masteryAfter: receipt.details?.masteryAfter } })
  expect(raceEvidence(progress, raceId, now + 27_000)).toEqual(evidence)
  expect(progress).toEqual(before)
})

it('distinguishes active, expired, missing and legacy evidence without exporting the active identifier', () => {
  const issued = issueDriverRace(emptyDriverProgress(), setup, now)
  const id = issued.active?.id ?? ''
  const list = listRaceEvidence(issued, { owner }, now)
  expect(list.authorization).toMatchObject({ status: 'authorization-active', course })
  expect(JSON.stringify(list)).not.toContain(id)
  expect(raceEvidence(issued, id, now + 30 * 60_000)).toMatchObject({ status: 'authorization-expired' })
  expect(raceEvidence(undefined, id, now)).toMatchObject({ status: 'not-recorded' })
  const receipt: DriverReceipt = { raceId: id, xp: 0, newStars: 0, totalXp: 100 }
  expect(raceEvidence({ ...emptyDriverProgress(), receipts: [receipt] }, id, now)).toMatchObject({
    status: 'confirmed', xp: 0, newStars: 0, breakdown: null, finish: null,
  })
})

it('paginates retained receipts in commit order and rejects stale or different-player cursors', () => {
  const receipts = Array.from({ length: 32 }, (_, index) => ({
    raceId: String(index), xp: index, newStars: 0, totalXp: index,
  }))
  const progress = { ...emptyDriverProgress(), receipts }
  const first = listRaceEvidence(progress, { owner }, now)
  expect(first).toMatchObject({ retentionLimit: 32, retainedCount: 32, matchingCount: 32 })
  expect(first.receipts).toHaveLength(25)
  expect(first.receipts[0]?.raceId).toBe('31')
  const cursor = first.nextCursor ?? ''
  const second = listRaceEvidence(progress, { owner, cursor }, now)
  expect(second.receipts.map(item => item.raceId)).toEqual(['6', '5', '4', '3', '2', '1', '0'])
  expect(second.nextCursor).toBeNull()
  expect(() => listRaceEvidence(progress, { owner: '67890', cursor }, now)).toThrow('Race history changed')
  expect(() => listRaceEvidence({ ...progress, receipts: receipts.slice(1) }, { owner, cursor }, now)).toThrow('Race history changed')
  expect(listRaceEvidence(progress, { owner, course }, now).receipts).toEqual([])
})
