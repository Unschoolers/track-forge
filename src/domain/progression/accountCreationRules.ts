export interface AccountCreationRules {
  readonly networkPerHour: number
  readonly installationPerDay: number
  readonly installationPerMonth: number
  readonly globalPerHour: number
}
export interface AccountCreationSettings {
  readonly revision: number
  readonly rules: AccountCreationRules
}

export const MAX_ACCOUNT_CREATION_LIMIT = 1_000
export const DEFAULT_ACCOUNT_CREATION_RULES: AccountCreationRules = Object.freeze({
  networkPerHour: 10,
  installationPerDay: 3,
  installationPerMonth: 5,
  globalPerHour: 100,
})

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function limit(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_ACCOUNT_CREATION_LIMIT
}

export function decodeAccountCreationRules(value: unknown): AccountCreationRules | undefined {
  if (!record(value)) return
  const { networkPerHour, installationPerDay, installationPerMonth, globalPerHour } = value
  if (!limit(networkPerHour) || !limit(installationPerDay) || !limit(installationPerMonth) || !limit(globalPerHour) ||
      installationPerDay > installationPerMonth || networkPerHour > globalPerHour) return
  return { networkPerHour, installationPerDay, installationPerMonth, globalPerHour }
}

export function decodeAccountCreationSettings(value: unknown): AccountCreationSettings | undefined {
  if (!record(value) || typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 0) return
  const rules = decodeAccountCreationRules(value.rules)
  return rules ? { revision: value.revision, rules } : undefined
}
