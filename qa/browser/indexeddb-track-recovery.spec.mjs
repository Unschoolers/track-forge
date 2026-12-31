import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

// Recovery and download contracts are independent of physical pixel density.
test.use({ deviceScaleFactor: 1 })

test('exports damaged rows and explicitly boots with healthy tracks while preserving the source row', async ({ page }) => {
  await page.route('**/storage-regression', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Track recovery test setup</title>',
  }))
  await page.goto('/storage-regression')
  const damaged = { id: 'qa-damaged-row', name: 'Unreadable row', points: 'not-an-array', version: 8 }
  const numericKeyDamaged = { id: 17, name: 'Numeric key row', points: 'not-an-array', version: 8 }
  await page.evaluate(() => localStorage.setItem('trackforge-library-v2', 'preserve-during-recovery'))
  await page.evaluate(async damagedRow => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('trackforge-track-library', 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore('tracks', { keyPath: 'id' })
        request.result.createObjectStore('legacyBackup', { keyPath: 'key' })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const { createStarterTrack } = await import('/src/domain/track/starterTrack.ts')
    const healthy = { ...createStarterTrack('qa-readable-row', 24), name: 'Readable QA track' }
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(['tracks', 'legacyBackup'], 'readwrite')
      transaction.objectStore('tracks').put(healthy)
      transaction.objectStore('tracks').put(damagedRow)
      transaction.objectStore('tracks').put({ id: 17, name: 'Numeric key row', points: 'not-an-array', version: 8 })
      transaction.objectStore('tracks').put({ id: ['owner-a', 'damaged-drift'], course: { name: 'Private damaged course' } })
      transaction.objectStore('legacyBackup').put({ key: 'trackforge-library-v2', value: 'preserve-during-recovery' })
      transaction.oncomplete = resolve
      transaction.onabort = () => reject(transaction.error)
    })
    db.close()
  }, damaged)

  await page.goto('/')
  await expect(page.locator('#title-status')).toContainText('could not be read', { timeout: 45_000 })
  await expect(page.getByRole('button', { name: 'Continue with readable tracks' })).toBeVisible()

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export diagnostic backup' }).click()
  const download = await downloadPromise
  const backupPath = await download.path()
  expect(backupPath).toBeTruthy()
  const backup = JSON.parse(await readFile(backupPath, 'utf8'))
  expect(backup.format).toBe('trackforge-undecodable-track-backup-v1')
  expect(backup.rows).toContainEqual({ key: 'qa-damaged-row', value: damaged })
  expect(backup.rows).toContainEqual({ key: 17, value: numericKeyDamaged })
  expect(JSON.stringify(backup)).not.toContain('Private damaged course')
  const sourceAfterExport = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('trackforge-track-library')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const value = await new Promise((resolve, reject) => {
      const request = db.transaction('tracks').objectStore('tracks').get('qa-damaged-row')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    db.close()
    return value
  })
  expect(sourceAfterExport).toEqual(damaged)

  await page.getByRole('button', { name: 'Continue with readable tracks' }).click()
  await expect(page.locator('#title-screen')).toHaveAttribute('data-state', 'ready', { timeout: 45_000 })
  const recoveredLibrary = await page.evaluate(async () => {
    const { IndexedDbTrackRepository } = await import('/src/infrastructure/storage/indexedDbTrackRepository.ts')
    const repository = await IndexedDbTrackRepository.open(localStorage, indexedDB, true)
    const readable = repository.find('qa-readable-row')
    const numericStringTrack = { ...readable, id: '17', name: 'String ID track' }
    const savedNumericStringId = await repository.save(numericStringTrack)
    const protectedRemoval = await repository.remove('qa-damaged-row')
    const failure = repository.failureReason()
    repository.setDriftOwner(() => 'owner-b')
    const foreignProblem = repository.driftProblem() ?? null
    repository.setDriftOwner(() => 'owner-a')
    const ownerProblem = repository.driftProblem()
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('trackforge-track-library')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const source = await new Promise((resolve, reject) => {
      const request = db.transaction('tracks').objectStore('tracks').get('qa-damaged-row')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const numericKeySource = await new Promise((resolve, reject) => {
      const request = db.transaction('tracks').objectStore('tracks').get(17)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    db.close()
    return {
      readableName: readable?.name, recoveryMode: repository.isInRecoveryMode(), protectedRemoval,
      savedNumericStringId, failure, source, numericKeySource,
      legacySource: localStorage.getItem('trackforge-library-v2'),
      optInConsumed: sessionStorage.getItem('trackforge-recover-undecodable-tracks') === null,
      foreignProblem, ownerProblem,
    }
  })
  expect(recoveredLibrary).toEqual({
    readableName: 'Readable QA track', recoveryMode: true, protectedRemoval: false,
    savedNumericStringId: true, failure: 'undecodable_track_protected', source: damaged,
    numericKeySource: numericKeyDamaged, legacySource: 'preserve-during-recovery',
    optInConsumed: true,
    foreignProblem: null, ownerProblem: 'Could not read saved Drift courses on this device.',
  })
})
