import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

function productionSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? productionSources(path) : entry.name.endsWith('.ts') ? [path] : []
  })
}

it('never requests unsupported Strong Cosmos consistency in production API source', () => {
  const root = fileURLToPath(new URL('../../src/', import.meta.url))
  const offenders = productionSources(root).filter(path =>
    /['"]Strong['"]|ConsistencyLevel\.Strong/.test(readFileSync(path, 'utf8')))
  expect(offenders).toEqual([])
})
