import { describe, expect, it } from 'vitest'
import { raceShopAppearance, raceShopAppearances } from '@/application/race/raceShopAppearance'
import { newQuestLedger } from '@/domain/progression/quests'

describe('race shop appearance', () => {
  it('uses confirmed equipment even when local quest data differs or is unavailable', () => {
    const confirmed = { car: 'yellow', paint: 'blue', finish: 'metallic' } as const
    const appearances = { ...raceShopAppearances({}), yellow: confirmed }
    expect(raceShopAppearance({ raceShopAppearances: appearances }, 'yellow')).toBe(confirmed)
    const ledger = { ...newQuestLedger(0), paintGarage: { yellow: { owned: ['white'], equipped: 'white' } } } as const
    expect(raceShopAppearance({ raceShopAppearances: appearances, quests: { ledger, error: null } }, 'yellow')).toBe(confirmed)
  })

  it('uses the equipped paint with a matte finish when no confirmed finish exists', () => {
    const ledger = { ...newQuestLedger(0), paintGarage: { yellow: { owned: ['blue'], equipped: 'blue' } } } as const
    expect(raceShopAppearance({ quests: { ledger, error: null } }, 'yellow')).toEqual({
      car: 'yellow', paint: 'blue', finish: 'matte',
    })
  })

  it('defaults each car to factory matte when no equipment is available', () => {
    for (const [car, appearance] of Object.entries(raceShopAppearances({}))) {
      expect(appearance).toEqual({ car, paint: 'factory', finish: 'matte' })
    }
  })
})
