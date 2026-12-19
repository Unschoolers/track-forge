// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { playerTechnicalDetails } from '@/ui/admin/playerTechnicalDetails'
import { createTechnicalExport } from '@/ui/admin/playerTechnicalExport'

const empty = { id: 20802, counts: { build: 0, finish: 0, win: 0, multiplayer: 0, ghost: 0 }, builtTracks: [], claimed: [] }

describe('technical player details', () => {
  it('shows readable dates and preserves expanded details when revealing inactive objectives', async () => {
    const panel = playerTechnicalDetails({ quests: { daily: empty, weekly: empty }, seasonalProgress: [{ id: 'season-one' }] })
    document.body.append(panel)
    try {
      const toggle = panel.querySelector<HTMLInputElement>('input')
      const seasonal = panel.querySelector<HTMLDetailsElement>('[data-detail="Seasonal progress"]')
      if (!toggle || !seasonal) throw new Error('Missing diagnostic controls')
      expect(panel.querySelectorAll('.admin-technical-empty:not([hidden])')).toHaveLength(2)
      expect(panel.querySelectorAll('[data-inactive]:not([hidden])')).toHaveLength(0)
      expect(panel.textContent).toContain('UTC')
      expect(panel.textContent).not.toContain('Period ID')
      expect(panel.querySelector('pre')).toBeNull()
      seasonal.open = true
      await vi.waitFor(() => expect(seasonal.textContent).toContain('season-one'))
      toggle.click()
      expect(toggle.checked).toBe(true)
      expect(panel.querySelectorAll('[data-inactive]:not([hidden])')).toHaveLength(10)
      expect(panel.querySelector('[data-detail="Seasonal progress"]')).toBe(seasonal)
      expect(seasonal.open).toBe(true)
      toggle.click()
      expect(panel.querySelectorAll('[data-inactive]:not([hidden])')).toHaveLength(0)
      expect(seasonal.open).toBe(true)
    } finally { panel.remove() }
  })

  it('shows targets and truthful reward status without treating unknown counts as zero', () => {
    const panel = playerTechnicalDetails({ quests: { daily: { ...empty, counts: { finish: 3, win: 1, ghost: 2 }, claimed: ['finish'] } } })
    const daily = panel.querySelector('.admin-player-quest-period')
    expect(daily?.querySelector('[data-objective="finish"]')?.textContent).toContain('Claimed')
    expect(daily?.querySelector('[data-objective="win"]')?.textContent).toContain('Earned · unclaimed')
    expect(daily?.querySelector('[data-objective="ghost"]')?.textContent).toContain('Check stored count')
    expect(daily?.querySelector('[data-objective="build"]')?.textContent).toContain('Count not recorded')
    expect(daily?.querySelector<HTMLProgressElement>('[data-objective="finish"] progress')?.max).toBe(3)
    expect(daily?.querySelector('[data-objective="build"] progress')).toBeNull()
    expect(panel.querySelector('.admin-diagnostics-metrics')?.textContent).toContain('—')
  })

  it('presents meaningful mastery metrics and distinguishes empty and unavailable collections', () => {
    const panel = playerTechnicalDetails({ driverProgress: { totalXp: 1250, mastery: {
      'v3:0123456789abcdef': { winningCars: ['red'], hardWin: true, cleanFinish: false, beatPersonalGhost: false },
    } }, paintGarage: { red: { owned: ['blue', 'red'], equipped: 'blue' } }, ownedOutfits: [], vintageSkin: null, monsterTruckSkin: 'equipped', sleighSkin: 'owned' })
    const metrics = panel.querySelector('.admin-diagnostics-metrics')
    expect(metrics?.textContent).toContain('Lifetime XP')
    expect(metrics?.textContent).toContain((1250).toLocaleString())
    expect([...metrics?.querySelectorAll('strong') ?? []].map(item => item.textContent)).toEqual([(1250).toLocaleString(), '2', '1'])
    expect(panel.querySelector('[data-detail="Paint garage"] summary')?.textContent).toContain('2 finishes')
    expect(panel.querySelector('[data-detail="Vintage skin"] summary')?.textContent).toContain('None')
    expect(panel.querySelector('[data-detail="Monster Truck skin"] summary')?.textContent).toContain('Equipped')
    expect(panel.querySelector('[data-detail="Sleigh skin"] summary')?.textContent).toContain('Owned')
    expect(panel.querySelector('[data-detail="Owned outfits"] summary')?.textContent).toContain('None')
    expect(panel.querySelector('[data-detail="Racer cards"] summary')?.textContent).toContain('Not recorded')
    expect(panel.querySelector('.admin-technical-group')?.getAttribute('data-ui-surface')).toBe('dense')
  })

  it('reports successful and rejected clipboard operations', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    try {
      const progress = { userId: 'private-account', quests: { daily: empty } }
      const panel = playerTechnicalDetails(progress)
      const copy = panel.querySelector<HTMLButtonElement>('[data-action="admin-player-copy-technical"]')
      if (!copy) throw new Error('Missing copy action')
      copy.click()
      await vi.waitFor(() => expect(panel.textContent).toContain('Diagnostic data copied.'))
      expect(writeText).toHaveBeenCalledWith(createTechnicalExport(progress))
      writeText.mockRejectedValueOnce(new Error('Clipboard denied'))
      copy.click()
      await vi.waitFor(() => expect(panel.textContent).toContain('Could not copy diagnostic data.'))
    } finally { vi.unstubAllGlobals() }
  })

  it('allows only the documented export projection and materializes raw data on demand', async () => {
    const progress = { quests: { daily: { ...empty, builtTracks: ['private-track'], claimed: ['finish', 'private-claim'] } },
      userId: 'private-account', driverProgress: { totalXp: 0, mastery: {}, active: { token: 'private-ticket' } },
      seasonalProgress: [{ secret: 'private-secret' }] }
    const raw = createTechnicalExport(progress)
    expect(raw).not.toContain('private-')
    expect(raw).toContain('"builtTrackCount": 1')
    const panel = playerTechnicalDetails(progress)
    const disclosure = Array.from(panel.querySelectorAll('details')).find(item => item.querySelector('summary')?.textContent === 'Sanitized diagnostic report (JSON)')
    expect(panel.querySelector('pre')).toBeNull()
    if (!disclosure) throw new Error('Missing raw disclosure')
    disclosure.open = true
    await vi.waitFor(() => expect(panel.querySelector('pre')?.textContent).toBe(raw))
  })
})
