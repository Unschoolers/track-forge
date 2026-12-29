import { describe, expect, it } from 'vitest'
import type { RacePhase } from '@/domain/race/raceState'
import { RacePerformance } from '@/infrastructure/qa/racePerformance'

function createBenchmark() {
  let now = 0
  let countdownVisible = true
  const benchmark = new RacePerformance(() => countdownVisible, () => now)
  const setup = { car: 'blue', difficulty: 'normal', laps: 2, lighting: 'day' } as const

  return {
    benchmark,
    showCountdown(visible: boolean) { countdownVisible = visible },
    frame(time: number, phase: RacePhase, { paused = false, simulationMs = 1, renderMs = 3, draw = true } = {}) {
      now = time
      const active = benchmark.beginUpdate()
      active?.beginSimulation()
      now += simulationMs
      active?.endSimulation()
      now += 2
      active?.endUpdate()
      if (!draw) return
      benchmark.beginRender()
      now += renderMs
      benchmark.afterRender(time, {
        track: { name: 'Starter Circuit' },
        setup,
        state: { phase, paused, vehicles: { length: 4 } },
      })
    },
  }
}

describe('race performance baseline', () => {
  it('pairs all intervening simulation updates with the next submission without changing rendered CPU', () => {
    const { benchmark, frame } = createBenchmark()
    benchmark.markStart()
    frame(100, 'countdown')
    frame(3_684, 'running', { draw: false, simulationMs: 15 })
    frame(3_700, 'running')
    for (let i = 1; i <= 100; i++) {
      const time = 3_700 + i * 50
      if (i % 2) {
        frame(time - 32, 'running', { draw: false, simulationMs: 1 })
        frame(time - 16, 'running', { draw: false, simulationMs: 3 })
      }
      frame(time, 'running', { simulationMs: i % 2 ? 1 : 9 })
    }
    expect(benchmark.report()).toMatchObject({
      status: 'complete', sampleCount: 100,
      frameIntervalMs: { p50: 50, p95: 50, p99: 50 },
      cpuFrameMs: { p50: 6, p95: 14, p99: 14, mean: 10 },
      cpuIntervalMs: { p50: 14, p95: 14, p99: 14, mean: 14 },
      skippedUpdateCount: 100, skippedUpdateMs: 400, skippedSimulationMs: 200,
    })
  })

  it('drops unsubmitted work on interruption and clears totals for the next run', () => {
    const { benchmark, frame } = createBenchmark()
    benchmark.markStart()
    frame(200, 'countdown')
    frame(3_700, 'running')
    frame(3_716, 'running', { draw: false })
    frame(3_732, 'running')
    frame(3_748, 'running', { draw: false })
    frame(3_764, 'running', { paused: true })
    expect(benchmark.report()).toMatchObject({
      status: 'interrupted', sampleCount: 1, cpuIntervalMs: { mean: 9 },
      skippedUpdateCount: 1, skippedUpdateMs: 3, skippedSimulationMs: 1,
    })
    benchmark.markStart()
    frame(4_000, 'countdown')
    frame(7_500, 'running')
    frame(7_516, 'running')
    frame(7_532, 'running', { draw: false })
    benchmark.interrupt()
    expect(benchmark.report()).toMatchObject({
      sampleCount: 1, cpuIntervalMs: { mean: 6 },
      skippedUpdateCount: 0, skippedUpdateMs: 0, skippedSimulationMs: 0,
    })
  })

  it('measures countdown entry and percentiles from rendered running frames', () => {
    const { benchmark, frame, showCountdown } = createBenchmark()
    expect(benchmark.beginUpdate()).toBeUndefined()
    benchmark.markStart()
    showCountdown(false)
    frame(700, 'countdown')
    expect(benchmark.report().startToCountdownMs).toBeNull()
    showCountdown(true)
    frame(900, 'countdown')
    expect(benchmark.report()).toMatchObject({
      status: 'waiting-for-go',
      startToCountdownMs: 906,
      race: { name: 'Starter Circuit', vehicleCount: 4 },
    })
    frame(3_700, 'running', { simulationMs: 20 })
    expect(benchmark.report()).toMatchObject({ status: 'sampling', sampleCount: 0 })

    let time = 3_700
    const intervals = [...Array<number>(94).fill(48), 65, 65, 65, 65, 100, 128]
    for (const interval of intervals) {
      time += interval
      frame(time, 'running', { simulationMs: interval >= 65 ? 4 : 1 })
    }
    expect(benchmark.report()).toMatchObject({
      status: 'complete',
      startToCountdownMs: 906,
      sampleCount: 100,
      sampleDurationMs: 5_000,
      frameIntervalMs: { p50: 48, p95: 65, p99: 100 },
      raceUpdateMs: { p50: 3, p95: 6, p99: 6 },
      simulationMs: { p50: 1, p95: 4, p99: 4 },
      renderSubmissionMs: { p50: 3, p95: 3, p99: 3 },
    })
  })

  it('ranks paired update and submission samples rather than adding their percentiles', () => {
    const { benchmark, frame } = createBenchmark()
    benchmark.markStart()
    frame(200, 'countdown')
    frame(3_700, 'running')
    expect(benchmark.report().cpuFrameMs).toBeNull()
    for (let i = 1; i <= 100; i++) {
      const simulationMs = i % 2 ? 1 : 9
      frame(3_700 + i * 50, 'running', { simulationMs, renderMs: 11 - simulationMs })
    }
    expect(benchmark.report()).toMatchObject({
      status: 'complete',
      cpuFrameMs: { p50: 13, p95: 13, p99: 13, mean: 13 },
      raceUpdateMs: { p95: 11 },
      renderSubmissionMs: { p95: 10 },
    })
  })

  it('caps the sample window and retains the completed result', () => {
    const { benchmark, frame } = createBenchmark()
    benchmark.markStart()
    frame(200, 'countdown')
    for (let time = 3_700; time <= 5_800; time += 1) frame(time, 'running')
    expect(benchmark.report()).toMatchObject({
      status: 'complete',
      sampleCount: 2_048,
      sampleDurationMs: 2_048,
      frameIntervalMs: { p50: 1, p95: 1, p99: 1 },
    })
    expect(benchmark.beginUpdate()).toBeUndefined()
  })

  it('ends a paused capture and starts fresh with the next setup click', () => {
    const { benchmark, frame } = createBenchmark()
    benchmark.markStart()
    frame(200, 'countdown')
    frame(3_700, 'running')
    frame(3_716, 'running')
    frame(3_900, 'running', { paused: true })
    expect(benchmark.report()).toMatchObject({ status: 'interrupted', sampleCount: 1 })
    frame(4_500, 'running')
    expect(benchmark.report()).toMatchObject({ status: 'interrupted', sampleCount: 1 })
    benchmark.markStart()
    expect(benchmark.report()).toMatchObject({
      status: 'waiting-for-countdown',
      race: null,
      startToCountdownMs: null,
      sampleCount: 0,
      sampleDurationMs: 0,
      frameIntervalMs: null,
      cpuFrameMs: null,
    })
  })
})
