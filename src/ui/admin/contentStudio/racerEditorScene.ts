import { resolveRacerScene, type CardScene } from '@/domain/contentStudio/cardScenes'
import type { RacerDefinition } from '@/domain/contentStudio/racers'
import type { StudioRarity } from '@/domain/contentStudio/catalog'
import { DEFAULT_CARD_FRAMING, sameFraming } from '@/domain/contentStudio/cardFraming'
import { createCardPlacementEditor, type CardPlacementValue } from '@/ui/admin/cardPlacement'
import { previewDialog } from '../previewDialog'
import { button } from '@/ui/dom'
import type { RacerClient } from './racerClient'

export function withRacerScene(definition: RacerDefinition, rarity: StudioRarity, scene: CardScene): RacerDefinition {
  const scenes = { ...definition.scenes }
  if (scene.background || scene.framing) scenes[rarity] = scene
  else delete scenes[rarity]
  const { scenes: _previous, ...rest } = definition
  return Object.keys(scenes).length ? { ...rest, scenes } : rest
}

type Draft = {
  readonly definition: RacerDefinition
  readonly selected: StudioRarity
  setScene(rarity: StudioRarity, scene: CardScene): void
}

function updateScene(previous: CardScene | undefined, value: CardPlacementValue, initial: CardPlacementValue): CardScene {
  const scene = { ...previous }
  if (!sameFraming(value.framing, initial.framing)) scene.framing = value.framing
  if (value.background === undefined) delete scene.background
  else scene.background = value.background
  return scene
}

export function createRacerSceneEditor(client: RacerClient, draft: Draft, preview: HTMLElement, refresh: () => void, status: HTMLElement) {
  let close: (() => void) | undefined
  const control = button('Place driver & choose background', 'racer-scene', open, 'tf-menu-action')
  const reset = button('Use default driver placement', 'racer-scene-reset', () => {
    const { selected, definition } = draft
    const { framing: _framing, ...scene } = definition.scenes?.[selected] ?? {}
    draft.setScene(selected, scene)
    refresh()
  }, 'tf-menu-action')
  function open() {
    const artwork = preview.querySelector<HTMLElement>('.racer-reveal')?.cloneNode(true)
    if (!(artwork instanceof HTMLElement)) { status.textContent = 'Card preview is loading. Try again.'; return }
    const stage = artwork.querySelector<HTMLElement>('.racer-reveal-stage')
    const scene = artwork.querySelector<HTMLElement>('.racer-reveal-front')
    if (!stage || !scene) { status.textContent = 'Card preview unavailable.'; return }
    const rarity = draft.selected
    const previous = draft.definition.scenes?.[rarity]
    const resolved = resolveRacerScene(draft.definition.scenes, rarity, !draft.definition.cards[rarity])
    const initial: CardPlacementValue = {
      framing: resolved.framing ?? DEFAULT_CARD_FRAMING,
      ...(previous?.background === undefined ? {} : { background: previous.background }),
      inheritedBackground: (rarity === 'Common' ? undefined : draft.definition.scenes?.Common?.background) ?? 'circuit',
    }
    const dialog = previewDialog(() => { close = undefined; control.focus() }, 'Cup card placement')
    const editor = createCardPlacementEditor({
      stage, scene, artwork,
      title: 'Place driver', subtitle: `${rarity} card`,
      saveLabel: 'Save placement', confirmSave: false, inheritLabel: rarity === 'Common' ? 'Use default background' : 'Use Common background',
      successMessage: 'Placement saved to racer draft.',
      listBackgrounds: () => client.listAssets('card-background'),
      load: async () => initial,
      save: async value => {
        draft.setScene(rarity, updateScene(previous, value, initial))
        refresh()
      },
      back: dialog.close,
    })
    close = dialog.suspend
    dialog.show(editor.element, editor.cancel)
  }
  function render(disabled: boolean) {
    reset.hidden = !draft.definition.scenes?.[draft.selected]?.framing
    reset.disabled = disabled
  }
  return { button: control, reset, render, dispose: () => close?.() }
}
