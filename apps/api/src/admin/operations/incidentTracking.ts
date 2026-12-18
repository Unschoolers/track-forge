import { createHash } from 'node:crypto'
import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import type { IncidentGroup } from './incidentQuery.js'

export const TRACKING_STATES = ['investigating', 'monitoring', 'resolved'] as const
export type TrackingState = typeof TRACKING_STATES[number]
export interface TrackingUpdate { state: TrackingState; pr?: number; deployedAt?: string; note: string; checkedThrough?: string }
export interface IncidentTracking extends TrackingUpdate {
  revision: string
  updatedAt: string
}

export function incidentTrackingId(group: IncidentGroup): string {
  const signature = [group.route, group.code, group.stage, group.reason, group.fingerprint ?? 'unknown']
  return `incident-${createHash('sha256').update(JSON.stringify(signature)).digest('hex')}`
}

function bad(): never { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid incident tracking update.') }

export function trackingUpdate(body: Record<string, unknown>, now: number): TrackingUpdate {
  const state = TRACKING_STATES.find(value => value === body.state)
  if (!state || typeof body.note !== 'string' || body.note.length > 500) return bad()
  const pr = body.pr
  if (pr !== undefined && (typeof pr !== 'number' || !Number.isSafeInteger(pr) || pr < 1 || pr > 99999999)) return bad()
  const deployedAt = body.deployedAt
  if (deployedAt !== undefined && (typeof deployedAt !== 'string' || !Number.isFinite(Date.parse(deployedAt)) || Date.parse(deployedAt) > now)) return bad()
  if (state !== 'investigating' && (pr === undefined || deployedAt === undefined)) return bad()
  return { state, pr, deployedAt: typeof deployedAt === 'string' ? new Date(deployedAt).toISOString() : undefined, note: body.note.trim() }
}

export function incidentIsChecked(group: IncidentGroup, tracking?: IncidentTracking): boolean {
  if (!tracking) return false
  if (tracking.checkedThrough !== undefined && Date.parse(group.lastSeen) <= Date.parse(tracking.checkedThrough)) return true
  return tracking.state === 'resolved' && tracking.deployedAt !== undefined &&
    Date.parse(group.lastSeen) <= Date.parse(tracking.deployedAt)
}

export function trackingEvidence(group: IncidentGroup, tracking?: IncidentTracking) {
  const checked = incidentIsChecked(group, tracking)
  if (!tracking) return { state: 'active' as const, checked }
  const recurrence = tracking.state !== 'investigating' && tracking.deployedAt !== undefined &&
    Date.parse(group.lastSeen) > Date.parse(tracking.deployedAt)
  return { ...tracking, checked, state: recurrence ? 'reopened' as const : tracking.state,
    recordedState: tracking.state, recurrence: recurrence ? (group.fingerprint ? 'matching-fingerprint' : 'matching-http-symptom') : undefined }
}
