import {
  createDriftBuild, DEFAULT_DRIFT_BUILD, DRIFT_ATTRIBUTES, DRIFT_BUDGET, DRIFT_MAX, DRIFT_MIN,
  type DriftAttribute, type DriftBuild,
} from '@/domain/race/driftBuild'

// Spread adjacent enumeration indexes across the unsigned 32-bit range.
const GOLDEN_RATIO_HASH_MULTIPLIER = 0x9e3779b1

function appendBuilds(builds: DriftBuild[], build: DriftBuild, attributes: readonly DriftAttribute[], budget: number): void {
  const [attribute, ...remaining] = attributes
  if (attribute === undefined) {
    builds.push(createDriftBuild(build))
    return
  }

  const maxPoints = Math.min(DRIFT_MAX, budget - remaining.length * DRIFT_MIN)
  for (let points = DRIFT_MIN; points <= maxPoints; points++) {
    appendBuilds(builds, { ...build, [attribute]: points }, remaining, budget - points)
  }
}

export function enumerateDriftBuilds(): DriftBuild[] {
  const builds: DriftBuild[] = []
  appendBuilds(builds, DEFAULT_DRIFT_BUILD, DRIFT_ATTRIBUTES, DRIFT_BUDGET)
  return builds
}

interface Candidate {
  readonly build: DriftBuild
  readonly tieOrder: number
  nearestDistance: number
}

function squaredDistance(left: DriftBuild, right: DriftBuild): number {
  // This inner loop runs millions of times for a full Garage sweep.
  const steering = left.steering - right.steering
  const grip = left.rearGrip - right.rearGrip
  const power = left.power - right.power
  const braking = left.braking - right.braking
  return steering * steering + grip * grip + power * power + braking * braking
}

function takeFarthest(candidates: Set<Candidate>, previous: DriftBuild): Candidate {
  let farthest: Candidate | undefined
  for (const candidate of candidates) {
    if (candidate.nearestDistance > 1) {
      candidate.nearestDistance = Math.min(candidate.nearestDistance, squaredDistance(candidate.build, previous))
    }
    if (farthest === undefined || candidate.nearestDistance > farthest.nearestDistance) farthest = candidate
  }
  if (farthest === undefined) throw new Error('No Drift builds left to sample')
  candidates.delete(farthest)
  return farthest
}

/** Start from stock and keep filling the largest gap, with deterministic distance ties. */
export function sampleDriftBuilds(limit?: number): DriftBuild[] {
  const builds = enumerateDriftBuilds()
  const count = limit ?? builds.length
  if (!Number.isInteger(count) || count < 1 || count > builds.length) {
    throw new RangeError(`Drift build sample count must be an integer from 1 to ${builds.length}`)
  }

  const candidates = new Set(builds
    .map((build, index) => ({
      build, nearestDistance: Infinity, tieOrder: Math.imul(index, GOLDEN_RATIO_HASH_MULTIPLIER) >>> 0,
    }))
    .filter(({ build }) => squaredDistance(build, DEFAULT_DRIFT_BUILD) > 0)
    .sort((left, right) => left.tieOrder - right.tieOrder))
  let previous = DEFAULT_DRIFT_BUILD
  const sample = [previous]
  while (sample.length < count) {
    const next = takeFarthest(candidates, previous)
    previous = next.build
    sample.push(previous)
    // Distinct integer builds are at least one point apart. Only distance ties remain.
    if (next.nearestDistance === 1) {
      return sample.concat(Array.from(candidates, candidate => candidate.build).slice(0, count - sample.length))
    }
  }
  return sample
}
