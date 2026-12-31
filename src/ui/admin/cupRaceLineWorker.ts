import { checkRaceLine, type RaceLineJob } from '@/application/calibration/checkRaceLines'

globalThis.addEventListener('message', (event: MessageEvent<RaceLineJob>) => {
  void checkRaceLine(event.data, data => globalThis.postMessage(data)).catch((error: unknown) => {
    globalThis.postMessage({ kind: 'error', error: error instanceof Error ? error.message : 'Race line search failed.' })
  })
}, { once: true })
