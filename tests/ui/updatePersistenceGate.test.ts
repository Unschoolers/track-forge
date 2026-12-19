// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { hasPendingUpdateWrites, holdUpdateUntilSaved, subscribeUpdateWrites } from '@/application/updates/updatePersistenceGate'
import { UpdateGate } from '@/ui/updateGate'

describe('race result update persistence barrier', () => {
  it('waits for all overlapping local saves and releases idempotently', () => {
    const changed = vi.fn()
    const unsubscribe = subscribeUpdateWrites(changed)
    const first = holdUpdateUntilSaved()
    const second = holdUpdateUntilSaved()
    try {
      expect(hasPendingUpdateWrites()).toBe(true)
      expect(changed).toHaveBeenCalledTimes(1)
      first()
      first()
      expect(hasPendingUpdateWrites()).toBe(true)
      second()
      expect(hasPendingUpdateWrites()).toBe(false)
      expect(changed).toHaveBeenCalledTimes(2)
    } finally { first(); second(); unsubscribe() }
  })

  it('defers the mandatory overlay until durable saves settle on Home', async () => {
    const changed = vi.fn()
    const release = { version: 'android-build-999-1', url: 'https://example.com' }
    let home = true
    const gate = new UpdateGate({ check: async () => release }, () => home, changed)
    const save = holdUpdateUntilSaved()
    try {
      gate.mount()
      gate.check()
      await vi.waitFor(() => expect(gate.available).toEqual(release))
      expect(gate.required).toBeNull()
      save()
      expect(gate.required).toEqual(release)
      expect(changed).toHaveBeenCalled()
      home = false
      expect(gate.required).toBeNull()
    } finally { save(); gate.destroy() }
  })
})
