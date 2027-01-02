import { decodeAssetRef, sameBackground } from '../../../../../src/domain/contentStudio/cardBackground.js'
import { winterSeason } from '../../../../../src/domain/progression/seasonDefinition.js'
import { isHomeTrack } from '../../../../../src/domain/progression/seasonMedia.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { requirePublishedBackground } from '../cardBackgrounds.js'
import { invalidCommand, seasonConflict } from './commands.js'
import { readSeasonRegistry, SEASON_PARTITION, SEASON_REGISTRY_ID, SEASON_REGISTRY_KIND, type SeasonRegistry } from './registry.js'
import { writeRegistry } from './store.js'

const MEDIA_COMMAND_FIELDS = 4
const REFRESH_MS = 60_000

function posterValue(raw: unknown) {
  if (raw === null) return undefined
  return decodeAssetRef(raw) ?? invalidCommand()
}

function musicChange(registry: SeasonRegistry, id: string, body: Record<string, unknown>) {
  const { track, expectedTrack } = body
  if (!isHomeTrack(track) || !isHomeTrack(expectedTrack)) return invalidCommand()
  const rows = registry.music ?? []
  const current = rows.find(row => row.id === id)?.track ?? null
  if (current !== expectedTrack && current !== track) return seasonConflict()
  const music = rows.filter(row => row.id !== id)
  if (track) music.push({ id, track })
  return { update: { music }, result: { id, track }, changed: current !== track }
}

async function posterChange(registry: SeasonRegistry, id: string, body: Record<string, unknown>) {
  const poster = posterValue(body.poster)
  const expected = posterValue(body.expectedPoster)
  const rows = registry.posters ?? []
  const current = rows.find(row => row.id === id)?.poster
  if (!sameBackground(current, expected) && !sameBackground(current, poster)) return seasonConflict()
  const posters = rows.filter(row => row.id !== id)
  if (poster) {
    await requirePublishedBackground(poster)
    posters.push({ id, poster })
  }
  return { update: { posters }, result: { id, poster: poster ?? null }, changed: !sameBackground(current, poster) }
}

function mediaCommand(body: Record<string, unknown>) {
  const { id, action } = body
  if (typeof id !== 'string' || Object.keys(body).length !== MEDIA_COMMAND_FIELDS || (action !== 'music' && action !== 'poster'))
    return invalidCommand()
  return { id, action }
}

function requireEditableMedia(registry: SeasonRegistry, id: string) {
  const record = registry.records.find(row => row.definition.id === id)
  const season = id === winterSeason.id ? winterSeason : record?.definition
  if (!season || record?.state === 'cancelled' || (record?.state !== 'draft' && season.endsAt <= Date.now())) return seasonConflict()
}

/** Presentation changes share the registry ETag but never change a pass revision. */
export async function changeMedia(config: ApiConfig, body: Record<string, unknown>, committed: (revision: string) => Promise<void>) {
  const { id, action } = mediaCommand(body)
  const previous = await readSeasonRegistry(config, 'current')
  const registry = previous ?? { id: SEASON_REGISTRY_ID, userId: SEASON_PARTITION, kind: SEASON_REGISTRY_KIND,
    ttl: -1, records: [], audit: [] }
  requireEditableMedia(registry, id)
  const change = action === 'music' ? musicChange(registry, id, body) : await posterChange(registry, id, body)
  await writeRegistry(config, previous, { ...registry, ...change.update })
  if (change.changed) await committed(previous?._etag ?? 'initial')
  return change.result
}

export function activeMedia(registry: SeasonRegistry | undefined, now: number) {
  const published = registry?.records.filter(row => row.state === 'published').map(row => row.definition) ?? []
  const seasons = [winterSeason, ...published]
  const id = seasons.find(season => season.startsAt <= now && now < season.endsAt)?.id ?? null
  const boundaries = seasons.flatMap(season => [season.startsAt, season.endsAt]).filter(time => time > now)
  const validForMs = Math.min(now + REFRESH_MS, ...boundaries) - now
  const track = registry?.music?.find(row => row.id === id)?.track
  const poster = registry?.posters?.find(row => row.id === id)?.poster
  return { id, track: isHomeTrack(track) ? track : null, poster: decodeAssetRef(poster) ?? null, validForMs }
}
