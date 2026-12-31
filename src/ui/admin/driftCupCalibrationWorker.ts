import { previewDriftCalibration } from '@/domain/race/driftLinePreview'
import { readDriftCupStudioFile } from '@/domain/race/driftCupCalibrationReport'

globalThis.addEventListener('message', (event: MessageEvent<unknown>) => {
  try {
    if (typeof event.data !== 'string') throw new Error('Invalid calibration file.')
    const result = readDriftCupStudioFile(event.data, (names, index, step) => {
      globalThis.postMessage({ names, index, step })
    })
    globalThis.postMessage({ result: { ...result, previews: previewDriftCalibration(result.calibration) } })
  } catch (error) {
    globalThis.postMessage({ error: error instanceof Error ? error.message : 'Drift calibration verification failed.' })
  }
})
