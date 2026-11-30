import type { CarId } from '@/domain/model'
import { decodePaintGarage, decodePaintInventory, paintTotal, type PaintChoice } from '@/domain/progression/carPaint'
import { defaultOutfitSelections, isCollectibleOutfit, MAX_COLLECTIBLE_OUTFITS, type OutfitSelection } from '@/domain/progression/outfits'
import { QUEST_KINDS, QUEST_REWARDS, QUEST_RULES, type QuestPeriod, type QuestClaim, type QuestLedger } from '@/domain/progression/quests'

export interface CloudProgress {
  readonly ledger: QuestLedger
  readonly ownedOutfits: readonly string[]
  readonly equippedOutfits: OutfitSelection
  readonly revision: number
  readonly legacyImported: boolean
}
export interface CloudAccount {
  readonly userId: string
  readonly authOnly?: boolean
  readonly inventoryEnabled?: boolean
  readonly legacyImportAllowed?: boolean
  readonly progress: CloudProgress | null
}
export interface GoogleIdentityPort {
  requestCredential(): Promise<string>
  requestAutomaticCredential?(): Promise<string>
  clearCredentialState(): Promise<void>
}
export interface RememberedCloudAccount {
  read(): string | null
  write(userId: string): boolean
  clear(): boolean
}

export interface CloudProgressPort {
  restore?(): Promise<CloudAccount | undefined>
  canRestore?(): boolean
  signIn(): Promise<CloudAccount>
  refresh(): Promise<CloudAccount>
  initialize(legacy?: QuestLedger): Promise<CloudAccount>
  equipOutfit(car: CarId, outfitId: string): Promise<CloudAccount>
  snapshot(): CloudAccount | undefined
  claim(claim: QuestClaim): Promise<CloudAccount>
  paint(car: CarId, choice: PaintChoice): Promise<CloudAccount>
  signOut(): Promise<void>
}

class ExpiredCredential extends Error {}

/** The token is memory-only. A sign-out/account switch invalidates all in-flight responses. */
export class CloudProgressClient implements CloudProgressPort {
  private token: string | undefined
  private generation = 0
  private userId: string | undefined
  private account: CloudAccount | undefined
  private sequence = 0
  private acceptedSequence = 0
  private restoring: Promise<CloudAccount | undefined> | undefined
  constructor(private readonly baseUrl: string, private readonly identity: GoogleIdentityPort,
    private readonly fetcher: typeof fetch = fetch, private readonly mode: boolean | 'discover' = false,
    private readonly remembered?: RememberedCloudAccount) {
    const url = new URL(baseUrl)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
      throw new Error('Cloud progression requires HTTPS.')
    }
  }
  async signIn(): Promise<CloudAccount> {
    // An explicit switch replaces the remembered account, even if cancelled.
    if (this.remembered && !this.remembered.clear()) throw new Error('Could not clear the remembered account.')
    return this.connect(() => this.identity.requestCredential())
  }

  canRestore(): boolean {
    return Boolean(this.remembered?.read() && this.identity.requestAutomaticCredential)
  }

  restore(): Promise<CloudAccount | undefined> {
    if (this.restoring) return this.restoring
    if (this.account && this.token) return Promise.resolve(this.account)
    const expected = this.remembered?.read()
    if (!expected || !this.identity.requestAutomaticCredential) return Promise.resolve(undefined)
    const pending = this.connect(() => this.identity.requestAutomaticCredential!(), expected)
    this.restoring = pending
    void pending.then(() => {
      if (this.restoring === pending) this.restoring = undefined
    }, () => {
      if (this.restoring === pending) this.restoring = undefined
    })
    return pending
  }

  private async connect(credentialProvider: () => Promise<string>, expected?: string): Promise<CloudAccount> {
    const generation = ++this.generation
    this.restoring = undefined
    this.token = undefined
    this.userId = expected
    this.account = undefined
    try {
      const credential = await credentialProvider()
      if (generation !== this.generation) throw new Error('Sign-in changed.')
      if (!credential) throw new Error('Google did not return a credential.')
      this.token = credential
      const account = await this.readAccount()
      if (generation !== this.generation) throw new Error('Sign-in changed.')
      if (this.remembered && !this.remembered.write(account.userId)) throw new Error('Could not remember this account on the device.')
      return account
    } catch (error) {
      if (generation === this.generation) { this.token = undefined; this.userId = undefined; this.account = undefined }
      throw error
    }
  }

  async signOut(): Promise<void> {
    ++this.generation
    this.restoring = undefined
    this.token = undefined
    this.userId = undefined
    this.account = undefined
    const cleared = !this.remembered || this.remembered.clear()
    await this.identity.clearCredentialState()
    if (!cleared) throw new Error('Could not remove the remembered account from this device.')
  }

  async refresh(): Promise<CloudAccount> {
    if (this.restoring || !this.token) {
      const restored = await this.restore()
      if (restored) return restored
      throw new Error('Sign in to access cloud progression.')
    }
    try {
      return await this.readAccount()
    } catch (error) {
      if (!(error instanceof ExpiredCredential)) throw error
      const restored = await this.restore()
      if (restored) return restored
      throw error
    }
  }

  private async readAccount(): Promise<CloudAccount> {
    if (this.mode === true) return this.request('session')
    if (this.mode !== 'discover' || (this.account && !this.account.authOnly)) return this.request('inventory')
    const generation = this.generation
    const session = await this.request('session')
    if (generation !== this.generation) throw new Error('Account changed.')
    if (!session.inventoryEnabled) return session
    return this.request('inventory')
  }
  snapshot() { return this.account }
  initialize(legacy?: QuestLedger) { return this.request('initialize', legacy ? { legacy } : {}) }
  claim(claim: QuestClaim) { return this.request('claim', claim) }
  async paint(car: CarId, choice: PaintChoice) {
    return this.request('paint', { car, choice, expectedRevision: this.revision() })
  }
  async equipOutfit(car: CarId, outfitId: string) {
    return this.request('outfit', { car, outfitId, expectedRevision: this.revision() })
  }
  private revision(): number {
    if (this.mode === true || this.account?.authOnly) throw new Error('Cloud inventory is disabled in the authentication preview.')
    if (!this.account?.progress) throw new Error('Initialize your cloud inventory first.')
    return this.account.progress.revision
  }
  private async request(action: string, body?: unknown): Promise<CloudAccount> {
    if ((this.mode === true && action !== 'session') ||
        (this.mode === 'discover' && action !== 'session' && action !== 'inventory' && (!this.account || this.account.authOnly))) throw new Error('Cloud inventory is disabled in the authentication preview.')
    const token = this.token
    const generation = this.generation
    const sequence = ++this.sequence
    if (!token) throw new Error('Sign in to access cloud progression.')
    // Native Window.fetch must not be invoked with CloudProgressClient as its receiver.
    const fetcher = this.fetcher
    const response = await fetcher.call(globalThis, this.baseUrl.replace(/\/$/, '') + '/trackforge/' + action, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: { Authorization: 'Bearer ' + token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (generation !== this.generation) throw new Error('Account changed.')
    if (response.status === 401) {
      this.token = undefined
      this.userId = undefined
      this.account = undefined
      ++this.generation
      throw new ExpiredCredential('Google sign-in expired. Reconnect before retrying.')
    }
    if (response.status === 409) throw new Error('Cloud inventory changed or action unavailable (409). Refresh before retrying.')
    if (response.status === 403 && action === 'initialize') {
      const failure: unknown = await response.json().catch(() => undefined)
      if (object(failure) && failure.error === 'Legacy import is not authorized for this account.') {
        throw new Error('Legacy import is not authorized for this account. Refresh after authorization.')
      }
    }
    if (!response.ok) throw new Error('Cloud progression request failed (' + response.status + ').')
    const value: unknown = await response.json()
    if (generation !== this.generation) throw new Error('Account changed.')
    if (typeof value !== 'object' || value === null || !('userId' in value) ||
        typeof value.userId !== 'string' || !value.userId || !('progress' in value)) {
      throw new Error('Invalid cloud account response.')
    }
    if (this.userId && this.userId !== value.userId) throw new Error('Cloud account changed.')
    if (action === 'session' && (!('authOnly' in value) || value.authOnly !== true || value.progress !== null)) throw new Error('Invalid authentication preview response.')
    if (action !== 'session' && 'authOnly' in value && value.authOnly === true) throw new Error('Invalid cloud inventory response.')
    const progress = decodeProgress(value.progress)
    if (progress === undefined) throw new Error('Invalid cloud inventory response.')
    const previous = this.account?.progress
    if (sequence < this.acceptedSequence || (previous && (!progress || progress.revision < previous.revision))) {
      throw new Error('Stale cloud inventory response. Refresh before retrying.')
    }
    this.acceptedSequence = sequence
    this.userId = value.userId
    this.account = { userId: value.userId, progress,
      ...(action !== 'session' && !progress && 'legacyImportAllowed' in value && value.legacyImportAllowed === true ? { legacyImportAllowed: true } : {}), ...(action === 'session' ? { authOnly: true,
      ...(this.mode === 'discover' && 'inventoryEnabled' in value && value.inventoryEnabled === true ? { inventoryEnabled: true } : {}) } : {}) }
    return this.account
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validPeriod(value: unknown, period: QuestPeriod): boolean {
  if (!object(value) || !Number.isSafeInteger(value.id) || !object(value.counts) ||
      !Array.isArray(value.claimed) || !Array.isArray(value.builtTracks)) return false
  const counts = value.counts
  return QUEST_KINDS.every(kind => {
    const count = counts[kind]
    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 && count <= QUEST_RULES[kind][period].target
  }) && value.claimed.every(reward => QUEST_REWARDS.some(candidate => candidate === reward)) &&
    value.builtTracks.every(track => typeof track === 'string')
}

/** Treat the server snapshot as untrusted wire data; never replace local storage. */
function decodeProgress(value: unknown): CloudProgress | null | undefined {
  if (value === null) return null
  if (!object(value) || !object(value.ledger) || !Array.isArray(value.ownedOutfits) ||
      value.ownedOutfits.length > MAX_COLLECTIBLE_OUTFITS || !value.ownedOutfits.every(isCollectibleOutfit) ||
      new Set(value.ownedOutfits).size !== value.ownedOutfits.length ||
      typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 1 ||
      typeof value.legacyImported !== 'boolean') return undefined
  const ledger = value.ledger
  const inventory = decodePaintInventory(ledger.inventory)
  if (ledger.version !== 3 || !inventory || ledger.balance !== paintTotal(inventory) ||
      !validPeriod(ledger.daily, 'daily') || !validPeriod(ledger.weekly, 'weekly')) return undefined
  if (ledger.paintGarage !== undefined && !decodePaintGarage(ledger.paintGarage)) return undefined
  const equipped = object(value.equippedOutfits) ? value.equippedOutfits as OutfitSelection : undefined
  return { ledger: ledger as unknown as QuestLedger, ownedOutfits: value.ownedOutfits,
    equippedOutfits: defaultOutfitSelections(equipped, value.ownedOutfits),
    revision: value.revision, legacyImported: value.legacyImported }
}
