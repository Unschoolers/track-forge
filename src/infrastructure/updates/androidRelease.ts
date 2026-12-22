import { Capacitor, registerPlugin } from '@capacitor/core'

type AndroidAppVersion = { readonly versionCode: number; readonly versionName: string }
type GitHubReleaseNumber = { readonly run: number; readonly attempt: number }

export type AndroidRelease = AndroidAppVersion & (
  | { readonly channel: 'play' }
  | ({ readonly channel: 'production' | 'preview' } &
      (GitHubReleaseNumber | { readonly run?: never; readonly attempt?: never }))
)

const ATTEMPTS_PER_RUN = 100
const nativeApp = registerPlugin<{ getInstalledRelease(): Promise<unknown> }>('TrackForgeApp')
let installedRelease: AndroidRelease | undefined
let initialization: Promise<void> | undefined

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function readReleaseNumber(run: unknown, attempt: unknown): GitHubReleaseNumber | undefined {
  if (run === undefined && attempt === undefined) return undefined
  if (positiveInteger(run) && positiveInteger(attempt) && attempt < ATTEMPTS_PER_RUN) return { run, attempt }
  throw new Error('Invalid installed Android release number.')
}

function readAppVersion(value: object): AndroidAppVersion {
  if (!('versionCode' in value) || !positiveInteger(value.versionCode) ||
      !('versionName' in value) || typeof value.versionName !== 'string' || !value.versionName.trim()) {
    throw new Error('Invalid installed Android app version.')
  }
  return { versionCode: value.versionCode, versionName: value.versionName }
}

function parseRelease(value: unknown): AndroidRelease {
  if (!value || typeof value !== 'object' || !('channel' in value)) {
    throw new Error('Invalid installed Android release.')
  }

  const { channel } = value
  const version = readAppVersion(value)
  if (channel === 'play') return { channel, ...version }
  if (channel !== 'production' && channel !== 'preview') throw new Error('Invalid installed Android release channel.')

  const release = readReleaseNumber('run' in value ? value.run : undefined, 'attempt' in value ? value.attempt : undefined)
  if (release) return { channel, ...version, ...release }
  return { channel, ...version }
}

export async function initializeAndroidRelease(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') return
  initialization ??= loadAndroidRelease()
  await initialization
}

async function loadAndroidRelease(): Promise<void> {
  try {
    installedRelease = parseRelease(await nativeApp.getInstalledRelease())
  } catch (error) {
    console.error('Could not read the installed Android release.', error)
  }
}

export function androidRelease(): AndroidRelease | undefined {
  return installedRelease
}
