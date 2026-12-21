import { GAME_NAME } from '@/domain/gameBrand'
import { decodeAccountChoiceComparison, type AccountChoice, type AccountChoiceComparison } from '@/domain/progression/accountChoice'
import { decodeAccountKind, type AccountKind } from './accountKind'
import { readServerTiming, withCloudDeadline } from './cloudHttp'

/** Native durable credentials; access and refresh tokens share the encrypted native store.
 * A pending rotation is persisted before transmission so a lost response is replayable. */
export interface DeviceSessionStorage {
  read(): Promise<string | undefined>
  write(data: string): Promise<void>
  clear(): Promise<void>
}
export class SessionUnavailable extends Error {
  constructor(readonly status: number | null, readonly retryAfter: string | null = null, options?: ErrorOptions) {
    super(status === 426 ? `Update ${GAME_NAME} to the latest version (HTTP 426).` : `Device session temporarily unavailable (${status === null ? 'network error' : `HTTP ${status}`}).`, options)
  }
}
export class GuestLinkConflict extends Error {
  constructor(readonly comparison?: AccountChoiceComparison) { super('This account is already linked to another player.') }
}
export class SessionRejected extends Error {
  constructor() { super('Device session expired or revoked. Reconnect in Profile.') }
}
export type SessionDiagnosticStage = 'storage-read' | 'storage-write' | 'storage-clear' | 'restore' | 'exchange' | 'refresh' | 'google-automatic' | 'google-interactive'
export interface SessionDiagnosticEvent {
  readonly stage: SessionDiagnosticStage
  readonly category: 'success' | 'missing' | 'rejected' | 'unavailable' | 'failed'
  readonly status: number | null
  readonly at: number
  readonly durationMs: number
}
export interface DeviceSessionDiagnostics {
  readonly mode: 'unknown' | 'legacy' | 'device'
  readonly accessExpiresAt: number | null
  readonly lastFailure: SessionDiagnosticEvent | null
  readonly recent: readonly SessionDiagnosticEvent[]
  readonly lastRefreshTiming?: RefreshTiming
}
interface RefreshTiming {
  readonly requestMs: number
  readonly serverMs: Partial<Record<'session-read' | 'deletion-check' | 'session-replace' | 'refresh-total', number>>
}

function refreshServerTiming(header: string | null): RefreshTiming['serverMs'] {
  return readServerTiming(header, ['session-read', 'deletion-check', 'session-replace', 'refresh-total'] as const)
}

interface Rotation {
  nextRefreshToken: string
  nextAccessToken: string
}
interface StoredSession {
  userId: string
  accountKind: AccountKind
  refreshToken: string
  pending?: Rotation
  access?: Access
}
interface Access {
  userId: string
  accountKind: AccountKind
  accessToken: string
  accessExpiresAt: number
}
const ACCESS = /^tf1a\.([a-f0-9]{32})\.[A-Za-z0-9_-]{43}$/
const REFRESH = /^tf1r\.([a-f0-9]{32})\.[A-Za-z0-9_-]{43}$/
function family(token: string, pattern = ACCESS): string | undefined { return pattern.exec(token)?.[1] }
function object(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null }
function decodeStored(raw: string): StoredSession {
  const value: unknown = JSON.parse(raw)
  if (!object(value) || typeof value.userId !== 'string' ||
      typeof value.refreshToken !== 'string' || !family(value.refreshToken, REFRESH)) throw new Error('Invalid secure device session.')
  const accountKind = decodeAccountKind(value.userId, value.accountKind)
  if (!accountKind) throw new Error('Invalid secure device session.')
  const id = family(value.refreshToken, REFRESH)
  if (value.pending !== undefined) {
    const p = value.pending
    if (!object(p) || typeof p.nextRefreshToken !== 'string' || typeof p.nextAccessToken !== 'string' ||
        family(p.nextRefreshToken, REFRESH) !== id || family(p.nextAccessToken) !== id) throw new Error('Invalid pending device session.')
    return { userId: value.userId, accountKind, refreshToken: value.refreshToken, pending: { nextRefreshToken: p.nextRefreshToken, nextAccessToken: p.nextAccessToken } }
  }
  const stored: StoredSession = { userId: value.userId, accountKind, refreshToken: value.refreshToken }
  if (value.access !== undefined) {
    if (!object(value.access) || typeof value.access.accessToken !== 'string' ||
        family(value.access.accessToken) !== id) throw new Error('Invalid stored device access.')
    stored.access = decodeAccess(value.access, value.access.accessToken, stored.userId)
    if (stored.access.accountKind !== accountKind) throw new Error('Invalid stored device access.')
  }
  return stored
}
function randomSecret(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function decodeAccess(value: unknown, token: string, expected?: string): Access {
  if (!object(value) || typeof value.userId !== 'string' ||
      (expected !== undefined && value.userId !== expected) || typeof value.accessExpiresAt !== 'number' ||
      !Number.isSafeInteger(value.accessExpiresAt) || !family(token)) throw new Error('Invalid device session response.')
  const accountKind = decodeAccountKind(value.userId, value.accountKind)
  if (!accountKind) throw new Error('Invalid device session response.')
  return { userId: value.userId, accountKind, accessToken: token, accessExpiresAt: value.accessExpiresAt }
}
export class DeviceSessionClient {
  private pendingChoice: { idToken: string; owner: string; family: string; comparison: AccountChoiceComparison } | undefined
  private access: Access | undefined
  private serial: Promise<void> = Promise.resolve()
  private mode: DeviceSessionDiagnostics['mode'] = 'unknown'
  private recent: SessionDiagnosticEvent[] = []
  private lastFailure: SessionDiagnosticEvent | null = null
  private lastRefreshTiming: RefreshTiming | undefined
  constructor(private readonly baseUrl: string, private readonly storage: DeviceSessionStorage,
    private readonly fetcher: typeof fetch = fetch, private readonly now = Date.now,
    private readonly allowLegacy = true) {}

  diagnostics(): DeviceSessionDiagnostics {
    return { mode: this.mode, accessExpiresAt: this.access?.accessExpiresAt ?? null,
      lastFailure: this.lastFailure, recent: [...this.recent],
      ...(this.lastRefreshTiming ? { lastRefreshTiming: this.lastRefreshTiming } : {}) }
  }

  /** Only fixed metadata is recorded, never exception messages, credentials or account IDs. */
  async observe<T>(stage: SessionDiagnosticStage, operation: () => Promise<T>): Promise<T> {
    const start = this.now()
    const record = (category: SessionDiagnosticEvent['category'], status: number | null) => {
      const at = this.now()
      const event = { stage, category, status, at, durationMs: Math.max(0, at - start) }
      this.recent = [...this.recent.slice(-23), event]
      if (category !== 'success' && category !== 'missing') this.lastFailure = event
    }
    try {
      const result = await operation()
      record(result === undefined && (stage === 'restore' || stage === 'storage-read') ? 'missing' : 'success', null)
      return result
    } catch (error) {
      record(error instanceof SessionRejected ? 'rejected' : error instanceof SessionUnavailable ? 'unavailable' : 'failed',
        error instanceof SessionRejected ? 401 : error instanceof SessionUnavailable ? error.status : null)
      throw error
    }
  }

  private write(data: string): Promise<void> {
    return this.observe('storage-write', () => this.storage.write(data))
  }
  private clear(): Promise<void> {
    return this.observe('storage-clear', () => this.storage.clear())
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.serial.then(operation)
    // Keep the queue usable while returning the original failure to its caller.
    this.serial = pending.then(() => undefined, () => undefined)
    return pending
  }
  private async load(): Promise<StoredSession | undefined> {
    return this.observe('storage-read', async () => {
      const raw = await this.storage.read()
      return raw === undefined ? undefined : decodeStored(raw)
    })
  }
  private async authRequest(route: string, init: RequestInit): Promise<Response> {
    try {
      return await withCloudDeadline([], 12_000, async signal => {
        const response = await this.fetcher.call(globalThis, `${this.baseUrl}/trackforge/${route}`, {
          ...init, credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
        })
        // Keep the deadline active until the response body is consumed.
        // Auth responses are deliberately small and never written to diagnostics.
        const text = await response.text()
        signal.throwIfAborted()
        if (text.length > 32_768) throw new Error('Invalid device session response size.')
        return new Response(response.status === 204 || response.status === 205 || response.status === 304 ? null : text,
          { status: response.status, statusText: response.statusText, headers: response.headers })
      })
    } catch (error) { throw new SessionUnavailable(null, null, { cause: error }) }
  }
  private post(route: string, body: object, google?: string): Promise<Response> {
    return this.authRequest(`auth/${route}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(google ? { Authorization: `Bearer ${google}` } : {}) },
      body: JSON.stringify(body),
    })
  }
  private async legacyCapability(google: string, expected?: string): Promise<boolean> {
    // An old backend can be used only after authenticated discovery.
    const response = await this.authRequest('session', { method: 'GET', headers: { Authorization: `Bearer ${google}` } })
    if (!response.ok) return false
    const value: unknown = await response.json().catch(() => undefined)
    return object(value) && value.authOnly === true && value.progress === null &&
      typeof value.userId === 'string' && /^[0-9]{1,128}$/.test(value.userId) &&
      (expected === undefined || value.userId === expected) && value.deviceSessionsEnabled === undefined
  }
  private async refreshRequest(body: object): Promise<Response> {
    const start = this.now()
    this.lastRefreshTiming = undefined
    const response = await this.post('refresh', body)
    this.lastRefreshTiming = { requestMs: Math.max(0, this.now() - start),
      serverMs: refreshServerTiming(response.headers.get('Server-Timing')) }
    return response
  }
  private assertResponse(response: Response): void {
    if (response.status === 401) throw new SessionRejected()
    if (!response.ok) throw new SessionUnavailable(response.status, response.headers.get('Retry-After'))
  }
  exchange(google: string, expected?: string): Promise<string> {
    return this.run(() => this.observe('exchange', async () => {
      const response = await this.post('exchange', expected === undefined ? {} : { expectedUserId: expected }, google)
      // A legacy bearer requires explicit disabled capability or verified old API discovery.
      if (response.status === 404 && this.allowLegacy) {
        const body: unknown = await response.json().catch(() => undefined)
        if ((object(body) && body.code === 'sessions_unsupported') || await this.legacyCapability(google, expected)) {
          this.mode = 'legacy'
          return google
        }
      }
      if (response.status === 403) throw new Error('Cloud account changed.')
      this.assertResponse(response)
      const value: unknown = await response.json()
      if (!object(value) || typeof value.accessToken !== 'string' || typeof value.refreshToken !== 'string' ||
          !family(value.accessToken) || family(value.accessToken) !== family(value.refreshToken, REFRESH)) throw new Error('Invalid device session response.')
      const access = decodeAccess(value, value.accessToken, expected)
      await this.write(JSON.stringify({ userId: access.userId, accountKind: access.accountKind, refreshToken: value.refreshToken, access }))
      this.access = access
      this.mode = 'device'
      return access.accessToken
    }))
  }
  private async acceptSession(response: Response, expected: string | undefined, kind: AccountKind): Promise<string> {
    this.assertResponse(response)
    const value: unknown = await response.json()
    if (!object(value) || typeof value.accessToken !== 'string' || typeof value.refreshToken !== 'string' ||
        !family(value.accessToken) || family(value.accessToken) !== family(value.refreshToken, REFRESH)) throw new Error('Invalid device session response.')
    const access = decodeAccess(value, value.accessToken, expected)
    if (access.accountKind !== kind) throw new Error('Invalid device session account kind.')
    await this.write(JSON.stringify({ userId: access.userId, accountKind: kind, refreshToken: value.refreshToken, access }))
    this.access = access
    this.mode = 'device'
    return access.accessToken
  }
  acquireGuest(secret: string, expectedUserId: string): Promise<string> {
    return this.run(async () => {
      const response = await this.authRequest('session/guest', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret, expectedUserId }),
      })
      if (response.status === 403) throw new SessionRejected()
      return this.acceptSession(response, expectedUserId, 'guest')
    })
  }
  async requestEmailCode(email: string): Promise<{ challengeId: string }> {
    const response = await this.post('email/start', { email })
    if (response.status === 429) throw new Error('Please wait before requesting another code.')
    if (response.status === 400) throw new Error('Enter a valid email address.')
    this.assertResponse(response)
    const value: unknown = await response.json()
    if (!object(value) || typeof value.challengeId !== 'string' || !value.challengeId || value.challengeId.length > 256)
      throw new Error('Invalid email challenge response.')
    return { challengeId: value.challengeId }
  }
  verifyEmailCode(challengeId: string, code: string, owner?: string, presented?: string, existingOnly = false): Promise<string> {
    return this.run(async () => {
      const access = owner && presented ? await this.guestAccess(owner, presented) : undefined
      const response = await this.post('email/verify', { challengeId, code,
        ...(owner ? { expectedUserId: owner } : {}), ...(existingOnly ? { existingOnly: true } : {}) }, access?.accessToken)
      if (response.status === 409) throw new Error('This email belongs to another account. Your guest is unchanged. Sign out, then sign in with email.')
      if (response.status === 403) throw new Error('This email belongs to a different account.')
      if (response.status === 401 || response.status === 400) throw new Error('Invalid or expired code. Request a new code if needed.')
      if (response.status === 429) throw new Error('Too many attempts. Try again later.')
      return this.acceptSession(response, owner, 'registered')
    })
  }
  private async linkResponse(response: Response, idToken: string, owner: string, presented: string): Promise<void> {
    const value: unknown = await response.json().catch(() => undefined)
    if (object(value) && value.code === 'account_choice') {
      const comparison = decodeAccountChoiceComparison(value.comparison)
      const sessionFamily = family(presented)
      this.pendingChoice = undefined
      if (!comparison || comparison.guest.userId !== owner || !sessionFamily) throw new Error('Invalid account choice response.')
      this.pendingChoice = { idToken, owner, family: sessionFamily, comparison }
      throw new GuestLinkConflict(comparison)
    }
    // Older servers return an unstructured conflict and cannot support a choice.
    this.pendingChoice = undefined
    throw new GuestLinkConflict()
  }
  private async guestAccess(owner: string, presented: string): Promise<Access> {
    const stored = await this.load()
    if (!stored || stored.userId !== owner || stored.accountKind !== 'guest' ||
        family(stored.refreshToken, REFRESH) !== family(presented)) throw new SessionRejected()
    return this.ensureAccess(stored)
  }
  private postGuestLink(access: Access, body: object): Promise<Response> {
    return this.authRequest('session/guest/link', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${access.accessToken}` },
      body: JSON.stringify(body),
    })
  }
  linkGuest(idToken: string, owner: string, presented: string): Promise<string> {
    return this.run(async () => {
      this.pendingChoice = undefined
      const access = await this.guestAccess(owner, presented)
      const response = await this.postGuestLink(access, { idToken })
      if (response.status === 409) await this.linkResponse(response, idToken, owner, presented)
      return this.acceptSession(response, owner, 'registered')
    })
  }
  chooseGuestAccount(owner: string, presented: string, choice: AccountChoice, comparison: AccountChoiceComparison): Promise<string> {
    return this.run(async () => {
      const pending = this.pendingChoice
      const decoded = decodeAccountChoiceComparison(comparison)
      if ((choice !== 'guest' && choice !== 'existing') || !pending || !decoded || pending.owner !== owner || pending.family !== family(presented) ||
          JSON.stringify(pending.comparison) !== JSON.stringify(decoded)) throw new Error('Account choice expired. Secure your account again.')
      const access = await this.guestAccess(owner, presented)
      const response = await this.postGuestLink(access, { idToken: pending.idToken, choice, comparison: decoded })
      if (response.status === 409) await this.linkResponse(response, pending.idToken, owner, presented)
      const selected = decoded[choice].userId
      const token = await this.acceptSession(response, selected, 'registered')
      this.pendingChoice = undefined
      return token
    })
  }
  restore(owner: string): Promise<string | undefined> {
    return this.run(() => this.observe('restore', async () => {
      const stored = await this.load()
      if (!stored) return undefined
      if (stored.userId !== owner) throw new Error('Cloud account changed.')
      this.mode = 'device'
      return (await this.ensureAccess(stored)).accessToken
    }))
  }
  private async ensureAccess(stored: StoredSession, force = false): Promise<Access> {
    const id = family(stored.refreshToken, REFRESH)
    const cached = this.access ?? stored.access
    if (!force && !stored.pending && cached?.userId === stored.userId && cached.accountKind === stored.accountKind &&
        family(cached.accessToken) === id && cached.accessExpiresAt > this.now() + 60_000) {
      this.access = cached
      return cached
    }
    this.access = undefined
    return this.observe('refresh', async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const pending = stored.pending ?? { nextRefreshToken: `tf1r.${id}.${randomSecret()}`,
          nextAccessToken: `tf1a.${id}.${randomSecret()}` }
        await this.write(JSON.stringify({ userId: stored.userId, accountKind: stored.accountKind, refreshToken: stored.refreshToken, pending }))
        const response = await this.refreshRequest({ refreshToken: stored.refreshToken, ...pending })
        this.assertResponse(response)
        const access = decodeAccess(await response.json(), pending.nextAccessToken, stored.userId)
        if (stored.accountKind === 'registered' && access.accountKind !== 'registered') throw new Error('Invalid device session account kind transition.')
        stored = { userId: stored.userId, accountKind: access.accountKind, refreshToken: pending.nextRefreshToken, access }
        await this.write(JSON.stringify(stored))
        this.access = access
        if (access.accessExpiresAt > this.now()) return access
        // A replayed rotation may have committed long before the app restarted.
        // Its newly confirmed refresh token is usable for one further rotation.
      }
      throw new SessionRejected()
    })
  }
  /** Replace a stale access token only with a token from the same family.
   * Renewal is serialized; no Google UI. */
  private tokenFor(presented: string, force = false): Promise<string> {
    return this.run(async () => {
      const current = this.access
      if (current && family(current.accessToken) === family(presented) &&
          current.accessExpiresAt > this.now() + 60_000 && (!force || current.accessToken !== presented)) return current.accessToken
      const stored = await this.load()
      if (!stored || family(stored.refreshToken, REFRESH) !== family(presented)) throw new SessionRejected()
      const alreadyRenewed = this.access && this.access.accessToken !== presented
      return (await this.ensureAccess(stored, force && !alreadyRenewed)).accessToken
    })
  }
  private canRetryDeniedRequest(input: string, init: RequestInit | undefined): boolean {
    const method = (init?.method ?? 'GET').toUpperCase()
    if (method === 'GET') return true
    const route = input.slice((`${this.baseUrl}/trackforge/`).length).split('?')[0]
    // A received 401 is definitive denial for these authenticated-before-write handlers.
    return method === 'POST' && ['initialize', 'activity', 'claim', 'paint', 'outfit', 'tracks/backup', 'personal-sync', 'cup-leaderboard', 'rewards', 'rewards/reconcile'].includes(route ?? '')
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers)
    const presented = /^Bearer (.+)$/.exec(headers.get('Authorization') ?? '')?.[1]
    if (!presented || !family(presented)) return this.fetcher.call(globalThis, input, init)
    if (typeof input !== 'string' || !input.startsWith(`${this.baseUrl}/trackforge/`)) throw new Error('Invalid device session destination.')
    const send = (token: string) => {
      init?.signal?.throwIfAborted()
      const fresh = new Headers(headers)
      fresh.set('Authorization', `Bearer ${token}`)
      return this.fetcher.call(globalThis, input, { ...init, headers: fresh, redirect: 'error' })
    }
    try {
      init?.signal?.throwIfAborted()
      const token = await this.tokenFor(presented)
      const response = await send(token)
      if (response.status !== 401 || !this.canRetryDeniedRequest(input, init)) return response
      init?.signal?.throwIfAborted()
      const renewed = await this.tokenFor(token, true)
      return send(renewed)
    } catch (error) {
      if (error instanceof SessionRejected) return new Response(null, { status: 401 })
      if (error instanceof SessionUnavailable) return new Response(null, {
        status: [429, 403, 410, 426].find(status => status === error.status) ?? 503,
        ...(error.retryAfter ? { headers: { 'Retry-After': error.retryAfter } } : {}),
      })
      throw error
    }
  }
  signOut(): Promise<void> {
    return this.run(async () => {
      this.pendingChoice = undefined
      this.access = undefined
      this.mode = 'unknown'
      this.lastRefreshTiming = undefined
      let stored: StoredSession | undefined
      try { stored = await this.load() }
      catch (error) {
        await this.clear()
        throw new Error('Local device session cleared; remote revocation could not be verified.', { cause: error })
      }
      // Local logout must succeed even without connectivity. Report failed
      // server revocation separately; expiry still bounds the remote session.
      await this.clear()
      if (!stored) return
      let result = await this.post('logout', { refreshToken: stored.pending?.nextRefreshToken ?? stored.refreshToken })
      if (stored.pending && result.status === 401) result = await this.post('logout', { refreshToken: stored.refreshToken })
      if (result.status !== 401) this.assertResponse(result)
    })
  }
}
