import type { CarId } from '@/domain/carId'
import type { RacerRecord } from '@/domain/contentStudio/racers'
import { FORGE_PASS, FORGE_REWARD_SLOTS, type ForgeReward } from '@/domain/progression/forgePass'
import { WINTER_DRIVER_LABEL } from '@/domain/progression/winterCards'
import { seasonThumbnail, showPublishedFraming } from '@/ui/components/seasonCardScene'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { previewDialog } from '../previewDialog'
import { framingEditor } from '../seasonStudio/cardFraming'
import type { RacerClient } from './racerClient'
import { createRacerEditor } from './racerEditor'
import { loadRacerPortrait } from './racerEditorArtwork'
import { createWinterCupDraft, winterCupId } from './winterCupCopy'

type Editor = ReturnType<typeof createRacerEditor>
type PassCard = Extract<ForgeReward, { kind: 'card' }>

function seasonCards(client: RacerClient, car: CarId) {
  const grid = element('div', 'racer-winter-cards')
  const dialog = previewDialog(refresh, 'Winter Legends artwork')
  function edit(reward: PassCard, backgroundOnly = false) {
    const editor = framingEditor(reward, client.framing, dialog.close, backgroundOnly)
    dialog.show(editor.element, editor.cancel)
  }
  function refresh() {
    grid.replaceChildren()
    for (const { reward } of FORGE_REWARD_SLOTS) {
      if (reward?.kind !== 'card' || reward.car !== car) continue
      const tile = createMenuAction('', `racer-winter-${reward.rarity.toLowerCase()}`, () => edit(reward))
      tile.append(seasonThumbnail(reward), element('strong', '', reward.rarity))
      grid.append(tile)
    }
    showPublishedFraming(grid, client.framing.read)
  }
  const background = createMenuAction('Season background', 'racer-winter-background',
    () => edit({ kind: 'card', car, rarity: 'Common' }, true))
  return { grid, background, refresh, dispose: dialog.suspend }
}

function cupCopies(car: CarId, records: readonly RacerRecord[], open: (record?: RacerRecord) => void) {
  const copies = records.filter(record => record.definition.id === winterCupId(car))
  const draft = copies.find(record => record.state === 'draft')
  const published = copies.find(record => record.state === 'published')
  const actions = element('div', 'racer-copy-actions')
  if (draft) actions.append(createMenuAction('Edit Cup draft', 'racer-winter-draft', () => open(draft)))
  if (published) actions.append(createMenuAction('Open published Cup', 'racer-winter-published', () => open(published)))
  const copy = createMenuAction('Use for Cup', 'racer-winter-copy', () => {
    if (window.confirm('Copy both cards, portraits and backgrounds into a separate Cup draft? If an identical version exists, it will reopen.')) open()
  }, 'primary')
  actions.append(copy)
  return actions
}

export function createRacerArtworkSets(client: RacerClient, car: CarId, cup: Editor, initial: readonly RacerRecord[]) {
  const root = createUiSurface('section', 'racer-artwork-sets', 'dense')
  const tabs = createUiSurface('nav', 'racer-filters', 'dense')
  tabs.setAttribute('aria-label', 'Racer artwork')
  const regular = createMenuAction('Cup', 'racer-set-cup', () => select(false))
  const winter = createMenuAction(FORGE_PASS.title, 'racer-set-winter', () => select(true))
  const season = element('div', 'racer-winter-set')
  const cards = seasonCards(client, car)
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const back = createMenuAction('‹ Racers', 'racer-back', cup.leave)
  const title = element('h3', '', `${WINTER_DRIVER_LABEL[car]} Racer`)
  const hint = element('span', '', 'Tap a card to edit its background and placement.')
  const details = element('span', '', 'Create a separate Cup draft. Review the crop before publishing.')
  let copy: Editor | undefined
  let disposed = false, busy = false
  let records = initial
  function select(showWinter: boolean) {
    regular.setAttribute('aria-pressed', String(!showWinter))
    winter.setAttribute('aria-pressed', String(showWinter))
    if (showWinter) {
      cards.refresh()
      season.replaceChildren(back, title, hint, cards.grid, cards.background, details, cupCopies(car, records, open), status)
    }
    root.replaceChildren(tabs, showWinter ? season : cup)
  }
  async function run(message: string, action: () => Promise<void>) {
    if (disposed || busy) return
    busy = root.inert = true
    status.textContent = message
    try {
      await action()
      status.textContent = ''
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not load Cup artwork.'
    } finally { busy = root.inert = false }
  }
  function closeCopy() {
    copy?.dispose()
    copy = undefined
    select(true)
    void run('Loading Cup versions…', async () => {
      records = await client.listRacers()
      if (!disposed) season.querySelector('.racer-copy-actions')?.replaceWith(cupCopies(car, records, open))
    })
  }
  function open(saved?: RacerRecord) {
    void run(saved ? 'Opening Cup artwork…' : 'Copying artwork…', async () => {
      const record = saved ?? await createWinterCupDraft(client, car, await client.framing.read())
      const portrait = await loadRacerPortrait(client, record.definition.avatar)
      if (disposed) return
      copy = createRacerEditor({ client, portrait, record, definition: record.definition,
        backLabel: `‹ ${FORGE_PASS.title}`, onBack: closeCopy })
      root.replaceChildren(copy)
      root.closest('.tf-menu-content')?.scrollTo?.(0, 0)
    })
  }
  tabs.append(regular, winter)
  select(false)
  return Object.assign(root, {
    dirty: () => busy || cup.dirty() || !!copy?.dirty(),
    dispose: () => { disposed = true; cards.dispose(); cup.dispose(); copy?.dispose() },
  })
}
