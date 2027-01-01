import { expect, test } from '@playwright/test'

async function storagePage(page) {
  await page.route('**/storage-regression', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Drift track storage regression</title>',
  }))
  await page.goto('/storage-regression')
}

test('projects both legacy formats locally, saves only on demand and keeps owner records distinct', async ({ page }) => {
  await storagePage(page)
  const result = await page.evaluate(async () => {
    const { IndexedDbTrackRepository } = await import('/src/infrastructure/storage/indexedDbTrackRepository.ts')
    const { BrowserDriftCourseRepository } = await import('/src/infrastructure/storage/driftCourseRepository.ts')
    const { BrowserDriftBestRepository } = await import('/src/infrastructure/storage/driftBestRepository.ts')
    const { BrowserStorage } = await import('/src/infrastructure/storage/browserStorage.ts')
    const { driftOwnerKey } = await import('/src/infrastructure/storage/storageKeys.ts')
    const { circuit } = await import('/src/domain/race/driftLayouts.ts')
    const { layoutFromRoad } = await import('/src/domain/track/driftTrack.ts')
    const { driftBestTargets } = await import('/src/application/race/driftBests.ts')
    const { createStarterTrack } = await import('/src/domain/track/starterTrack.ts')
    const database = 'trackforge-track-library'
    const storage = new BrowserStorage()
    const legacy = new BrowserDriftCourseRepository(storage)
    const bests = new BrowserDriftBestRepository(storage)
    const id = 'same-course-id'
    const oldA = legacy.save('owner-a', { id, name: 'Circuit A', revision: 0, layout: circuit })
    const oldB = legacy.save('guest:b', { id, name: 'Circuit B', revision: 0, layout: { ...circuit, environmentId: 'kids-room' } })
    const aKey = driftOwnerKey('adminDriftCourses', 'owner-a')
    const bKey = driftOwnerKey('adminDriftCourses', 'guest:b')
    const sourceA = localStorage.getItem(aKey)
    const sourceB = localStorage.getItem(bKey)
    const target = driftBestTargets({ course: oldA, layout: oldA.layout }, {})('blue')
    bests.record('owner-a', target, { score: 37, elapsed: 15 })

    const open = (version) => new Promise((resolve, reject) => {
      const request = indexedDB.open(database, version)
      request.onupgradeneeded = () => {
        const tracks = request.result.createObjectStore('tracks', { keyPath: 'id' })
        tracks.add(createStarterTrack('existing-race', 34))
        request.result.createObjectStore('legacyBackup', { keyPath: 'key' })
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const read = (request) => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const oldDb = await open(1)
    oldDb.close()
    const repo = await IndexedDbTrackRepository.open()
    const stale = await IndexedDbTrackRepository.open()
    let owner = 'owner-a'
    repo.setDriftOwner(() => owner)
    stale.setDriftOwner(() => 'owner-a')
    const first = repo.find(id)
    const oldFirst = stale.find(id)
    const legacyA = repo.isLegacyDrift(id)
    const db = await open()
    const before = await read(db.transaction('tracks').objectStore('tracks').getAllKeys())
    const writtenA = await repo.save({ ...first, name: 'Updated A', updatedAt: 50 })
    const promotedA = !repo.isLegacyDrift(id)
    owner = 'guest:b'
    const bName = repo.find(id)?.name
    const writtenB = await repo.save({ ...repo.find(id), name: 'Updated B', updatedAt: 60 })
    owner = undefined
    const signedOut = [repo.find(id) ?? null, repo.list().map(track => track.id)]

    owner = 'owner-a'
    const saved = repo.find(id)
    const savedTarget = driftBestTargets({ course: saved, layout: layoutFromRoad(saved, saved.drift) }, {})('blue')
    const records = await read(db.transaction('tracks').objectStore('tracks').getAllKeys())
    const deleted = await repo.remove(id)
    const staleWrite = await stale.save({ ...oldFirst, name: 'Stale A', updatedAt: 70 })
    const reopened = await IndexedDbTrackRepository.open()
    reopened.setDriftOwner(() => owner)
    const deletedAfterReopen = reopened.find(id) === undefined
    owner = 'guest:b'
    const bAfterReopen = reopened.find(id)?.name
    const backups = await read(db.transaction('legacyBackup').objectStore('legacyBackup').getAll())
    db.close()
    return {
      formats: [JSON.parse(sourceA).version, JSON.parse(sourceB).version],
      migratedAtOpen: before,
      legacyVisible: [first.name, first.raceRevision, first.drift, bName],
      legacyA, promotedA, writtenA, writtenB, signedOut, records, deleted, staleWrite, deletedAfterReopen, bAfterReopen,
      bArtworkPreserved: reopened.find(id).environmentId === oldB.layout.environmentId,
      bestPreserved: bests.load('owner-a', savedTarget),
      sourcePreserved: localStorage.getItem(aKey) === sourceA && localStorage.getItem(bKey) === sourceB,
      backupPreserved: backups.some(row => row.key === aKey && row.value === sourceA) &&
        backups.some(row => row.key === bKey && row.value === sourceB),
    }
  })
  expect(result).toEqual({
    formats: [1, 2], migratedAtOpen: ['existing-race'],
    legacyVisible: ['Circuit A', 1, { seconds: 45, laps: 2 }, 'Circuit B'],
    legacyA: true, promotedA: true, writtenA: true, writtenB: true, signedOut: [null, ['existing-race']],
    records: ['existing-race', ['guest:b', 'same-course-id'], ['owner-a', 'same-course-id']],
    deleted: true, staleWrite: false, deletedAfterReopen: true, bAfterReopen: 'Updated B',
    bArtworkPreserved: true, bestPreserved: { score: 37, elapsed: 15 }, sourcePreserved: true, backupPreserved: true,
  })
})

test('rolls back an interrupted promotion and keeps an explicitly deleted legacy course hidden', async ({ page }) => {
  await storagePage(page)
  const result = await page.evaluate(async () => {
    const { IndexedDbTrackRepository } = await import('/src/infrastructure/storage/indexedDbTrackRepository.ts')
    const { BrowserDriftCourseRepository } = await import('/src/infrastructure/storage/driftCourseRepository.ts')
    const { BrowserStorage } = await import('/src/infrastructure/storage/browserStorage.ts')
    const { driftOwnerKey } = await import('/src/infrastructure/storage/storageKeys.ts')
    const { sprint } = await import('/src/domain/race/driftLayouts.ts')
    const owner = 'owner-a'
    const sourceKey = driftOwnerKey('adminDriftCourses', owner)
    const legacy = new BrowserDriftCourseRepository(new BrowserStorage())
    const saveFixture = (id, name) => legacy.save(owner, { id, name, revision: 0, layout: sprint })
    saveFixture('save-1', 'First')
    saveFixture('save-2', 'Second')
    saveFixture('delete-1', 'Third')
    const original = localStorage.getItem(sourceKey)
    const repository = await IndexedDbTrackRepository.open()
    let activeOwner = owner
    repository.setDriftOwner(() => activeOwner)
    const edits = ['save-1', 'save-2'].map(id => ({ ...repository.find(id), updatedAt: 40 }))
    const add = IDBObjectStore.prototype.add
    let injected = false
    let aborted
    try {
      IDBObjectStore.prototype.add = function (record, ...args) {
        const request = add.call(this, record, ...args)
        if (this.name === 'legacyBackup' && record.key.startsWith('drift-receipt:') && !injected) {
          injected = true
          request.addEventListener('success', () => this.transaction.abort())
        }
        return request
      }
      aborted = await repository.save(edits[0])
    } finally {
      IDBObjectStore.prototype.add = add
    }
    const afterAbort = repository.find('save-1')?.updatedAt
    const pending = repository.save(edits[0])
    activeOwner = 'different-owner'
    const staleOwnerWrite = await pending
    activeOwner = owner
    const bothSaved = await repository.saveMany(edits)
    const deletedLegacy = await repository.remove('delete-1')
    const reopened = await IndexedDbTrackRepository.open()
    reopened.setDriftOwner(() => owner)
    return {
      aborted, afterAbort, staleOwnerWrite, bothSaved, deletedLegacy,
      leftover: reopened.list().map(track => [track.id, track.updatedAt]),
      originalPreserved: localStorage.getItem(sourceKey) === original,
    }
  })
  expect(result).toEqual({
    aborted: false, afterAbort: 0, staleOwnerWrite: false, bothSaved: true, deletedLegacy: true,
    leftover: [['save-1', 40], ['save-2', 40]], originalPreserved: true,
  })
})

test('restores a deleted Drift backup under its original owner and ID while retaining the legacy receipt', async ({ page }) => {
  await storagePage(page)
  const result = await page.evaluate(async () => {
    const { IndexedDbTrackRepository } = await import('/src/infrastructure/storage/indexedDbTrackRepository.ts')
    const { driftReceipt } = await import('/src/infrastructure/storage/indexedDbDriftRows.ts')
    const { BrowserDriftCourseRepository } = await import('/src/infrastructure/storage/driftCourseRepository.ts')
    const { BrowserStorage } = await import('/src/infrastructure/storage/browserStorage.ts')
    const { driftOwnerKey } = await import('/src/infrastructure/storage/storageKeys.ts')
    const { createStarterTrack } = await import('/src/domain/track/starterTrack.ts')
    const { sprint } = await import('/src/domain/race/driftLayouts.ts')
    const owner = 'owner-a'
    const id = 'deleted-drift'
    const sourceKey = driftOwnerKey('adminDriftCourses', owner)
    const legacy = new BrowserDriftCourseRepository(new BrowserStorage())
    legacy.save(owner, { id, name: 'Original legacy course', revision: 0, layout: sprint })
    const source = localStorage.getItem(sourceKey)
    const repository = await IndexedDbTrackRepository.open()
    let activeOwner = owner
    repository.setDriftOwner(() => activeOwner)
    await repository.save({ ...repository.find(id), name: 'Backed up course' })
    const backup = repository.find(id)
    await repository.remove(id)

    const stale = await IndexedDbTrackRepository.open()
    stale.setDriftOwner(() => owner)
    const ordinaryWrite = await repository.save(backup)
    const ordinaryFailure = repository.failureReason()
    const pending = repository.restoreDeletedDrift(backup, owner)
    activeOwner = 'owner-b'
    const interrupted = await pending
    const foreignView = repository.list()
    activeOwner = owner

    const recovered = await repository.restoreDeletedDrift(backup, owner)
    const scopedRows = repository.list().map(track => [track.id, track.name])
    const staleWrite = await stale.restoreDeletedDrift({ ...backup, name: 'Stale recovery' }, owner)
    const current = await IndexedDbTrackRepository.open()
    current.setDriftOwner(() => owner)
    const persistedName = current.find(id)?.name
    await repository.remove(id)
    const hiddenAfterDelete = repository.find(id) === undefined

    const raceRepository = await IndexedDbTrackRepository.open()
    await raceRepository.save({ ...createStarterTrack(id, 20), name: 'Existing race', origin: 'local' })
    const blockedByRace = await repository.restoreDeletedDrift(backup, owner)
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('trackforge-track-library')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const receipts = await new Promise((resolve, reject) => {
      const request = db.transaction('legacyBackup').objectStore('legacyBackup').getAllKeys()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    db.close()
    return {
      ordinaryWrite, ordinaryFailure, interrupted, foreignView, recovered, scopedRows, staleWrite,
      persistedName, hiddenAfterDelete, blockedByRace, existingRace: raceRepository.find(id)?.name,
      receiptCount: receipts.filter(key => key === driftReceipt([owner, id])).length,
      sourcePreserved: localStorage.getItem(sourceKey) === source,
    }
  })
  expect(result).toEqual({
    ordinaryWrite: false, ordinaryFailure: 'drift_track_deleted', interrupted: false, foreignView: [],
    recovered: true, scopedRows: [['deleted-drift', 'Backed up course']], staleWrite: false,
    persistedName: 'Backed up course', hiddenAfterDelete: true, blockedByRace: false, existingRace: 'Existing race',
    receiptCount: 1, sourcePreserved: true,
  })
})
