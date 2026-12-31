// @vitest-environment node
import { expect, it } from 'vitest'
import { circuit } from '@/domain/race/driftLayouts'
import { encodeTrackFile } from '@/domain/track/trackFile'
import { comparisonScopes } from '../../qa/optimization/cupLineComparison'
import { splitStage } from '../fixtures/splitStage'

const race = encodeTrackFile(splitStage())
const drift = JSON.stringify(circuit)

it('compares stock lines for the same car and respects the separate Drift lap count and clock', async () => {
  const [first, second] = await comparisonScopes(race, drift, 'green', 1)
  expect(first).toMatchObject({ index: 0, car: 'green', settings: { laps: 1 } })
  expect(second).toMatchObject({ index: 1, car: 'green', settings: { laps: circuit.laps }, driftSeconds: circuit.seconds })
})

it('rejects an unknown car, multi-lap stage and overlong Cup circuit before starting the search', async () => {
  await expect(comparisonScopes(race, drift, 'grey', 1)).rejects.toThrow('car')
  await expect(comparisonScopes(race, drift, 'blue', 2)).rejects.toThrow('lap count')
  await expect(comparisonScopes(race, JSON.stringify({ ...circuit, laps: 6 }), 'blue', 1)).rejects.toThrow('lap count')
})
