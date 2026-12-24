/** Installation-scoped consent stores only the messaging token and owner, never authentication credentials. */
export interface PushDeviceState {
  readonly available: boolean
  readonly permitted: boolean
  readonly autoPrompted?: boolean
  readonly owner?: string
  readonly token?: string
}

export interface PushRegistration {
  readonly owner?: string
  readonly token?: string
}

export interface PushNotificationDevice {
  readonly platform: 'android' | 'web'
  state(): Promise<PushDeviceState>
  requestNotificationPermission(): Promise<{ permitted: boolean }>
  markAutoPrompted?(): Promise<void>
  getToken(): Promise<{ token: string }>
  activate(registration: { owner: string; token: string }): Promise<void>
  deactivate(): Promise<PushRegistration>
}

export type PushStatus = 'unavailable' | 'signed-out' | 'off' | 'on' | 'blocked'

export interface PushNotificationPreferencesPort {
  status(): Promise<PushStatus>
  enable(): Promise<void>
  disable(): Promise<void>
  refresh(): Promise<void>
  promptOnHome?(): Promise<void>
}

type PushOwner = { readonly owner: string; readonly epoch: number }
type MutateRegistration = (token: string, enabled: boolean) => Promise<void>

export class PushRegistrationCleanupError extends Error {
  constructor(cause: unknown) {
    super('Notifications are off on this device. Server cleanup will expire automatically.', { cause })
  }
}

export class PushNotificationPreferences implements PushNotificationPreferencesPort {
  private pending: Promise<unknown> = Promise.resolve()
  private revision = 0
  private candidate: { owner: string; token: string } | undefined

  constructor(private readonly device: PushNotificationDevice,
    private readonly current: () => PushOwner | undefined,
    private readonly mutate: MutateRegistration) {}

  private queue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation, operation)
    this.pending = result
    return result
  }

  private requireCurrent(account: PushOwner, revision: number): void {
    const current = this.current()
    if (revision !== this.revision || !current || current.owner !== account.owner || current.epoch !== account.epoch) {
      throw new Error('Account changed. Open Profile to manage notifications.')
    }
  }

  async status(): Promise<PushStatus> {
    const state = await this.device.state()
    if (!state.available) return 'unavailable'
    const account = this.current()
    // A reopened browser has no session; it can still revoke previously granted local consent.
    if (!account) return state.owner && state.token && state.permitted ? 'on' : 'signed-out'
    if (state.owner === account.owner && state.token && state.permitted) return 'on'
    return state.owner === account.owner && !state.permitted ? 'blocked' : 'off'
  }

  enable(): Promise<void> {
    const account = this.current()
    const revision = this.revision
    if (!account) return Promise.reject(new Error('Sign in before enabling notifications.'))
    // Web permission must be requested synchronously from the explicit tap, not after an async queue.
    const directPermission = this.device.platform === 'web' ? this.device.requestNotificationPermission() : Promise.resolve(undefined)
    return directPermission.then(result => this.queue(async () => {
      this.requireCurrent(account, revision)
      const state = await this.device.state()
      if (!state.available) throw new Error('Push messaging is not configured in this build.')
      this.requireCurrent(account, revision)
      const permission = result?.permitted ?? (state.permitted || (await this.device.requestNotificationPermission()).permitted)
      if (!permission) throw new Error('Allow notifications in your device or browser settings, then try again.')
      this.requireCurrent(account, revision)
      await this.register(account, revision, state)
    }))
  }

  private async register(account: PushOwner, revision: number, state: PushDeviceState): Promise<void> {
    const { token } = await this.device.getToken()
    this.requireCurrent(account, revision)
    if (!token) throw new Error('The device did not return a messaging token.')
    this.candidate = { owner: account.owner, token }
    await this.mutate(token, true)
    this.requireCurrent(account, revision)
    await this.device.activate({ owner: account.owner, token })
    this.candidate = undefined
    if (state.owner === account.owner && state.token && state.token !== token) {
      await this.mutate(state.token, false)
    }
  }

  refresh(): Promise<void> {
    const account = this.current()
    const revision = this.revision
    if (!account) return Promise.resolve()
    return this.queue(async () => {
      this.requireCurrent(account, revision)
      const state = await this.device.state()
      if (!state.owner || !state.available) return
      this.requireCurrent(account, revision)
      if (state.owner !== account.owner || !state.permitted) {
        await this.remove(account.owner, this.mutate)
        return
      }
      await this.register(account, revision, state)
    })
  }

  promptOnHome(): Promise<void> {
    const account = this.current()
    const revision = this.revision
    if (!account || this.device.platform !== 'android' || !this.device.markAutoPrompted) return Promise.resolve()
    return this.queue(async () => {
      this.requireCurrent(account, revision)
      const state = await this.device.state()
      if (!state.available || state.autoPrompted || state.owner) return
      this.requireCurrent(account, revision)
      await this.device.markAutoPrompted?.()
      this.requireCurrent(account, revision)
      if (!state.permitted && !(await this.device.requestNotificationPermission()).permitted) return
      this.requireCurrent(account, revision)
      await this.register(account, revision, state)
    })
  }

  disable(): Promise<void> {
    const owner = this.current()?.owner
    ++this.revision
    return this.queue(async () => {
      await this.device.markAutoPrompted?.()
      await this.remove(owner, this.mutate)
    })
  }

  /** Sign-out invalidates pending consent and can remove the old token using the captured old session. */
  disconnect(owner: string | undefined, mutate: MutateRegistration): Promise<void> {
    ++this.revision
    return this.queue(() => this.remove(owner, mutate))
  }

  private async remove(owner: string | undefined, mutate: MutateRegistration): Promise<void> {
    // Local display is revoked BEFORE any network request; offline opt-out is safe.
    const previous = await this.device.deactivate()
    const tokens = [previous, this.candidate].flatMap(value => value?.owner === owner && value?.token ? [value.token] : [])
    this.candidate = undefined
    try { await Promise.all([...new Set(tokens)].map(token => mutate(token, false))) }
    catch (cause) { throw new PushRegistrationCleanupError(cause) }
  }
}
