import { decodeSeasonCardFraming, DEFAULT_CARD_FRAMING, normalizeCardFraming, type CardFraming, type SeasonCardFraming } from '@/domain/progression/seasonCardFraming'
import type { ForgeReward } from '@/domain/progression/forgePass'
import { WINTER_DRIVER_LABEL, winterCardOutfit, winterCardReveal } from '@/domain/progression/winterCards'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { attachCardGestures } from '@/ui/components/placementGestures'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { positionDriver } from '@/ui/components/seasonCardScene'
import './cardFraming.css'

type PassCard = Extract<ForgeReward, { kind: 'card' }>
type Send = (body?: Record<string, unknown>) => Promise<unknown>
const PERCENT = 100
const STEP = .05
const PAN_STEP = .015

function same(left: CardFraming | undefined, right: CardFraming) {
  return left?.x === right.x && left.y === right.y && left.scale === right.scale
}

export function createFramingClient(send: Send) {
  async function request(body?: Record<string, unknown>): Promise<SeasonCardFraming> {
    const result = decodeSeasonCardFraming(await send(body))
    if (!result) throw new Error('Invalid card placement response.')
    return result
  }
  return {
    read: () => request(),
    async publish(outfitId: string, framing: CardFraming, expectedRevision: number) {
      const saved = await request({ outfitId, framing, expectedRevision })
      if (saved.revision !== expectedRevision + 1 || !same(saved.cards[outfitId], framing)) {
        throw new Error('Could not confirm publication. Reload to verify the placement.')
      }
      return saved
    },
  }
}
export type FramingClient = ReturnType<typeof createFramingClient>

function editableCard(reward: PassCard) {
  const reveal = createRewardReveal(winterCardReveal(reward.car, reward.rarity, true), () => {})
  const stage = reveal.querySelector<HTMLElement>('.racer-reveal-stage')
  const front = stage?.querySelector<HTMLElement>('[data-season-outfit]')
  if (!stage || !front) throw new Error('Missing card artwork.')
  stage.dataset.editing = 'true'
  stage.tabIndex = 0
  stage.setAttribute('aria-label', 'Drag or use the arrow keys to move the driver. Pinch or use plus and minus to zoom.')
  reveal.replaceChildren(stage)
  return { stage, front, reveal }
}

function createControls(preview: (value: CardFraming) => void, read: () => CardFraming, stage: HTMLElement) {
  const zoom = (delta: number) => preview({ ...read(), scale: read().scale + delta })
  const group = createUiSurface('div', 'framing-tools')
  const smaller = createMenuAction('−', 'frame-out', () => zoom(-STEP))
  const larger = createMenuAction('+', 'frame-in', () => zoom(STEP))
  smaller.setAttribute('aria-label', 'Zoom out')
  larger.setAttribute('aria-label', 'Zoom in')
  const percentage = element('output')
  group.append(smaller, percentage, larger, createMenuAction('Reset', 'frame-reset', () => preview(DEFAULT_CARD_FRAMING)))
  const moves: Record<string, readonly [number, number]> = {
    ArrowLeft: [-PAN_STEP, 0], ArrowRight: [PAN_STEP, 0], ArrowUp: [0, -PAN_STEP], ArrowDown: [0, PAN_STEP],
  }
  stage.addEventListener('keydown', event => {
    const move = moves[event.key]
    const draft = read()
    if (move) preview({ ...draft, x: draft.x + move[0], y: draft.y + move[1] })
    else if (event.key === '+' || event.key === '=') zoom(STEP)
    else if (event.key === '-') zoom(-STEP)
    else return
    event.preventDefault()
  })
  return { group, percentage }
}

export function framingEditor(reward: PassCard, client: FramingClient, back: () => void) {
  const outfitId = winterCardOutfit(reward.car, reward.rarity)
  const { stage, front, reveal } = editableCard(reward)
  const frame = createModalFrame('Place driver', `${WINTER_DRIVER_LABEL[reward.car]} · ${reward.rarity}`, cancel, 'season-framing')
  const status = element('p', 'framing-status')
  status.setAttribute('role', 'status')
  const hint = element('p', 'framing-hint', 'Drag to move · Pinch to zoom')
  let saved: SeasonCardFraming | undefined
  let draft = DEFAULT_CARD_FRAMING
  let busy = false
  const { group, percentage } = createControls(preview, () => draft, stage)
  const publish = createMenuAction('Publish for everyone', 'frame-publish', () => { void save() }, 'primary')
  const reload = createMenuAction('Reload', 'frame-reload', () => { void load() })
  const dismiss = createMenuAction('Cancel', 'frame-cancel', cancel)
  const panel = createUiSurface('div', 'framing-panel', 'dense')
  panel.append(hint, group, status, reload)
  frame.body.append(reveal, panel)
  frame.footer.append(dismiss, publish)
  attachCardGestures(stage, () => draft, preview, () => !busy && Boolean(saved))

  function dirty() { return Boolean(saved && !same(saved.cards[outfitId] ?? DEFAULT_CARD_FRAMING, draft)) }
  function cancel() {
    if (busy && saved) return
    if (!dirty() || window.confirm('Discard the unpublished placement?')) back()
  }
  function render(message: string, failed = false) {
    positionDriver(front, draft)
    percentage.textContent = `${Math.round(draft.scale * PERCENT)}%`
    status.textContent = message
    reload.hidden = !failed
    group.inert = stage.inert = busy || !saved
    publish.disabled = busy || !dirty()
    dismiss.disabled = Boolean(busy && saved)
    dismiss.textContent = saved && !dirty() ? 'Done' : 'Cancel'
  }
  function preview(value: CardFraming) {
    if (busy || !saved) return
    draft = normalizeCardFraming(value)
    render(dirty() ? 'Unpublished changes' : 'Published placement')
  }
  async function load() {
    if (busy || (dirty() && !window.confirm('Reload the published placement and discard your changes?'))) return
    busy = true
    render('Loading placement…')
    try {
      saved = await client.read()
      draft = saved.cards[outfitId] ?? DEFAULT_CARD_FRAMING
      busy = false
      render('Published placement')
    } catch (error) {
      busy = false
      render(error instanceof Error ? error.message : 'Failed to load placement.', true)
    }
  }
  async function save() {
    if (!saved || busy || !dirty() || !window.confirm('Publish this card placement for all players?')) return
    busy = true
    render('Publishing…')
    try {
      saved = await client.publish(outfitId, draft, saved.revision)
      busy = false
      render('Published for all players.')
    } catch (error) {
      busy = false
      render(error instanceof Error ? error.message : 'Publication failed. Try again.', true)
    }
  }
  void load()
  return { element: frame.overlay, cancel }
}
