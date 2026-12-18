import { racerCardKey } from '@/presentation/racerArtwork'
import { attachCollectionStats } from '@/ui/components/collectionStats'
import type { QuestSnapshot } from '@/application/progression/questService'
import { awardOutfit, type RacerCardAward } from '@/domain/progression/racerCards'
import { createRacerReveal } from '@/ui/components/racerReveal'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

interface CardViewerActions {
  readonly snapshot: () => QuestSnapshot | undefined
  readonly canEquip: (award: RacerCardAward) => boolean
  readonly equip: (award: RacerCardAward) => void
  readonly acknowledge: (award: RacerCardAward) => void
  readonly close: () => void
  readonly displayLabel?: string
  readonly neutral?: boolean
}

const SWIPE_DISTANCE = 48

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
  let start: { x: number; y: number; pointer: number } | undefined
  rail.addEventListener('pointerdown', event => {
    if (!event.isPrimary || (event.target instanceof Element && event.target.closest('button'))) return
    start = { x: event.clientX, y: event.clientY, pointer: event.pointerId }
  })
  rail.addEventListener('pointercancel', () => { start = undefined })
  rail.addEventListener('pointerup', event => {
    if (!start || event.pointerId !== start.pointer) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    start = undefined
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

export function createGarageCardViewer(initial: RacerCardAward, actions: CardViewerActions): GarageCardViewer {
  const root = createUiSurface('section', 'garage-card-viewer', 'artwork')
  let current = initial
  function focus(): void {
    const target = actions.neutral && current.revealed ? root.closest('.modal-card')?.querySelector<HTMLButtonElement>('.modal-back')
      : root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')
    target?.focus({ preventScroll: true })
  }
  const dismiss = () => {
    const flipped = root.querySelector('.racer-reveal-card')?.getAttribute('data-revealed') === 'true'
    const acknowledge = !current.revealed && flipped && ownedCard(actions.snapshot(), current)
    actions.close()
    if (acknowledge) actions.acknowledge(current)
  }

  function move(direction: number): void {
    const collection = revealedCollection(actions.snapshot())
    const index = collection.findIndex(card => racerCardKey(card) === racerCardKey(current))
    const next = index >= 0 ? collection[index + direction] : undefined
    if (!next) return
    current = next
    render()
    focus()
  }

  function navigation(): HTMLElement | undefined {
    if (!current.revealed) return undefined
    const cards = revealedCollection(actions.snapshot())
    const index = cards.findIndex(card => racerCardKey(card) === racerCardKey(current))
    if (cards.length < 2 || index < 0) return undefined
    const rail = createUiSurface('nav', 'garage-card-viewer-navigation', 'dense')
    rail.setAttribute('aria-label', 'Browse owned racer cards')
    const previous = createMenuAction('‹', 'racer-card-previous', () => move(-1))
    const next = createMenuAction('›', 'racer-card-next', () => move(1))
    previous.setAttribute('aria-label', 'Previous card')
    next.setAttribute('aria-label', 'Next card')
    previous.disabled = index === 0
    next.disabled = index === cards.length - 1
    const label = element('span', 'garage-card-viewer-count', `${index + 1} / ${cards.length} · Swipe to browse`)
    if (actions.neutral) {
      label.textContent = `${index + 1} / ${cards.length}`
      label.setAttribute('aria-live', 'polite')
      previous.classList.add('tf-menu-icon-action')
      next.classList.add('tf-menu-icon-action')
    }
    if (!actions.neutral || !previous.disabled) rail.append(previous)
    rail.append(label)
    if (!actions.neutral || !next.disabled) rail.append(next)
    attachCollectionSwipe(rail, move)
    return rail
  }

  function equip(): void {
    if (!actions.canEquip(current)) return
    const award = current
    actions.close()
    actions.equip(award)
  }

  function render(): void {
    const reveal = createRacerReveal(current.car, dismiss, current, { fullscreen: true, neutral: actions.neutral, equip: actions.canEquip(current) ? equip : undefined })
    if (actions.neutral && current.revealed) {
      const stage = reveal.querySelector<HTMLElement>('.racer-reveal-stage')
      if (stage) { attachCollectionSwipe(stage, move); attachCollectionStats(stage, current, actions.snapshot()?.racerCards ?? []) }
    }
    const nav = navigation()
    if (nav) reveal.append(nav)
    root.replaceChildren(reveal)
    const control = root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')
    if (control) {
      control.disabled = !actions.canEquip(current)
      if (actions.displayLabel) control.textContent = actions.displayLabel
    }
  }

  function refresh(): boolean {
    if (!ownedCard(actions.snapshot(), current)) return false
    const equipControl = root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')
    if (equipControl) equipControl.disabled = !actions.canEquip(current)
    return true
  }

  render()
  return { root, focus, dismiss, cancel: actions.close, refresh }
}
