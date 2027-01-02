import { isArcadeKind, isArcadeRevision, isArcadeStart, type ArcadeStudioChange } from '../../../../src/domain/playground/arcade.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { getConfig } from '../infrastructure/config.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError, readBody, response } from '../http/http.js'
import { recordAdminAction } from '../admin/adminActionHistory.js'
import { createAdminRouteHandler } from '../admin/adminRoute.js'
import { changeArcadePublication, readArcadeDraft, readArcadeStudio } from './store.js'

const PUBLICATION_BYTES = 4096
const HISTORY_ACTIONS = {
  publish: 'arcade-published',
  unpublish: 'arcade-withdrawn',
  schedule: 'arcade-scheduled',
  cancel: 'arcade-schedule-cancelled',
} as const

function verify(body: Record<string, unknown>, names: readonly string[]) {
  if (Object.keys(body).length !== names.length || names.some(name => !Object.hasOwn(body, name)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade Studio action or fields.')
}
const commonFields = ['action', 'kind', 'expectedRevision']
const invalidPublication = () => new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade Studio publication.')

function optionalCatalogRevision(value: unknown): string | null | undefined {
  if (value === undefined || value === null || isArcadeRevision(value)) return value
  throw invalidPublication()
}

function requiredCatalogRevision(value: string | null | undefined): string | null {
  if (value === undefined) throw invalidPublication()
  return value
}

function studioGuard(body: Record<string, unknown>) {
  const { kind, expectedRevision } = body
  if (!isArcadeKind(kind) || (expectedRevision !== null && !isArcadeRevision(expectedRevision))) throw invalidPublication()
  const expectedCatalogRevision = optionalCatalogRevision(body.expectedCatalogRevision)
  const guard = { kind, expectedRevision, ...(expectedCatalogRevision === undefined ? {} : { expectedCatalogRevision }) }
  const fields = expectedCatalogRevision === undefined ? commonFields : [...commonFields, 'expectedCatalogRevision']
  return { guard, fields, expectedCatalogRevision }
}

function studioChange(body: Record<string, unknown>): ArcadeStudioChange {
  const { action, draft, startsAt, revision } = body
  const { guard, fields, expectedCatalogRevision } = studioGuard(body)
  switch (action) {
    case 'publish':
      verify(body, [...fields, 'draft'])
      if (typeof draft !== 'string') throw invalidPublication()
      return { ...guard, action, draft }
    case 'unpublish':
      verify(body, fields)
      return { ...guard, action }
    case 'schedule':
      verify(body, [...fields, 'draft', 'startsAt'])
      if (!isArcadeRevision(draft) || !isArcadeStart(startsAt)) throw invalidPublication()
      return { ...guard, action, draft, startsAt, expectedCatalogRevision: requiredCatalogRevision(expectedCatalogRevision) }
    case 'cancel':
      verify(body, [...fields, 'revision'])
      if (!isArcadeRevision(revision)) throw invalidPublication()
      return { ...guard, action, revision, expectedCatalogRevision: requiredCatalogRevision(expectedCatalogRevision) }
    default: throw invalidPublication()
  }
}

export function createAdminArcadeHandler(record: typeof recordAdminAction) {
  return createAdminRouteHandler({
    methods: ['GET', 'POST'], errorMessage: 'Arcade Studio unavailable.',
    async handle(request, context, origin) {
      const config = getConfig()
      if (request.method === 'GET') {
        const drafts = request.query.getAll('draft')
        if (drafts.length > 1 || (drafts[0] !== undefined && !isArcadeRevision(drafts[0])))
          throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade draft revision.')
        return response(HTTP_STATUS.ok, drafts[0] ? await readArcadeDraft(config, drafts[0]) : await readArcadeStudio(config), origin)
      }
      const change = studioChange(await readBody(request, PUBLICATION_BYTES))
      const revision = await changeArcadePublication(config, change)
      if (revision) await record(context, HISTORY_ACTIONS[change.action], [revision])
      return response(HTTP_STATUS.ok, await readArcadeStudio(config), origin)
    },
  })
}

export const adminArcadeHandler = createAdminArcadeHandler(recordAdminAction)
registerHttp('trackForgeAdminArcade', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/arcade', handler: adminArcadeHandler })
