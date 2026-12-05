// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createWeatherToggle, updateWeatherToggle } from '@/ui/components/weatherToggle'

describe('weather selector', () => {
  it('uses an accessible icon-only native button and cycles through registered weather', () => {
    const select = vi.fn()
    const control = createWeatherToggle('clear', select)
    expect(control.getAttribute('aria-label')).toContain('Weather: Clear')
    expect(control.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    control.click()
    expect(select).toHaveBeenLastCalledWith('thunderstorm')
    const glass = document.createElement('lg-panel')
    control.prepend(glass)
    updateWeatherToggle(control, 'thunderstorm')
    expect(control.firstElementChild).toBe(glass)
    expect(control.querySelectorAll('svg')).toHaveLength(1)
    expect(control.getAttribute('aria-pressed')).toBe('true')
    expect(control.getAttribute('aria-label')).toContain('Thunderstorm')
    control.click()
    expect(select).toHaveBeenLastCalledWith('snowstorm')
    updateWeatherToggle(control, 'snowstorm')
    expect(control.firstElementChild).toBe(glass)
    expect(control.getAttribute('aria-label')).toContain('Snowstorm')
    control.click()
    expect(select).toHaveBeenLastCalledWith('clear')
  })
})
