import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError } from '../infrastructure/cosmosErrors.js'
import { readCurrentPartitionItem } from '../infrastructure/partitionSessionFence.js'

const ID = 'email-identity'
const RETRIES = 3
export interface EmailBinding {
  id: typeof ID
  userId: string
  playerId: string
  state: 'creating' | 'pending' | 'committing' | 'bound' | 'retired'
  cupParticipation?: { week: number; owner: string }
}
export type StoredEmailBinding = EmailBinding & { _etag: string }
export function isEmailSubject(value: unknown): value is string {
  return typeof value === 'string' && /^email_[a-f0-9]{64}$/.test(value)
}
function valid(row: StoredEmailBinding, subject: string): boolean {
  return row.id === ID && row.userId === subject && /^guest_[a-f0-9]{32}$/.test(row.playerId) &&
    typeof row._etag === 'string' && !!row._etag &&
    ['creating', 'pending', 'committing', 'bound', 'retired'].includes(row.state) &&
    (row.cupParticipation === undefined || (isWeeklyCupId(row.cupParticipation.week) && row.cupParticipation.owner === row.playerId))
}
export async function readEmailBinding(config: ApiConfig, subject: string): Promise<StoredEmailBinding | null> {
  if (!isEmailSubject(subject)) throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid account identity.')
  try {
    const { resource } = await readCurrentPartitionItem<StoredEmailBinding>(cosmosContainer(config, 'players'), 'userId', subject, ID)
    if (!resource) return null
    if (!valid(resource, subject)) throw new Error('Invalid email identity binding.')
    return resource
  } catch (error) {
    if (isNotFoundError(error)) return null
    throw error
  }
}
export async function createEmailBinding(config: ApiConfig, row: EmailBinding): Promise<boolean> {
  if (!isEmailSubject(row.userId) || !/^guest_[a-f0-9]{32}$/.test(row.playerId) || row.id !== ID ||
      (row.state !== 'creating' && row.state !== 'pending') || row.cupParticipation !== undefined)
    throw new Error('Invalid email identity binding.')
  try {
    await cosmosContainer(config, 'players').items.create(row)
    return true
  } catch (error) {
    if (isConflictError(error)) return false
    throw error
  }
}
function allowedTransition(previous: StoredEmailBinding, row: EmailBinding): boolean {
  if (previous.state === 'retired') return false
  if (previous.state === 'bound') {
    if (row.state === 'retired') return true
    return row.state === 'bound' && !!row.cupParticipation &&
      (!previous.cupParticipation || row.cupParticipation.week > previous.cupParticipation.week)
  }
  return (previous.state === 'creating' || previous.state === 'pending' || previous.state === 'committing') &&
    row.state === 'bound' && row.cupParticipation === undefined
}
export async function replaceEmailBinding(config: ApiConfig, previous: StoredEmailBinding, row: EmailBinding): Promise<boolean> {
  if (row.id !== ID || row.userId !== previous.userId || row.playerId !== previous.playerId ||
      !valid({ ...row, _etag: previous._etag }, previous.userId) || !previous._etag || !allowedTransition(previous, row))
    throw new Error('Invalid email identity binding transition.')
  try {
    await cosmosContainer(config, 'players').item(ID, previous.userId)
      .replace(row, { accessCondition: { type: 'IfMatch', condition: previous._etag } })
    return true
  } catch (error) {
    if (isNotFoundError(error) || isPreconditionFailedError(error)) return false
    throw error
  }
}
/** Caller must establish irreversible unavailability of the target first. */
export async function discardUnavailableEmailLink(config: ApiConfig, binding: StoredEmailBinding): Promise<boolean> {
  if (binding.state !== 'pending' && binding.state !== 'committing') throw new Error('Invalid email link cancellation.')
  try {
    await cosmosContainer(config, 'players').item(ID, binding.userId)
      .delete({ accessCondition: { type: 'IfMatch', condition: binding._etag } })
    return true
  } catch (error) {
    if (isNotFoundError(error) || isPreconditionFailedError(error)) return false
    throw error
  }
}
export async function retireEmailBinding(config: ApiConfig, subject: string, owner: string): Promise<void> {
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = await readEmailBinding(config, subject)
    if (!binding || binding.playerId !== owner || (binding.state !== 'bound' && binding.state !== 'retired'))
      throw new Error('Email identity cannot be retired safely.')
    if (binding.state === 'retired') return
    const { _etag, ...row } = binding
    if (await replaceEmailBinding(config, binding, { ...row, state: 'retired' })) return
  }
  throw new Error('Email identity retirement changed concurrently.')
}
export async function admitEmailCupParticipation(config: ApiConfig, subject: string, owner: string, week: number, enter = true): Promise<void> {
  if (!isWeeklyCupId(week)) throw new Error('Invalid Cup participation address.')
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const binding = await readEmailBinding(config, subject)
    if (!binding || binding.playerId !== owner || binding.state !== 'bound')
      throw new HttpError(HTTP_STATUS.conflict, 'Your account changed. Sign in again before entering the Weekly Cup.')
    if (binding.cupParticipation && binding.cupParticipation.week > week)
      throw new HttpError(HTTP_STATUS.conflict, 'This Weekly Cup has ended.')
    if (!enter || binding.cupParticipation?.week === week) return
    const { _etag, ...row } = binding
    if (await replaceEmailBinding(config, binding, { ...row, cupParticipation: { week, owner } })) return
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Weekly Cup participation changed. Retry.')
}
export const emailBindingId = ID
