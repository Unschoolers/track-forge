import { beforeEach, expect, it, vi } from 'vitest'
import { asTrackId } from '@/domain/model'
import { stepRaceTick, stepSoloReplayTick } from '@/domain/race/raceEngine'
import { createRace } from '@/domain/race/raceFactory'
import type { RaceState } from '@/domain/race/raceState'
import { replayRandom } from '@/domain/race/replayContract'
import { alternativeForkSupport, splitRoadContact } from '@/domain/race/splitRouteContact'
import { splitRoutes, splitSample } from '@/domain/race/splitRouteGeometry'
import { buildSplitCameraHints, planRivalSplit, rivalRouteGuidance } from '@/domain/race/splitRouteGuidance'
import { activeSplitContact, projectSplitProgress, transitionSplitArm } from '@/domain/race/splitRouteMotion'
import { resetOnSplit, restoreSplitFrame } from '@/domain/race/splitRouteRecovery'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { requireFixture } from '../fixtures/requireFixture'

vi.mock('@/domain/race/splitRouteContact', { spy: true })
vi.mock('@/domain/race/splitRouteGeometry', { spy: true })
vi.mock('@/domain/race/splitRouteGuidance', { spy: true })
vi.mock('@/domain/race/splitRouteMotion', { spy: true })
vi.mock('@/domain/race/splitRouteRecovery', { spy: true })

const splitHelpers = {
  splitRoutes, splitSample, activeSplitContact, splitRoadContact, alternativeForkSupport, transitionSplitArm,
  planRivalSplit, rivalRouteGuidance, projectSplitProgress, buildSplitCameraHints, resetOnSplit, restoreSplitFrame,
}
const splitKeys = ['splitArm', 'splitProgressIndex', 'splitPlan'] as const
const track = createStarterTrack(asTrackId('ordinary-path'), 1)
const path = buildRoadPath(track.points, track.terrain)
const controls = { player: { steering: 0, throttle: 1, braking: false } }

beforeEach(() => vi.clearAllMocks())

it.each([
  { name: 'a player race with AI rivals', step: stepRaceTick, rivals: true },
  { name: 'a solo replay', step: stepSoloReplayTick, rivals: false },
])('keeps split logic and vehicle fields out of $name', ({ step, rivals }) => {
  const created = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1 })
  const initial: RaceState = {
    ...created,
    phase: 'running',
    countdown: 0,
    vehicles: rivals ? created.vehicles : [requireFixture(created.vehicles[0])],
  }
  const random = replayRandom(123)
  for (const vehicle of initial.vehicles) Object.freeze(vehicle)
  const moved = step(initial, { tick: 1, controls }, random).state
  expect(requireFixture(moved.vehicles[0]).speed).toBeGreaterThan(0)
  expect(moved.vehicles.some(vehicle => !vehicle.player && vehicle.speed > 0)).toBe(rivals)

  const stalled: RaceState = {
    ...moved,
    elapsed: 2,
    vehicles: moved.vehicles.map(vehicle => vehicle.player ? { ...vehicle, stuckDuration: 2 } : vehicle),
  }
  const recovered = step(stalled, { tick: 2, controls }, random)
  expect(recovered.events).toContainEqual(expect.objectContaining({ type: 'vehicle-recovered', vehicleId: 'player' }))
  const manual = step(recovered.state, { tick: 3, controls, recoverPlayer: true }, random).state
  expect(manual.vehicles[0]?.manualRecoveryUntilTick).toBeGreaterThan(manual.tick)

  const allocatedKeys = [created, moved, recovered.state, manual].flatMap(state =>
    state.vehicles.flatMap(vehicle => splitKeys.filter(key => Object.hasOwn(vehicle, key))),
  )
  expect.soft([...new Set(allocatedKeys)]).toEqual([])
  for (const [name, helper] of Object.entries(splitHelpers)) {
    expect.soft(vi.mocked(helper).mock.calls.length, name).toBe(0)
  }
})
