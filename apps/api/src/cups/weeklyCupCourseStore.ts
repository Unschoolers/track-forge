import { validWeeklyCupLineup } from '../../../../src/domain/race/cupRoundSettings.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { MAX_CUP_COURSE_BYTES, decodeRemoteCupCourse, isRemoteCupCourseId, type RemoteCupCourse } from '../../../../src/domain/race/remoteCupCourse.js'
import type { CupDraft } from '../admin/cups/adminCupDrafts.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { officialCupCourseExport, prepareCupCourse } from '../tracks/publicationValidation.js'
import { digest } from '../tracks/trackBackup.js'
import { HttpError } from '../http/http.js'

const partition = 'weekly-cup-courses-v1'
type CourseRow = RemoteCupCourse & {
  readonly id: string; readonly userId: typeof partition; readonly kind: 'weekly-cup-course'; readonly ttl: -1
}

export async function readRemoteCupCourse(config: ApiConfig, trackId: string): Promise<RemoteCupCourse | undefined> {
  if (!isRemoteCupCourseId(trackId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup course ID.')
  let row: CourseRow | undefined
  try {
    const response = await withCosmosRetry(() => cosmosContainer(config, 'inbox').item(trackId, partition).read<CourseRow>())
    if (response.statusCode === 404 && response.resource === undefined) return undefined
    row = response.resource
  } catch (error) { if (!isNotFoundError(error)) throw error; return undefined }
  const course = decodeRemoteCupCourse(row)
  if (!row || !course || row.id !== trackId || course.trackId !== trackId || row.userId !== partition ||
      row.kind !== 'weekly-cup-course' || row.ttl !== -1 || digest(course.content) !== course.contentDigest)
    throw new Error('Invalid stored Cup course.')
  return course
}

async function prepareCourseRow(content: string, id: string, validate: typeof prepareCupCourse): Promise<CourseRow> {
  const result = await validate(content, id)
  if (!result.valid) throw new HttpError(HTTP_STATUS.badRequest, `Cup course is no longer race-ready: ${result.reason}`)
  const row: CourseRow = { id, trackId: id, userId: partition, kind: 'weekly-cup-course', ttl: -1,
    content: result.content, contentDigest: digest(result.content) }
  if (Buffer.byteLength(JSON.stringify(row), 'utf8') > MAX_CUP_COURSE_BYTES)
    throw new HttpError(HTTP_STATUS.contentTooLarge, 'Cup course exceeds storage limit.')
  return row
}

async function prepareDraftCourse(draft: CupDraft, index: number, validate: typeof prepareCupCourse): Promise<CourseRow> {
  const track = draft.tracks[index]
  const id = draft.definition.trackIds[index]
  if (!track || !isRemoteCupCourseId(id) || id !== `official-event-${digest(track.content)}` ||
      id !== `official-event-${track.revision}`) throw new Error('Invalid frozen draft course.')
  return prepareCourseRow(track.content, id, validate)
}

async function storeCourse(config: ApiConfig, row: CourseRow): Promise<void> {
  try { await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.create(row)) }
  catch (error) { if (!isConflictError(error)) throw error }
  const committed = await readRemoteCupCourse(config, row.id)
  if (!committed || committed.content !== row.content || committed.contentDigest !== row.contentDigest)
    throw new Error('Cup course revision conflicts with stored content.')
}

/** Internal only: validate every round before writing. Partial storage cannot
 * activate an event; the publication service must separately commit its manifest. */
async function prepareDraftCourseRows(draft: CupDraft, validate = prepareCupCourse): Promise<CourseRow[]> {
  if (!validWeeklyCupLineup(draft.definition.trackIds, draft.definition.roundSettings) || draft.tracks.length !== draft.definition.trackIds.length) throw new Error('Invalid Cup lineup.')
  return Promise.all(draft.tracks.map((_, index) => prepareDraftCourse(draft, index, validate)))
}

/** Private practice uses exactly the same frozen bytes as eventual publication. */
export async function prepareDraftCupCourses(draft: CupDraft, validate = prepareCupCourse): Promise<RemoteCupCourse[]> {
  return (await prepareDraftCourseRows(draft, validate)).map(({ trackId, content, contentDigest }) => ({ trackId, content, contentDigest }))
}

export async function storeDraftCupCourses(config: ApiConfig, draft: CupDraft, validate = prepareCupCourse): Promise<void> {
  for (const row of await prepareDraftCourseRows(draft, validate)) await storeCourse(config, row)
}

/** Resolve only bundled, fixed Cup tracks. Their ordinary export bytes provide
 * the same content-addressed identity used by published draft courses. */
export async function storeOfficialCupCourses(config: ApiConfig, trackIds: readonly string[]): Promise<string[]> {
  const rows = await Promise.all(trackIds.map(prepareOfficialCourse))
  for (const row of rows) await storeCourse(config, row)
  return rows.map(row => row.trackId)
}

async function prepareOfficialCourse(trackId: string): Promise<CourseRow> {
  const content = await officialCupCourseExport(trackId)
  if (!content) throw new HttpError(HTTP_STATUS.badRequest, 'Unknown official Cup course.')
  const id = `official-event-${digest(content)}`
  return prepareCourseRow(content, id, prepareCupCourse)
}
