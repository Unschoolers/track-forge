import { expect, it } from 'vitest'
import { DEFAULT_ACCOUNT_CREATION_RULES, decodeAccountCreationRules, decodeAccountCreationSettings } from '@/domain/progression/accountCreationRules'

it('validates and round-trips the default policy and revision', () => {
  expect(decodeAccountCreationSettings({ revision: 0, rules: DEFAULT_ACCOUNT_CREATION_RULES })).toEqual({ revision: 0, rules: DEFAULT_ACCOUNT_CREATION_RULES })
  expect(decodeAccountCreationRules({ ...DEFAULT_ACCOUNT_CREATION_RULES, networkPerHour: 20 })).toEqual({ ...DEFAULT_ACCOUNT_CREATION_RULES, networkPerHour: 20 })
})

it.each([0, -1, 1.5, 1001, '10', NaN, Infinity])('rejects invalid limit %s', value => {
  expect(decodeAccountCreationRules({ ...DEFAULT_ACCOUNT_CREATION_RULES, globalPerHour: value })).toBeUndefined()
})

it('rejects contradictory limits, missing fields and invalid revisions', () => {
  expect(decodeAccountCreationRules({ ...DEFAULT_ACCOUNT_CREATION_RULES, networkPerHour: 101 })).toBeUndefined()
  expect(decodeAccountCreationRules({ ...DEFAULT_ACCOUNT_CREATION_RULES, installationPerDay: 6 })).toBeUndefined()
  expect(decodeAccountCreationRules({})).toBeUndefined()
  expect(decodeAccountCreationSettings({ revision: -1, rules: DEFAULT_ACCOUNT_CREATION_RULES })).toBeUndefined()
})
