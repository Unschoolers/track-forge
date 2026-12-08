export interface AccountSyncScope {
  readonly owner: string
  readonly epoch: number | undefined
}

/** Share an in-flight operation only within the same authenticated account epoch. */
export class AccountSyncFlight<T> {
  private active: (AccountSyncScope & { readonly promise: Promise<T> }) | undefined

  constructor(private readonly busyMessage: string) {}

  run(scope: AccountSyncScope, operation: () => Promise<T>): Promise<T> {
    const active = this.active
    if (active) {
      if (active.owner === scope.owner && active.epoch === scope.epoch) return active.promise
      return Promise.reject(new Error(this.busyMessage))
    }
    const promise = Promise.resolve().then(operation)
    this.active = { ...scope, promise }
    const clear = () => { if (this.active?.promise === promise) this.active = undefined }
    void promise.then(clear, clear)
    return promise
  }
}
