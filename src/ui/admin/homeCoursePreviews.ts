import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { isRemoteCupCourseId } from '@/domain/race/remoteCupCourse'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import type { CupRoundSettings } from '@/domain/race/cupRoundSettings'
import { WEATHER_DEFINITIONS } from '@/domain/race/weather'
import { decodeCatalogPreview } from '@/domain/track/catalogPreview'
import { createTrackPreview } from '@/ui/components/trackSummary'
import { element } from '@/ui/dom'

export type PreviewRequest = (body: Record<string, unknown>) => Promise<unknown>

function decodeCourses(value: unknown, ids: readonly string[]) {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items)
    || value.items.length !== ids.length) throw new Error('The Cup lineup changed. Refresh the schedule.')
  return value.items.map((item: unknown, index) => {
    if (!item || typeof item !== 'object' || !('id' in item) || !isRemoteCupCourseId(item.id) || item.id !== ids[index] ||
      !('name' in item) || typeof item.name !== 'string' || !('preview' in item)) throw new Error('Invalid course preview.')
    const route = decodeCatalogPreview(item.preview)
    if (!route) throw new Error('Missing course outline.')
    return { id: item.id, name: item.name, route }
  })
}

function routeRow(name: string, svg: SVGSVGElement) {
  const row = element('li', 'admin-banner-route')
  row.append(svg, element('span', '', name))
  return row
}

function appendSettings(row: HTMLElement, settings: CupRoundSettings | undefined): HTMLElement {
  if (settings) {
    const laps = `${settings.laps} ${settings.laps === 1 ? 'lap' : 'laps'}`
    row.append(element('small', 'admin-muted', `${laps} · ${settings.lighting} · ${WEATHER_DEFINITIONS[settings.weather].label}`))
  }
  return row
}

async function officialCourses(ids: readonly string[]) {
  const { OFFICIAL_COURSES } = await import('@/domain/track/officialCircuits')
  const geometry = new TrackGeometryService()
  return ids.map(id => {
    const track = OFFICIAL_COURSES.find(course => course.track.id === id)?.track
    if (!track) return undefined
    return { id, row: routeRow(track.name, createTrackPreview(geometry.get(track).path, track.points[0], track.environmentId)) }
  })
}

export async function loadRoutes(target: HTMLElement, configuration: WeeklyCupConfiguration, request?: PreviewRequest) {
  const { week, trackIds } = configuration.snapshot
  const remote = trackIds.filter(isRemoteCupCourseId)
  const local = trackIds.filter(id => !isRemoteCupCourseId(id))
  const results = new Map<string, HTMLElement>()
  if (local.length) {
    for (const course of await officialCourses(local)) {
      if (course) results.set(course.id, course.row)
    }
  }
  if (remote.length && request && configuration.source === 'published') {
    const data = await request({ action: 'course-previews', week, revision: configuration.revision })
    for (const { id, name, route } of decodeCourses(data, remote)) {
      results.set(id, routeRow(name, createTrackPreview(route, undefined, route.environmentId)))
    }
  }
  target.replaceChildren(...trackIds.map((id, index) => {
    const row = results.get(id) ?? element('li', 'admin-muted', `Round ${index + 1} · Preview unavailable`)
    return appendSettings(row, configuration.snapshot.roundSettings?.[index])
  }))
}

export function createCupRoutes(configuration: WeeklyCupConfiguration, request?: PreviewRequest, label = 'Tracks & rewards'): HTMLDetailsElement {
  const details = element('details', 'admin-banner-details')
  const routes = element('ol', 'admin-banner-routes', 'Loading course previews…')
  let loaded = false
  details.append(element('summary', '', label), routes)
  details.addEventListener('toggle', () => {
    if (!details.open || loaded) return
    loaded = true
    routes.textContent = 'Loading course previews…'
    void loadRoutes(routes, configuration, request).catch(error => {
      routes.replaceChildren(element('li', 'admin-muted',
        `${error instanceof Error ? error.message : 'Course previews unavailable.'} Close and reopen to retry.`))
      loaded = false
    })
  })
  return details
}
