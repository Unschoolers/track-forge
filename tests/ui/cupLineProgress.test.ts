// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createCupLineProgress } from '@/ui/admin/cupLineProgress'
import { createCupRaceLineCheck } from '@/ui/admin/cupRaceLineCheck'

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

function values(root: HTMLElement) {
  return [...root.querySelectorAll('progress')].map(bar => bar.value)
}

it('shows real per-round and overall percentages and reserves the final replay step', () => {
  const { root, update } = createCupLineProgress('Overall', ['One', 'Two'])
  expect(values(root)).toEqual([0, 0, 0])
  update({ index: 0, completed: 1, total: 2, detail: 'Checking automatic…' })
  expect(values(root)).toEqual([25, 50, 0])
  update({ index: 0, completed: 2, total: 2, detail: 'Both modes checked' })
  update({ index: 1, completed: 96, total: 97, detail: 'Replaying' })
  expect(values(root)).toEqual([99, 100, 98])
  expect(root.textContent).toContain('1 of 2 rounds checked')
  expect(root.textContent).toContain('99%')
  update({ index: 1, completed: 97, total: 97, detail: 'No finish' })
  expect(values(root)).toEqual([100, 100, 100])
  expect(root.textContent).toContain('No finish')
})

function search() {
  const worker = new EventTarget()
  const terminate = vi.fn()
  vi.stubGlobal('Worker', class {
    addEventListener = worker.addEventListener.bind(worker)
    terminate = terminate
    postMessage = vi.fn()
  })
  const root = createCupRaceLineCheck({
    car: 'blue', tracks: ['one', 'two'],
    roundSettings: [{ laps: 1, lighting: 'day', weather: 'clear' }, { laps: 1, lighting: 'night', weather: 'clear' }],
  }, ['One', 'Two'], () => true)
  document.body.append(root)
  const send = (data: unknown) => worker.dispatchEvent(new MessageEvent('message', { data }))
  return { root, worker: { terminate }, send }
}

it('keeps a completed search separate from a verified result or publication', () => {
  const { root, worker, send } = search()
  send({ update: { index: 0, completed: 1, total: 2, timeMicros: 12_000_000 } })
  expect(root.textContent).toContain('Replaying')
  send({ update: { index: 0, completed: 2, total: 2, timeMicros: 12_000_000 } })
  send({ update: { index: 1, completed: 2, total: 2, timeMicros: null } })
  send({ done: true })
  expect(root.textContent).toContain('1/2 stock finishes replayed locally')
  expect(root.textContent).toContain('No finish found')
  expect(root.textContent).toContain('Server certification is still required')
  expect(worker.terminate).toHaveBeenCalledOnce()
  expect(values(root)).toEqual([100, 100, 100])
})

it('stops worker updates on cancel or a discarded review', () => {
  const { root, worker, send } = search()
  root.querySelector('button')?.click()
  send({ update: { index: 0, completed: 2, total: 2, timeMicros: 1 } })
  expect(values(root)).toEqual([0, 0, 0])
  expect(worker.terminate).toHaveBeenCalledOnce()
  const second = search()
  second.root.remove()
  second.send({ done: true })
  expect(second.worker.terminate).toHaveBeenCalledOnce()
})
