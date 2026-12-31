import type { CupLineWitness } from '@/application/calibration/mixedLineSearch'
import type { MixedCupCalibration } from '@/domain/race/mixedCup'
import type { RacerRef } from '@/domain/contentStudio/racers'
import { button, createUiSurface, element } from '@/ui/dom'
import { decodeCupPublicationPreview, publicationPreview } from './cupPublicationPreview'
import { createCupRaceLineCheck } from './cupRaceLineCheck'

interface SavedCup {
  readonly id: string
  readonly definition: { title: string; car: string; racerReward?: RacerRef }
  readonly tracks: readonly { name: string }[]
}

interface Studio {
  request(body: Record<string, unknown>): Promise<unknown>
  current(): boolean
  publish(body: Record<string, unknown>): void
  improve(id: string, targets: MixedCupCalibration): void
  download(content: string, name: string): void
}

export function frozenExports(value: unknown, count: number): string[] {
  if (!value || typeof value !== 'object' || !('files' in value) || !Array.isArray(value.files) ||
      value.files.length !== count || !value.files.every(item => typeof item === 'string' && item.length))
    throw new Error('Missing frozen track exports.')
  return value.files
}

function createRunView(cup: SavedCup, controller: AbortController) {
  const root = createUiSurface('section', 'admin-case admin-cup-section', 'dense')
  const status = element('p', 'admin-muted', 'Loading the frozen tracks and existing certificates…')
  status.setAttribute('role', 'status')
  const action = element('div')
  const checks = element('div')
  const preflight = element('div')
  const stop = button('Stop checks', 'stop-line-search', () => {
    controller.abort()
    stop.hidden = true
    if (!view.verified) status.textContent = 'Verification stopped. Resume this draft to finish. Server optimization continues.'
  }, 'tf-menu-action')
  root.append(element('h2', '', cup.definition.title), status, action, checks, stop, preflight)
  const view = { root, status, action, checks, stop, preflight, verified: false, published: false, searched: false }
  return view
}

type RunView = ReturnType<typeof createRunView>
function showPublication(view: RunView, cup: SavedCup, value: unknown, studio: Studio) {
  const panel = publicationPreview(value, cup.id, studio.publish, cup.definition.racerReward ?? null)
  const publish = panel.querySelector('[data-action=admin-cup-publish]')
  if (publish) view.action.replaceChildren(publish)
  view.preflight.replaceChildren(panel)
  view.status.textContent = publish ? 'All rounds verified. Ready to publish.' : 'Check the publication requirements below.'
}

async function launch(studio: Studio, view: RunView, cup: SavedCup, signal: AbortSignal, witnesses: readonly CupLineWitness[]) {
  const { request, download } = studio
  const preview = () => request({ action: 'publication-preview', id: cup.id })
  const [value, sources] = await Promise.all([preview(), request({ action: 'open', id: cup.id })])
  if (signal.aborted || !studio.current()) return
  const { configuration, certification } = decodeCupPublicationPreview(value, cup.id)
  const { car, trackIds } = configuration.snapshot
  if (car !== cup.definition.car || trackIds.length !== cup.tracks.length) throw new Error('The Cup lineup changed.')
  if (!sources || typeof sources !== 'object' || !('id' in sources) || sources.id !== cup.id) throw new Error('Draft revision changed.')
  const tracks = frozenExports(sources, cup.tracks.length)
  const active = () => !signal.aborted && studio.current()
  async function ready() {
    view.verified = true
    view.stop.textContent = 'Hide updates'
    view.stop.disabled = true
    view.stop.hidden = view.searched
    try {
      const updated = certification.complete ? value : await preview()
      if (active() && !view.published) showPublication(view, cup, updated, studio)
    } catch (error) {
      if (active() && !view.published) view.status.textContent = error instanceof Error ? error.message : 'Check publication readiness again.'
    } finally {
      view.stop.disabled = false
    }
  }
  view.status.textContent = 'Keep Studio open for verification. You can publish as soon as the checks pass.'
  const lines = createCupRaceLineCheck({
    draftId: cup.id, configuration, tracks, witnesses, signal, request, download,
    names: cup.tracks.map(track => track.name), certified: certification.rounds.map(round => round?.timeMicros ?? null),
    ready: () => { void ready() },
    improve: targets => { if (active() && !view.published) studio.improve(cup.id, targets) },
    published: () => view.published,
    searched: () => { view.searched = true; view.stop.hidden = view.verified },
  })
  view.checks.replaceChildren(lines)
}

/** Preserve the active workers across tab switches, schedule refreshes and
 * publication. A replacement run cancels the old workers and proof queue. */
export function createCupLineStudio(studio: Studio) {
  const root = element('div')
  let active: { id: string; controller: AbortController; view: RunView } | undefined
  function close(id: string) {
    if (active?.id !== id) return
    active.controller.abort()
    active = undefined
    root.replaceChildren()
  }
  function start(cup: SavedCup, witnesses: readonly CupLineWitness[] = []) {
    active?.controller.abort()
    const controller = new AbortController()
    const view = createRunView(cup, controller)
    active = { id: cup.id, controller, view }
    root.replaceChildren(view.root)
    root.scrollIntoView?.({ block: 'start' })
    const scoped = { ...studio, request: (body: Record<string, unknown>) => {
      if (!studio.current()) controller.abort()
      controller.signal.throwIfAborted()
      return studio.request(body)
    } }
    void launch(scoped, view, cup, controller.signal, witnesses).catch(error => {
      if (controller.signal.aborted) return
      controller.abort()
      view.stop.hidden = true
      view.status.textContent = error instanceof Error ? error.message : 'Unable to start calibration.'
    })
  }
  function published(id: string) {
    if (id !== active?.id) return
    active.view.published = true
    active.view.action.replaceChildren()
    active.view.checks.querySelector('[data-action=review-line-targets]')?.remove()
    active.view.preflight.replaceChildren()
    active.view.status.textContent = 'Cup published.'
  }
  function dispose() {
    if (active) close(active.id)
  }
  return { root, start, close, published, dispose }
}
