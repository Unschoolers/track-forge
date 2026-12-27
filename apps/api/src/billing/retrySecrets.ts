import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const KEY_BYTES = 32
const IV_BYTES = 12
const AUTH_TAG_BYTES = 16
const ALGORITHM = 'aes-256-gcm'

export function billingRetryKey(): Buffer | undefined {
  const configured = process.env.TRACKFORGE_BILLING_RETRY_KEY
  if (!configured) return
  const key = Buffer.from(configured, 'base64')
  if (key.length === KEY_BYTES && key.toString('base64') === configured) return key
}

export function sealPlayToken(token: string, reference: string, key: Buffer): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  cipher.setAAD(Buffer.from(reference))
  const value = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), value]).toString('base64')
}

export function openPlayToken(sealed: string, reference: string, key: Buffer): string {
  const data = Buffer.from(sealed, 'base64')
  const payloadStart = IV_BYTES + AUTH_TAG_BYTES
  if (data.length <= payloadStart) throw new Error('Invalid sealed billing credential.')
  const decipher = createDecipheriv(ALGORITHM, key, data.subarray(0, IV_BYTES))
  decipher.setAAD(Buffer.from(reference))
  decipher.setAuthTag(data.subarray(IV_BYTES, payloadStart))
  return Buffer.concat([decipher.update(data.subarray(payloadStart)), decipher.final()]).toString('utf8')
}
