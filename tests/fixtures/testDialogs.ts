/** jsdom shares prototypes between suites when isolation is disabled. */
export function installTestDialogs() {
  const prototype = HTMLDialogElement.prototype
  const originals = Object.getOwnPropertyDescriptors(prototype)
  Object.defineProperties(prototype, {
    showModal: { configurable: true, writable: true, value(this: HTMLDialogElement) { this.open = true } },
    close: { configurable: true, writable: true, value(this: HTMLDialogElement) { this.open = false } },
  })
  return () => {
    for (const method of ['showModal', 'close'] as const) {
      const descriptor = originals[method]
      if (descriptor) Object.defineProperty(prototype, method, descriptor)
      else Reflect.deleteProperty(prototype, method)
    }
  }
}
