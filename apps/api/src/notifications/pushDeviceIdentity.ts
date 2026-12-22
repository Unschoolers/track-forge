import { createHash } from 'node:crypto'

export const PUSH_DEVICE_KIND = 'push-device-v1'
const DEVICE_ID = /^push-device:[a-f0-9]{64}$/

export function pushDeviceId(token: string): string {
  return `push-device:${createHash('sha256').update(token).digest('hex')}`
}

export function isPushDeviceId(value: unknown): value is string {
  return typeof value === 'string' && DEVICE_ID.test(value)
}
