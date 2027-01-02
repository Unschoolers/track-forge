import type { HttpRequest, InvocationContext } from '@azure/functions'
import { isArcadeDraftKey, isArcadeKind, MAX_ARCADE_LABEL, type ArcadeCourse } from '../../../../src/domain/playground/arcade.js'
import { periodIds } from '../../../../src/domain/progression/quests.js'
import { registeredGameUser, gamePrincipal, gameUser } from '../auth/auth.js'
import { recordArcadeQuest } from '../progression/featuredQuestProgress.js'
import { isRehearsalOwner } from '../progression/rehearsalOwner.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { readArcadeBoard, readArcadeCatalog, readArcadeCourse, readPublishedArcadeDrafts, recordArcadeBest, stageArcade } from './store.js'
import { validateArcadeLevel, verifyArcadeProof } from './verifier.js'
import { MAX_REPLAY_BYTES } from '../verification/replayContract.js'

const MAX_REQUEST_BYTES = 2_000_000
const digest = /^[a-f0-9]{64}$/

function fields(body: Record<string, unknown>, names: readonly string[]): void {
  if (Object.keys(body).length !== names.length || names.some(name => !Object.hasOwn(body, name)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade action or fields.')
}
function single(query: URLSearchParams, key: string): string | undefined {
  const values = query.getAll(key)
  if (values.length > 1) throw new HttpError(HTTP_STATUS.badRequest, `Invalid Arcade ${key}.`)
  return values[0]
}
function validName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > MAX_ARCADE_LABEL || /\p{Cc}/u.test(value))
    throw new HttpError(HTTP_STATUS.badRequest, 'Enter a course name up to 80 characters.')
  return value.trim()
}

function stageSave(body: Record<string, unknown>) {
  if (!Object.hasOwn(body, 'draftKey') && !Object.hasOwn(body, 'generation')) {
    fields(body, ['action', 'name', 'level'])
    return undefined
  }
  fields(body, ['action', 'name', 'level', 'draftKey', 'generation'])
  const { draftKey, generation } = body
  if (!isArcadeDraftKey(draftKey) ||
      typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation <= 0)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade draft key or save generation.')
  return { draftKey: draftKey.toLowerCase(), generation }
}

async function arcadeOwner(config: ApiConfig, request: HttpRequest, deniedMessage: string): Promise<string> {
  const principal = await gamePrincipal(request, config.googleClientId)
  if (!await isRehearsalOwner(config, principal)) throw new HttpError(HTTP_STATUS.forbidden, deniedMessage)
  return process.env.TRACKFORGE_ADMIN_GOOGLE_SUB?.trim() ?? principal.userId
}

async function getPublishedDrafts(request: HttpRequest, origin: string | undefined, scope: string) {
  if (scope !== 'published' || request.query.size !== 1)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade draft history request.')
  const config = getConfig()
  const owner = await arcadeOwner(config, request, 'Arcade draft history is restricted to the configured owner.')
  return response(HTTP_STATUS.ok, { published: await readPublishedArcadeDrafts(config, owner) }, origin)
}

function boardMode(query: URLSearchParams) {
  const board = single(query, 'board')
  if (board !== undefined && board !== '1' && board !== 'with-course')
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade board request.')
  return board
}

async function readArcadeOpening(config: ApiConfig, course: ArcadeCourse, owner: string, context: InvocationContext) {
  try {
    return { course, board: await readArcadeBoard(config, course, owner) }
  } catch (error) {
    logBackendException(context, 'Arcade leaderboard unavailable', error)
    return { course, board: null }
  }
}

async function getArcade(request: HttpRequest, origin: string | undefined, context: InvocationContext) {
  const drafts = single(request.query, 'drafts')
  if (drafts !== undefined) return getPublishedDrafts(request, origin, drafts)
  const config = getConfig()
  const owner = await gameUser(request, config.googleClientId)
  const kind = single(request.query, 'kind')
  const revision = single(request.query, 'revision')
  const board = boardMode(request.query)
  if (kind === undefined && revision === undefined && board === undefined)
    return response(HTTP_STATUS.ok, await readArcadeCatalog(config), origin)
  if (!isArcadeKind(kind) || !revision || !digest.test(revision)) throw new HttpError(HTTP_STATUS.badRequest, 'Choose a published Arcade revision.')
  const course = await readArcadeCourse(config, kind, revision)
  if (board === 'with-course') return response(HTTP_STATUS.ok, await readArcadeOpening(config, course, owner, context), origin)
  return response(HTTP_STATUS.ok, board === '1' ? await readArcadeBoard(config, course, owner) : course, origin)
}

async function stageArcadeRequest(request: HttpRequest, body: Record<string, unknown>, origin: string | undefined) {
  const save = stageSave(body)
  const config = getConfig()
  const owner = await arcadeOwner(config, request, 'Arcade staging is restricted to the configured owner.')
  const name = validName(body.name)
  const checked = await validateArcadeLevel(body.level)
  if (!checked) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade course.')
  const draft = await stageArcade(config, owner, {
    name, kind: checked.kind, level: checked.level, now: Date.now(), ...(save ? { save } : {}),
  })
  return response(HTTP_STATUS.ok, draft, origin)
}

async function submitArcade(request: HttpRequest, body: Record<string, unknown>, origin: string | undefined) {
  const submittedAt = Date.now()
  const names = ['action', 'kind', 'revision', 'proof']
  if (Number.isSafeInteger(body.retryDay)) names.push('retryDay')
  fields(body, names)
  if (!isArcadeKind(body.kind) || typeof body.revision !== 'string' || !digest.test(body.revision))
    throw new HttpError(HTTP_STATUS.badRequest, 'Choose a published Arcade revision.')
  if (Buffer.byteLength(JSON.stringify(body.proof) ?? '', 'utf8') > MAX_REPLAY_BYTES)
    throw new HttpError(HTTP_STATUS.contentTooLarge, 'Arcade proof exceeds the 1 MB limit.')
  const config = getConfig()
  const owner = await registeredGameUser(request, config.googleClientId)
  const course = await readArcadeCourse(config, body.kind, body.revision)
  const run = await verifyArcadeProof(course.level, body.proof)
  if (!run || run.evidence.kind !== course.kind) throw new HttpError(HTTP_STATUS.badRequest, 'Arcade proof was not verified.')
  const { live } = await readArcadeCatalog(config)
  if (!live.some(item => item.kind === course.kind && item.revision === course.revision))
    throw new HttpError(HTTP_STATUS.conflict, 'Arcade publication changed during verification.')
  await recordArcadeBest(config, course, owner, run.score)
  // A retry may opt out of a new day's medals, never select a period or backdate credit.
  if (body.retryDay === undefined || body.retryDay === periodIds(submittedAt).daily)
    await recordArcadeQuest(config, owner, run.evidence, submittedAt)
  return response(HTTP_STATUS.ok, await readArcadeBoard(config, course, owner), origin)
}

async function postArcade(request: HttpRequest, origin: string | undefined) {
  const body = await readBody(request, MAX_REQUEST_BYTES)
  if (body.action === 'stage') return stageArcadeRequest(request, body, origin)
  if (body.action === 'submit') return submitArcade(request, body, origin)
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade action.')
}

export async function arcadeHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    if (request.method === 'GET') return await getArcade(request, origin, context)
    if (request.method === 'POST') return await postArcade(request, origin)
    throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Arcade operation failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Arcade temporarily unavailable. Retry.' }, origin)
  }
}
registerHttp('trackForgeArcade', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/arcade', handler: arcadeHandler })
