// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHealthPanel } from '@/ui/admin/healthPanel'

afterEach(() => vi.restoreAllMocks())

describe('admin health panel', () => {
  it('shows API reachability, measured latency, and check time', async () => {
    const request = vi.fn().mockResolvedValue({ status: 'ok', checkedAt: 1800000000000 })
    const panel = createHealthPanel(request, () => true)
    await vi.waitFor(() => expect(panel.textContent).toContain('API reachable'))
    expect(request).toHaveBeenCalledWith()
    expect(panel.textContent).toMatch(/Latency: \d+ ms/)
    expect(panel.textContent).toContain(new Date(1800000000000).toLocaleString())
  })

  it('shows a request failure and does not update after the tab is stale', async () => {
    const request = vi.fn().mockRejectedValue(new Error('Unavailable'))
    const panel = createHealthPanel(request, () => true)
    await vi.waitFor(() => expect(panel.textContent).toContain('Unavailable'))
    let current = true
    let resolve: (value: unknown) => void = () => undefined
    const delayed = new Promise<unknown>(done => { resolve = done })
    const stalePanel = createHealthPanel(vi.fn().mockReturnValue(delayed), () => current)
    current = false
    resolve({ status: 'ok', checkedAt: 1800000000000 })
    await Promise.resolve()
    expect(stalePanel.textContent).not.toContain('API reachable')
  })
})
