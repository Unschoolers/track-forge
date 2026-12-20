import { SEASON_CHAMPIONSHIP } from '../../../../src/domain/progression/winterEdition.js'
import { isVerifiedCup, type WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { isRemoteCupCourseId } from '../../../../src/domain/race/remoteCupCourse.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isDigest } from '../tracks/trackBackup.js'
import { readCupManifest } from './weeklyCupManifestStore.js'
import { readRemoteCupCourse } from './weeklyCupCourseStore.js'

function unavailable(): never {
  throw new HttpError(HTTP_STATUS.notFound, 'Published rehearsal Cup unavailable.')
}

function seasonWeek(week: number): boolean {
  return SEASON_CHAMPIONSHIP.weeks.some(candidate => candidate === week)
}

export async function rehearsalCupSelection(config: ApiConfig, week?: number, revision?: string): Promise<WeeklyCupConfiguration> {
  if (week !== undefined && !seasonWeek(week)) return unavailable()
  for (const candidate of week === undefined ? SEASON_CHAMPIONSHIP.weeks : [week]) {
    const manifest = await readCupManifest(config, candidate)
    if (!manifest || manifest.admission === 'closed' || !isVerifiedCup(manifest.snapshot)) continue
    if (revision !== undefined && revision !== manifest.revision) return unavailable()
    return { schemaVersion: 1, source: 'published', revision: manifest.revision, snapshot: manifest.snapshot,
      ...(manifest.displayTitle === undefined ? {} : { displayTitle: manifest.displayTitle }) }
  }
  return unavailable()
}

export function rehearsalCupWeek(raw: string | null): number | undefined {
  if (raw === null) return undefined
  const week = Number(raw)
  if (String(week) !== raw || !Number.isSafeInteger(week) || !seasonWeek(week)) return unavailable()
  return week
}

export async function rehearsalCupCourse(config: ApiConfig, week: number | undefined, revision: string | null, trackId: string | null) {
  if (week === undefined || !isDigest(revision) || !isRemoteCupCourseId(trackId)) return unavailable()
  const selection = await rehearsalCupSelection(config, week, revision)
  if (!selection.snapshot.trackIds.includes(trackId)) return unavailable()
  const course = await readRemoteCupCourse(config, trackId)
  if (!course) throw new Error('Published rehearsal Cup course is missing.')
  return course
}

export async function rehearsalCupCourses(config: ApiConfig, selection: WeeklyCupConfiguration) {
  return Promise.all(selection.snapshot.trackIds.map(async trackId => {
    const course = await readRemoteCupCourse(config, trackId)
    if (!course) throw new Error('Published rehearsal Cup course is missing.')
    return course
  }))
}
