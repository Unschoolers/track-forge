import { ADMIN_CUP_CALENDAR_WEEKS } from '../../../../../src/domain/race/adminCupCalendar.js'
import { MAX_CUP_ROUNDS } from '../../../../../src/domain/race/cupLineup.js'
import { isWeeklyCupId } from '../../../../../src/domain/race/cupLeaderboard.js'
import { isRemoteCupCourseId } from '../../../../../src/domain/race/remoteCupCourse.js'
import { activeCupWeek } from '../../cups/cupEffectiveSchedule.js'
import { readCupManifest } from '../../cups/weeklyCupManifestStore.js'
import { readRemoteCupCourse } from '../../cups/weeklyCupCourseStore.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { HttpError } from '../../http/http.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { previewFrozenCupCourse } from '../../tracks/publicationValidation.js'
import { isDigest } from '../../tracks/trackBackup.js'

/** Read-only projection of the selected manifest. Never return course exports. */
export async function adminCupCoursePreviews(config: ApiConfig, body: Record<string, unknown>, now: number) {
  const { week, revision } = body
  if (!isWeeklyCupId(week) || !isDigest(revision)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup preview request.')
  const current = await activeCupWeek(config, now)
  if (week < current || week >= current + ADMIN_CUP_CALENDAR_WEEKS * 7)
    throw new HttpError(HTTP_STATUS.badRequest, 'Cup is outside the calendar horizon.')
  const manifest = await readCupManifest(config, week)
  if (!manifest || manifest.revision !== revision) throw new HttpError(HTTP_STATUS.conflict, 'Cup selection changed. Refresh the calendar.')
  if (manifest.snapshot.trackIds.length > MAX_CUP_ROUNDS) throw new Error('Invalid Cup lineup size.')
  const items = []
  for (const id of manifest.snapshot.trackIds.filter(isRemoteCupCourseId)) {
    const course = await readRemoteCupCourse(config, id)
    if (!course) throw new Error('Published Cup course is missing.')
    const result = await previewFrozenCupCourse(course.content, id)
    items.push({ id, name: result.name, preview: result.preview })
  }
  return { items }
}
