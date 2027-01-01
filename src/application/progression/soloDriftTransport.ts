import type { CarId } from '@/domain/carId'
import { DRIFT_MASTERY_STAR_COUNT, validDriftMastery, type DriftMastery } from '@/domain/progression/driftMastery'
import { DRIVER_XP } from '@/domain/progression/driverXp'
import type { DriftBuild } from '@/domain/race/driftBuild'
import { normalizeDriftGeometry, street } from '@/domain/race/driftLayouts'
import { decodeDriftPublicationProof, DRIFT_PUBLICATION_PROOF_VERSION, type DriftPublicationLayout, type DriftPublicationProof } from '@/domain/race/driftPublicationProof'
import { driftScore } from '@/domain/race/mixedCup'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'
import type { CloudAccountRequest } from './cloudAccountAccess'
import { decodeCareerRaceId } from './driverRaceTransport'

export type DriftVerification =
  | { readonly kind: 'pending'; readonly raceId: string; readonly retrying?: true }
  | { readonly kind: 'confirmed'; readonly receipt: SoloDriftReceipt; readonly refreshFailed?: true }
  | { readonly kind: 'unavailable'; readonly message: string }

interface SoloStart {
  readonly layout: DriftPublicationLayout
  readonly car: CarId
  readonly build: DriftBuild
}

export interface SoloDriftFinish {
  readonly layout: DriftPublicationLayout
  readonly raceId: string
  readonly proof: DriftPublicationProof
}

export interface SoloDriftReceipt {
  readonly mastery?: DriftMastery
  readonly raceId: string
  readonly course: string
  readonly car: CarId
  readonly score: number
  readonly stars: number
  readonly newStars: number
  readonly xp: number
}

export interface SoloDriftClient {
  start(input: SoloStart, signal: AbortSignal): Promise<string>
  finish(input: SoloDriftFinish): Promise<SoloDriftReceipt>
}

/** Only the canonical cone corridor and rules leave the device. */
export function driftProofLayout({ routeKind, laps, seconds, points }: DriftPublicationLayout): DriftPublicationLayout {
  return { routeKind, laps, seconds, points: points.map(({ x, y }) => ({ x, y })) }
}

export function decodePendingDrift(value: Record<string, unknown>): SoloDriftFinish {
  const raceId = decodeCareerRaceId(value)
  const proof = decodeDriftPublicationProof(value.proof)
  if (!proof) throw new Error('Invalid saved Drift inputs.')
  return { raceId, proof, layout: driftProofLayout(normalizeDriftGeometry(value.layout)) }
}

export function hasNewerDriftProof({ proof }: Record<string, unknown>): boolean {
  return typeof proof === 'object' && proof !== null && 'version' in proof &&
    typeof proof.version === 'number' && proof.version > DRIFT_PUBLICATION_PROOF_VERSION
}

function starCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= DRIFT_MASTERY_STAR_COUNT
}

function checkRun(value: unknown, { raceId, layout, proof }: SoloDriftFinish): asserts value is Record<string, unknown> & { course: string } {
  const course = driftMasteryCourse({ ...layout, points: street(layout.points) })
  if (!value || typeof value !== 'object' || decodeCareerRaceId(value) !== raceId ||
      !('course' in value) || value.course !== course || !('car' in value) || value.car !== proof.car) {
    throw new Error('Drift verification belongs to a different run.')
  }
}

function confirmedMastery(value: unknown, stars: number, car: CarId, score: number): DriftMastery | undefined {
  // Receipts saved before objective-level feedback were just totals.
  if (value === undefined) return
  if (!validDriftMastery(value) || value.stars !== stars || (value.soloBests?.[car] ?? 0) < score) {
    throw new Error('Inconsistent Drift mastery receipt.')
  }
  return value
}

function verifiedTotals(value: Record<string, unknown>) {
  if (!driftScore(value.score) || !starCount(value.stars) || (value.score > 0 && !value.stars) ||
      !starCount(value.newStars) || value.newStars > value.stars || (!value.score && value.newStars > 0)) {
    throw new Error('Invalid verified Drift result.')
  }
  const { score, stars, newStars } = value
  const xp = newStars * DRIVER_XP.masteryStar + (newStars && stars === DRIFT_MASTERY_STAR_COUNT ? DRIVER_XP.fullMastery : 0)
  if (value.xp !== xp) throw new Error('Invalid Drift XP receipt.')
  return { score, stars, newStars, xp }
}

function receipt(value: unknown, finish: SoloDriftFinish): SoloDriftReceipt {
  checkRun(value, finish)
  const { score, stars, newStars, xp } = verifiedTotals(value)
  const mastery = confirmedMastery(value.mastery, stars, finish.proof.car, score)
  return { raceId: finish.raceId, course: value.course, car: finish.proof.car, score, stars, newStars, xp,
    ...(mastery ? { mastery } : {}) }
}

function post(input: SoloStart | SoloDriftFinish): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }
}

export function createSoloDriftClient(request: CloudAccountRequest): SoloDriftClient {
  return {
    start: (input, signal) => request('driver-drift-start', post(input),
      async response => decodeCareerRaceId(await response.json()), signal),
    finish: input => request('driver-drift-finish', post(input), async response => receipt(await response.json(), input)),
  }
}
