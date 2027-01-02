import { expect, it } from 'vitest'
import { installedClientHeader } from '@/application/updates/clientBuild'

it('reports the installed release identity in the correct channel', () => {
  expect(installedClientHeader('production', 3648, 2, 0)).toBe('github/3648.2')
  expect(installedClientHeader('preview', 3648, 2, 0)).toBe('github/3648.2')
  expect(installedClientHeader('steam', 3648, 2, 0)).toBe('steam/3648.2')
  expect(installedClientHeader('play', 3648, 2, 10050)).toBe('play/10050')
  expect(installedClientHeader('play', 3648, 2, 0)).toBeUndefined()
  expect(installedClientHeader(undefined, NaN, NaN, NaN)).toBeUndefined()
})
