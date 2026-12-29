import Phaser from 'phaser'
import type { RaceSessionPort } from '@/application/race/raceSession'
import { raceLoadProgress } from '@/presentation/raceLoadProgress'
import { yieldToBrowser } from './racePreparationTasks'

export type RaceLoadWork = Generator<number, void, void>
const LOAD_SLICE_MS = 8

/** Startup and Start are foreground work. The optional flyover has a
 * smaller budget and runs at background priority. */
export async function runRaceLoad(work: RaceLoadWork, report: (fraction: number) => void, signal?: AbortSignal): Promise<void> {
  report(0)
  let progress = 0
  while (!signal?.aborted) {
    const deadline = performance.now() + LOAD_SLICE_MS
    do {
      const step = work.next()
      if (step.done) {
        report(1)
        return
      }
      progress = step.value
    } while (performance.now() < deadline)
    if (progress > 0 && progress < 1) report(progress)
    await yieldToBrowser()
  }
}

/** Participate in Phaser preload alongside the scene's image files. Only
 * Phaser may start create/update, including on a same-scene restart. */
export function queueRaceLoad(scene: Phaser.Scene, session: RaceSessionPort, work: RaceLoadWork, discard: () => void): void {
  const loader = scene.load
  const file = new Phaser.Loader.File(loader, { type: 'race-art', key: 'circuit', cache: false })
  const controller = new AbortController()
  const progress = raceLoadProgress(session)
  const detach = () => {
    scene.events.off('create', detach)
    scene.events.off('shutdown', cancel)
    scene.events.off('destroy', cancel)
    progress.report(undefined)
  }
  const cancel = () => {
    controller.abort()
    detach()
    work.return()
    discard()
  }
  const complete = (success: boolean) => {
    if (controller.signal.aborted) return
    // The last atlas page can finish before the other scene files. Retain
    // preview ownership until create takes it, including during image retries.
    if (success) scene.events.once('create', detach)
    else {
      detach()
      discard()
    }
    loader.nextFile(file, success)
  }
  scene.events.once('shutdown', cancel)
  scene.events.once('destroy', cancel)
  file.load = () => {
    void runRaceLoad(work, fraction => progress.report(fraction), controller.signal).then(
      () => complete(true),
      error => {
        if (controller.signal.aborted) return
        console.error('Race preparation failed. Retrying during scene creation.', error)
        complete(false)
      },
    )
  }
  loader.addFile(file)
}
