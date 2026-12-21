import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { GAME_NAME } from '@/domain/gameBrand'

it('uses the current game name without changing the Android identity or WebView storage origin', () => {
  const config = JSON.parse(readFileSync(new URL('../../capacitor.config.json', import.meta.url), 'utf8'))
  const resources = readFileSync(new URL('../../android/app/src/main/res/values/strings.xml', import.meta.url), 'utf8')
  expect(config).toMatchObject({
    appName: GAME_NAME,
    appId: 'io.trackforge.app',
    server: { hostname: 'trackforge.local', androidScheme: 'https' },
  })
  expect(resources).toContain(`<string name="app_name">${GAME_NAME}</string>`)
  expect(resources).toContain('<string name="title_activity_main">@string/app_name</string>')
})
