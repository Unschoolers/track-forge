// @vitest-environment jsdom

import { expect, it } from 'vitest'
import { createRaceHudFps } from '@/ui/screens/raceHudFps'
import { raceRenderFrames } from '@/presentation/raceRenderFrames'

it('counts actual render submissions and stops sampling on pause and teardown', () => {
  const element = document.createElement('span')
  const indicator = createRaceHudFps(element, () => true)
  indicator.update('running', false)
  expect(element.hidden).toBe(false)
  for (let i = 0; i <= 30; i++) raceRenderFrames.publish(i * 1000 / 30)
  expect(element.textContent).toBe('30 FPS')
  indicator.update('running', true)
  expect(element.hidden).toBe(true)
  for (let i = 0; i <= 60; i++) raceRenderFrames.publish(2000 + i * 1000 / 60)
  expect(element.textContent).toBe('30 FPS')
  indicator.update('running', false)
  for (let i = 0; i <= 60; i++) raceRenderFrames.publish(4000 + i * 1000 / 60)
  expect(element.textContent).toBe('60 FPS')
  indicator.destroy()
  for (let i = 0; i <= 120; i++) raceRenderFrames.publish(6000 + i * 1000 / 120)
  expect(element.textContent).toBe('60 FPS')
})
