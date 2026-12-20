// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { WebAudioAdapter, type ToneSink } from '@/infrastructure/feedback/webAudioAdapter'
import { attachMenuSounds, cancelRewardSound, emitMenuSound } from '@/ui/menuSound'

it('cancels only the detached reveal’s audio and stays silent when the mixer is muted', () => {
  const playMenu = vi.fn<NonNullable<ToneSink['playMenu']>>(() => true)
  const sink: ToneSink = {
    unlock: vi.fn(), destroy: vi.fn(), play: vi.fn(), playMenu, playLanding: vi.fn(), setEngine: vi.fn(),
    setSurface: vi.fn(), setSlip: vi.fn(), silenceContinuous: vi.fn(),
  }
  const audio = new WebAudioAdapter(() => sink, true)
  const host = document.createElement('div')
  const first = document.createElement('div')
  const second = document.createElement('div')
  host.append(first, second)
  const detach = attachMenuSounds(host, audio)
  host.dispatchEvent(new Event('pointerdown'))
  emitMenuSound(first, 'reward-charge')
  emitMenuSound(second, 'reward-charge')
  first.remove()
  cancelRewardSound(first)
  expect(playMenu.mock.calls[0]?.[2]?.aborted).toBe(true)
  expect(playMenu.mock.calls[1]?.[2]?.aborted).toBe(false)
  audio.setEnabled(false)
  emitMenuSound(second, 'reward-flip')
  audio.setEnabled(true)
  detach()
  emitMenuSound(second, 'reward-avatar')
  expect(playMenu).toHaveBeenCalledTimes(2)
  expect(sink.play).not.toHaveBeenCalled()
  audio.destroy()
})
