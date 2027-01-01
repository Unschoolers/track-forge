import { expect, it } from 'vitest'
import { createSoloDriftClient, decodePendingDrift, driftProofLayout, type SoloDriftFinish } from '@/application/progression/soloDriftTransport'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import { sprint } from '@/domain/race/driftLayouts'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'

const raceId = '00000000-0000-4000-8000-000000000000'
const finish: SoloDriftFinish = {
  raceId, layout: driftProofLayout(sprint),
  proof: { car: 'blue', version: 1, build: DEFAULT_DRIFT_BUILD, controls: [[1, 0, 1, 0, 0]] },
}
const response = { raceId, course: driftMasteryCourse(sprint), car: 'blue', score: 1400, stars: 5, newStars: 1, xp: 750 }

function client(changes: Record<string, unknown>) {
  return createSoloDriftClient(async (_path, _init, decode) => decode(Response.json({ ...response, ...changes }), 'driver'))
}

it('restores only canonical layouts and valid input tapes', () => {
  expect(decodePendingDrift({ ...finish })).toEqual(finish)
  expect(() => decodePendingDrift({ ...finish, proof: { ...finish.proof, controls: [] } })).toThrow()
  expect(() => decodePendingDrift({ ...finish, layout: { ...finish.layout, points: [] } })).toThrow()
})

it('accepts the one-time fifth star bonus and subsequent zero XP receipts', async () => {
  await expect(client({}).finish(finish)).resolves.toEqual(response)
  await expect(client({ score: 0, stars: 0, newStars: 0, xp: 0 }).finish(finish)).resolves.toMatchObject({ score: 0, xp: 0 })
  await expect(client({ newStars: 0, xp: 0 }).finish(finish)).resolves.toMatchObject({ newStars: 0, xp: 0 })
})

it.each([{ car: 'red' }, { raceId: '00000000-0000-4000-8000-000000000001' }, { course: 'other' },
  { score: 0 }, { stars: 6 }, { newStars: 6 }, { xp: 250 }, { newStars: 0, xp: 500 },
])('never acknowledges a mismatch or invalid reward %j', async changes => {
  await expect(client(changes).finish(finish)).rejects.toThrow()
})

it('retains the exact verified objectives and rejects mismatched car bests or ranks', async () => {
  const mastery = { stars: 3, bestScore: 1400, soloBests: { blue: 1400 }, clean: true, skill: true }
  const result = { stars: 3, newStars: 3, xp: 750, mastery }
  await expect(client(result).finish(finish)).resolves.toMatchObject(result)
  await expect(client({ ...result, stars: 4 }).finish(finish)).rejects.toThrow('mastery')
  await expect(client({ ...result, mastery: { ...mastery, soloBests: { red: 1400 } } }).finish(finish)).rejects.toThrow('mastery')
})
