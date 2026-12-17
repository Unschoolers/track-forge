export type MigrationOutcome = 'ready' | 'blocked' | 'skipped' | 'no-change' | 'observed'

/** Required, deterministic, operator-safe output. Never include private
 * documents, account IDs, raw errors, ETags, tokens or timing measurements. */
export interface MigrationBatchReport {
  readonly counts: Readonly<Record<string, number>>
  readonly diagnostics: Readonly<Record<string, unknown>>
}
export interface MigrationPlan extends MigrationBatchReport {
  readonly next: string
  readonly operations: number
  readonly outcome: MigrationOutcome
  readonly payload: unknown
}
export interface MigrationApplyResult extends MigrationBatchReport {
  readonly applied: number
}
export interface DatabaseMigration {
  plan(after: string | undefined, phase: (name: string) => void): Promise<MigrationPlan | undefined>
  apply(plan: MigrationPlan, phase: (name: string) => void): Promise<MigrationApplyResult>
}
