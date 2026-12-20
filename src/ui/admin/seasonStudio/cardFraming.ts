import { decodeSeasonCardFraming, DEFAULT_CARD_FRAMING, type CardFraming, type SeasonCardFraming } from '@/domain/progression/seasonCardFraming'
import { sameFraming } from '@/domain/contentStudio/cardFraming'
import { sameBackground, type CardBackground } from '@/domain/contentStudio/cardBackground'
import type { ForgeReward } from '@/domain/progression/forgePass'
import { WINTER_DRIVER_LABEL, winterCardOutfit, winterCardReveal } from '@/domain/progression/winterCards'
import { createCardPlacementEditor, type CardPlacementValue } from '@/ui/admin/cardPlacement'
import type { ListBackgrounds } from '@/ui/admin/backgroundPicker'
import { createRewardReveal } from '@/ui/components/racerReveal'

type PassCard = Extract<ForgeReward, { kind: 'card' }>
type Send = (body?: Record<string, unknown>) => Promise<unknown>

export function createFramingClient(send: Send, listBackgrounds?: ListBackgrounds) {
  async function request(body?: Record<string, unknown>): Promise<SeasonCardFraming> {
    const result = decodeSeasonCardFraming(await send(body))
    if (!result) throw new Error('Invalid card placement response.')
    return result
  }
  function checkRevision(saved: SeasonCardFraming, expected: number) {
    if (saved.revision !== expected + 1) throw new Error('Could not confirm publication. Reload to verify the placement.')
  }
  return {
    listBackgrounds,
    read: () => request(),
    async publish(outfitId: string, framing: CardFraming, expectedRevision: number, background?: CardBackground | null) {
      const saved = await request({ outfitId, framing, expectedRevision, ...(background === undefined ? {} : { background }) })
      checkRevision(saved, expectedRevision)
      const actual = saved.cards[outfitId]
      if (!actual || !sameFraming(actual, framing) ||
        (background !== undefined && !sameBackground(saved.backgrounds?.[outfitId], background ?? undefined))) {
        throw new Error('Could not confirm publication. Reload to verify the placement.')
      }
      return saved
    },
    async publishBackground(background: CardBackground, expectedRevision: number) {
      const saved = await request({ background, expectedRevision })
      checkRevision(saved, expectedRevision)
      if (!sameBackground(saved.background ?? 'hearth', background)) {
        throw new Error('Could not confirm publication. Reload to verify the placement.')
      }
      return saved
    },
  }
}
export type FramingClient = ReturnType<typeof createFramingClient>

function editableCard(reward: PassCard) {
  const artwork = createRewardReveal(winterCardReveal(reward.car, reward.rarity, true), () => {})
  const stage = artwork.querySelector<HTMLElement>('.racer-reveal-stage')
  const scene = stage?.querySelector<HTMLElement>('[data-season-outfit]')
  if (!stage || !scene) throw new Error('Missing card artwork.')
  artwork.replaceChildren(stage)
  return { stage, scene, artwork }
}

export function framingEditor(reward: PassCard, client: FramingClient, back: () => void, backgroundOnly = false) {
  const outfitId = winterCardOutfit(reward.car, reward.rarity)
  let snapshot: SeasonCardFraming | undefined
  const listBackgrounds = client.listBackgrounds ?? (async () => [])
  async function load(): Promise<CardPlacementValue> {
    snapshot = await client.read()
    const inheritedBackground = snapshot.background ?? 'hearth'
    const background = backgroundOnly ? inheritedBackground : snapshot.backgrounds?.[outfitId]
    return {
      framing: snapshot.cards[outfitId] ?? DEFAULT_CARD_FRAMING,
      inheritedBackground,
      ...(background === undefined ? {} : { background }),
    }
  }
  async function save(value: CardPlacementValue) {
    if (!snapshot) throw new Error('Placement has not loaded.')
    if (backgroundOnly) {
      snapshot = await client.publishBackground(value.background ?? 'hearth', snapshot.revision)
      return
    }
    const changed = !sameBackground(snapshot.backgrounds?.[outfitId], value.background)
    snapshot = await client.publish(outfitId, value.framing, snapshot.revision, changed ? value.background ?? null : undefined)
  }
  return createCardPlacementEditor({
    ...editableCard(reward), load, save, back, listBackgrounds,
    title: backgroundOnly ? 'Season background' : 'Place driver',
    subtitle: backgroundOnly ? 'Default for all season cards' : `${WINTER_DRIVER_LABEL[reward.car]} · ${reward.rarity}`,
    backgroundOnly,
  })
}
