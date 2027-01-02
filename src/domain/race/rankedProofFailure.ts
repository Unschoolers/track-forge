const HTTP_BAD_REQUEST = 400
const HTTP_CONFLICT = 409
const HTTP_TOO_MANY_REQUESTS = 429

export const rankedProofFailures = {
  'verification-in-progress': { statuses: [HTTP_CONFLICT], retryable: true, message: 'Race verification is already in progress.' },
  'verification-busy': { statuses: [HTTP_TOO_MANY_REQUESTS], retryable: true, message: 'Race verification is busy. Retry later.' },
  'verification-contention': { statuses: [HTTP_CONFLICT], retryable: true, message: 'Race verification changed. Retry the same proof.' },
  'session-expired': { statuses: [HTTP_CONFLICT], retryable: false, message: 'The race verification session has expired.' },
  'proof-rejected': { statuses: [HTTP_BAD_REQUEST, HTTP_CONFLICT], retryable: false, message: 'The race proof was rejected.' },
  'proof-mismatch': { statuses: [HTTP_CONFLICT], retryable: false, message: 'The race session is bound to a different proof.' },
  'attempts-exhausted': { statuses: [HTTP_TOO_MANY_REQUESTS], retryable: false, message: 'Race verification retry limit reached.' },
} satisfies Record<string, { readonly statuses: readonly number[]; readonly retryable: boolean; readonly message: string }>

export type RankedProofFailureReason = keyof typeof rankedProofFailures

export function isRankedProofFailureReason(value: unknown): value is RankedProofFailureReason {
  return typeof value === 'string' && Object.hasOwn(rankedProofFailures, value)
}
