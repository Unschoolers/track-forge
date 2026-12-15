import { readdirSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = new URL('../../src/', import.meta.url)

it('keeps only composition entry points at the API source root', () => {
  const files = readdirSync(source, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.ts'))
    .map(entry => entry.name).sort()
  expect(files).toEqual(['index.ts', 'replayWorkerEntry.ts', 'verifierServiceEntry.ts'])
})

it('keeps test and spec files outside the production source tree', () => {
  const files = readdirSync(source, { recursive: true })
  expect(files.filter(file => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file))).toEqual([])
})
