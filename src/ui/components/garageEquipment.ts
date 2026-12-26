import type { QuestSnapshot } from '@/application/progression/questService'
import type { CarId } from '@/domain/carId'
import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'
import { effectPalette, type ShopAppearance } from '@/domain/progression/shopAppearance'
import { SHOP_EFFECTS, SHOP_FINISHES, type ShopEffect } from '@/domain/progression/shopCatalog'
import { ownsShopItem, type ShopWallet } from '@/domain/progression/shopWallet'
import type { GarageEquipmentChange } from '@/ui/garageEquipmentActions'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createEffectSwatch, openEffectPalette } from './garageColorPicker'
import { SHOP_ITEM_DETAILS } from './shopPreview'
import { createToggleRow } from './toggleRow'

export type EquipGarageItem = (car: CarId, change: GarageEquipmentChange) => Promise<ShopWallet>

interface EquipmentView {
  readonly snapshot: QuestSnapshot | undefined
  readonly appearance: ShopAppearance
  readonly selectedFinish: ShopAppearance['finish']
  readonly fixedBody: boolean
  readonly save: ((change: GarageEquipmentChange) => void) | undefined
  readonly busy: boolean
  readonly open: (trigger: HTMLButtonElement, options: Parameters<typeof openEffectPalette>[1]) => void
}

function readout(title: string, key: string, value: string): HTMLElement {
  const row = element('div', 'garage-equipment-readout')
  row.append(element('strong', '', title), element('span', `garage-appearance-${key}`, value))
  return row
}

function finishRow(view: EquipmentView, wallet: ShopWallet | undefined) {
  const { selectedFinish, fixedBody, appearance: { car }, save } = view
  const style = selectedFinish === 'matte' ? 'Matte' : SHOP_ITEM_DETAILS[selectedFinish].label
  const finishes = SHOP_FINISHES.filter(item => wallet && ownsShopItem(wallet, { car, item }))
  if (!save || fixedBody || !finishes.length) {
    return readout('Finish', 'finish', fixedBody && selectedFinish !== 'matte' ? `${style} · hidden on this body` : style)
  }
  const field = element('fieldset', 'garage-finishes')
  field.append(element('legend', '', 'Finish'))
  const row = element('div', 'garage-finish-options')
  for (const finish of ['matte' as const, ...finishes]) {
    const label = finish === 'matte' ? 'Matte' : SHOP_ITEM_DETAILS[finish].label
    const choice = createMenuAction(label, `garage-finish-${finish}`, () => {
      if (selectedFinish !== finish) save({ finish: finish === 'matte' ? undefined : finish })
    })
    choice.classList.add('garage-shop-action')
    choice.disabled = view.busy
    choice.setAttribute('aria-pressed', String(finish === selectedFinish))
    row.append(choice)
  }
  field.append(row)
  return field
}

function effectRow(view: EquipmentView, effect: ShopEffect, colors: readonly PaintColor[]) {
  const current = view.appearance[effect]
  const title = SHOP_ITEM_DETAILS[effect].label
  const select = (color: PaintColor | undefined) => view.save?.({ effect, color })
  const options = { effect, current, colors, select }
  const swatch = createEffectSwatch(options, trigger => view.open(trigger, options))
  swatch.disabled = view.busy || !colors.length
  const row = createToggleRow(title, '', Boolean(current), `garage-toggle-${effect}`, () => {
    if (current) select(undefined)
    else swatch.click()
  })
  row.classList.add('garage-effect-row')
  const toggle = row.querySelector('button')
  if (toggle) {
    toggle.disabled = swatch.disabled
    toggle.setAttribute('aria-label', title)
    toggle.before(swatch)
  }
  return row
}

function createGarageEquipment(view: EquipmentView) {
  const { appearance, snapshot, save } = view
  const wallet = snapshot?.shop
  const group = element('div', 'garage-equipment')
  group.append(finishRow(view, wallet))
  const colors = effectPalette(snapshot?.ledger.paintGarage)
  for (const effect of SHOP_EFFECTS) {
    if (save && wallet && ownsShopItem(wallet, { car: appearance.car, item: effect })) {
      group.append(effectRow(view, effect, colors))
    } else if (!save) {
      const color = appearance[effect]
      group.append(readout(SHOP_ITEM_DETAILS[effect].label, effect, color ? PAINT_COLORS[color].label : 'Off'))
    }
  }
  return group
}

type PanelInput = Pick<EquipmentView, 'appearance' | 'selectedFinish' | 'fixedBody' | 'snapshot'> & {
  readonly equip: EquipGarageItem | undefined
}

type UpdatePanel = (wallet?: ShopWallet) => void

export class GarageEquipmentPanel {
  private closeColors: (() => void) | undefined
  private busy = false
  private error: string | undefined

  dismiss(): boolean {
    if (!this.closeColors) return false
    this.closeColors()
    return true
  }

  render(input: PanelInput, update: UpdatePanel) {
    const { equip, snapshot, appearance: { car } } = input
    const group = createGarageEquipment({
      ...input, busy: this.busy || Boolean(snapshot?.readOnly),
      save: equip && !snapshot?.unavailable ? change => { void this.save(() => equip(car, change), update) } : undefined,
      open: (trigger, options) => {
        this.closeColors = openEffectPalette(trigger, options, () => { this.closeColors = undefined })
      },
    })
    if (this.error || this.busy) {
      const status = element('p', this.error ? 'garage-error' : 'garage-shop-note', this.error ?? 'Saving appearance…')
      status.setAttribute('role', this.error ? 'alert' : 'status')
      group.prepend(status)
    }
    return group
  }

  private async save(commit: () => Promise<ShopWallet>, update: UpdatePanel) {
    if (this.busy) return
    this.busy = true
    this.error = undefined
    update()
    let wallet: ShopWallet | undefined
    try {
      wallet = await commit()
    } catch (error) {
      this.error = error instanceof Error ? error.message : 'Could not save your equipment.'
    } finally {
      this.busy = false
      update(wallet)
    }
  }
}
