import { decodeCupPublicationPolicy, type CupPublicationPolicy } from '../../../src/domain/race/cupPublicationPolicy.js'
import { clientVersion } from './clientVersion.js'
import { HttpError } from './http.js'

// Frontend run 4030 tested the merged private practice client and all prerequisite
// Cup consumers. Earlier GitHub builds cannot be certified by an older floor.
const FIRST_COMPATIBLE_GITHUB_BUILD = '4030.1'

/** Both distribution channels need an enforced floor; an unset channel is
 * intentionally accepted by the ordinary version policy during migration. */
export function cupPublicationReleasePolicy(): CupPublicationPolicy | null {
  if (process.env.TRACKFORGE_ENABLED !== 'true') return null
  const policy = decodeCupPublicationPolicy({
    github: process.env.TRACKFORGE_MIN_GITHUB_BUILD,
    play: process.env.TRACKFORGE_MIN_PLAY_VERSION_CODE,
  })
  if (!policy || clientVersion('github/' + policy.github, { github: FIRST_COMPATIBLE_GITHUB_BUILD }).required) return null
  if (clientVersion('github/' + policy.github, policy).required ||
      clientVersion('play/' + policy.play, policy).required) return null
  return policy
}

/** This checks configuration and explicit operator acknowledgment, not
 * Play/GitHub distribution or physical-device attestation. */
export function requireCupPublicationRelease(body: Record<string, unknown>): void {
  const current = cupPublicationReleasePolicy()
  if (!current) throw new HttpError(409, 'Both compatible client minimum versions must be enforced before publishing.')
  const confirmed = decodeCupPublicationPolicy(body.releasePolicy)
  if (confirmed?.github !== current.github || confirmed.play !== current.play || body.releaseVerified !== true)
    throw new HttpError(409, 'Confirm the current release policy and completed rollout checks.')
}
