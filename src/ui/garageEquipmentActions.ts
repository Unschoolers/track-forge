import type { CloudProgress, CloudProgressPort } from '@/application/progression/cloudProgress'
import { ShopConflict } from '@/application/progression/shopClient'
import type { CarId } from '@/domain/carId'
import type { PaintColor, PaintGarage } from '@/domain/progression/carPaint'
import { effectPalette } from '@/domain/progression/shopAppearance'
import type { ShopEffect, ShopFinish } from '@/domain/progression/shopCatalog'
import { ownsShopItem, type ShopEquipment, type ShopWallet } from '@/domain/progression/shopWallet'

export type GarageEquipmentChange = { effect: ShopEffect; color: PaintColor | undefined } | { finish: ShopFinish | undefined }

function liveAccount(cloud: CloudProgressPort) {
  const account = cloud.snapshot()
  return account?.progress && !account.authOnly && !account.rehearsal && !cloud.rehearsalKey?.() && !cloud.requiresReconnect?.()
    ? { owner: account.userId, progress: account.progress } : undefined
}

function equipmentInventory({ revision, shop: wallet, ledger }: CloudProgress, afterRevision?: number) {
  if (!wallet || (afterRevision !== undefined && revision <= afterRevision)) {
    throw new Error('Could not load your latest equipment. Reconnect to refresh the Garage.')
  }
  return { revision, wallet, garage: ledger.paintGarage }
}

function validateChange(car: CarId, change: GarageEquipmentChange, wallet: ShopWallet, garage: PaintGarage | undefined): void {
  const item = 'effect' in change ? change.color && change.effect : change.finish
  if (item && !ownsShopItem(wallet, { car, item })) throw new Error('Unlock this item for this car before equipping it.')
  if ('effect' in change && change.color && !effectPalette(garage).includes(change.color)) {
    throw new Error('Unlock this paint color before equipping it.')
  }
}

function changeEquipment(current: ShopEquipment | undefined, change: GarageEquipmentChange): ShopEquipment | undefined {
  const next = { ...current }
  if ('effect' in change) {
    if (next[change.effect] === change.color) return undefined
    if (change.color === undefined) delete next[change.effect]
    else next[change.effect] = change.color
  } else {
    if (next.finish === change.finish) return undefined
    if (change.finish === undefined) delete next.finish
    else next.finish = change.finish
  }
  return next
}

/** Save a single Garage choice using the same receipts and revision guard as the Shop. */
export function garageEquipmentActions(cloud: CloudProgressPort | undefined, lifetime: AbortSignal): {
  equip?: (car: CarId, change: GarageEquipmentChange) => Promise<ShopWallet>
} {
  const shop = cloud?.shop
  if (!cloud || !shop) return {}
  const owner = liveAccount(cloud)?.owner
  if (!owner) return {}
  const epoch = cloud.accountEpoch?.()
  const currentProgress = () => {
    lifetime.throwIfAborted()
    const current = liveAccount(cloud)
    if (current?.owner !== owner || cloud.accountEpoch?.() !== epoch) throw new Error('Reconnect and reopen the Garage to change equipment.')
    return current.progress
  }
  const refresh = async (afterRevision?: number) => {
    currentProgress()
    await cloud.refresh(lifetime, false)
    return equipmentInventory(currentProgress(), afterRevision)
  }
  return {
    async equip(car, change) {
      currentProgress()
      let expectedRevision: number
      try {
        const recovered = await shop.recover()
        const { revision, wallet, garage } = recovered
          ? await refresh(recovered.command.expectedRevision) : equipmentInventory(currentProgress())
        const equipment = changeEquipment(wallet.equipped[car], change)
        if (!equipment) return wallet
        validateChange(car, change, wallet, garage)
        expectedRevision = revision
        await shop.submit({ kind: 'equip', operationId: crypto.randomUUID(), expectedRevision, car, equipment })
      } catch (error) {
        if (!(error instanceof ShopConflict)) throw error
        await refresh()
        throw new Error('Your saved equipment changed. Review the Garage and try again.', { cause: error })
      }
      try {
        return (await refresh(expectedRevision)).wallet
      } catch (error) {
        currentProgress()
        throw new Error('Appearance saved. Reconnect to refresh your Garage.', { cause: error })
      }
    },
  }
}
