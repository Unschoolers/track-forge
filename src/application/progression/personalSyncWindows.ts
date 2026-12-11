// Run bounded network windows, but apply and checkpoint in listing order.
// All in-flight calls settle before propagating a failure; no abandoned work
// or unhandled rejection can outlive this sync pass.
export async function* settledWindows<T, U>(items: readonly T[], limit: number, fetchItem: (item: T) => Promise<U>) {
  for (let offset = 0; offset < items.length; offset += limit) {
    const results = await Promise.allSettled(items.slice(offset, offset + limit).map(async item => ({ item, value: await fetchItem(item) })))
    for (const result of results) {
      if (result.status === 'rejected') throw result.reason
      yield result.value
    }
  }
}

