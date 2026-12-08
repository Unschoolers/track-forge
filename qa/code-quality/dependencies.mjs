export default {
  forbidden: [
    {
      name: 'no-circular-dependencies',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'domain-stays-independent',
      severity: 'error',
      from: { path: '^src/domain/' },
      to: { path: '^(?:src/(?!domain/)|apps/)' },
    },
    {
      name: 'application-stays-independent-of-adapters',
      severity: 'error',
      from: { path: '^src/application/' },
      to: { path: '^(?:src/(?!(?:domain|application)/)|apps/)' },
    },
    {
      name: 'no-host-frameworks-in-domain-or-application',
      severity: 'error',
      from: { path: '^src/(?:domain|application)/' },
      to: { path: '(?:^|/)node_modules/(?:phaser|@capacitor/[^/]+)(?:/|$)|^(?:phaser|@capacitor/[^/]+)(?:/|$)' },
    },
    {
      name: 'no-node-builtins-in-domain',
      severity: 'error',
      from: { path: '^src/domain/' },
      to: { dependencyTypes: ['core'] },
    },
  ],
  options: {
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(vendor|node_modules|dist)/|\\.(?:test|spec)\\.[cm]?[jt]sx?$' },
    enhancedResolveOptions: {
      extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json'],
      extensionAlias: { '.js': ['.ts', '.tsx', '.js'], '.mjs': ['.mts', '.mjs'], '.cjs': ['.cts', '.cjs'] },
    },
  },
}
