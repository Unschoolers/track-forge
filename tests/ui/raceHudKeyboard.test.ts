// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { bindRaceButtonKeyboard } from '@/ui/screens/raceHudControls'

describe('shared race button keyboard binding', () => {
  it('owns presses but lets releases propagate, including a disabled control', () => {
    const target = document.createElement('button')
    const parent = document.createElement('div')
    parent.append(target)
    const setKey = vi.fn()
    const update = vi.fn()
    const down = vi.fn()
    const up = vi.fn()
    parent.addEventListener('keydown', down)
    parent.addEventListener('keyup', up)
    const dispose = bindRaceButtonKeyboard(target, setKey, update)

    const press = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    target.dispatchEvent(press)
    expect(press.defaultPrevented).toBe(true)
    expect(down).not.toHaveBeenCalled()
    expect(setKey).toHaveBeenCalledExactlyOnceWith(' ', true)

    target.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', repeat: true, bubbles: true }))
    target.disabled = true
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(setKey).toHaveBeenCalledTimes(1)
    target.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }))
    expect(setKey).toHaveBeenLastCalledWith(' ', false)
    expect(up).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledTimes(2)
    dispose()
  })

  it('clears both activation keys on blur and removes listeners on disposal', () => {
    const target = document.createElement('button')
    const setKey = vi.fn()
    const update = vi.fn()
    const dispose = bindRaceButtonKeyboard(target, setKey, update)
    target.dispatchEvent(new FocusEvent('blur'))
    expect(setKey.mock.calls).toEqual([[' ', false], ['Enter', false]])
    dispose()
    expect(setKey.mock.calls).toEqual([[' ', false], ['Enter', false], [' ', false], ['Enter', false]])
    setKey.mockClear()
    update.mockClear()
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    target.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }))
    target.dispatchEvent(new FocusEvent('blur'))
    expect(setKey).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })
})
