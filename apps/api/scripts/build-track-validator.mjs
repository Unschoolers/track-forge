import { rolldown } from 'rolldown'
import { fileURLToPath } from 'node:url'
const root = new URL('../../../', import.meta.url)
const bundle = await rolldown({
  input: fileURLToPath(new URL('../validation/track-validator.ts', import.meta.url)),
  platform: 'node',
  resolve: { alias: { '@': fileURLToPath(new URL('src/', root)) } },
})
try {
  await bundle.write({ file: fileURLToPath(new URL('../dist/apps/api/src/track-validator.mjs', import.meta.url)), format: 'esm' })
} finally { await bundle.close() }
