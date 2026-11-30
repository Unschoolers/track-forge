import { expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'

const compiled = new URL('../dist/apps/api/src/publicationValidation.js', import.meta.url).href
const source = (name: string) => new URL('../../../tests/fixtures/' + name, import.meta.url)
it('loads the actual packaged validator and rejects malformed and incomplete tracks', async () => {
  const { validatePublication } = await import(compiled)
  expect(await validatePublication('{}')).toMatchObject({ valid: false, publishable: false })
  const draft = JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
    track: { name: 'Draft', points: [], trees: [] } })
  expect(await validatePublication(draft)).toMatchObject({ valid: false, publishable: false })
})
it('validates an actual exported race track with the same bundled game codec', async () => {
  const { validatePublication } = await import(compiled)
  const raw = await readFile(source('desertSandAi.trackforge.json'), 'utf8')
  const parsed = JSON.parse(raw)
  const content = parsed.format === 'trackforge-track' ? raw : JSON.stringify({ format: 'trackforge-track', formatVersion: 1, track: parsed })
  const result = await validatePublication(content)
  expect(result).toMatchObject({ valid: true, publishable: false })
})
