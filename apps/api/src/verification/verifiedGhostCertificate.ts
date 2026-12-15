import { HTTP_STATUS } from '../http/httpStatus.js'
import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto'
import { HttpError } from '../http/http.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import type { RankedRecord, VerifiedGhostCertificate } from '../racing/rankedRecordTypes.js'

export type { VerifiedGhostCertificate } from '../racing/rankedRecordTypes.js'

function keyId(publicKey: KeyObject): string {
  return digest(publicKey.export({ type: 'spki', format: 'der' }).toString('base64'))
}

/** Fixed ordered statement binds the immutable ghost to the exact proof,
 * category, owner, session and recorded time. Never sign a client DTO. */
function statement(record: RankedRecord, proofHash: string, signerId: string): string {
  return JSON.stringify(['trackforge-verified-ghost', 1, signerId, record.id, record.userId,
    record.leaderboardId, record.category.trackId, record.category.revision, record.category.physicsVersion,
    record.category.car, record.category.mode, record.category.difficulty, record.category.routeKind,
    record.category.direction, record.category.laps, record.category.build, record.sessionId,
    record.finishedAt, record.timeMicros, record.ghostDigest, record.ghostBytes, proofHash])
}

export class VerifiedGhostSigner {
  private readonly publicKey: KeyObject
  readonly id: string

  constructor(private readonly privateKey: KeyObject) {
    if (privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Invalid verified ghost signing key.')
    this.publicKey = createPublicKey(privateKey)
    this.id = keyId(this.publicKey)
  }

  certify(record: RankedRecord, proofHash: string): VerifiedGhostCertificate {
    if (!isDigest(proofHash)) throw new Error('Invalid verified proof hash.')
    return { version: 1, keyId: this.id, proofHash,
      signature: sign(null, Buffer.from(statement(record, proofHash, this.id)), this.privateKey).toString('base64') }
  }

  publicVerificationKey(): KeyObject { return this.publicKey }
}

/** The public key comes from trusted server configuration, never the ghost. */
export function verifyGhostCertificate(record: RankedRecord, content: string, trustedKey: KeyObject): boolean {
  const certificate = record.certificate
  if (trustedKey.type !== 'public' || trustedKey.asymmetricKeyType !== 'ed25519' || !certificate ||
      certificate.version !== 1 || certificate.keyId !== keyId(trustedKey) || !isDigest(certificate.proofHash) ||
      typeof certificate.signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(certificate.signature) ||
      record.ghostDigest !== digest(content) || record.ghostBytes !== Buffer.byteLength(content, 'utf8')) return false
  const signature = Buffer.from(certificate.signature, 'base64')
  return signature.length === 64 && signature.toString('base64') === certificate.signature &&
    verify(null, Buffer.from(statement(record, certificate.proofHash, certificate.keyId)), trustedKey, signature)
}

/** Required production credential, not a rollout switch. No self-signed or
 * ephemeral key fallback. Key material is never included in logs or records. */
export function configuredGhostSigner(): VerifiedGhostSigner {
  try {
    const encoded = process.env.TRACKFORGE_GHOST_SIGNING_KEY
    if (!encoded || encoded.length > 4096) throw new Error('Missing signing key.')
    return new VerifiedGhostSigner(createPrivateKey({ key: Buffer.from(encoded, 'base64'), type: 'pkcs8', format: 'der' }))
  } catch {
    throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Verified ghost signing is unavailable.')
  }
}
