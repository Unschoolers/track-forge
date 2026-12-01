import { rolldown } from 'rolldown'
import { fileURLToPath } from 'node:url'
const root = new URL('../../../', import.meta.url)
for (const name of ['track-validator', 'race-verifier', 'personal-sync-policy']) {
  const bundle = await rolldown({
    input: fileURLToPath(new URL('../validation/' + name + '.ts', import.meta.url)),
    platform: 'node',
    resolve: { alias: { '@': fileURLToPath(new URL('src/', root)) } },
  })
  try {
    await bundle.write({ file: fileURLToPath(new URL('../dist/apps/api/src/' + name + '.mjs', import.meta.url)), format: 'esm' })
  } finally { await bundle.close() }
}
