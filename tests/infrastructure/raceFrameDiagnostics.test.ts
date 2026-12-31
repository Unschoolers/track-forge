import { describe, expect, it } from 'vitest'
import { RaceFrameDiagnostics } from '@/infrastructure/qa/raceFrameDiagnostics'

describe('race frame diagnostics', () => {
  it('aligns skipped CPU with submitted frames across sampling, pause and race changes', () => {
    let now = 100
    let run = 1
    const recorder = new RaceFrameDiagnostics(() => now)
    const update = (simulationMs: number) => {
      recorder.beginUpdate(run)
      now += 1
      recorder.beginSimulation()
      now += simulationMs
      recorder.endSimulation()
      recorder.endUpdate()
    }
    const draw = (time: number, tick: number, running = true) => {
      update(2)
      recorder.beginRender()
      now += 4
      recorder.afterRender(time, tick, running)
    }
    update(20)
    draw(100, 1)
    update(2)
    update(3)
    draw(150, 4)
    update(7)
    draw(183, 6)
    update(20)
    draw(216, 6, false)
    draw(500, 7)
    draw(516, 8)
    const archived = recorder.report(1, 2)
    expect(archived).toMatchObject({
      sampleStride: 2, frameCount: 3,
      frames: [[4, 50, 3, 2, 4], [8, 16, 3, 2, 4]],
      skippedUpdateColumns: ['count', 'updateMs', 'simulationMs'],
      skippedUpdates: [[2, 7, 5], null],
      frameSummary: { skippedUpdateCount: 3, skippedUpdateMs: 15, skippedSimulationMs: 12 },
    })
    expect(recorder.report(1)?.skippedUpdates).toEqual([[2, 7, 5], [1, 8, 7], null])
    update(20)
    recorder.endRace()
    run = 2
    draw(600, 1)
    draw(616, 2)
    expect(recorder.report(2)?.skippedUpdates).toEqual([null])
    expect(archived?.skippedUpdates).toEqual([[2, 7, 5], null])
  })

  it('aligns camera and layer workload with the frame sample and bounds long tasks to the run', () => {
    let now = 100
    const recorder = new RaceFrameDiagnostics(() => now)
    recorder.setRenderer('webgl', 844, 390, { cssWidth: 844, cssHeight: 390, devicePixelRatio: 2 })
    const frame = (time: number) => {
      recorder.beginUpdate(7)
      recorder.beginSimulation()
      now += 1
      recorder.endSimulation()
      recorder.beginGround()
      now += 2
      recorder.endGround()
      now += 3
      recorder.endVehicles()
      now += 4
      recorder.endUpdate()
      recorder.recordPresentation(Array.from({ length: 23 }, (_, i) => i))
      recorder.beginRender()
      now += 5
      recorder.afterRender(time, 3, true)
    }
    frame(100)
    recorder.recordLongTask(90, 55)
    recorder.recordLongTask(110, 65)
    frame(116)
    const report = recorder.report(7)
    expect(report?.presentationFrames).toEqual([[116, 115, 2, 3, 4, ...Array.from({ length: 23 }, (_, i) => i)]])
    expect(report?.presentationColumns).toHaveLength(28)
    expect(report?.longTasks).toEqual([[110, 65]])
    expect(report?.renderer).toEqual({ type: 'webgl', width: 844, height: 390, cssWidth: 844, cssHeight: 390, devicePixelRatio: 2 })
    recorder.endRace()
    recorder.recordLongTask(150, 80)
    expect(recorder.report(7)?.longTasks).toEqual([[110, 65]])
    recorder.beginUpdate(8)
    expect(recorder.report(8)).toMatchObject({ presentationFrames: [], longTasks: [] })
  })

  it('records timings with simulation ticks, excludes paused gaps and resets for a new race', () => {
    let now = 0
    const recorder = new RaceFrameDiagnostics(() => now)
    const frame = (time: number, tick: number, running = true) => {
      recorder.beginUpdate(1)
      now += 1
      recorder.beginSimulation()
      now += 2
      recorder.endSimulation()
      now += 1
      recorder.endUpdate()
      recorder.beginRender()
      now += 3
      recorder.afterRender(time, tick, running)
    }
    frame(100, 1)
    frame(116, 2)
    recorder.recordBitmapWork({ operation: 'upload', layer: 1, tile: '2:3', priority: 0, durationMs: 12 })
    frame(130, 2, false)
    recorder.recordBitmapWork({ operation: 'prepare', layer: 1, tile: '2:4', priority: 0, durationMs: 5 })
    frame(5000, 3)
    frame(5034, 5)
    expect(recorder.report(1)).toMatchObject({
      frameCount: 2,
      frames: [[2, 16, 4, 2, 3], [5, 34, 4, 2, 3]],
      bitmapWork: [{ operation: 'upload', layer: 1, tile: '2:3', priority: 0, durationMs: 12, afterFrame: 1 }],
    })
    expect(recorder.report(2)).toBeNull()
    const exported = recorder.report(1)
    recorder.beginUpdate(2)
    expect(exported).toMatchObject({ frameCount: 2, frames: [[2, 16, 4, 2, 3], [5, 34, 4, 2, 3]],
      bitmapWork: [{ operation: 'upload' }] })
    expect(recorder.report(2)).toMatchObject({ frameCount: 0, frames: [], bitmapWork: [] })
  })
})


it('bounds archived samples without changing the full live report', () => {
  let now = 100
  const recorder = new RaceFrameDiagnostics(() => now)
  for (let i = 0; i <= 10; i++) {
    recorder.beginUpdate(1)
    recorder.beginSimulation()
    recorder.endSimulation()
    recorder.endUpdate()
    recorder.beginRender()
    recorder.afterRender(now, i, true)
    now += 16
  }
  const archived = recorder.report(1, 3)
  expect(archived).toMatchObject({ frameCount: 10, sampleStride: 4 })
  expect(archived?.frames.map(row => row?.[0])).toEqual([1, 5, 9])
  expect(archived?.presentationFrames).toHaveLength(3)
  expect(recorder.report(1)?.frames).toHaveLength(10)
  recorder.beginUpdate(2)
  expect(archived?.frames).toHaveLength(3)
})

it('retains rare stalls and their CPU context even when the export is sampled', () => {
  let now = 100
  const recorder = new RaceFrameDiagnostics(() => now)
  const frame = (time: number, tick: number) => {
    recorder.beginUpdate(1)
    recorder.beginSimulation()
    now += 1
    recorder.endSimulation()
    recorder.beginGround()
    now += 2
    recorder.endGround()
    now += 3
    recorder.endVehicles()
    now += 4
    recorder.endLighting()
    now += 5
    recorder.endSceneryMotion()
    now += 6
    recorder.endUpdate()
    recorder.recordPresentation(Array.from({ length: 23 }, () => 0))
    recorder.beginRender()
    now += 1
    recorder.afterRender(time, tick, true)
  }
  frame(100, 0)
  frame(108, 1)
  recorder.recordBitmapWork({ operation: 'upload', layer: 1, tile: '2:3', priority: 0, durationMs: 30 })
  recorder.recordLongTask(now - 1, 60)
  now += 40
  frame(160, 2)
  frame(168, 3)
  const report = recorder.report(1, 1)
  expect(report?.frames).toHaveLength(1)
  expect(report?.stutter).toMatchObject({ recordedFrames: 3, slowFrames: 1, max: 52, p99: 52, aboveBudget: 1,
    worstIntervals: [{ frame: 2, values: [2, 52, 21, 1, 1], previous: [1, 8, 21, 1, 1],
      motion: [4, 5, 6], precedingBitmapWorkMs: 30, overlappingLongTasks: [[143, 60]] }] })
  recorder.beginUpdate(2)
  expect(recorder.report(2)?.stutter).toMatchObject({ recordedFrames: 0, worstIntervals: [] })
  expect(report?.stutter.worstIntervals[0]?.values).toEqual([2, 52, 21, 1, 1])
})
