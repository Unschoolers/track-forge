import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  response: { pending: false } as unknown,
  consume: vi.fn(async () => native.response),
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => ({ consumeIncomingTrack: native.consume }),
}))

import { consumeIncomingTrack, drainIncomingTrackImports } from '@/infrastructure/export/trackExport'
import { MAX_TRACK_EXPORT_CHARS } from '@/domain/track/trackCodec'

describe('incoming Android track queue', () => {
  beforeEach(() => {
    native.response = { pending: false }
    native.consume.mockReset().mockImplementation(async () => native.response)
  })

  it('validates native response categories before exposing them to the application', async () => {
    native.response = { pending: true, error: 'read_failed' }
    await expect(consumeIncomingTrack()).resolves.toEqual({ pending: true, error: 'read_failed' })
    native.response = { pending: true, error: 'too_large' }
    await expect(consumeIncomingTrack()).resolves.toEqual({ pending: true, error: 'too_large' })
    native.response = { pending: true, error: 'invalid_encoding' }
    await expect(consumeIncomingTrack()).resolves.toEqual({ pending: true, error: 'invalid_encoding' })
    native.response = { pending: true, error: 'file:///private/path' }
    await expect(consumeIncomingTrack()).resolves.toEqual({ pending: true, error: 'invalid_response' })
    native.response = { pending: true, content: 42 }
    await expect(consumeIncomingTrack()).resolves.toEqual({ pending: true, error: 'invalid_response' })
    native.response = { pending: true, content: 'x'.repeat(MAX_TRACK_EXPORT_CHARS + 1) }
    await expect(consumeIncomingTrack()).resolves.toEqual({ pending: true, error: 'invalid_response' })
  })

  it('waits for each import and continues after an unreadable queued file', async () => {
    const reads = [
      { pending: true as const, content: 'first' },
      { pending: true as const, error: 'read_failed' as const },
      { pending: true as const, error: 'too_large' as const },
      { pending: true as const, error: 'invalid_encoding' as const },
      { pending: true as const, content: 'third' },
      { pending: false as const },
    ]
    const consume = vi.fn(async () => reads.shift() ?? { pending: false as const })
    const completeFirst = vi.fn<() => void>()
    const importTrack = vi.fn((content: string) => content === 'first'
      ? new Promise<void>(resolve => { completeFirst.mockImplementation(resolve) })
      : Promise.resolve())
    const reportError = vi.fn()

    const draining = drainIncomingTrackImports(consume, importTrack, reportError)
    await Promise.resolve()
    expect(consume).toHaveBeenCalledTimes(1)
    expect(importTrack).toHaveBeenCalledWith('first')
    expect(reportError).not.toHaveBeenCalled()

    completeFirst()
    await draining
    expect(importTrack.mock.calls.map(([content]) => content)).toEqual(['first', 'third'])
    expect(reportError.mock.calls.map(([reason]) => reason)).toEqual(['read_failed', 'too_large', 'invalid_encoding'])
    expect(consume).toHaveBeenCalledTimes(6)
  })

  it('stops draining after an invalid bridge response', async () => {
    const consume = vi.fn(async () => ({ pending: true as const, error: 'invalid_response' as const }))
    const reportError = vi.fn()
    await drainIncomingTrackImports(consume, vi.fn(async () => undefined), reportError)
    expect(consume).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith('invalid_response')
  })
})
