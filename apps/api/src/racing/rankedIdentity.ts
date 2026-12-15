import { isCarId, type CarId } from '../../../../src/domain/carId.js'
import { digest, isDigest } from '../tracks/trackBackup.js'

/** Server-verified record category, never inferred from an uploaded ghost or a client time. */
export interface RankedCategory {
  readonly trackId: string
  readonly revision: string
  readonly physicsVersion: string
  readonly car: CarId
  readonly difficulty: 'easy' | 'normal' | 'hard'
  readonly mode: 'normal' | 'ghost' | 'time-trial'
  readonly routeKind: 'circuit' | 'point-to-point'
  readonly direction: 'forward' | 'reverse'
  readonly laps: number
  /** Canonical build hash from the verifier, not a client-supplied label. */
  readonly build: 'stock' | string
}
export function leaderboardIdentity(category: RankedCategory): string {
  if (!isDigest(category.trackId) || !isDigest(category.revision) ||
      !/^[a-zA-Z0-9._-]{1,64}$/.test(category.physicsVersion) || !isCarId(category.car) ||
      !['easy', 'normal', 'hard'].includes(category.difficulty) ||
      !['normal', 'ghost', 'time-trial'].includes(category.mode) ||
      !['circuit', 'point-to-point'].includes(category.routeKind) ||
      !['forward', 'reverse'].includes(category.direction) ||
      !Number.isSafeInteger(category.laps) || category.laps < 1 || category.laps > 99 ||
      (category.routeKind === 'point-to-point' && (category.laps !== 1 || category.direction !== 'forward')) ||
      (category.build !== 'stock' && !isDigest(category.build))) throw new Error('Invalid ranked category.')
  return digest(JSON.stringify([1, category.trackId, category.revision, category.physicsVersion,
    category.car, category.difficulty, category.mode, category.routeKind, category.direction, category.laps, category.build]))
}
