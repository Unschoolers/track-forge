import type { RankedCategory } from './rankedIdentity.js'

export interface VerifiedGhostCertificate {
  readonly version: 1
  readonly keyId: string
  readonly proofHash: string
  readonly signature: string
}

export interface RankedRecord {
  readonly id: string
  readonly leaderboardId: string
  readonly kind: 'verified-best'
  readonly userId: string
  readonly category: RankedCategory
  readonly sessionId: string
  readonly finishedAt: number
  readonly timeMicros: number
  readonly ghostDigest: string
  readonly ghostBytes: number
  /** Older private preview rows may predate server certificates. */
  readonly certificate?: VerifiedGhostCertificate
}
