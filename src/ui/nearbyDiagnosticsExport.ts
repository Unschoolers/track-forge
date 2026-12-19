import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { saveJsonFile } from '@/infrastructure/export/trackExport'
import type { UiRuntime } from './uiHostPorts'

export async function downloadNearbyDiagnostics(runtime: Pick<UiRuntime, 'raceSession' | 'frameDiagnostics'>,
  nearby: NearbyRace, includeRacePerformance = false): Promise<boolean> {
  const capturedAt = new Date().toISOString()
  // Capture the local frame report and JS network counters before any async work.
  const performance = includeRacePerformance && nearby.snapshot().phase === 'racing' &&
    runtime.raceSession.snapshot().setup?.mode === 'nearby'
    ? runtime.frameDiagnostics?.() ?? null : null
  const network = await nearby.diagnostics()
  let storage: Record<string, unknown>
  try {
    const estimate = await navigator.storage?.estimate?.()
    storage = estimate ? { status: 'available', usageBytes: estimate.usage ?? null, quotaBytes: estimate.quota ?? null }
      : { status: 'unavailable' }
  } catch (error) {
    console.error('Could not estimate browser storage.', error)
    storage = { status: 'failed' }
  }
  const report = { capturedAt, ...network, performance: network.performance ?? performance, storage }
  const timestamp = capturedAt.replace(/[:.]/g, '-')
  return saveJsonFile({ filename: `trackforge-nearby-${timestamp}.json`, content: JSON.stringify(report, null, 2) })
}
