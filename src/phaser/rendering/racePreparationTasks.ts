const MAX_IDLE_WAIT_MS = 34

interface TaskScheduler {
  yield?(): Promise<void>
  postTask?(task: () => void, options: { priority: 'background'; signal: AbortSignal }): Promise<void>
}

function browserScheduler(): TaskScheduler | undefined {
  return (window as Window & { scheduler?: TaskScheduler }).scheduler
}

export function yieldToBrowser(): Promise<void> {
  if (document.hidden) return new Promise(resolve => window.requestAnimationFrame(() => resolve()))
  // A task boundary lets input and paint run without waiting an entire
  // display interval for each slice of a foreground load.
  const scheduler = browserScheduler()
  if (scheduler?.yield) return scheduler.yield()
  return new Promise(resolve => window.setTimeout(resolve, 0))
}

/** Let input and animation take priority over the optional preview. Older
 * WebViews can still defer work until the flyover has had time to paint. */
export function schedulePreviewSlice(task: () => void): () => void {
  const scheduler = browserScheduler()
  if (scheduler?.postTask) {
    const controller = new AbortController()
    const { signal } = controller
    void scheduler.postTask(task, { priority: 'background', signal }).catch(error => {
      if (!signal.aborted) console.error('Could not schedule race preview.', error)
    })
    return () => controller.abort()
  }
  if (typeof window.requestIdleCallback === 'function') {
    const idle = window.requestIdleCallback(task, { timeout: MAX_IDLE_WAIT_MS })
    return () => window.cancelIdleCallback(idle)
  }
  let timer: number | undefined
  const frame = window.requestAnimationFrame(() => {
    timer = window.setTimeout(task, 0)
  })
  return () => {
    window.cancelAnimationFrame(frame)
    if (timer !== undefined) window.clearTimeout(timer)
  }
}
