/** A dedicated native secure-storage slot, separate from device session data.
 * createIfAbsent must atomically create the slot without replacing any existing value. */
export interface GuestRecoveryStorage {
  read(): Promise<string | undefined>
  createIfAbsent(value: string): Promise<boolean>
}

export interface GuestRecoveryCredential {
  readonly secret: string
  readonly expectedUserId: string
}

const SECRET_BYTES = 32
const OWNER_HEX_LENGTH = 32
const SECRET_FORMAT = /^[A-Za-z0-9_-]{43}$/
const DOMAIN = 'trackforge:guest-owner:v1\0'

function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function validSecret(secret: string): boolean {
  if (!SECRET_FORMAT.test(secret)) return false
  try {
    const decoded = atob(`${secret.replace(/-/g, '+').replace(/_/g, '/')}=`)
    return decoded.length === SECRET_BYTES && encode(Uint8Array.from(decoded, char => char.charCodeAt(0))) === secret
  } catch { return false }
}

async function ownerFor(secret: string, webCrypto: Crypto): Promise<string> {
  const digest = await webCrypto.subtle.digest('SHA-256', new TextEncoder().encode(`${DOMAIN}${secret}`))
  const hex = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
  return `guest_${hex.slice(0, OWNER_HEX_LENGTH)}`
}

async function decode(raw: string, webCrypto: Crypto): Promise<GuestRecoveryCredential> {
  let value: unknown
  try { value = JSON.parse(raw) } catch { throw new Error('Invalid stored guest recovery credential.') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid stored guest recovery credential.')
  const input = value as Record<string, unknown>
  if (Object.keys(input).length !== 2 || typeof input.secret !== 'string' || !validSecret(input.secret) ||
      typeof input.expectedUserId !== 'string' || input.expectedUserId !== await ownerFor(input.secret, webCrypto))
    throw new Error('Invalid stored guest recovery credential.')
  return { secret: input.secret, expectedUserId: input.expectedUserId }
}

/** Caller serializes this operation with account changes and must not pass a stale account kind.
 * Nothing is sent until the independent native secure slot contains the returned credential. */
export async function prepareGuestRecovery(storage: GuestRecoveryStorage, accountKind: 'guest' | 'registered' | null,
  webCrypto: Crypto = globalThis.crypto): Promise<GuestRecoveryCredential> {
  if (accountKind === 'registered') throw new Error('Cannot start guest recovery while a registered account is active.')
  const existing = await storage.read()
  if (existing !== undefined) return decode(existing, webCrypto)
  const secret = encode(webCrypto.getRandomValues(new Uint8Array(SECRET_BYTES)))
  const credential = { secret, expectedUserId: await ownerFor(secret, webCrypto) }
  if (await storage.createIfAbsent(JSON.stringify(credential))) return credential
  const concurrent = await storage.read()
  if (concurrent === undefined) throw new Error('Guest recovery credential storage changed.')
  return decode(concurrent, webCrypto)
}

/** Recovery never creates a new credential for a remembered account. */
export async function readExistingGuestRecovery(storage: GuestRecoveryStorage, owner: string,
  webCrypto: Crypto = globalThis.crypto): Promise<GuestRecoveryCredential | undefined> {
  const raw = await storage.read()
  if (raw === undefined) return undefined
  const credential = await decode(raw, webCrypto)
  return credential.expectedUserId === owner ? credential : undefined
}
