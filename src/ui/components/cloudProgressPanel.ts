import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import { claimableRewards, rewardCans, type QuestLedger } from '@/domain/progression/quests'
import { CAR_IDS } from '@/domain/carId'
import { CAR_PALETTE, getCarPaint, PAINT_COLORS } from '@/domain/progression/carPaint'
import { availableOutfits, defaultOutfit, equippedOutfit } from '@/domain/progression/outfits'
import { createPaintCollection } from '@/ui/components/paintCollection'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import blue from '@/assets/avatars/blue.webp?url'
import red from '@/assets/avatars/red.webp?url'
import green from '@/assets/avatars/green.webp?url'
import yellow from '@/assets/avatars/yellow.webp?url'

const avatarImages = { blue, red, green, yellow }

/** An opt-in development preview, not a second production economy. */
export function createCloudProgressPanel(client: CloudProgressPort, local: QuestLedger | undefined): HTMLElement {
  const root = element('section', 'quest-view')
  let account: CloudAccount | undefined = client.snapshot()
  let busy = false
  let error = ''
  function run(operation: () => Promise<void>): void {
    if (busy) return
    busy = true
    error = ''
    render()
    void operation().catch((cause: unknown) => {
      account = client.snapshot()
      error = cause instanceof Error ? cause.message : 'Cloud progression unavailable.'
    }).finally(() => {
      busy = false
      render()
    })
  }
  function render(): void {
    root.replaceChildren(element('h3', 'quest-period-title', 'Cloud account'),
      element('p', 'quest-reset', 'Optional cloud inventory preview. Your device’s offline paints and quests remain separate.'))
    const action = (label: string, id: string, operation: () => Promise<void>) => {
      const control = createMenuAction(label, id, () => run(operation))
      control.disabled = busy
      root.append(control)
    }
    if (busy) root.append(element('p', 'quest-reset', 'Connecting…'))
    if (error) {
      const message = element('p', 'modal-subtitle', error)
      message.setAttribute('role', 'alert')
      root.append(message)
    }
    action(account ? 'Switch Google account' : 'Sign in with Google', 'cloud-google-sign-in', async () => { account = undefined; account = await client.signIn() })
    if (busy) return
    if (!account) {
      if (client.canRestore?.() && client.restore) {
        action('Reconnect Google account', 'cloud-reconnect', async () => { account = await client.restore?.() })
        action('Forget remembered account', 'cloud-forget', async () => { await client.signOut() })
      }
      return
    }
    action(account.authOnly ? 'Verify account' : 'Sync cloud inventory', 'cloud-refresh', async () => { account = await client.refresh() })
    action('Sign out', 'cloud-sign-out', async () => {
      account = undefined
      await client.signOut()
    })
    if (account.authOnly) {
      root.append(element('p', 'quest-reset', 'Google account verified. Cloud inventory and synchronization remain disabled.'))
      return
    }
    if (!account.progress) {
      const accountId = element('input', 'name-input')
      accountId.readOnly = true
      accountId.value = account.userId
      accountId.setAttribute('aria-label', 'Verified Google account ID')
      accountId.addEventListener('focus', () => accountId.select())
      root.append(element('p', 'quest-reset', 'Verified Google account ID (for migration authorization)'), accountId)
      root.append(element('p', 'quest-reset', 'Import your current cans and acquired paints once. Existing local data will not be deleted. Unverified quest progress is not imported.'))
      if (!local) root.append(element('p', 'quest-reset', 'Local inventory unavailable. Resolve the local save error before initializing.'))
      else if (account.legacyImportAllowed) action('Import local paints once', 'cloud-import', async () => { account = await client.initialize(local) })
      else root.append(element('p', 'quest-reset', 'Legacy import is not yet authorized for this account. Your local collection is unchanged. Sync cloud inventory after authorization.'))
      if (local && local.balance === 0 && CAR_IDS.every(car => getCarPaint(local.paintGarage, car).owned.length === 0)) {
        root.append(element('p', 'quest-reset', 'Creating an empty inventory permanently closes legacy import for this account.'))
        action('Create empty cloud inventory', 'cloud-create-empty', async () => { account = await client.initialize() })
      }
      return
    }
    root.append(element('p', 'quest-reset', 'Cloud inventory loaded · revision ' + account.progress.revision + '. Changes made here are saved to your Google account.'))
    const { ledger, ownedOutfits, equippedOutfits } = account.progress
    root.append(createPaintCollection(ledger))
    root.append(element('h3', 'quest-period-title', 'Cloud garage'))
    for (const car of CAR_IDS) {
      root.append(element('h4', 'quest-label', car.toUpperCase()))
      const paint = getCarPaint(ledger.paintGarage, car)
      for (const choice of ['factory', ...new Set([...CAR_PALETTE[car], ...paint.owned])] as const) {
        const label = choice === 'factory' ? 'Factory paint' : PAINT_COLORS[choice].label
        if (paint.equipped === choice) {
          root.append(element('p', 'quest-reset', label + ' equipped'))
          continue
        }
        const unlocked = choice === 'factory' || paint.owned.includes(choice)
        if (unlocked || ledger.inventory[choice] >= PAINT_COLORS[choice].cost) {
          action(unlocked ? 'Equip ' + label : 'Unlock ' + label, 'cloud-paint-' + car + '-' + choice,
            async () => { account = await client.paint(car, choice) })
        }
      }
      const image = document.createElement('img')
      image.src = avatarImages[car]
      image.alt = car + ' default racer'
      image.loading = 'lazy'
      image.decoding = 'async'
      image.style.cssText = 'width:96px;height:128px;object-fit:contain'
      root.append(image)
      for (const outfit of availableOutfits(car, ownedOutfits)) {
        const label = outfit === defaultOutfit(car) ? 'Default racer · free' : outfit
        if (equippedOutfit(equippedOutfits, car, ownedOutfits) === outfit) root.append(element('p', 'quest-reset', label + ' equipped'))
        else action('Equip ' + label, 'cloud-outfit-' + outfit, async () => { account = await client.equipOutfit(car, outfit) })
      }
    }
    for (const period of ['daily', 'weekly'] as const) {
      for (const reward of claimableRewards(ledger[period], period)) {
        action('Claim ' + rewardCans(period, reward) + ' cloud cans · ' + period + ' ' + reward,
          'cloud-claim-' + period + '-' + reward, async () => {
            account = await client.claim({ period, periodId: ledger[period].id, reward })
          })
      }
    }
  }
  render()
  if (account) run(async () => { account = await client.refresh() })
  else if (client.canRestore?.() && client.restore) run(async () => { account = await client.restore?.() })
  return root
}
