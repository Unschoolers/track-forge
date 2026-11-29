import type { QuestClaim, QuestLedger } from '@/domain/progression/quests'
import type { CarId } from '@/domain/model'
import type { PaintChoice } from '@/domain/progression/carPaint'

export interface CloudProgress {
  readonly ledger: QuestLedger
  readonly ownedOutfits: readonly string[]
  readonly revision: number
  readonly legacyImported: boolean
}
export interface CloudAccount {
  readonly userId: string
  readonly progress: CloudProgress | null
}
export interface GoogleIdentityPort {
  requestCredential(): Promise<string>
  clearCredentialState(): Promise<void>
}
export interface CloudProgressPort {
  signIn(): Promise<CloudAccount>
  refresh(): Promise<CloudAccount>
  initialize(legacy: QuestLedger): Promise<CloudAccount>
  claim(claim: QuestClaim): Promise<CloudAccount>
  paint(car: CarId, choice: PaintChoice): Promise<CloudAccount>
  signOut(): Promise<void>
}

/** The token is memory-only. A sign-out/account switch invalidates all in-flight responses. */
export class CloudProgressClient implements CloudProgressPort {
  private token: string | undefined
  private generation = 0
  private userId: string | undefined
  constructor(private readonly baseUrl: string, private readonly identity: GoogleIdentityPort,
    private readonly fetcher: typeof fetch = fetch) {
    const url = new URL(baseUrl)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
      throw new Error('Cloud progression requires HTTPS.')
    }
  }
  async signIn(): Promise<CloudAccount> {
    const generation = ++this.generation
    this.token = undefined
    this.userId = undefined
    const credential = await this.identity.requestCredential()
    if (generation !== this.generation) throw new Error('Sign-in changed.')
    if (!credential) throw new Error('Google did not return a credential.')
    this.token = credential
    return this.refresh()
  }
  async signOut(): Promise<void> {
    ++this.generation
    this.token = undefined
    this.userId = undefined
    await this.identity.clearCredentialState()
  }
  refresh() { return this.request('inventory') }
  initialize(legacy: QuestLedger) { return this.request('initialize', { legacy }) }
  claim(claim: QuestClaim) { return this.request('claim', claim) }
  paint(car: CarId, choice: PaintChoice) { return this.request('paint', { car, choice }) }
  private async request(action: string, body?: unknown): Promise<CloudAccount> {
    const token = this.token
    const generation = this.generation
    if (!token) throw new Error('Sign in to access cloud progression.')
    const response = await this.fetcher(this.baseUrl.replace(/\/$/, '') + '/trackforge/' + action, {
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
      throw new Error('Google sign-in expired. Sign in again.')
    }
    if (!response.ok) throw new Error('Cloud progression request failed (' + response.status + ').')
    const value: unknown = await response.json()
    if (generation !== this.generation) throw new Error('Account changed.')
    if (typeof value !== 'object' || value === null || !('userId' in value) ||
        typeof value.userId !== 'string' || !value.userId || !('progress' in value)) {
      throw new Error('Invalid cloud account response.')
    }
    if (this.userId && this.userId !== value.userId) throw new Error('Cloud account changed.')
    this.userId = value.userId
    return value as CloudAccount
  }
}
