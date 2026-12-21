import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { AccountCreationRateStore } from './accountCreationStore.js'
import { EMAIL_OTP_ATTEMPTS, EMAIL_OTP_TTL_SECONDS, emailOtpRow, type EmailOtpRow, type EmailOtpStore } from './emailOtpStore.js'

const SECRET = /^[a-f0-9]{64}$/
const CHALLENGE = /^([a-f0-9]{64})\.([a-f0-9]{64})$/
const CODE = /^\d{6}$/
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/
const SECOND_MS = 1_000
const MINUTE_MS = 60 * SECOND_MS
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const WRITE_ATTEMPTS = 8
const CODE_SPACE = 1_000_000
const RANDOM_BYTES = 32

export interface EmailOtpOptions {
  store: EmailOtpStore
  limits: AccountCreationRateStore
  secret: string
  deliver: (email: string, code: string) => Promise<void>
  now?: () => number
}
export class EmailOtpError extends Error {
  constructor(readonly reason: 'invalid-email' | 'throttled' | 'unavailable') {
    super('Email sign-in unavailable. Please try again later.')
  }
}
export function canonicalEmail(input: string): string | null {
  const email = input.trim().toLowerCase()
  const local = email.split('@')[0] ?? ''
  if (email.length > 254 || local.length > 64 || !EMAIL.test(email) ||
      local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null
  return email
}
function equalDigest(left: string, right: string): boolean {
  if (!SECRET.test(left) || !SECRET.test(right)) return false
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'))
}
export class EmailOtpService {
  private readonly now: () => number
  constructor(private readonly options: EmailOtpOptions) {
    if (!SECRET.test(options.secret)) throw new EmailOtpError('unavailable')
    this.now = options.now ?? Date.now
  }
  private hash(scope: string, value: string): string {
    return createHmac('sha256', Buffer.from(this.options.secret, 'hex'))
      .update(JSON.stringify(['email-otp-v1', scope, value])).digest('hex')
  }
  private digest(id: string, nonce: string, code: string): string {
    return this.hash('code', JSON.stringify([id, nonce, code]))
  }
  private async admit(scopes: readonly { key: string; windowMs: number; maximum: number }[], now: number): Promise<void> {
    const operation = randomBytes(RANDOM_BYTES).toString('hex')
    for (const scope of scopes) {
      if (!await this.options.limits.consume(scope.key, [scope], now, operation)) throw new EmailOtpError('throttled')
    }
  }
  async start(input: string, network: string): Promise<{ challengeId: string }> {
    const email = canonicalEmail(input)
    if (!email) throw new EmailOtpError('invalid-email')
    const id = this.hash('address', email)
    const now = this.now()
    await this.admit([
      { key: this.hash('send-network', (network || 'unknown').slice(0, 256)), windowMs: HOUR_MS, maximum: 20 },
      { key: this.hash('send-global', 'all'), windowMs: DAY_MS, maximum: 100 },
    ], now)
    const previous = await this.options.store.read(id)
    if (previous && now < previous.issuedAt + MINUTE_MS) throw new EmailOtpError('throttled')
    await this.admit([{ key: this.hash('send-address', id), windowMs: HOUR_MS, maximum: 5 }], now)
    const nonce = randomBytes(RANDOM_BYTES).toString('hex')
    const code = randomInt(CODE_SPACE).toString().padStart(6, '0')
    const row = emailOtpRow({ id, nonce, digest: this.digest(id, nonce, code), issuedAt: now,
      expiresAt: now + EMAIL_OTP_TTL_SECONDS * SECOND_MS, attempts: 0, consumed: false })
    if (!await this.options.store.write(row, previous?.etag ?? null)) throw new EmailOtpError('throttled')
    try {
      await this.options.deliver(email, code)
    } catch {
      await this.invalidate(row)
      throw new EmailOtpError('unavailable')
    }
    return { challengeId: `${id}.${nonce}` }
  }
  private async invalidate(row: EmailOtpRow): Promise<void> {
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
      const current = await this.options.store.read(row.id)
      if (!current || current.nonce !== row.nonce || current.consumed) return
      if (await this.options.store.write(emailOtpRow({ ...current, consumed: true }), current.etag)) return
    }
    throw new EmailOtpError('unavailable')
  }
  async verify(challengeId: string, code: string, network: string): Promise<{ subject: string } | null> {
    await this.admit([
      { key: this.hash('verify-network', (network || 'unknown').slice(0, 256)), windowMs: MINUTE_MS, maximum: 30 },
      { key: this.hash('verify-global', 'all'), windowMs: MINUTE_MS, maximum: 300 },
    ], this.now())
    const match = CHALLENGE.exec(challengeId)
    if (!match || !CODE.test(code)) return null
    const [, id, nonce] = match
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
      const row = await this.options.store.read(id)
      const now = this.now()
      if (!row || row.nonce !== nonce || row.consumed || row.attempts >= EMAIL_OTP_ATTEMPTS ||
          now < row.issuedAt || now >= row.expiresAt) return null
      const correct = equalDigest(row.digest, this.digest(id, nonce, code))
      const updated = emailOtpRow({ ...row, attempts: row.attempts + 1, consumed: correct })
      if (await this.options.store.write(updated, row.etag)) return correct ? { subject: `email_${id}` } : null
    }
    throw new EmailOtpError('unavailable')
  }
}
