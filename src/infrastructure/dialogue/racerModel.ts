import type { RacerModel, ReplyWriter } from '@/application/racerReply'
import { cachedModel, downloadModel } from './modelCache'

function writer(model: Blob): ReplyWriter {
  return async (context, signal) => {
    const { generateReply } = await import('./racerInference')
    signal.throwIfAborted()
    return navigator.locks.request('wheeligans-dialogue-inference', { signal }, () => generateReply(model, context, signal))
  }
}

/** Loading Home and reading a greeting never start a binary download. */
export const racerModel: RacerModel = {
  async cached(signal) {
    const model = await cachedModel(signal)
    return model && writer(model)
  },
  async install(progress, signal) {
    return writer(await downloadModel(progress, signal))
  },
}
