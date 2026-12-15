const sourceFiles = ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}']
const testFiles = ['**/{test,tests,__tests__,__fixtures__}/**', '**/*.{test,spec}.{js,jsx,mjs,cjs,ts,tsx,mts,cts}']
const vendorFiles = ['src/vendor/**']
const strictMagicNumberPaths = [
  'apps/api/src/admin/adminFeatureLabRoutes.ts',
  'apps/api/src/admin/adminHealthRoutes.ts',
  'apps/api/src/admin/adminIdentity.ts',
  'apps/api/src/admin/adminRoute.ts',
  'apps/api/src/auth/clientVersionRoutes.ts',
  'apps/api/src/infrastructure/compressedContent.ts',
  'apps/api/src/infrastructure/config.ts',
  'apps/api/src/infrastructure/cosmosErrors.ts',
  'apps/api/src/cups/cupContentSafety.ts',
  'apps/api/src/cups/cupPublicationRelease.ts',
  'apps/api/src/auth/deviceSessionRoutes.ts',
  'apps/api/src/http/http.ts',
  'apps/api/src/http/httpStatus.ts',
  'apps/api/src/auth/playerNameRoutes.ts',
  'apps/api/src/racing/publicRankedRace.ts',
  'apps/api/src/racing/raceRecordStorage.ts',
  'apps/api/src/verification/receivedReplay.ts',
  'apps/api/src/racing/recordRoutes.ts',
  'apps/api/src/verification/replayWorker.ts',
  'apps/api/src/progression/rewardRoutes.ts',
  'apps/api/src/cups/weeklyCupConfigurationRoutes.ts',
  'apps/api/src/cups/weeklyCupCourseRoutes.ts',
  'apps/api/src/cups/weeklyCupResolution.ts',
  'src/application/progression/cloudAccountAccess.ts',
  'src/application/progression/cloudMarketplaceClient.ts',
]

const magicNumberOptions = {
  ignore: [-1, 0, 1],
  ignoreArrayIndexes: true,
  ignoreEnums: true,
  ignoreNumericLiteralTypes: true,
  ignoreReadonlyClassProperties: true,
  ignoreTypeIndexes: true,
  enforceConst: true,
  detectObjects: false,
}

const noEslintDirectives = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { forbidden: 'ESLint directive comments are forbidden. Fix the code or update the shared quality configuration.' },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (/^\s*eslint(?:-[a-z-]+)?(?=\s|$)/.test(comment.value)) {
            context.report({ loc: comment.loc, messageId: 'forbidden' })
          }
        }
      },
    }
  },
}

const directiveRule = 'trackforge/no-eslint-directives'
const magicRule = 'no-magic-numbers'
const warning = 1
const error = 2

export const styleQualityConfig = [
  {
    files: sourceFiles,
    plugins: { trackforge: { rules: { 'no-eslint-directives': noEslintDirectives } } },
    rules: {
      [directiveRule]: 'error',
      [magicRule]: ['warn', magicNumberOptions],
    },
  },
  {
    files: strictMagicNumberPaths,
    rules: { [magicRule]: 'error' },
  },
  {
    files: testFiles,
    rules: { [magicRule]: 'off' },
  },
  {
    files: vendorFiles,
    rules: { [magicRule]: 'off', [directiveRule]: 'off' },
  },
]

async function probe(checker, filePath, source, expected) {
  const [result] = await checker.lintText(source, { filePath })
  if (!result || result.messages.some(message => message.fatal)) {
    throw new Error(`Style quality probe could not parse: ${filePath}`)
  }
  for (const [ruleId, severity] of Object.entries(expected)) {
    const findings = result.messages.filter(message => message.ruleId === ruleId)
    if (severity === null ? findings.length !== 0 : !findings.some(message => message.severity === severity)) {
      throw new Error(`Style quality severity self-check failed: ${filePath}: ${ruleId}`)
    }
  }
}

export async function verifyStyleQuality(checker) {
  const badNumber = 'setTimeout(task, 750)'
  const badDirective = '/* eslint-disable no-magic-numbers */'
  const cleanSource = 'const RETRY_DELAY_MS = 750; setTimeout(task, RETRY_DELAY_MS); const first = values[0]; // Explain a real invariant.'
  await probe(checker, 'src/quality-style-probe.ts', badNumber, { [magicRule]: warning })
  await probe(checker, 'src/quality-style-probe.ts', badDirective, { [directiveRule]: error })
  await probe(checker, 'src/quality-style-probe.ts', '// eslint-disable-next-line no-magic-numbers\nsetTimeout(task, 750)', {
    [directiveRule]: error, [magicRule]: warning,
  })
  await probe(checker, 'src/quality-style-probe.ts', '/* eslint no-magic-numbers: off */', { [directiveRule]: error })
  await probe(checker, 'src/quality-style-probe.ts', cleanSource, { [magicRule]: null, [directiveRule]: null })
  for (const filePath of strictMagicNumberPaths) {
    await probe(checker, filePath, badNumber, { [magicRule]: error })
    await probe(checker, filePath, cleanSource, { [magicRule]: null, [directiveRule]: null })
  }
  await probe(checker, 'tests/quality-style-probe.test.ts', badNumber, { [magicRule]: null })
  await probe(checker, 'tests/quality-style-probe.test.ts', badDirective, { [directiveRule]: error })
  await probe(checker, 'src/vendor/quality-style-probe.ts', badDirective, { [directiveRule]: null })
  await probe(checker, 'src/vendor/quality-style-probe.ts', badNumber, { [magicRule]: null })
}
