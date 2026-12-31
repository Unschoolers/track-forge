import { isCarId, type CarId } from '../carId.js'
import type { DriftRules, RouteKind, Vector2 } from '../model.js'
import { createDriftBuild, type DriftBuild } from './driftBuild.js'
import { decodeControls, type ReplayControl } from './replayContract.js'

export const DRIFT_PUBLICATION_PROOF_VERSION = 1
const PROOF_FIELD_COUNT = 4

export interface DriftPublicationProof {
  readonly version: typeof DRIFT_PUBLICATION_PROOF_VERSION
  readonly car: CarId
  readonly build: DriftBuild
  readonly controls: readonly ReplayControl[]
}

export interface DriftPublicationLayout extends DriftRules {
  readonly points: readonly Vector2[]
  readonly routeKind: RouteKind
}

export function decodeDriftPublicationProof(value: unknown): DriftPublicationProof | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const proof = value as Record<string, unknown>
  if (Object.keys(proof).length !== PROOF_FIELD_COUNT || proof.version !== DRIFT_PUBLICATION_PROOF_VERSION || !isCarId(proof.car)) return undefined
  try {
    const build = createDriftBuild(proof.build)
    const { controls } = decodeControls(proof.controls)
    return { version: DRIFT_PUBLICATION_PROOF_VERSION, car: proof.car, build, controls }
  } catch {
    return undefined
  }
}
