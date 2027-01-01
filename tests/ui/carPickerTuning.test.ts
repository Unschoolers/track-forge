// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createDriftBuild, DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { createPlayerStatAllocation, DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { createCarPicker, updateCarPicker } from '@/ui/components/carPicker'
import { requireFixture } from '../fixtures/requireFixture'

const blue = createPlayerStatAllocation({ speed: 10, acceleration: 3, handling: 4, braking: 4, offroad: 4 })
const red = createPlayerStatAllocation({ speed: 1, acceleration: 10, handling: 4, braking: 6, offroad: 4 })
const tuning = { ...DEFAULT_PLAYER_BUILDS, blue, red }

describe('compact car tuning', () => {
  it('shows precisely each car’s actual saved allocation in the Garage attribute order', () => {
    const picker = createCarPicker('blue', vi.fn(), { showSummary: false, tuning })
    const blueChoice = requireFixture(picker.querySelector<HTMLButtonElement>('[data-car="blue"]'))
    const redChoice = requireFixture(picker.querySelector<HTMLButtonElement>('[data-car="red"]'))
    const meter = blueChoice.querySelector('.car-choice-tuning')
    expect(meter?.getAttribute('aria-hidden')).toBe('true')
    expect([...blueChoice.querySelectorAll<HTMLElement>('.car-tuning-letter')].map(item => item.textContent)).toEqual(['T', 'A', 'H', 'B', 'O'])
    expect([...blueChoice.querySelectorAll<HTMLElement>('.car-tuning-stat')].map(item => item.dataset.points)).toEqual(['10', '3', '4', '4', '4'])
    expect([...redChoice.querySelectorAll<HTMLElement>('.car-tuning-stat')].map(item => item.dataset.points)).toEqual(['1', '10', '4', '6', '4'])
    expect(blueChoice.querySelector<HTMLElement>('[data-attribute="acceleration"] .car-tuning-fill')?.style.getPropertyValue('--tuning-fill')).toBe('30%')
    expect(redChoice.querySelector<HTMLElement>('[data-attribute="speed"] .car-tuning-fill')?.style.getPropertyValue('--tuning-fill')).toBe('10%')
    expect(blueChoice.getAttribute('aria-description')).toContain('Top speed: 10 of 10 points')
    expect(redChoice.getAttribute('aria-description')).toContain('Acceleration: 10 of 10 points')
    expect(picker.querySelector('.car-summary')).toBeNull()
  })

  it('updates allocations and removes stale mastery and ghost descriptions on retained choices', () => {
    const picker = createCarPicker('blue', vi.fn(), {
      showSummary: false, tuning, masteredCars: ['blue'], ghostSetups: [{ car: 'blue', laps: 2 }],
    })
    const choice = requireFixture(picker.querySelector<HTMLButtonElement>('[data-car="blue"]'))
    const previousMeter = choice.querySelector('.car-choice-tuning')
    expect(choice.getAttribute('aria-description')).toContain('Ghost available for 2 laps')
    expect(choice.getAttribute('aria-description')).toContain('Won a race with this car on this course')
    updateCarPicker(picker, 'red', { showSummary: false, tuning })
    expect(choice.querySelector('.car-choice-tuning')).toBe(previousMeter)
    expect(choice.getAttribute('aria-description')).not.toMatch(/Ghost available|Won a race/)
    expect(choice.getAttribute('aria-description')).toContain('Top speed: 10 of 10 points')
    updateCarPicker(picker, 'blue', { showSummary: false, tuning: DEFAULT_PLAYER_BUILDS })
    expect(choice.querySelector<HTMLElement>('[data-attribute="speed"]')?.dataset.points).toBe('5')
    expect(choice.title).toContain('Top speed: 5 of 10 points')
    expect(choice.querySelector('.car-choice-tuning')).not.toBe(previousMeter)
    expect(picker.querySelector('[data-car="blue"]')).toBe(choice)
  })

  it('renders the independent Drift build with the same retained choice and meter', () => {
    const drift = { ...DEFAULT_DRIFT_BUILDS, blue: createDriftBuild({ steering: 7, rearGrip: 3, power: 6, braking: 4 }) }
    const picker = createCarPicker('blue', vi.fn(), { showSummary: false, tuning: drift })
    const choice = requireFixture(picker.querySelector<HTMLButtonElement>('[data-car="blue"]'))
    const meter = choice.querySelector('.car-choice-tuning')
    expect([...choice.querySelectorAll<HTMLElement>('.car-tuning-stat')].map(stat => stat.dataset.points)).toEqual(['7', '3', '6', '4'])
    expect(choice.getAttribute('aria-description')).toContain('Steering lock: 7 of 10 points')
    updateCarPicker(picker, 'red', { showSummary: false, tuning: drift })
    expect(choice.querySelector('.car-choice-tuning')).toBe(meter)
    updateCarPicker(picker, 'blue', { showSummary: false, tuning: DEFAULT_PLAYER_BUILDS })
    expect(choice.querySelectorAll('.car-tuning-stat')).toHaveLength(5)
    expect(choice.querySelector('[data-attribute="steering"]')).toBeNull()
    expect(picker.querySelector('[data-car="blue"]')).toBe(choice)
  })

  it('keeps the existing summary and paint label for callers without tuning allocations', () => {
    const picker = createCarPicker('blue', vi.fn(), {
      appearances: { blue: { car: 'blue', paint: 'silver', finish: 'matte' } },
    })
    expect(picker.querySelector('.car-choice-tuning')).toBeNull()
    const choice = requireFixture(picker.querySelector<HTMLButtonElement>('[data-car="blue"]'))
    expect(choice.querySelector('.car-choice-paint')?.textContent).toBe('Silver paint')
    expect(choice.getAttribute('aria-description')).toBeNull()
    expect(picker.querySelector('.car-summary')).not.toBeNull()
    updateCarPicker(picker, 'blue', { showSummary: false, tuning })
    expect(choice.querySelector('.car-choice-tuning')).not.toBeNull()
    updateCarPicker(picker, 'blue', {})
    expect(choice.querySelector('.car-choice-tuning')).toBeNull()
    expect(choice.getAttribute('aria-description')).toBeNull()
    expect(picker.querySelector('.car-summary')).not.toBeNull()
  })
})
