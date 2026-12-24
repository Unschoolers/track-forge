import { describe, expect, it } from 'vitest'
import { firebaseWebBuildDefines } from '../../vite.config'

const firebase = {
  apiKey: 'public-client-key', projectId: 'example-project', appId: '1:12345:web:abcd', messagingSenderId: '12345',
}
const vapidKey = 'B'.repeat(87)
const configKey = 'import.meta.env.TRACKFORGE_FIREBASE_WEB_CONFIG_JSON'
const vapidDefine = 'import.meta.env.TRACKFORGE_FIREBASE_VAPID_KEY'

describe('Firebase web build configuration', () => {
  it('keeps unconfigured builds compatible', () => {
    expect(firebaseWebBuildDefines({})).toEqual({})
  })

  it('embeds only whitelisted public client fields', () => {
    const result = firebaseWebBuildDefines({
      TRACKFORGE_FIREBASE_WEB_CONFIG_JSON: JSON.stringify({ ...firebase, private_key: 'should-not-be-bundled' }),
      TRACKFORGE_FIREBASE_VAPID_KEY: vapidKey,
      TRACKFORGE_FCM_SERVICE_ACCOUNT_JSON: 'secret-only-in-azure',
    })
    expect(result).toEqual({ [configKey]: JSON.stringify(JSON.stringify(firebase)), [vapidDefine]: JSON.stringify(vapidKey) })
    expect(JSON.stringify(result)).not.toContain('should-not-be-bundled')
    expect(JSON.stringify(result)).not.toContain('secret-only-in-azure')
  })

  it('rejects incomplete or mistakenly supplied server configuration without exposing it', () => {
    expect(() => firebaseWebBuildDefines({ TRACKFORGE_FIREBASE_VAPID_KEY: vapidKey })).toThrow('Configure both')
    expect(() => firebaseWebBuildDefines({
      TRACKFORGE_FIREBASE_WEB_CONFIG_JSON: JSON.stringify({ private_key: 'secret-private-key' }),
      TRACKFORGE_FIREBASE_VAPID_KEY: vapidKey,
    })).toThrow('Invalid public Firebase web field')
  })
})
