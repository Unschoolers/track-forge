import type { RaceLineJob, RaceLineMessage } from '@/application/calibration/checkRaceLines'

export function startRoundSearch(job: RaceLineJob, signal: AbortSignal, emit: (message: RaceLineMessage) => void) {
  let worker: Worker | undefined
  function close() {
    worker?.terminate()
    worker = undefined
    signal.removeEventListener('abort', close)
  }
  function fail(error: string) {
    close()
    emit({ kind: 'error', error })
  }
  if (signal.aborted) return
  try {
    worker = new Worker(new URL('./cupRaceLineWorker.ts', import.meta.url), { type: 'module' })
    signal.addEventListener('abort', close, { once: true })
    worker.addEventListener('message', ({ data }: MessageEvent<RaceLineMessage>) => {
      if (!worker) return
      if (data.kind === 'done' || data.kind === 'error') close()
      emit(data)
    })
    worker.addEventListener('error', () => fail('Race line worker failed.'), { once: true })
    worker.postMessage(job)
  } catch (error) { fail(error instanceof Error ? error.message : 'Could not start the search.') }
}
