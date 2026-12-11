/** Tracks the visible destination and invalidates results from earlier visits. */
export class AdminNavigationCoordinator<T extends string> {
  private active: T
  private sequence = 0

  constructor(initial: T) { this.active = initial }

  get current(): T { return this.active }

  select(tab: T): boolean {
    if (tab === this.active) return false
    this.active = tab
    this.sequence++
    return true
  }

  begin(): number { return ++this.sequence }

  isCurrent(tab: T, ticket: number): boolean {
    return this.active === tab && this.sequence === ticket
  }

  invalidate(): void { this.sequence++ }
}
