// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it.each(['build.yml', 'ai-optimization.yml'])('copies the shared path preparation helper into the matched %s baseline before simulation', filename => {
  const workflow = readFileSync(`.github/workflows/${filename}`, 'utf8')
  const baseline = workflow.split('\n  matched-physics:\n')[1]?.split('\n      - name: Capture current physics outputs')[0] ?? ''
  const helper = 'install -D -m 0644 src/application/calibration/prepareLinePath.ts "$baseline/src/application/calibration/prepareLinePath.ts"'
  expect(baseline).toContain('cp -R qa/lanes/. "$baseline/qa/lanes/"')
  expect(baseline).toContain(helper)
  expect(baseline.indexOf(helper)).toBeLessThan(baseline.indexOf('GITHUB_SHA="$BASE_SHA" npm run qa:optimize'))
})
