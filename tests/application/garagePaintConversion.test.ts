import { expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import { GarageFlow } from '@/application/race/garageFlow'

function conversionFlow(overlay: 'garage' | 'none', available: boolean) {
  const convertPaint = vi.fn(async () => undefined)
  const runCloudMutation = vi.fn((operation: (cloud: { convertPaint: typeof convertPaint }) => Promise<void>) => operation({ convertPaint }))
  const state = { overlay: { type: overlay } } as AppSnapshot
  const flow = new GarageFlow({
    snapshot: () => state,
    cloud: { economyAvailable: () => available, runCloudMutation },
  } as unknown as ConstructorParameters<typeof GarageFlow>[0])
  return { flow, convertPaint, runCloudMutation }
}

it('forwards the confirmed quantity in one garage cloud mutation', async () => {
  const { flow, convertPaint, runCloudMutation } = conversionFlow('garage', true)
  flow.dispatch({ type: 'convert-car-paint', car: 'blue', color: 'cyan', batches: 6 })
  await expect(runCloudMutation.mock.results[0]?.value).resolves.toBeUndefined()
  expect(runCloudMutation).toHaveBeenCalledOnce()
  expect(convertPaint).toHaveBeenCalledExactlyOnceWith('blue', 'cyan', 6)
})

it.each([['none', true], ['garage', false]] as const)('does not convert outside an available garage', (overlay, available) => {
  const { flow, runCloudMutation } = conversionFlow(overlay, available)
  flow.dispatch({ type: 'convert-car-paint', car: 'blue', color: 'cyan', batches: 6 })
  expect(runCloudMutation).not.toHaveBeenCalled()
})
