export interface MigrationPlan {
  readonly next: string
  readonly operations: number
  readonly counts: Readonly<Record<string, number>>
  readonly payload: unknown
  /** Explicitly safe, bounded operator-facing diagnostics; never the private payload. */
  readonly diagnostics?: Readonly<Record<string, unknown>>
}
export interface DatabaseMigration {
  plan(after: string | undefined, phase: (name: string) => void): Promise<MigrationPlan | undefined>
  apply(plan: MigrationPlan, phase: (name: string) => void): Promise<{ applied: number; counts: Readonly<Record<string, number>> }>
}
