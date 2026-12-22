import { racerCardKey } from '@/presentation/racerArtwork'
import type { CarId } from '@/domain/model'
import { outfitCar } from '@/domain/progression/outfits'
import { cardRewardReveal, type RewardReveal } from '@/domain/progression/rewardReveal'
import { winterCard } from '@/domain/progression/winterCards'
import type { QuestSnapshot } from '@/application/progression/questService'
import { awardOutfit, type RacerCardAward } from '@/domain/progression/racerCards'
import type { ReadSeasonCardHistory } from '@/ui/components/seasonCardBack'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { showPublishedFraming, type ReadFraming } from '@/ui/components/seasonCardScene'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

interface CardViewerActions {
  readonly snapshot: () => QuestSnapshot | undefined
  readonly canEquip: (outfitId: string) => boolean
  readonly equip: ((car: CarId, outfitId: string, revealWeek?: number) => void) | undefined
  readonly acknowledge: (award: RacerCardAward) => void
  readonly close: () => void
  readonly collection?: () => readonly RewardReveal[]
  readonly readCardFraming?: ReadFraming | undefined
  readonly readHistory?: ReadSeasonCardHistory | undefined
}

function outfitId(reward: RewardReveal): string {
  return reward.kind === 'card' ? awardOutfit(reward.award) : reward.outfitId
}

function cardKey(reward: RewardReveal): string {
  return reward.kind === 'card' ? racerCardKey(reward.award) : reward.outfitId
}

function owned(snapshot: QuestSnapshot | undefined, reward: RewardReveal): boolean {
  return reward.kind === 'card' ? ownedCard(snapshot, reward.award) : Boolean(snapshot?.ownedOutfits?.includes(reward.outfitId))
}

const SWIPE_DISTANCE = 48
const SWIPE_WINDOW_MS = 450

function ownedCard(snapshot: QuestSnapshot | undefined, award: RacerCardAward): boolean {
  return Boolean(snapshot?.ownedOutfits?.includes(awardOutfit(award)) &&
    snapshot.racerCards?.some(card => card.week === award.week && racerCardKey(card) === racerCardKey(award)))
}

/** Inspect one best revealed receipt per collectible, including other car colors. */
function revealedCollection(snapshot: QuestSnapshot | undefined): RacerCardAward[] {
  const best = new Map<string, RacerCardAward>()
  for (const award of snapshot?.racerCards ?? []) {
    if (!award.revealed || !ownedCard(snapshot, award)) continue
    const id = racerCardKey(award)
    const previous = best.get(id)
    if (!previous || award.rank < previous.rank || (award.rank === previous.rank && award.week > previous.week)) best.set(id, award)
  }
  return [...best.values()].sort((a, b) => b.week - a.week)
}

function attachCollectionSwipe(rail: HTMLElement, move: (direction: number) => void): void {
  let start: PointerEvent | undefined
  rail.addEventListener('pointerdown', event => {
    if (!event.isPrimary || (event.target instanceof Element && event.target.closest('button'))) return
    start = event
  })
  rail.addEventListener('pointercancel', () => { start = undefined })
  rail.addEventListener('pointerup', event => {
    if (!start || event.pointerId !== start.pointerId) return
    const down = start
    start = undefined
    // A deliberate drag to examine the foil should keep the same card.
    if (event.timeStamp - down.timeStamp > SWIPE_WINDOW_MS) return
    const dx = event.clientX - down.clientX
    const dy = event.clientY - down.clientY
    if (Math.abs(dx) >= SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 1 : -1)
  })
}

export interface GarageCardViewer {
  readonly root: HTMLElement
  readonly focus: () => void
  readonly dismiss: () => void
  readonly cancel: () => void
  readonly refresh: () => boolean
}

function navigation(cards: readonly RewardReveal[], index: number, move: (direction: number) => void, neutral: boolean): HTMLElement | undefined {
  if (cards.length <= 1 || index < 0) return undefined
  const rail = createUiSurface('nav', 'garage-card-viewer-navigation', 'dense')
  rail.setAttribute('aria-label', 'Browse owned racer cards')
  const previous = createMenuAction('‹', 'racer-card-previous', () => move(-1))
  const next = createMenuAction('›', 'racer-card-next', () => move(1))
  previous.setAttribute('aria-label', 'Previous card')
  next.setAttribute('aria-label', 'Next card')
  previous.disabled = index === 0
  next.disabled = index === cards.length - 1
  const label = element('span', 'garage-card-viewer-count', `${index + 1} / ${cards.length} · Swipe to browse`)
  if (neutral) {
    label.textContent = `${index + 1} / ${cards.length}`
    label.setAttribute('aria-live', 'polite')
    previous.classList.add('tf-menu-icon-action')
    next.classList.add('tf-menu-icon-action')
  }
  if (!neutral || !previous.disabled) rail.append(previous)
  rail.append(label)
  if (!neutral || !next.disabled) rail.append(next)
  attachCollectionSwipe(rail, move)
  return rail
}

function focusedArrow(root: HTMLElement): string | undefined {
  return root.querySelector<HTMLElement>('.garage-card-viewer-navigation button:focus')?.dataset.action
}

function restoreArrow(root: HTMLElement, action: string | undefined): boolean {
  if (!action) return false
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('.garage-card-viewer-navigation button:enabled')]
  const target = buttons.find(button => button.dataset.action === action) ?? buttons[0]
  target?.focus({ preventScroll: true })
  return Boolean(target)
}

function updateNavigation(root: HTMLElement, position: { cards: readonly RewardReveal[]; index: number }, move: (direction: number) => void, neutral: boolean) {
  const { cards, index } = position
  const existing = root.querySelector<HTMLElement>('.garage-card-viewer-navigation')
  const key = `${index}/${cards.length}`
  if (existing?.dataset.position === key) return
  const action = focusedArrow(root)
  existing?.remove()
  const nav = navigation(cards, index, move, neutral)
  if (nav) {
    nav.dataset.position = key
    root.firstElementChild?.append(nav)
  }
  if (action && !restoreArrow(root, action)) root.querySelector<HTMLButtonElement>('.collection-flip')?.focus({ preventScroll: true })
}

/** Browse a filtered Collection or the Garage's complete Cup history. */
export function createGarageCardViewer(initial: RewardReveal, actions: CardViewerActions): GarageCardViewer {
  const root = createUiSurface('section', 'garage-card-viewer', 'artwork')
  const neutral = Boolean(actions.collection)
  let current = initial
  const read = actions.readHistory
  let history: ReturnType<ReadSeasonCardHistory> | undefined
  let historyOutfits = actions.snapshot()?.ownedOutfits
  const readHistory = read && (() => {
    const outfits = actions.snapshot()?.ownedOutfits
    if (outfits !== historyOutfits) {
      historyOutfits = outfits
      history = undefined
    }
    history ??= read()
    return history
  })
  const canEquip = () => actions.canEquip(outfitId(current))
  const fullscreen = () => current.kind === 'card' || Boolean(winterCard(current.outfitId))

  function focus(): void {
    const target = neutral && current.revealed && fullscreen() ? root.closest('.modal-card')?.querySelector<HTMLButtonElement>('.modal-back')
      : root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')
    target?.focus({ preventScroll: true })
  }

  function dismiss(): void {
    const flipped = root.querySelector('.racer-reveal-card')?.getAttribute('data-revealed') === 'true'
    const award = current.kind === 'card' && !current.revealed && flipped && owned(actions.snapshot(), current) ? current.award : undefined
    actions.close()
    if (award) actions.acknowledge(award)
  }

  function position() {
    const snapshot = actions.snapshot()
    const cards = actions.collection?.().filter(card => owned(snapshot, card)) ?? revealedCollection(snapshot).map(card => cardRewardReveal(card))
    return { cards, index: cards.findIndex(card => cardKey(card) === cardKey(current)) }
  }

  function move(direction: number): void {
    const { cards, index } = position()
    const next = index >= 0 ? cards[index + direction] : undefined
    if (!next) return
    const action = focusedArrow(root)
    current = next
    render()
    if (!restoreArrow(root, action)) focus()
  }

  function equip(): void {
    if (!canEquip()) return
    const id = outfitId(current)
    actions.close()
    if (current.kind === 'card') actions.equip?.(outfitCar(id) ?? current.car, id, current.revealed ? undefined : current.award.week)
    else actions.equip?.(current.car, id)
  }

  function render(): void {
    const reveal = createRewardReveal(current, dismiss, current.revealed || canEquip() ? equip : undefined, false, {
      fullscreen: fullscreen(), neutral, continueLabel: 'Back to collection', readHistory,
      ...(neutral ? { history: actions.snapshot()?.racerCards ?? [] } : {}),
    })
    const stage = reveal.querySelector<HTMLElement>('.racer-reveal-stage')
    if (stage && neutral && current.revealed) attachCollectionSwipe(stage, move)
    root.replaceChildren(reveal)
    showPublishedFraming(reveal, actions.readCardFraming)
    refresh()
  }

  function refresh(): boolean {
    if (!owned(actions.snapshot(), current)) return false
    const control = root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')
    if (control) {
      control.disabled = !canEquip()
      if (current.revealed) control.hidden = control.disabled
      if (neutral) control.textContent = 'Display at home'
    }
    if (current.revealed) updateNavigation(root, position(), move, neutral)
    return true
  }

  render()
  return { root, focus, dismiss, cancel: actions.close, refresh }
}
