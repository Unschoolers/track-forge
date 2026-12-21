import { canScheduleSeason } from '../../../../../src/domain/race/cupCalendarAdjustment.js'
import {
  decodeSeasonDefinition, validateSeason, winterSeason,
  type SeasonCommand, type SeasonRecord,
} from '../../../../../src/domain/progression/seasonDefinition.js'
import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function invalidCommand(): never {
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid season command.')
}

export function seasonConflict(): never {
  throw new HttpError(HTTP_STATUS.conflict, 'Season changed. Reload and try again.')
}

export function decodeSeasonCommand(value: Record<string, unknown>): SeasonCommand {
  const { action, operationId } = value
  const definition = decodeSeasonDefinition(value.definition)
  if (Object.keys(value).length !== 3 || (action !== 'save' && action !== 'publish' && action !== 'cancel') ||
    typeof operationId !== 'string' || !UUID.test(operationId) || !definition ||
    definition.id === winterSeason.id) return invalidCommand()
  return { action, operationId, definition }
}

/** Validate against the latest registry before the conditional write. */
export function applySeasonCommand(command: SeasonCommand, current: SeasonRecord | undefined,
  published: readonly SeasonRecord[], now: number): SeasonRecord {
  const { definition, action } = command
  if (definition.revision !== (current?.definition.revision ?? 0) ||
    definition.revision === Number.MAX_SAFE_INTEGER) return seasonConflict()
  if (action === 'save') {
    if (current && current.state !== 'draft') return seasonConflict()
    return { state: 'draft', definition: { ...definition, revision: definition.revision + 1 } }
  }
  if (!current || JSON.stringify(current.definition) !== JSON.stringify(definition)) return seasonConflict()
  if ((action === 'publish' || current.state === 'published') && !canScheduleSeason(definition, now))
    throw new HttpError(HTTP_STATUS.conflict, 'Publication and cancellation close five minutes before the season starts.')
  if (action === 'publish') {
    if (current.state !== 'draft') return seasonConflict()
    const issues = validateSeason(definition, published.map(record => record.definition))
    if (issues.length) throw new HttpError(HTTP_STATUS.badRequest, issues.join(' '))
    return { state: 'published', definition: { ...definition, revision: definition.revision + 1 } }
  }
  if (current.state === 'cancelled')
    return seasonConflict()
  return { state: 'cancelled', definition: { ...definition, revision: definition.revision + 1 } }
}
