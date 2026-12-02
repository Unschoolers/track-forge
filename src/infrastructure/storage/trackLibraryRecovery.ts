export const TRACK_LIBRARY_RECOVERY_SESSION_KEY = 'trackforge-recover-undecodable-tracks'

export type UndecodableTrack = { key: IDBValidKey; value: unknown }

/** An opened database contains rows that the current track codec cannot read. */
export class TrackRecoveryRequiredError extends Error {
  override readonly name = 'TrackRecoveryRequiredError'
  constructor(readonly rows: readonly UndecodableTrack[]) {
    super(`Could not decode ${rows.length} saved track record(s).`)
  }

  /** JSON-friendly evidence. The source rows remain untouched in IndexedDB. */
  backupRepresentation(): string {
    const visited = new WeakSet<object>()
    return JSON.stringify({ format: 'trackforge-undecodable-track-backup-v1', rows: this.rows }, (_key, value: unknown) => {
      if (typeof value === 'bigint') return `${value}n`
      if (value instanceof ArrayBuffer) return { type: 'ArrayBuffer', byteLength: value.byteLength }
      if (ArrayBuffer.isView(value)) return { type: value.constructor.name, byteLength: value.byteLength }
      if (value && typeof value === 'object') {
        if (visited.has(value)) return '[Circular]'
        visited.add(value)
      }
      return value
    }, 2)
  }
}
