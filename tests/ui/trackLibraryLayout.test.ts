import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../../src/styles/track-library.css', import.meta.url), 'utf8')

describe('track library layout styles', () => {
  it('lets reduced transparency override quality-specific translucent toolbar styles', () => {
    expect(css).toMatch(/@media \(prefers-reduced-transparency: reduce\), \(prefers-contrast: more\)[\s\S]*?\.track-library-modal\[data-graphics-quality\] \.track-library-toolbar\s*\{[^}]*background:\s*#202a36;[^}]*backdrop-filter:\s*none/)
  })
})
