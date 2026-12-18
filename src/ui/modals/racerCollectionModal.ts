import type { QuestSnapshot } from '@/application/progression/questService'
import type { CarId } from '@/domain/model'
import { awardOutfit } from '@/domain/progression/racerCards'
import { equippedAvatar } from '@/domain/progression/outfits'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { element } from '@/ui/dom'
import { createModalFrame } from './modalFrame'
import { createGarageCardViewer, type GarageCardViewer } from './garageCardViewer'
import { createFeaturedHomeArtwork, renderRacerGallery } from './garageRacerCollection'

interface Actions {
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

export function createRacerCollectionModal(initial: QuestSnapshot | undefined, actions: Actions, notice?: string | null): HTMLElement {
  let snapshot = initial
  let viewer: GarageCardViewer | undefined
  let activeGift: string | undefined
  const frame = createModalFrame('Collection', 'Choose artwork to display at home.', () => {
    if (viewer) viewer.dismiss()
    else if (activeGift) { frame.body.querySelector('[data-collection-gift]')?.remove(); activeGift = undefined; content.hidden = false; render() }
    else actions.close()
  }, 'racer-collection-modal', 'screen')
  const status = element('p', 'racer-collection-notice')
  const content = element('div', 'racer-collection-screen')
  frame.footer.hidden = true
  frame.body.append(status, content)
  const canDisplay = (id: string) => Boolean(actions.outfit && snapshot && !snapshot.readOnly && !snapshot.unavailable &&
    snapshot.ownedOutfits?.includes(id) && equippedAvatar(snapshot.equippedOutfits, snapshot.ownedOutfits)?.outfitId !== id)
  function render(): void {
    content.replaceChildren()
    content.append(createFeaturedHomeArtwork(snapshot, actions.outfit))
    const gallery = element('div', 'racer-collection-gallery')
    renderRacerGallery(gallery, snapshot, {
        equip: actions.outfit,
        inspectCard: (award, trigger) => {
          const close = () => { viewer?.root.remove(); viewer = undefined; content.hidden = false; render(); content.querySelector<HTMLButtonElement>(`[data-action="${trigger.dataset.action}"]`)?.focus() }
          viewer = createGarageCardViewer(award, {
            snapshot: () => snapshot,
            canEquip: card => canDisplay(awardOutfit(card)),
            equip: card => actions.outfit?.(card.car, awardOutfit(card), card.revealed ? undefined : card.week),
            acknowledge: card => actions.revealCard?.(card.week), close, displayLabel: 'Display at home', neutral: true,
          })
          content.hidden = true
          frame.body.append(viewer.root)
          const display = viewer.root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')
          if (display) display.textContent = 'Display at home'
          viewer.focus()
        },
        inspectAvatar: (reward, triggerAction) => {
          activeGift = reward.outfitId
          content.hidden = true
          const reveal = createRewardReveal(reward, () => {
            reveal.remove(); activeGift = undefined; content.hidden = false; render()
            content.querySelector<HTMLButtonElement>(`[data-action="${triggerAction}"]`)?.focus()
          }, canDisplay(reward.outfitId) ? () => actions.outfit?.(reward.car, reward.outfitId) : undefined, false, { fullscreen: false, neutral: true })
          const display = reveal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')
          if (display) display.textContent = 'Display at home'
          reveal.dataset.collectionGift = reward.outfitId
          frame.body.append(reveal)
        },
      })
    content.append(gallery)
  }
  function refresh(next: QuestSnapshot | undefined, nextNotice: string | null): void {
    snapshot = next
    status.textContent = nextNotice ?? (next?.error || (!next || next.readOnly || next.unavailable ? 'Cloud collection unavailable. Artwork changes are disabled.' : ''))
    status.hidden = !status.textContent
    if (viewer) { if (!viewer.refresh()) viewer.cancel(); return }
    if (activeGift) {
      if (!snapshot?.ownedOutfits?.includes(activeGift)) {
        frame.body.querySelector('[data-collection-gift]')?.remove()
        activeGift = undefined
        content.hidden = false
        render()
        return
      }
      const control = frame.body.querySelector<HTMLButtonElement>('[data-collection-gift] [data-action="racer-reveal-equip"]')
      if (control) control.disabled = !canDisplay(activeGift)
      return
    }
    render()
  }
  refreshers.set(frame.overlay, refresh)
  refresh(initial, notice ?? null)
  return frame.overlay
}
