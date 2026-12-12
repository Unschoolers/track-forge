/** Keeps local admin work alive while navigation detaches its panel from the DOM. */
export class AdminPanelCache<K extends string, T extends HTMLElement> {
  private readonly panels = new Map<K, T>()

  get(key: K, create: () => T): T {
    let panel = this.panels.get(key)
    if (!panel) {
      panel = create()
      this.panels.set(key, panel)
    }
    return panel
  }

  delete(key: K): void { this.panels.delete(key) }
  clear(): void { this.panels.clear() }
}

/** Explicit refreshes may reload Feature Lab data; lifecycle refreshes preserve simulations. */
export function shouldLoadFeatureLab(hasLoadedData: boolean, explicitRefresh: boolean): boolean {
  return !hasLoadedData || explicitRefresh
}

/** Keeps decision outcomes visible while the queue is refreshed after an action. */
export class AdminDecisionFeedback {
  private message = ''

  set(message: string): void { this.message = message }
  clear(): void { this.message = '' }
  get current(): string { return this.message }

  queueRefreshFailure(error: string): string {
    return this.message ? `${this.message} Queue refresh failed: ${error}` : error
  }
}
