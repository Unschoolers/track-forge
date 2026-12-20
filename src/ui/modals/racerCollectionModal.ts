import { showPublishedFraming, type ReadFraming } from '@/ui/components/seasonCardScene'
import type { RewardReveal } from '@/domain/progression/rewardReveal'
import type { QuestSnapshot } from '@/application/progression/questService'
import type { CarId } from '@/domain/model'
import { awardOutfit } from '@/domain/progression/racerCards'
import { defaultOutfit, equippedAvatar, outfitCar } from '@/domain/progression/outfits'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { element } from '@/ui/dom'
import { createModalFrame } from './modalFrame'
import { createGarageCardViewer, type GarageCardViewer } from './garageCardViewer'
import { renderRacerGallery } from './garageRacerCollection'
import { createCollectionFilters, createHomeRemoveButton } from './collectionFilters'

interface Actions {
  readCardFraming?: ReadFraming | undefined
  close: () => void
  outfit?: (car: CarId, outfitId: string, revealWeek?: number) => void
  revealCard?: (week: number) => void
}
const refreshers = new WeakMap<HTMLElement, (snapshot: QuestSnapshot | undefined, notice: string | null) => void>()

export function refreshRacerCollectionModal(modal: HTMLElement, snapshot: QuestSnapshot | undefined, notice: string | null): boolean {
  const refresh = refreshers.get(modal)
  if (!refresh) return false
  refresh(snapshot, notice)
  return true
}

function attachHomeControl(gallery: HTMLElement, content: HTMLElement, snapshot: QuestSnapshot | undefined, actions: Actions): void {
  const active = equippedAvatar(snapshot?.equippedOutfits, snapshot?.ownedOutfits ?? [])
  if (!active) return
  const featured = gallery.querySelector<HTMLElement>('[data-equipped="true"]')
  const remove = createHomeRemoveButton(
    () => actions.outfit?.(active.car, defaultOutfit(active.car)),
    !actions.outfit || !snapshot || Boolean(snapshot.readOnly || snapshot.unavailable),
  )
  ;(featured ?? content).append(remove)
}

function collectibleViewer(
  reward: Extract<RewardReveal, { kind: 'avatar' }>, actions: Actions, snapshot: () => QuestSnapshot | undefined,
  canDisplay: (id: string) => boolean, close: () => void,
): GarageCardViewer {
  const { car, outfitId } = reward
  function display() {
    if (!canDisplay(outfitId)) return
    close()
    actions.outfit?.(car, outfitId)
  }
  const root = createRewardReveal(reward, close, display, false, { fullscreen: false, neutral: true, continueLabel: 'Back to collection' })
  const control = root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')
  function refresh() {
    if (!snapshot()?.ownedOutfits?.includes(outfitId)) return false
    if (control) {
      control.textContent = 'Display at home'
      control.hidden = control.disabled = !canDisplay(outfitId)
    }
    return true
  }
  refresh()
  showPublishedFraming(root, actions.readCardFraming)
  const focus = () => root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.focus({ preventScroll: true })
  return { root, focus, dismiss: close, cancel: close, refresh }
}

export function createRacerCollectionModal(initial: QuestSnapshot | undefined, actions: Actions, notice?: string | null): HTMLElement {
  let snapshot = initial
  let viewer: GarageCardViewer | undefined
  const frame = createModalFrame('Collection', '', () => {
    if (viewer) viewer.dismiss()
    else actions.close()
  }, 'racer-collection-modal', 'screen')
  const status = element('p', 'racer-collection-notice')
  const content = element('div', 'racer-collection-screen')
  const filters = createCollectionFilters()
  frame.header.append(filters.sort)
  frame.footer.hidden = true
  frame.body.append(status, content)
  const canDisplay = (id: string) => Boolean(actions.outfit && snapshot && !snapshot.readOnly && !snapshot.unavailable &&
    snapshot.ownedOutfits?.includes(id) && equippedAvatar(snapshot.equippedOutfits, snapshot.ownedOutfits)?.outfitId !== id)
  function closeViewer(triggerAction: string | undefined) {
    viewer?.root.remove()
    viewer = undefined
    content.hidden = false
    render()
    content.querySelector<HTMLButtonElement>(`[data-action="${triggerAction}"]`)?.focus()
  }
  function openViewer(next: GarageCardViewer) {
    viewer = next
    content.hidden = true
    frame.body.append(next.root)
    frame.body.scrollTop = 0
    next.focus()
  }
  function render(): void {
    content.replaceChildren(filters.categories, filters.element)
    const gallery = element('div', 'racer-collection-gallery')
    renderRacerGallery(gallery, snapshot, {
      equip: actions.outfit,
      inspectCard: (award, trigger) => openViewer(createGarageCardViewer(award, {
        snapshot: () => snapshot,
        canEquip: card => canDisplay(awardOutfit(card)),
        equip: card => actions.outfit?.(outfitCar(awardOutfit(card)) ?? card.car, awardOutfit(card), card.revealed ? undefined : card.week),
        acknowledge: card => actions.revealCard?.(card.week),
        close: () => closeViewer(trigger.dataset.action), displayLabel: 'Display at home', neutral: true,
      })),
      inspectAvatar: (reward, trigger) => openViewer(collectibleViewer(reward, actions, () => snapshot, canDisplay, () => closeViewer(trigger))),
    })
    attachHomeControl(gallery, content, snapshot, actions)
    filters.bind(gallery)
    showPublishedFraming(gallery, actions.readCardFraming)
    content.append(gallery)
  }
  function refresh(next: QuestSnapshot | undefined, nextNotice: string | null): void {
    snapshot = next
    status.textContent = nextNotice ?? (next?.error || (!next || next.readOnly || next.unavailable ? 'Cloud collection unavailable. Artwork changes are disabled.' : ''))
    status.hidden = !status.textContent
    if (viewer) { if (!viewer.refresh()) viewer.cancel(); return }
    render()
  }
  refreshers.set(frame.overlay, refresh)
  refresh(initial, notice ?? null)
  return frame.overlay
}
