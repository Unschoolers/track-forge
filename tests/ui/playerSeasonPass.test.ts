// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { newSeason, winterSeason, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { newQuestLedger, periodIds } from '@/domain/progression/quests'
import { forgeSpinSourceId, type ForgeProgress } from '@/domain/progression/forgePass'
import { decodeProgress, decodeAccountResponse } from '@/application/progression/cloudProgressWire'
import { playerSeasonPasses, preferredSeasonPass, pendingSeasonSpins } from '@/application/progression/playerSeasonPasses'
import { createForgePassModal } from '@/ui/modals/forgePassModal'
import { createSeasonPoster, seasonPromotion } from '@/ui/modals/promotion'

const DAY = 86_400_000
const startsAt = winterSeason.endsAt
const id = '12345678-1234-4234-8234-123456789abc'
const nextWeek = (winterSeason.weeks.at(-1) ?? 0) + 7
const spin = { seasonId: id, day: 1, lane: 'free' } as const
const season: SeasonDefinition = {
  ...newSeason(id), title: 'Summer Circuit', startsAt, endsAt: startsAt + 28 * DAY,
  weeks: Array.from({ length: 4 }, (_, index) => nextWeek + index * 7),
  welcome: { kind: 'reaction', id: 'cheeky-snowman' }, theme: 'red', advanced: false,
  free: Array.from({ length: 20 }, (_, index) => index === 1
    ? { kind: 'card', car: 'red', rarity: 'Common' } as const : { kind: 'spin' } as const),
}
const progress: ForgeProgress = { seasonId: id, days: [periodIds(startsAt).daily], spins: [] }
const ledger = newQuestLedger(startsAt)
const wire = { ledger, revision: 1, legacyImported: false, ownedOutfits: [], featuredPaintCar: 'red',
  seasonPasses: [{ season, progress }] }

describe('published player passes', () => {
  it('selects the active pass and retains archived spins independently', () => {
    const options = playerSeasonPasses({ ledger, error: null, currentSeason: season,
      seasonPasses: [{ season, progress }], forgePass: {
        seasonId: winterSeason.id, days: [], cups: [winterSeason.weeks[0] ?? 0], spins: [],
      } }, startsAt)
    expect(preferredSeasonPass(options, startsAt)?.season.id).toBe(id)
    const active = preferredSeasonPass(options, startsAt)
    if (!active) throw new Error('Missing active pass')
    expect(pendingSeasonSpins(active)).toBe(1)
    expect(preferredSeasonPass(options, season.endsAt)?.season.id).toBe(id)
  })

  it('decodes pinned definitions and rejects malformed or mismatched passes', async () => {
    expect(decodeProgress(wire)?.seasonPasses).toEqual(wire.seasonPasses)
    expect(decodeProgress({ ...wire, seasonPasses: [{ season, progress: { ...progress, seasonId: winterSeason.id } }] })).toBeUndefined()
    const result = await decodeAccountResponse(Response.json({ userId: '1001', currentSeason: season, progress: wire }), 'inventory', () => undefined)
    expect(result.value.currentSeason).toEqual(season)
    await expect(decodeAccountResponse(Response.json({ userId: '1001', currentSeason: newSeason(id), progress: wire }), 'inventory', () => undefined))
      .rejects.toThrow('Invalid current season')
  })

  it('binds an archived spin receipt to its own pinned season', async () => {
    const sourceId = forgeSpinSourceId(spin)
    const transaction = { type: 'live-event-reward', sourceId, id: `paint:${sourceId}`, sequence: 1,
      kind: 'paint-transaction', timestamp: startsAt, schemaVersion: 1, economyVersion: 1, delta: { gold: 1 } }
    const committed = { ...wire, seasonPasses: [{ season, progress: { ...progress, spins: [{ ...spin, color: 'gold' }] } }] }
    const response = (receipt: unknown) => Response.json({ userId: '1001', progress: committed, transaction: receipt })
    await expect(decodeAccountResponse(response(transaction), 'forge-pass/spin', () => undefined, spin)).resolves.toBeDefined()
    await expect(decodeAccountResponse(response({ ...transaction, delta: { red: 1 } }), 'forge-pass/spin', () => undefined, spin))
      .rejects.toThrow('Wheel result')
    await expect(decodeAccountResponse(response(transaction), 'forge-pass/spin', () => undefined, { ...spin, seasonId: winterSeason.id }))
      .rejects.toThrow('Invalid Season Pass spin')
  })

  it('renders selected rewards and retains the spin when switching passes', async () => {
    const request = vi.fn(async () => 'gold' as const)
    const modal = createForgePassModal({ season, progress, now: season.endsAt, daily: ledger.daily,
      featured: 'red', spin: request, close: vi.fn(), quests: vi.fn(),
      seasons: [{ season, progress }, { season: winterSeason, progress: undefined }] })
    const host = document.createElement('div')
    host.append(modal)
    expect(modal.textContent).toContain('Summer Circuit')
    expect(modal.querySelector('[data-action="forge-card-2"]')).not.toBeNull()
    expect(modal.textContent).toContain('Season ended')
    modal.querySelector<HTMLButtonElement>('[data-action="forge-wheel"]')?.click()
    modal.querySelector<HTMLButtonElement>('[data-action="forge-spin"]')?.click()
    await Promise.resolve()
    expect(request).toHaveBeenCalledWith(spin)
    modal.querySelector<HTMLButtonElement>('[data-action="dismiss-paint-reward"]')?.click()
    expect(modal.querySelector('[data-reward-state=won]')).not.toBeNull()
    const select = modal.querySelector('select')
    if (!select) throw new Error('Missing season selector')
    select.value = winterSeason.id
    select.dispatchEvent(new Event('change'))
    expect(host.firstElementChild).toBe(modal)
    expect(host.textContent).toContain(winterSeason.title)
    const next = host.querySelector('select')
    if (!next) throw new Error('Missing season selector')
    next.value = id
    next.dispatchEvent(new Event('change'))
    expect(host.querySelector('[data-reward-state=won]')).not.toBeNull()
    expect(host.querySelector('[data-action="forge-wheel"]')).toBeNull()
  })

  it('returns focus to the correct lane when both cards share a level', () => {
    const dual: SeasonDefinition = { ...season, advanced: true,
      free: [{ kind: 'card', car: 'red', rarity: 'Common' }, ...season.free.slice(1)],
      founder: [{ kind: 'card', car: 'green', rarity: 'Legendary' }, ...season.founder.slice(1)],
    }
    const modal = createForgePassModal({ season: dual, progress, now: startsAt, daily: ledger.daily,
      featured: 'red', spin: vi.fn(), close: vi.fn(), quests: vi.fn() })
    document.body.append(modal)
    try {
      const founder = modal.querySelector<HTMLButtonElement>('[data-action="forge-card-1-founder"]')
      const free = modal.querySelector<HTMLButtonElement>('[data-action="forge-card-1"]')
      if (!founder || !free) throw new Error('Missing lane cards')
      founder.focus()
      founder.click()
      modal.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.click()
      expect(document.activeElement?.getAttribute('data-action')).toBe('forge-card-1-founder')
      expect(document.activeElement).not.toBe(modal.querySelector('[data-action="forge-card-1"]'))
    } finally {
      modal.remove()
    }
  })

  it('restores the selected racer and its layout when a published poster fails to load', async () => {
    const read = vi.fn(async () => ({ id: 'harbor', revision: 'c'.repeat(64) }))
    const campaign = seasonPromotion(season, read)
    const image = createSeasonPoster(campaign)
    await Promise.resolve()
    expect(read).toHaveBeenCalledExactlyOnceWith(season.id)
    expect(image.src).toContain('/card-background/harbor/')
    expect(image.dataset.theme).toBeUndefined()
    image.dispatchEvent(new Event('error'))
    expect(image.getAttribute('src')).toBe(campaign.artwork)
    expect(image.alt).toBe(campaign.artworkAlt)
    expect(image.dataset.theme).toBe('red')
  })

  it('uses the published title and selected theme for the promotion', () => {
    expect(seasonPromotion(season)).toMatchObject({ id, title: season.title, artworkAlt: 'red racer' })
    expect(seasonPromotion({ ...season, theme: 'winter' }).effect).toBe('snow')
    expect(forgeSpinSourceId(spin)).toContain(id)
  })
})
