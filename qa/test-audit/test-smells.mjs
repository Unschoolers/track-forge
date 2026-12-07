import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import parser from '@babel/eslint-parser'
import { ESLint } from 'eslint'
import vitest from '@vitest/eslint-plugin'
import sonarjs from 'eslint-plugin-sonarjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const reportDir = resolve(root, 'qa/results/test-audit')
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
  .split('\0').filter(path => /^(tests|apps)\/.*\.(test|spec)\.[cm]?[jt]sx?$/.test(path)).sort()
if (!files.length) throw new Error('No tracked Vitest files found')

const rules = {
  'vitest/expect-expect': 'warn',
  'vitest/no-identical-title': 'warn',
  'vitest/prefer-each': 'warn',
  'vitest/no-conditional-in-test': 'warn',
  'vitest/no-conditional-expect': 'warn',
  'vitest/max-expects': ['warn', { max: 5 }],
  'vitest/no-large-snapshots': 'warn',
  'vitest/no-disabled-tests': 'warn',
  'vitest/no-commented-out-tests': 'warn',
  'vitest/no-focused-tests': 'warn',
  'sonarjs/cognitive-complexity': ['warn', 15],
  'sonarjs/no-identical-functions': 'warn',
  'sonarjs/no-duplicate-string': 'warn',
  'sonarjs/no-identical-expressions': 'warn',
}

const checker = new ESLint({
  cwd: root, allowInlineConfig: false, globInputPaths: false, ignore: false,
  overrideConfigFile: true,
  overrideConfig: [{
    files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
    languageOptions: {
      sourceType: 'module', parser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: { babelrc: false, configFile: false, parserOpts: { plugins: ['typescript'] } },
      },
    },
    plugins: { vitest, sonarjs },
    rules,
  }, {
    files: ['**/*.{jsx,tsx}'],
    languageOptions: { parserOptions: { babelOptions: { parserOpts: { plugins: ['typescript', 'jsx'] } } } },
  }],
})

// A known assertion-free test must be detected before a clean report is trusted.
const [probe] = await checker.lintText("import { it } from 'vitest'; it('probe', () => {});", {
  filePath: 'tests/audit-probe.test.ts',
})
if (!probe?.messages.some(message => message.ruleId === 'vitest/expect-expect') ||
    probe.messages.some(message => message.fatal || message.severity === 2)) {
  throw new Error('Test smell detector self-check failed')
}

const results = await checker.lintFiles(files)
if (results.length !== files.length) throw new Error('Test smell scan did not cover all selected files')
const counts = Object.fromEntries(Object.keys(rules).map(rule => [rule, 0]))
const findings = []
const diagnostics = []
for (const result of results) {
  const file = relative(root, result.filePath).replaceAll('\\', '/')
  for (const message of result.messages) {
    const finding = { file, rule: message.ruleId, line: message.line, column: message.column, message: message.message }
    if (message.fatal || message.severity === 2 || !Object.hasOwn(counts, message.ruleId)) {
      diagnostics.push(finding)
    } else {
      counts[message.ruleId] += 1
      findings.push(finding)
    }
  }
}
const affectedFiles = new Set(findings.map(finding => finding.file)).size
const report = { complete: diagnostics.length === 0, scannedFiles: results.length, affectedFiles, totalFindings: findings.length, counts, diagnostics, findings }
mkdirSync(reportDir, { recursive: true })
writeFileSync(resolve(reportDir, 'smells.json'), JSON.stringify(report, null, 2) + '\n')
console.log('## Vitest / SonarJS test smells')
console.log(`Scanned ${results.length} files; ${findings.length} findings in ${affectedFiles} files.`)
console.log('| Rule | Findings |\n| --- | ---: |')
for (const [rule, count] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
  console.log(`| ${rule} | ${count} |`)
}
if (diagnostics.length) {
  console.error(JSON.stringify(diagnostics, null, 2))
  throw new Error('Test smell scan incomplete; see diagnostics in smells.json')
}
