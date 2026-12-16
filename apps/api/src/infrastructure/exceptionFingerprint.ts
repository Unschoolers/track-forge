import { createHash } from 'node:crypto'

interface Signature {
  errorType: string
  message: string
  stack: readonly string[]
}

export function exceptionFingerprint(error: Signature): string | undefined {
  if (!error.stack.length) return undefined
  // Ignore columns, but retain line positions to avoid conflating distinct
  // failures in the same file. Line movements can create a new fingerprint.
  const frames = error.stack.slice(0, 3).map(frame => frame.replace(/:\d+$/, ''))
  return createHash('sha256').update(JSON.stringify([error.errorType, error.message, frames])).digest('hex')
}

export function validatedFingerprint(value: unknown): string | undefined {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) ? value : undefined
}
