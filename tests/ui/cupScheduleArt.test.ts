// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { RacerRef } from '@/domain/contentStudio/racers'
import type { AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { racerPortrait } from '@/presentation/racerArtwork'
import { starterAvatarArtwork } from '@/presentation/starterAvatarArtwork'
import { titleArtworkByCar } from '@/ui/components/titlePresentation'
import { createCupScheduleArt, scheduleRacerName } from '@/ui/admin/cupScheduleArt'

const racer: RacerRef = {
  id: 'night-racer', revision: 'a'.repeat(64), label: 'Night Racer',
  avatar: { starterId: 'starter:street-racer' },
}

function slot(racerReward?: RacerRef): AdminCupCalendarSlot {
  return {
    admission: 'open',
    configuration: { schemaVersion: 1, source: 'bundled', revision: 'c'.repeat(64), snapshot: weeklyCup(WEEKLY_CUP_START) },
    ...(racerReward ? { racerReward } : {}),
  }
}

function portrait(art: HTMLElement): HTMLElement {
  const node = art.querySelector<HTMLElement>('.admin-schedule-portrait')
  if (!node) throw new Error('Missing portrait')
  return node
}

describe('Cup schedule artwork', () => {
  it('uses the featured car and its standard portrait for a bundled Cup', () => {
    const cup = slot()
    const car = cup.configuration.snapshot.car
    const art = createCupScheduleArt()(cup)
    expect(art.className).toBe('admin-schedule-art')
    expect(art.querySelector('.admin-schedule-vehicle')?.getAttribute('src')).toBe(titleArtworkByCar[car])
    expect(portrait(art).querySelector('img')?.getAttribute('src')).toBe(racerPortrait(car, 'Common'))
    expect(scheduleRacerName(cup)).toBe(`${car.charAt(0).toUpperCase()}${car.slice(1)} World Cup racer`)
    expect(art.querySelector('button')).toBeNull()
  })

  it('uses the selected Common avatar and label from the pinned racer', () => {
    const cup = slot({ ...racer, avatar: { car: 'green', rarity: 'Legendary' },
      avatarVariants: { Rare: { starterId: 'starter:champion' } } })
    const art = createCupScheduleArt()(cup)
    expect(scheduleRacerName(cup)).toBe('Night Racer')
    expect(portrait(art).querySelector('img')?.getAttribute('src')).toBe(racerPortrait('green', 'Legendary'))
    expect(portrait(createCupScheduleArt()(slot(racer))).querySelector('img')?.getAttribute('src'))
      .toBe(starterAvatarArtwork('starter:street-racer'))
  })

  it('shares an uploaded avatar read for the same revision and isolates other revisions', async () => {
    const avatar = { id: 'avatar:night', revision: 'b'.repeat(64) }
    const readAsset = vi.fn(async (ref: typeof avatar) => ({
      revision: ref.revision, state: 'published' as const, updatedAt: 1,
      content: { id: ref.id, kind: 'avatar' as const, label: 'Night', rarity: 'Common' as const, car: 'blue' as const,
        artwork: { type: 'upload' as const, dataUrl: `data:image/png;base64,${ref.revision}`, width: 1, height: 1 } },
    }))
    const render = createCupScheduleArt({ readAsset })
    const first = render(slot({ ...racer, avatar }))
    const second = render(slot({ ...racer, avatar }))
    const other = render(slot({ ...racer, avatar: { ...avatar, revision: 'd'.repeat(64) } }))
    await vi.waitFor(() => expect(portrait(first).querySelector('img')).not.toBeNull())
    expect(readAsset).toHaveBeenCalledTimes(2)
    expect(portrait(second).querySelector('img')?.getAttribute('src')).toBe(`data:image/png;base64,${avatar.revision}`)
    expect(portrait(other).querySelector('img')?.getAttribute('src')).toBe(`data:image/png;base64,${'d'.repeat(64)}`)
  })

  it('keeps an explained initial when a custom upload cannot be read or displayed', async () => {
    const avatar = { id: 'avatar:night', revision: 'b'.repeat(64) }
    const cup = slot({ ...racer, avatar })
    const withoutClient = portrait(createCupScheduleArt()(cup))
    expect(withoutClient.textContent).toBe('NR')
    expect(withoutClient.title).toContain('unavailable')
    const readAsset = vi.fn(async () => { throw new Error('Unavailable') })
    const failed = portrait(createCupScheduleArt({ readAsset })(cup))
    await vi.waitFor(() => expect(failed.title).toContain('unavailable'))
    expect(failed.querySelector('img')).toBeNull()
    const broken = portrait(createCupScheduleArt()(slot(racer)))
    broken.querySelector('img')?.dispatchEvent(new Event('error'))
    expect(broken.textContent).toBe('NR')
    expect(broken.title).toContain('unavailable')
  })

  it('explains unavailable car artwork without substituting a different car', () => {
    const art = createCupScheduleArt()(slot())
    art.querySelector('.admin-schedule-vehicle')?.dispatchEvent(new Event('error'))
    const fallback = art.querySelector('.admin-schedule-vehicle')
    expect(fallback?.tagName).toBe('SPAN')
    expect(fallback?.getAttribute('title')).toContain('unavailable')
    expect(fallback?.textContent).toBeTruthy()
  })
})
