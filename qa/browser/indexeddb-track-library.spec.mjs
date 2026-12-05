import { expect, test } from '@playwright/test'

async function storagePage(page) {
  await page.route('**/storage-regression', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Track storage regression</title>',
  }))
  await page.goto('/storage-regression')
}

test('migrates large legacy tracks, exceeds the old quota and preserves committed records on reload', async ({ page }) => {
  await storagePage(page)
  const result = await page.evaluate(async () => {
    const { IndexedDbTrackRepository } = await import('/src/infrastructure/storage/indexedDbTrackRepository.ts')
    const { createStarterTrack } = await import('/src/domain/track/starterTrack.ts')
    const cells = Array.from({ length: 20_000 }, (_, index) => ({
      column: index % 200, row: Math.floor(index / 200), kind: 'hill',
      ...(index === 1 ? { level: 2 } : {}),
    }))
    const source = {
      ...createStarterTrack('legacy-large', 42),
      origin: 'local', name: 'Large legacy track', raceRevision: 77,
      creator: { id: 'qa-owner', name: 'QA Owner' },
      terrain: { cellSize: 32, cells },
    }
    const raw = JSON.stringify([source])
    localStorage.setItem('trackforge-library-v2', raw)
    localStorage.setItem('trackforge-library-v1-migrated', '1')
    localStorage.setItem('trackforge-highscores-v3', 'preserve-scores')
    const repo = await IndexedDbTrackRepository.open()
    const staleRepo = await IndexedDbTrackRepository.open()
    const before = repo.find(source.id)
    const copies = Array.from({ length: 8 }, (_, i) => ({
      ...source, id: 'copy-' + i, name: 'Copy ' + i, origin: 'imported',
    }))
    const committed = await repo.saveMany(copies)
    const overwrite = await staleRepo.saveMany([
      { ...source, name: 'Batch rename' },
      { ...copies[0], name: 'Modified original', origin: 'local' },
    ])
    const overwriteReason = staleRepo.failureReason()
    const persisted = await IndexedDbTrackRepository.open()
    const preservedOriginal = persisted.find('copy-0')?.name === 'Copy 0'
    const preservedLocal = persisted.find(source.id)?.name === source.name
    const bytes = new TextEncoder().encode(JSON.stringify(repo.list())).length
    const put = IDBObjectStore.prototype.put
    let aborted
    try {
      IDBObjectStore.prototype.put = function (value, ...args) {
        const request = put.call(this, value, ...args)
        if (value.id === 'aborted') this.transaction.abort()
        return request
      }
      aborted = await repo.save({ ...source, id: 'aborted' })
    } finally {
      IDBObjectStore.prototype.put = put
    }
    const reason = repo.failureReason()
    const absent = !repo.find('aborted')
    const removed = await repo.remove('copy-0')
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('trackforge-track-library', 1)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const backup = await new Promise((resolve, reject) => {
      const request = db.transaction('legacyBackup').objectStore('legacyBackup').get('trackforge-library-v2')
      request.onsuccess = () => resolve(request.result?.value)
      request.onerror = () => reject(request.error)
    })
    db.close()
    return {
      revision: before?.raceRevision, creator: before?.creator, terrainCells: before?.terrain.cells.length,
      levels: [before?.terrain.cells[0]?.level ?? 1, before?.terrain.cells[1]?.level],
      committed, bytes, aborted, reason, absent, removed,
      overwrite, overwriteReason, preservedOriginal, preservedLocal,
      backupMatches: backup === raw, legacyRemoved: localStorage.getItem('trackforge-library-v2') === null,
      scoresPreserved: localStorage.getItem('trackforge-highscores-v3') === 'preserve-scores',
    }
  })
  expect(result).toMatchObject({
    revision: 77, creator: { id: 'qa-owner', name: 'QA Owner' }, terrainCells: 20_000, levels: [1, 2],
    committed: true, aborted: false, reason: 'AbortError', absent: true, removed: true,
    overwrite: false, overwriteReason: 'read_only_track', preservedOriginal: true, preservedLocal: true,
    backupMatches: true, legacyRemoved: true, scoresPreserved: true,
  })
  expect(result.bytes).toBeGreaterThan(5 * 1024 * 1024)
  await page.reload()
  const persisted = await page.evaluate(async () => {
    const { IndexedDbTrackRepository } = await import('/src/infrastructure/storage/indexedDbTrackRepository.ts')
    const repo = await IndexedDbTrackRepository.open()
    return repo.list().map(track => ({ id: track.id, revision: track.raceRevision,
      levels: [track.terrain.cells[0]?.level ?? 1, track.terrain.cells[1]?.level] }))
  })
  expect(persisted).toHaveLength(8)
  expect(persisted).toContainEqual({ id: 'legacy-large', revision: 77, levels: [1, 2] })
  expect(persisted.map(track => track.id)).not.toContain('aborted')
  expect(persisted.map(track => track.id)).not.toContain('copy-0')
})

test('keeps legacy data intact when the database migration aborts and retries safely', async ({ page }) => {
  await storagePage(page)
  const result = await page.evaluate(async () => {
    const { IndexedDbTrackRepository } = await import('/src/infrastructure/storage/indexedDbTrackRepository.ts')
    const { createStarterTrack } = await import('/src/domain/track/starterTrack.ts')
    const raw = JSON.stringify([createStarterTrack('legacy-retry', 42)])
    localStorage.setItem('trackforge-library-v2', raw)
    const put = IDBObjectStore.prototype.put
    let failure
    try {
      IDBObjectStore.prototype.put = function () {
        throw new DOMException('Injected migration failure', 'QuotaExceededError')
      }
      await IndexedDbTrackRepository.open()
    } catch (error) {
      failure = error.name
    } finally {
      IDBObjectStore.prototype.put = put
    }
    const sourceIntact = localStorage.getItem('trackforge-library-v2') === raw
    const repo = await IndexedDbTrackRepository.open()
    return { failure, sourceIntact, ids: repo.list().map(track => track.id) }
  })
  expect(result).toEqual({ failure: 'QuotaExceededError', sourceIntact: true, ids: ['legacy-retry'] })
})

test('rejects stale writes and deletes across repository instances without losing committed edits', async ({ page }) => {
  await storagePage(page)
  const result = await page.evaluate(async () => {
    const { IndexedDbTrackRepository } = await import('/src/infrastructure/storage/indexedDbTrackRepository.ts')
    const { createStarterTrack } = await import('/src/domain/track/starterTrack.ts')
    const first = createStarterTrack('concurrent-first', 10)
    const second = createStarterTrack('concurrent-second', 20)
    const imported = { ...createStarterTrack('concurrent-imported', 22), origin: 'imported' }
    const initial = await IndexedDbTrackRepository.open()
    await initial.saveMany([first, second, imported])
    const stale = await IndexedDbTrackRepository.open()
    const current = await IndexedDbTrackRepository.open()

    const importedRemoved = await current.remove(imported.id)
    const staleImportedDelete = await stale.remove(imported.id)
    const staleImportedDeleteReason = stale.failureReason()

    const createdRemotely = createStarterTrack('created-remotely', 25)
    await current.save(createdRemotely)
    const staleCreate = await stale.save({ ...createdRemotely, name: 'Stale create collision' })
    const staleCreateReason = stale.failureReason()
    const afterStaleCreate = (await IndexedDbTrackRepository.open()).find(createdRemotely.id)?.name

    await current.save({ ...first, name: 'Current edit' })
    const staleSave = await stale.save({ ...first, name: 'Stale edit' })
    const staleSaveReason = stale.failureReason()
    const afterStaleSave = (await IndexedDbTrackRepository.open()).find(first.id)?.name

    await current.save({ ...second, name: 'Current second edit' })
    const staleDelete = await stale.remove(second.id)
    const staleDeleteReason = stale.failureReason()
    const afterStaleDelete = (await IndexedDbTrackRepository.open()).find(second.id)?.name

    await current.remove(first.id)
    const staleResurrection = await stale.save({ ...first, name: 'Resurrected' })
    const resurrectionReason = stale.failureReason()
    const afterResurrection = (await IndexedDbTrackRepository.open()).find(first.id)

    const unrelated = createStarterTrack('concurrent-unrelated', 30)
    const unrelatedSave = await stale.save(unrelated)

    const batchStale = await IndexedDbTrackRepository.open()
    await current.save({ ...second, name: 'Latest second edit' })
    const batch = await batchStale.saveMany([
      { ...second, name: 'Stale batch edit' },
      { ...unrelated, name: 'Stale batch unrelated' },
    ])
    const batchReason = batchStale.failureReason()
    const queuedRepo = await IndexedDbTrackRepository.open()
    const queuedSave = queuedRepo.save({ ...second, name: 'Queued first edit' })
    const queuedStaleSave = queuedRepo.save({ ...second, name: 'Queued stale edit' })
    const queuedResults = await Promise.all([queuedSave, queuedStaleSave])
    const queuedConflictReason = queuedRepo.failureReason()
    const finalRepo = await IndexedDbTrackRepository.open()
    return {
      importedRemoved, staleImportedDelete, staleImportedDeleteReason,
      staleCreate, staleCreateReason, afterStaleCreate,
      staleSave, staleSaveReason, afterStaleSave,
      staleDelete, staleDeleteReason, afterStaleDelete,
      staleResurrection, resurrectionReason, afterResurrection,
      unrelatedSave, batch, batchReason,
      queuedResults, queuedConflictReason,
      afterBatchSecond: finalRepo.find(second.id)?.name,
      afterBatchUnrelated: finalRepo.find(unrelated.id)?.name,
    }
  })
  expect(result).toEqual({
    importedRemoved: true, staleImportedDelete: false, staleImportedDeleteReason: 'track_conflict',
    staleCreate: false, staleCreateReason: 'track_conflict', afterStaleCreate: 'Starter Circuit',
    staleSave: false, staleSaveReason: 'track_conflict', afterStaleSave: 'Current edit',
    staleDelete: false, staleDeleteReason: 'track_conflict', afterStaleDelete: 'Current second edit',
    staleResurrection: false, resurrectionReason: 'track_conflict', afterResurrection: undefined,
    unrelatedSave: true, batch: false, batchReason: 'track_conflict',
    queuedResults: [true, false], queuedConflictReason: 'track_conflict',
    afterBatchSecond: 'Queued first edit', afterBatchUnrelated: 'Starter Circuit',
  })
})
