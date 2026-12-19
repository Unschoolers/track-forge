/** A short-lived barrier for critical local saves. Never hold for network delivery:
 * once a result is durable, an APK update may proceed even while offline. */
let pending = 0
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of [...listeners]) listener()
}

export function holdUpdateUntilSaved(): () => void {
  pending++
  if (pending === 1) notify()
  let released = false
  return () => {
    if (released) return
    released = true
    pending--
    if (pending === 0) notify()
  }
}

export function hasPendingUpdateWrites(): boolean { return pending > 0 }

export function subscribeUpdateWrites(changed: () => void): () => void {
  listeners.add(changed)
  return () => { listeners.delete(changed) }
}
