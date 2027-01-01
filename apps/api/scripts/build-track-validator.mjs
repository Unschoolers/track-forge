import { rolldown } from 'rolldown'
import { fileURLToPath } from 'node:url'
const root = new URL('../../../', import.meta.url)
const entries = {
  'cup-optimizer': ['optimizeCupRound'],
  'track-validator': ['validateTrack', 'frozenDriftMasteryCourse'],
  'race-verifier': ['simulateReplay', 'simulateCupDriftReplay'],
  'arcade-verifier': ['validateArcadeLevel', 'verifyArcadeProof'],
  'drift-publication-verifier': ['verifyDriftPublicationProof'],
}
for (const [name, exports] of Object.entries(entries)) {
  const output = new URL(`../dist/apps/api/src/${name}.mjs`, import.meta.url)
  const bundle = await rolldown({
    input: fileURLToPath(new URL(`../validation/${name}.ts`, import.meta.url)),
    platform: 'node',
    resolve: { alias: { '@': fileURLToPath(new URL('src/', root)) } },
  })
  try {
    await bundle.write({ file: fileURLToPath(output), format: 'esm' })
  } finally { await bundle.close() }
  // Azure loads these files in plain Node, not through Vite/Vitest. Verify that
  // the generated module evaluates before allowing it to be deployed.
  const loaded = await import(output.href)
  for (const entry of exports) {
    if (typeof loaded[entry] !== 'function') throw new Error(`Missing server bundle entry: ${entry}`)
  }
}

