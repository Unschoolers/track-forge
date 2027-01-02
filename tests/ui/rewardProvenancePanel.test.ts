// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRewardGrant } from '@/domain/progression/rewardGrant'
import { FORGE_PASS } from '@/domain/progression/winterEdition'
import { createRewardProvenancePanel } from '@/ui/admin/rewardProvenancePanel'
import { createPlayersPanel } from '@/ui/admin/playersPanel'

const userId = '123456789'
const coverage = { nonPaint: 'recorded-provenance-and-claimed-gifts', paint: 'recorded-reward-transactions',
  historical: 'paint-and-claimed-cosmetic-gifts' }
const grant = createRewardGrant({ userId, sourceType: 'season-pass', sourceId: 'level:1',
  seasonId: FORGE_PASS.id, grantedAt: 1234, isTest: false, items: [{ rewardId: 'blue', kind: 'paint', quantity: 3 }] })
const second = createRewardGrant({ ...grantInput(), sourceId: 'level:2' })

function grantInput() {
  return { userId, sourceType: 'season-pass' as const, sourceId: 'level:1', seasonId: FORGE_PASS.id,
    grantedAt: 1234, isTest: false, items: [{ rewardId: 'blue', kind: 'paint' as const, quantity: 3 }] }
}

function click(root: HTMLElement, action: string) {
  const target = root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  if (!target) throw new Error(`Missing action ${action}`)
  target.click()
}

describe('reward provenance panel', () => {
  it('loads lazily, filters by season, and appends cursor pages', async () => {
    const request = vi.fn().mockResolvedValueOnce({ items: [grant], includeTest: false, coverage, nextCursor: 'next_1' })
      .mockResolvedValueOnce({ items: [second], includeTest: false, coverage })
      .mockResolvedValueOnce({ items: [grant], includeTest: false, coverage })
    const panel = createRewardProvenancePanel(request, userId, () => true)
    expect(request).not.toHaveBeenCalled()
    expect(panel.textContent).toContain('Earlier unrecorded rewards are unavailable')
    click(panel, 'admin-provenance-toggle')
    await vi.waitFor(() => expect(panel.textContent).toContain('paint · blue × 3'))
    expect(request).toHaveBeenNthCalledWith(1, { userId, includeTest: false })
    click(panel, 'admin-provenance-more')
    await vi.waitFor(() => expect(panel.textContent).toContain('Source · level:2'))
    expect(request).toHaveBeenNthCalledWith(2, { userId, includeTest: false, cursor: 'next_1' })
    click(panel, 'admin-provenance-winter')
    await vi.waitFor(() => expect(request).toHaveBeenNthCalledWith(3, { userId, includeTest: false, seasonId: FORGE_PASS.id }))
    expect(panel.textContent).not.toContain('Source · level:2')
  })

  it('ignores responses for superseded filters and closed panels', async () => {
    let resolveOld: (value: unknown) => void = () => { throw new Error('Missing resolver') }
    const old = new Promise<unknown>(resolve => { resolveOld = resolve })
    const request = vi.fn().mockReturnValueOnce(old).mockResolvedValueOnce({ items: [second], includeTest: false, coverage })
    const panel = createRewardProvenancePanel(request, userId, () => true)
    click(panel, 'admin-provenance-toggle')
    click(panel, 'admin-provenance-winter')
    await vi.waitFor(() => expect(panel.textContent).toContain('Source · level:2'))
    resolveOld({ items: [grant], includeTest: false, coverage })
    await Promise.resolve()
    expect(panel.textContent).not.toContain('Source · level:1')
    click(panel, 'admin-provenance-toggle')
    expect(panel.querySelector('.admin-provenance-row')).toBeNull()
  })

  it('requires explicit test inclusion and rejects unexpected owners or test records', async () => {
    const testGrant = createRewardGrant({ ...grantInput(), isTest: true, testRunId: 'run-1' })
    const request = vi.fn().mockResolvedValueOnce({ items: [testGrant], includeTest: false, coverage })
      .mockResolvedValueOnce({ items: [testGrant], includeTest: true, coverage })
      .mockResolvedValueOnce({ items: [{ ...grant, userId: '987' }], includeTest: true, coverage })
    const panel = createRewardProvenancePanel(request, userId, () => true)
    // Native checkbox change events require a connected DOM element in jsdom.
    document.body.append(panel)
    try {
      click(panel, 'admin-provenance-toggle')
      await vi.waitFor(() => expect(panel.textContent).toContain('Invalid reward provenance receipt.'))
      const checkbox = panel.querySelector<HTMLInputElement>('input[type=checkbox]')
      if (!checkbox) throw new Error('Missing test control')
      checkbox.click()
      expect(checkbox.checked).toBe(true)
      expect(request).toHaveBeenNthCalledWith(2, { userId, includeTest: true })
      await vi.waitFor(() => expect(panel.textContent).toContain('Test run · run-1'))
      click(panel, 'admin-provenance-winter')
      await vi.waitFor(() => expect(panel.textContent).toContain('Invalid reward provenance receipt.'))
    } finally {
      panel.remove()
    }
  })

  it('retries failed requests and rejects missing coverage', async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce({ items: [grant], includeTest: false })
      .mockResolvedValueOnce({ items: [], includeTest: false, coverage })
    const panel = createRewardProvenancePanel(request, userId, () => true)
    click(panel, 'admin-provenance-toggle')
    await vi.waitFor(() => expect(panel.textContent).toContain('Unavailable'))
    click(panel, 'admin-provenance-more')
    await vi.waitFor(() => expect(panel.textContent).toContain('Invalid reward provenance response.'))
    click(panel, 'admin-provenance-more')
    await vi.waitFor(() => expect(panel.textContent).toContain('No matching recorded grants.'))
  })

  it('offers provenance by name without a second lookup or an account ID', async () => {
    const binding = 'b'.repeat(64)
    const lookup = vi.fn().mockResolvedValue({ displayName: 'Driver', progress: {}, binding })
    const route = vi.fn().mockResolvedValue({ items: [], includeTest: false, coverage })
    const panel = createPlayersPanel(lookup, () => true, undefined, route)
    document.body.append(panel)
    const field = panel.querySelector<HTMLInputElement>('input')
    if (!field) throw new Error('Missing lookup controls')
    field.value = 'Driver'
    click(panel, 'admin-player-lookup')
    await vi.waitFor(() => expect(panel.querySelector('[data-action="admin-player-rewards"]')).not.toBeNull())
    expect(route).not.toHaveBeenCalled()
    click(panel, 'admin-player-rewards')
    await vi.waitFor(() => expect(route).toHaveBeenCalledWith('players/support', {
      mode: 'name', value: 'Driver', binding, action: 'rewards', includeTest: false,
    }))
    expect(panel.textContent).toContain('No matching recorded grants.')
    panel.remove()
  })
})

it('restarts a changed result set instead of retrying a repeated page forever', async () => {
  const request = vi.fn().mockResolvedValueOnce({ items: [grant], includeTest: false, coverage, nextCursor: 'next_1' })
    .mockResolvedValueOnce({ items: [grant], includeTest: false, coverage })
    .mockResolvedValueOnce({ items: [second], includeTest: false, coverage })
  const panel = createRewardProvenancePanel(request, userId, () => true)
  click(panel, 'admin-provenance-toggle')
  await vi.waitFor(() => expect(panel.textContent).toContain('Source · level:1'))
  click(panel, 'admin-provenance-more')
  await vi.waitFor(() => expect(panel.textContent).toContain('Reload history'))
  click(panel, 'admin-provenance-more')
  await vi.waitFor(() => expect(panel.textContent).toContain('Source · level:2'))
  expect(request).toHaveBeenLastCalledWith({ userId, includeTest: false })
  expect(panel.textContent).not.toContain('Source · level:1')
})
