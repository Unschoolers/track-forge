import { afterEach, describe, expect, it, vi } from 'vitest'
import { getConfig } from '../../src/infrastructure/config.js'
import { HttpError } from '../../src/http/http.js'

afterEach(() => vi.unstubAllEnvs())

function configured() {
  vi.stubEnv('COSMOSDB_ENDPOINT', 'https://example.documents.azure.com:443/')
  vi.stubEnv('TRACKFORGE_COSMOS_DATABASE_ID', 'trackforge-prod')
  vi.stubEnv('TRACKFORGE_GOOGLE_CLIENT_ID', 'test.apps.googleusercontent.com')
  vi.stubEnv('COSMOSDB_KEY', undefined)
}

describe('production Cosmos configuration', () => {
  it('requires no account key', () => {
    configured()
    expect(getConfig()).toEqual({
      cosmosEndpoint: 'https://example.documents.azure.com/',
      databaseId: 'trackforge-prod',
      googleClientId: 'test.apps.googleusercontent.com',
    })
  })

  it.each(['calcul8tr_prod', 'calcul8tr_dev', 'trackforge-dev', ''])('rejects other databases: %s', database => {
    configured()
    vi.stubEnv('TRACKFORGE_COSMOS_DATABASE_ID', database)
    expect(() => getConfig()).toThrow(HttpError)
  })

  it.each(['http://example.com', 'not a URL', 'https://user:secret@example.com/', 'https://example.com/?key=value'])('rejects invalid endpoint configuration: %s', endpoint => {
    configured()
    vi.stubEnv('COSMOSDB_ENDPOINT', endpoint)
    expect(() => getConfig()).toThrow(HttpError)
  })
})

it('opens the dedicated billing test database only in explicit test mode', () => {
  configured()
  vi.stubEnv('TRACKFORGE_COSMOS_DATABASE_ID', 'trackforge-billing-test')
  expect(() => getConfig()).toThrow(HttpError)
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'test')
  expect(getConfig().databaseId).toBe('trackforge-billing-test')
})
