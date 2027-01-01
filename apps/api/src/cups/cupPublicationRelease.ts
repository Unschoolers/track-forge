import { HTTP_STATUS } from '../http/httpStatus.js'
import { decodeCupPublicationPolicy, type CupPublicationPolicy } from '../../../../src/domain/race/cupPublicationPolicy.js'
import { clientVersion } from '../auth/clientVersion.js'
import { HttpError } from '../http/http.js'

// Frontend run 4030 tested the merged private practice client and all prerequisite
// Cup consumers. Earlier GitHub builds cannot be certified by an older floor.
const FIRST_COMPATIBLE_GITHUB_BUILD = '4030.1'

/** GitHub APK and EXE share one enforced floor. An unset Play minimum means
 * Play online access is unreleased once the GitHub floor is active. */
export function cupPublicationReleasePolicy(): CupPublicationPolicy | null {
  if (process.env.TRACKFORGE_ENABLED !== 'true') return null
  const policy = decodeCupPublicationPolicy({
    github: process.env.TRACKFORGE_MIN_GITHUB_BUILD,
    play: process.env.TRACKFORGE_MIN_PLAY_VERSION_CODE || null,
  })
  if (!policy || clientVersion(`github/${policy.github}`, { github: FIRST_COMPATIBLE_GITHUB_BUILD }).required) return null
  const minimums = { github: policy.github, play: policy.play ?? undefined }
  if (clientVersion(`github/${policy.github}`, minimums).required ||
      (policy.play !== null && clientVersion(`play/${policy.play}`, minimums).required)) return null
  return policy
}

/** This checks configuration and explicit operator acknowledgment, not
 * Play/GitHub distribution or physical-device attestation. */
export function requireCupPublicationRelease(body: Record<string, unknown>): void {
  const current = cupPublicationReleasePolicy()
  if (!current) throw new HttpError(HTTP_STATUS.conflict, 'Compatible minimum versions must be enforced for released clients before publishing.')
  const confirmed = decodeCupPublicationPolicy(body.releasePolicy)
  if (confirmed?.github !== current.github || confirmed.play !== current.play || body.releaseVerified !== true)
    throw new HttpError(HTTP_STATUS.conflict, 'Confirm the current release policy and completed rollout checks.')
}

/** Publication compatibility is not enough for midweek activation. The protected
 * release promotion records the exact floor built with the advance contract. */
export function cupAdvanceReleasePolicy(): CupPublicationPolicy | null {
  const policy = cupPublicationReleasePolicy()
  if (!policy || process.env.TRACKFORGE_CUP_ADVANCE_GITHUB_BUILD !== policy.github ||
      (policy.play !== null && process.env.TRACKFORGE_CUP_ADVANCE_PLAY_BUILD !== policy.play)) return null
  return policy
}
export function requireCupAdvanceRelease(body: Record<string, unknown>): void {
  if (!cupAdvanceReleasePolicy()) throw new HttpError(HTTP_STATUS.conflict, 'Release a compatible APK and EXE (and Play build if released) before advancing.')
  requireCupPublicationRelease(body)
}

export function cupCalendarReleasePolicy(): CupPublicationPolicy | null {
  const policy = cupAdvanceReleasePolicy()
  if (!policy || process.env.TRACKFORGE_CUP_CALENDAR_GITHUB_BUILD !== policy.github ||
      (policy.play !== null && process.env.TRACKFORGE_CUP_CALENDAR_PLAY_BUILD !== policy.play)) return null
  return policy
}

export function requireCupCalendarRelease(body: Record<string, unknown>): void {
  if (!cupCalendarReleasePolicy()) throw new HttpError(HTTP_STATUS.conflict, 'Release and enforce the calendar-compatible APK and EXE before editing the end date.')
  requireCupPublicationRelease(body)
}

/** Only protected release promotion can certify the configured-round client contract. */
export function cupRoundRulesReleasePolicy(): CupPublicationPolicy | null {
  const policy = cupCalendarReleasePolicy()
  if (!policy || process.env.TRACKFORGE_CUP_ROUND_RULES_GITHUB_BUILD !== policy.github ||
      (policy.play !== null && process.env.TRACKFORGE_CUP_ROUND_RULES_PLAY_BUILD !== policy.play)) return null
  return policy
}

export function requireCupRoundRulesRelease(body: Record<string, unknown>): void {
  if (!cupRoundRulesReleasePolicy()) throw new HttpError(HTTP_STATUS.conflict, 'Release and enforce the configurable-Cup-compatible clients before publishing this draft.')
  requireCupPublicationRelease(body)
}


/** The protected release promotion certifies the exact verified-racing client
 * contract. This is an enforced version floor, not a runtime feature toggle. */
export function cupVerifiedReleasePolicy(): CupPublicationPolicy | null {
  const policy = cupRoundRulesReleasePolicy()
  if (!policy || process.env.TRACKFORGE_CUP_VERIFIED_GITHUB_BUILD !== policy.github ||
      (policy.play !== null && process.env.TRACKFORGE_CUP_VERIFIED_PLAY_BUILD !== policy.play)) return null
  return policy
}

export function requireCupVerifiedRelease(body: Record<string, unknown>): void {
  if (!cupVerifiedReleasePolicy()) throw new HttpError(HTTP_STATUS.conflict, 'Release and certify the verified Cup-compatible clients first.')
  requireCupPublicationRelease(body)
}

/** A non-midnight cascading cutoff requires the updated effective-window client. */
export function cupShiftedAdvanceReleasePolicy(): CupPublicationPolicy | null {
  const policy = cupVerifiedReleasePolicy()
  if (!policy || process.env.TRACKFORGE_CUP_SHIFTED_GITHUB_BUILD !== policy.github ||
      (policy.play !== null && process.env.TRACKFORGE_CUP_SHIFTED_PLAY_BUILD !== policy.play)) return null
  return policy
}

export function requireCupShiftedAdvanceRelease(body: Record<string, unknown>): void {
  if (!cupShiftedAdvanceReleasePolicy()) throw new HttpError(HTTP_STATUS.conflict, 'Release the shifted-calendar compatible clients before advancing.')
  requireCupPublicationRelease(body)
}

/** Tuned scoring is a new immutable competition contract. Only a protected
 * release of compatible clients can make a tuned manifest available. */
export function cupTunedReleasePolicy(): CupPublicationPolicy | null {
  const policy = cupShiftedAdvanceReleasePolicy()
  if (!policy || process.env.TRACKFORGE_CUP_TUNED_GITHUB_BUILD !== policy.github ||
      (policy.play !== null && process.env.TRACKFORGE_CUP_TUNED_PLAY_BUILD !== policy.play)) return null
  return policy
}

export function requireCupTunedRelease(body: Record<string, unknown>): void {
  if (!cupTunedReleasePolicy()) throw new HttpError(HTTP_STATUS.conflict, 'Release the tuning-compatible clients before publishing a tuned Cup.')
  requireCupPublicationRelease(body)
}

/** An older client cannot understand the second round or its score key. */
export function cupMixedReleasePolicy(): CupPublicationPolicy | null {
  const policy = cupTunedReleasePolicy()
  if (!policy || process.env.TRACKFORGE_CUP_MIXED_GITHUB_BUILD !== policy.github ||
      (policy.play !== null && process.env.TRACKFORGE_CUP_MIXED_PLAY_BUILD !== policy.play)) return null
  return policy
}

export function requireCupMixedRelease(body: Record<string, unknown>): void {
  if (!cupMixedReleasePolicy()) throw new HttpError(HTTP_STATUS.conflict, 'Release mixed Cup clients before publishing Race + Drift.')
  requireCupPublicationRelease(body)
}

/** v1 clients can only enter the legacy Race / Drift pair. */
export function cupLineupReleasePolicy(): CupPublicationPolicy | null {
  const policy = cupMixedReleasePolicy()
  if (!policy || process.env.TRACKFORGE_CUP_LINEUP_GITHUB_BUILD !== policy.github ||
      (policy.play !== null && process.env.TRACKFORGE_CUP_LINEUP_PLAY_BUILD !== policy.play)) return null
  return policy
}

export function requireCupLineupRelease(body: Record<string, unknown>): void {
  if (!cupLineupReleasePolicy()) throw new HttpError(HTTP_STATUS.conflict, 'Release clients that support per-round Cup scoring before publishing.')
  requireCupPublicationRelease(body)
}

/** A previous lineup client rejects non-default Drift lighting and weather. */
export function cupDriftConditionsReleasePolicy(): CupPublicationPolicy | null {
  const policy = cupLineupReleasePolicy()
  if (!policy || process.env.TRACKFORGE_CUP_DRIFT_CONDITIONS_GITHUB_BUILD !== policy.github ||
      (policy.play !== null && process.env.TRACKFORGE_CUP_DRIFT_CONDITIONS_PLAY_BUILD !== policy.play)) return null
  return policy
}

export function requireCupDriftConditionsRelease(body: Record<string, unknown>): void {
  if (!cupDriftConditionsReleasePolicy()) throw new HttpError(HTTP_STATUS.conflict, 'Release clients that support Drift lighting and weather before publishing.')
  requireCupPublicationRelease(body)
}
