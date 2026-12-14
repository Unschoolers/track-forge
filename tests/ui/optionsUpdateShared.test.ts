// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createUpdateCheck } from '@/ui/modals/optionsUpdateShared'

describe('shared update check controls', () => {
  it('disables during a check, reports the current version and restores the button', async () => {
    const status = document.createElement('p')
    const checkRelease = vi.fn().mockResolvedValue(null)
    const available = vi.fn()
    const current = vi.fn()
    const check = createUpdateCheck(status, checkRelease, available, current)
    check.click()
    expect(check.disabled).toBe(true)
    expect(status.textContent).toBe('Checking for updates…')
    await vi.waitFor(() => expect(check.disabled).toBe(false))
    expect(current).toHaveBeenCalledTimes(1)
    expect(available).not.toHaveBeenCalled()
    expect(status.textContent).toBe('You are running the latest GitHub release.')
  })

  it('routes available releases and reports check failures without keeping the button disabled', async () => {
    const status = document.createElement('p')
    const release = { version: 'android-build-2-1', url: 'https://example.com/release' }
    const checkRelease = vi.fn().mockResolvedValueOnce(release).mockRejectedValueOnce(new Error('Network unavailable'))
    const available = vi.fn()
    const current = vi.fn()
    const check = createUpdateCheck(status, checkRelease, available, current)
    check.click()
    await vi.waitFor(() => expect(check.disabled).toBe(false))
    expect(available).toHaveBeenCalledExactlyOnceWith(release)
    expect(current).not.toHaveBeenCalled()
    check.click()
    await vi.waitFor(() => expect(check.disabled).toBe(false))
    expect(status.textContent).toBe('Network unavailable')
    expect(available).toHaveBeenCalledTimes(1)
  })
})
