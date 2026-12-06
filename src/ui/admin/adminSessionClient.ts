import { browserAdminDeviceStore, type AdminDeviceStore, type RememberedAdminDevice } from './adminDeviceStore'

interface Access {
  id: string
  accessToken: string
  accessExpiresAt: number
  expiresAt: number
}
export class AdminSessionError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
function decodeAccess(value: unknown): Access {
  if (!value || typeof value !== 'object') throw new Error('Invalid admin session response.')
  const row = value as Partial<Access>
  if (typeof row.id !== 'string' || !/^admin-[a-f0-9]{32}$/.test(row.id) ||
      typeof row.accessToken !== 'string' || !row.accessToken.startsWith('tfa1.' + row.id + '.') ||
      typeof row.accessExpiresAt !== 'number' || !Number.isSafeInteger(row.accessExpiresAt) ||
      typeof row.expiresAt !== 'number' || !Number.isSafeInteger(row.expiresAt) ||
      row.accessExpiresAt > row.expiresAt) throw new Error('Invalid admin session response.')
  return { id: row.id, accessToken: row.accessToken, accessExpiresAt: row.accessExpiresAt, expiresAt: row.expiresAt }
}
function base64url(buffer: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

export class AdminSessionClient {
  private device: RememberedAdminDevice | undefined
  private access: Access | undefined
  private renewing: Promise<Access> | undefined
  private lastProofAt = 0
  private remembered = false
  constructor(private readonly endpoint: string, private readonly store: AdminDeviceStore = browserAdminDeviceStore,
    private readonly send: typeof fetch = fetch, private readonly now: () => number = Date.now) {}

  private async call(action: 'exchange' | 'refresh' | 'logout', body: object, credential?: string): Promise<unknown> {
    const response = await this.send(this.endpoint.replace(/\/$/, '') + '/api/trackforge/admin/session/' + action, {
      method: 'POST', credentials: 'omit', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...(credential ? { Authorization: 'Bearer ' + credential } : {}) },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new AdminSessionError(response.status, 'Admin session request failed (' + response.status + ').')
    return response.status === 204 ? undefined : response.json()
  }
  async restore(): Promise<boolean> {
    this.device ??= await this.store.load()
    if (!this.device) return false
    this.remembered = true
    if (this.device.expiresAt <= this.now()) { await this.forget(); return false }
    await this.renew()
    return true
  }
  async enroll(googleCredential: string): Promise<boolean> {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
    const publicKey = await crypto.subtle.exportKey('jwk', pair.publicKey)
    const access = decodeAccess(await this.call('exchange', { publicKey }, googleCredential))
    this.device = { id: access.id, privateKey: pair.privateKey, expiresAt: access.expiresAt }
    this.access = access
    this.remembered = false
    try { await this.store.save(this.device); this.remembered = true }
    catch { return false } // Explicit session-only mode; the caller displays a warning.
    return true
  }
  private async proof(action: 'refresh' | 'logout', device: RememberedAdminDevice) {
    const at = Math.max(this.now(), this.lastProofAt + 1)
    this.lastProofAt = at
    const message = new TextEncoder().encode(['trackforge-admin-v1', action, device.id, String(at)].join('\n'))
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, device.privateKey, message)
    return { id: device.id, at, signature: base64url(signature) }
  }
  private async refresh(): Promise<Access> {
    const device = this.device
    if (!device || device.expiresAt <= this.now()) throw new AdminSessionError(401, 'Admin session expired.')
    const access = decodeAccess(await this.call('refresh', await this.proof('refresh', device)))
    if (this.device !== device || access.id !== device.id || access.expiresAt !== device.expiresAt) throw new Error('Admin session changed.')
    this.access = access
    return access
  }
  private renew(): Promise<Access> {
    this.renewing ??= this.refresh().finally(() => { this.renewing = undefined })
    return this.renewing
  }
  async token(): Promise<string> {
    if (this.access && this.access.accessExpiresAt > this.now() + 30_000) return this.access.accessToken
    return (await this.renew()).accessToken
  }
  async logout(): Promise<void> {
    const device = this.device
    if (device && device.expiresAt > this.now()) {
      if (this.renewing) await this.renewing.catch(() => undefined) // Revocation uses its own proof, even after a failed renewal.
      await this.call('logout', await this.proof('logout', device))
    }
    await this.forget()
  }
  async forget(): Promise<void> {
    this.access = undefined
    this.device = undefined
    if (this.remembered) {
      await this.store.remove()
      this.remembered = false
    }
  }
}
