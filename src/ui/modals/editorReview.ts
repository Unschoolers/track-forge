import type { AppSnapshot } from '@/application/appState'
import { draftGuidance, type DraftTip } from '@/application/editor/draftGuidance'
import type { EditorTool } from '@/domain/editor/editorGeometry'
import { zoneCellIndex } from '@/domain/track/zoneCellIndex'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import type { Vector2 } from '@/domain/geometry/vector2'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { getTrackEnvironment } from '@/presentation/environments'
import type { ZoneReview } from '@/presentation/environments/editorZoneReview'
import { editorToolLabel } from '@/ui/editor/editorToolPalette'
import { reviewPreview } from '@/ui/editor/reviewPreview'
import { button, element, createUiSurface } from '@/ui/dom'
import { createModalFrame } from './modalFrame'

interface ReviewActions {
  readonly close: () => void
  readonly show: (position: Vector2, issueIndex?: number) => void
  readonly tool: (tool: EditorTool) => void
}

type Draft = Pick<AppSnapshot, 'editor' | 'currentTrack' | 'editorUi'>

function tipRow(tip: DraftTip, actions: ReviewActions) {
  const row = element('div', 'review-tip')
  const text = element('div')
  text.append(element('strong', '', tip.title))
  if (tip.detail) text.append(element('p', '', tip.detail))
  row.append(text)
  const { position, tool } = tip
  if (position) row.append(button('Show', 'review-show-tip', () => actions.show(position, tip.issueIndex)))
  else if (tool) row.append(button(editorToolLabel(tool), 'review-use-tool', () => actions.tool(tool)))
  return row
}

function guidance(tips: readonly DraftTip[], actions: ReviewActions, drift: boolean) {
  const list = createUiSurface('section', 'review-guidance', 'dense')
  list.append(element('h3', 'review-kicker', 'Next steps'))
  if (tips.length) list.append(...tips.map(tip => tipRow(tip, actions)))
  else list.append(element('strong', '', 'Road checks passed'), element('p', '', drift ? 'Use Play to test the cones and time limit.' : 'Use Drive to test the racing line and checkpoint order.'))
  return list
}

function initialZone({ editor, editorUi }: Draft, reviews: readonly ZoneReview[]) {
  if (editorUi.tool === 'zone') {
    const selected = editorUi.selectedZone
    const kind = selected ? zoneCellIndex(activeSceneryZones(editor)).kindAt(selected.x, selected.y) : editorUi.zoneBrush?.kind
    const choice = reviews.findIndex(review => review.kind === kind)
    if (choice >= 0) return choice
  }
  return Math.max(0, reviews.findIndex(review => !review.placed))
}

function zoneNavigator(reviews: readonly ZoneReview[], index: number, choose: (index: number) => void) {
  const menu = element('div', 'review-nav')
  function arrow(label: string, sign: string, delta: number) {
    const control = button(sign, `review-${label.toLowerCase()}`, () => {
      index = (index + delta + reviews.length) % reviews.length
      choose(index)
    }, 'modal-close')
    control.setAttribute('aria-label', `${label} zone`)
    return control
  }
  const title = element('div')
  if (reviews.length > 1) menu.append(arrow('Previous', '‹', -1))
  menu.append(title)
  if (reviews.length > 1) menu.append(arrow('Next', '›', 1))
  return { menu, title }
}

function zoneDetails(state: Draft, reviews: readonly ZoneReview[], actions: ReviewActions,
  preview: ReturnType<typeof reviewPreview>) {
  const panel = createUiSurface('section', 'review-zone', 'dense')
  if (!reviews.length) {
    panel.append(element('strong', '', 'No zones painted'), element('p', '', 'Paint a zone to preview its scenery and check where landmarks fit.'),
      button('Open Zones', 'review-paint', () => actions.tool('zone')))
    return panel
  }
  const initial = initialZone(state, reviews)
  const { menu, title } = zoneNavigator(reviews, initial, select)
  const detail = element('div', 'review-zone-detail')
  detail.setAttribute('aria-live', 'polite')
  const buttons = element('div', 'review-zone-actions')
  let closeUp = false
  let selected = initial
  const zoomLabel = element('span', '', 'Close-up')
  const zoom = button('', 'review-zoom', () => {
    closeUp = !closeUp
    zoomLabel.textContent = closeUp ? 'Overview' : 'Close-up'
    preview.view(closeUp ? reviews[selected]?.position : undefined)
  })
  zoom.append(zoomLabel)
  const show = button('Show on track', 'review-show', () => {
    const review = reviews[selected]
    if (review) actions.show(review.position)
  }, 'button button-primary')
  buttons.append(zoom, show)
  panel.append(menu, detail, buttons)
  select(initial)
  return panel

  function select(index: number) {
    const review = reviews[index]
    if (!review) return
    selected = index
    const label = reviews.length === 1 ? 'Painted zone' : `Zone type ${index + 1} of ${reviews.length}`
    title.replaceChildren(element('span', 'review-kicker', label), element('h3', '', review.label))
    const count = element('strong', '', `${review.feature} · ${review.placed}`)
    count.dataset.missing = String(!review.placed)
    detail.replaceChildren(count, element('span', '', `${review.total} placed in total`))
    if (review.tip) detail.append(element('p', '', review.tip))
    if (closeUp) preview.view(review.position)
  }
}

export function createEditorReview(state: Draft, geometry: TrackGeometry, actions: ReviewActions) {
  const { editor, currentTrack } = state
  const environment = getTrackEnvironment(editor.environmentId)
  const frame = createModalFrame('Track review', currentTrack?.name ?? environment.label, actions.close,
    'editor-menu-modal editor-review', 'dismiss')
  const layout = element('div', 'review-layout')
  const map = element('div', 'review-map')
  const caption = element('div', 'review-map-caption')
  const total = element('span', '', environment.label)
  caption.append(element('h3', 'review-kicker', 'Scenery preview'), total)
  const details = element('div', 'review-details')
  const preview = reviewPreview({ editor, geometry }, (reviews, count) => {
    total.textContent = `${environment.label} · ${count} placed`
    details.prepend(zoneDetails(state, reviews, actions, preview))
  })
  map.append(caption, preview.surface)
  details.append(guidance(draftGuidance(state, geometry), actions, !!currentTrack?.drift))
  layout.append(map, details)
  frame.body.append(layout)
  return { element: frame.overlay, dispose: preview.dispose }
}
