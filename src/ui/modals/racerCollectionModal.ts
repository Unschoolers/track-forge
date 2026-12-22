import type { ReadSeasonCardHistory } from '@/ui/components/seasonCardBack'
import { showPublishedFraming, type ReadFraming } from '@/ui/components/seasonCardScene'
import { cardRewardReveal, type RewardReveal } from '@/domain/progression/rewardReveal'
import type { QuestSnapshot } from '@/application/progression/questService'
import type { CarId } from '@/domain/model'
import { defaultOutfit, equippedAvatar } from '@/domain/progression/outfits'
import { element } from '@/ui/dom'
import { createModalFrame } from './modalFrame'
import { createGarageCardViewer, type GarageCardViewer } from './garageCardViewer'
import { renderRacerGallery } from './garageRacerCollection'
import { createCollectionFilters, createHomeRemoveButton } from './collectionFilters'

interface Actions {
  readCardFraming?: ReadFraming | undefined
  readHistory?: ReadSeasonCardHistory | undefined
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

export function createRacerCollectionModal(initial: QuestSnapshot | undefined, actions: Actions, notice?: string | null): HTMLElement {
  let snapshot = initial
  let viewer: GarageCardViewer | undefined
  let visibleCards: () => RewardReveal[]
  let galleryScroll = 0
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
    frame.body.scrollTop = galleryScroll
    const trigger = [...content.querySelectorAll<HTMLButtonElement>('button')].find(button => button.dataset.action === triggerAction)
    ;(trigger ?? frame.header.querySelector<HTMLButtonElement>('.modal-back'))?.focus({ preventScroll: true })
  }
  function openViewer(reward: RewardReveal, triggerAction: string | undefined) {
    galleryScroll = frame.body.scrollTop
    viewer = createGarageCardViewer(reward, {
      snapshot: () => snapshot,
      collection: () => visibleCards(),
      canEquip: canDisplay,
      equip: actions.outfit,
      acknowledge: card => actions.revealCard?.(card.week),
      close: () => closeViewer(triggerAction),
      readCardFraming: actions.readCardFraming, readHistory: actions.readHistory,
    })
    content.hidden = true
    frame.body.append(viewer.root)
    frame.body.scrollTop = 0
    viewer.focus()
  }
  function render(): void {
    content.replaceChildren(filters.categories, filters.element)
    const gallery = element('div', 'racer-collection-gallery')
    visibleCards = renderRacerGallery(gallery, snapshot, {
      equip: actions.outfit,
      inspectCard: (award, trigger) => openViewer(cardRewardReveal(award), trigger.dataset.action),
      inspectAvatar: openViewer,
    })
    attachHomeControl(gallery, content, snapshot, actions)
    filters.bind(gallery)
    showPublishedFraming(gallery, actions.readCardFraming)
    content.append(gallery)
  }
  function refresh(next: QuestSnapshot | undefined, nextNotice: string | null): void {
    const inventoryChanged = snapshot?.racerCards !== next?.racerCards || snapshot?.ownedOutfits !== next?.ownedOutfits
    snapshot = next
    status.textContent = nextNotice ?? (next?.error || (!next || next.readOnly || next.unavailable ? 'Cloud collection unavailable. Artwork changes are disabled.' : ''))
    status.hidden = !status.textContent
    if (!viewer || inventoryChanged) render()
    if (viewer && !viewer.refresh()) viewer.cancel()
  }
  refreshers.set(frame.overlay, refresh)
  refresh(initial, notice ?? null)
  return frame.overlay
}
