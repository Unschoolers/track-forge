import type { HttpRequest, InvocationContext } from '@azure/functions'
import { isArcadeKind, MAX_ARCADE_LABEL } from '../../../../src/domain/playground/arcade.js'
import { registeredGameUser, gamePrincipal, gameUser } from '../auth/auth.js'
import { isRehearsalOwner } from '../progression/rehearsalOwner.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { readArcadeBoard, readArcadeCatalog, readArcadeCourse, recordArcadeBest, stageArcade } from './store.js'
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

async function getArcade(request: HttpRequest, origin: string | undefined) {
  const config = getConfig()
  const owner = await gameUser(request, config.googleClientId)
  const kind = single(request.query, 'kind')
  const revision = single(request.query, 'revision')
  const board = single(request.query, 'board')
  if (board !== undefined && board !== '1') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade board request.')
  if (kind === undefined && revision === undefined && board === undefined)
    return response(HTTP_STATUS.ok, await readArcadeCatalog(config), origin)
  if (!isArcadeKind(kind) || !revision || !digest.test(revision)) throw new HttpError(HTTP_STATUS.badRequest, 'Choose a published Arcade revision.')
  const course = await readArcadeCourse(config, kind, revision)
  return response(HTTP_STATUS.ok, board === '1' ? await readArcadeBoard(config, course, owner) : course, origin)
}

async function stageArcadeRequest(request: HttpRequest, body: Record<string, unknown>, origin: string | undefined) {
  fields(body, ['action', 'name', 'level'])
  const config = getConfig()
  const principal = await gamePrincipal(request, config.googleClientId)
  if (!await isRehearsalOwner(config, principal)) throw new HttpError(HTTP_STATUS.forbidden, 'Arcade staging is restricted to the configured owner.')
  const name = validName(body.name)
  const checked = await validateArcadeLevel(body.level)
  if (!checked) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade course.')
  const owner = process.env.TRACKFORGE_ADMIN_GOOGLE_SUB?.trim() ?? principal.userId
  return response(HTTP_STATUS.ok, await stageArcade(config, owner, { name, kind: checked.kind, level: checked.level, now: Date.now() }), origin)
}

async function submitArcade(request: HttpRequest, body: Record<string, unknown>, origin: string | undefined) {
  fields(body, ['action', 'kind', 'revision', 'proof'])
  if (!isArcadeKind(body.kind) || typeof body.revision !== 'string' || !digest.test(body.revision))
    throw new HttpError(HTTP_STATUS.badRequest, 'Choose a published Arcade revision.')
  if (Buffer.byteLength(JSON.stringify(body.proof) ?? '', 'utf8') > MAX_REPLAY_BYTES)
    throw new HttpError(HTTP_STATUS.contentTooLarge, 'Arcade proof exceeds the 1 MB limit.')
  const config = getConfig()
  const owner = await registeredGameUser(request, config.googleClientId)
  const course = await readArcadeCourse(config, body.kind, body.revision)
  const score = await verifyArcadeProof(course.level, body.proof)
  if (!score) throw new HttpError(HTTP_STATUS.badRequest, 'Arcade proof was not verified.')
  const current = await readArcadeCourse(config, course.kind, course.revision)
  if (current.revision !== course.revision) throw new HttpError(HTTP_STATUS.conflict, 'Arcade publication changed during verification.')
  await recordArcadeBest(config, current, owner, score)
  return response(HTTP_STATUS.ok, await readArcadeBoard(config, current, owner), origin)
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
    if (request.method === 'GET') return await getArcade(request, origin)
    if (request.method === 'POST') return await postArcade(request, origin)
    throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Arcade operation failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Arcade temporarily unavailable. Retry.' }, origin)
  }
}
registerHttp('trackForgeArcade', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/arcade', handler: arcadeHandler })
