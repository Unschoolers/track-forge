import { expect, test } from '@playwright/test'

// Storage transactions and migration do not require high-DPI rendering.
test.use({ deviceScaleFactor: 1 })

async function storagePage(page) {
  await page.route('**/storage-regression', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>Track storage regression</title>',
  }))
  await page.goto('/storage-regression')
}

test('stores versioned scenery rows and restores all four environment layers after reload', async ({ page }) => {
  const layers = [['forest', 'B'], ['city-park', 'R'], ['desert-strip', 'v'], ['kids-crafts', 'Z']]
  await storagePage(page)
  const saved = await page.evaluate(async layers => {
    const { IndexedDbTrackRepository } = await import('/src/infrastructure/storage/indexedDbTrackRepository.ts')
    const { splitStage } = await import('/tests/fixtures/splitStage.ts')
    const { zoneLayer } = await import('/tests/fixtures/sceneryZoneLayers.ts')
    const { PAINT_SAMPLES } = await import('/src/domain/track/texturePaint.ts')
    const repository = await IndexedDbTrackRepository.open()
    const [meadow, cityscapeAppearance, desertAppearance, kidsRoomAppearance] = layers.map(([kind, sample], x) => ({
      sceneryZones: zoneLayer(kind), texturePaint: [{ x, y: 0, data: sample.repeat(PAINT_SAMPLES) }],
    }))
    const track = { ...splitStage(), environmentId: 'kids-room', ...meadow, cityscapeAppearance, desertAppearance, kidsRoomAppearance }
    const success = await repository.save(track)
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('trackforge-track-library', 1)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const stored = await new Promise((resolve, reject) => {
      const request = db.transaction('tracks').objectStore('tracks').get(track.id)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    db.close()
    const appearances = [stored, stored.cityscapeAppearance, stored.desertAppearance, stored.kidsRoomAppearance]
    return { success, road: stored.roadLayout.version, versions: appearances.map(appearance => appearance.sceneryZones.version) }
  }, layers)
  expect(saved).toEqual({ success: true, road: 1, versions: [1, 1, 1, 1] })
  await page.reload()
  const restored = await page.evaluate(async layers => {
    const { IndexedDbTrackRepository } = await import('/src/infrastructure/storage/indexedDbTrackRepository.ts')
    const { splitStage } = await import('/tests/fixtures/splitStage.ts')
    const { zoneLayer } = await import('/tests/fixtures/sceneryZoneLayers.ts')
    const { PAINT_SAMPLES } = await import('/src/domain/track/texturePaint.ts')
    const track = (await IndexedDbTrackRepository.open()).find(splitStage().id)
    const appearances = [track, track?.cityscapeAppearance, track?.desertAppearance, track?.kidsRoomAppearance]
    return { environmentId: track?.environmentId, layers: layers.map(([kind, sample], x) => ({
      kind,
      zonesMatch: JSON.stringify(appearances[x]?.sceneryZones) === JSON.stringify(zoneLayer(kind)),
      paintMatches: JSON.stringify(appearances[x]?.texturePaint) === JSON.stringify([{ x, y: 0, data: sample.repeat(PAINT_SAMPLES) }]),
    })) }
  }, layers)
  expect(restored).toEqual({ environmentId: 'kids-room', layers: layers.map(([kind]) => ({ kind, zonesMatch: true, paintMatches: true })) })
})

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
    const migrationPut = IDBObjectStore.prototype.put
    let migrationFailure
    try {
      IDBObjectStore.prototype.put = () => {
        throw new DOMException('Injected migration failure', 'QuotaExceededError')
      }
      await IndexedDbTrackRepository.open()
    } catch (error) {
      migrationFailure = error.name
    } finally {
      IDBObjectStore.prototype.put = migrationPut
    }
    const sourceIntact = localStorage.getItem('trackforge-library-v2') === raw
    const repo = await IndexedDbTrackRepository.open()
    const staleRepo = await IndexedDbTrackRepository.open()
    const before = repo.find(source.id)
    const copies = Array.from({ length: 8 }, (_, i) => ({
      ...source, id: `copy-${i}`, name: `Copy ${i}`, origin: 'imported',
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
      migrationFailure, sourceIntact,
      revision: before?.raceRevision, creator: before?.creator, terrainCells: before?.terrain.cells.length,
      levels: [before?.terrain.cells[0]?.level ?? 1, before?.terrain.cells[1]?.level],
      committed, bytes, aborted, reason, absent, removed,
      overwrite, overwriteReason, preservedOriginal, preservedLocal,
      backupMatches: backup === raw, legacyRemoved: localStorage.getItem('trackforge-library-v2') === null,
      scoresPreserved: localStorage.getItem('trackforge-highscores-v3') === 'preserve-scores',
    }
  })
  expect(result).toMatchObject({
    migrationFailure: 'QuotaExceededError', sourceIntact: true,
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

test('keeps the retired source when the migration destination changes in another repository', async ({ page }) => {
  await storagePage(page)
  const result = await page.evaluate(async () => {
    const { IndexedDbTrackRepository } = await import('/src/infrastructure/storage/indexedDbTrackRepository.ts')
    const { createStarterTrack } = await import('/src/domain/track/starterTrack.ts')
    const { createTrackSigningKey, serializeSignedTrack } = await import('/src/application/library/trackSignature.ts')
    const { parseSharedTrackImport } = await import('/src/application/library/trackImport.ts')
    const { canonicalChallengeTrack } = await import('/src/application/library/canonicalChallengeTrack.ts')
    const keys = await createTrackSigningKey()
    const original = { ...createStarterTrack('qa-course', 1), origin: 'local' }
    const frames = [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null }, { t: 5, x: 1, y: 1, angle: 0, z: 0, structureRunId: null }]
    const content = await serializeSignedTrack({ ...original, creatorChallenge: { car: 'blue', laps: 1, time: 5, frames } }, async () => keys)
    const parsed = await parseSharedTrackImport(content)
    if (!parsed.ok) throw new Error('Signed fixture rejected')
    const legacy = { ...parsed.track, id: 'qa-legacy', origin: 'imported', signedSource: parsed.signedSource,
      inboxChallengeOrigin: { owner: 'qa-account', id: `1796688000000:${'a'.repeat(64)}` } }
    const target = { ...canonicalChallengeTrack(legacy), id: 'qa-target' }
    const repo = await IndexedDbTrackRepository.open()
    if (!await repo.saveMany([legacy, target])) throw new Error('Migration fixtures not saved')
    const stale = await IndexedDbTrackRepository.open()
    const current = await IndexedDbTrackRepository.open()
    const removed = await current.remove(target.id)
    const migrated = await stale.consolidateInboxTracks([], [stale.find(legacy.id)], [stale.find(target.id)])
    const reopened = await IndexedDbTrackRepository.open()
    const sourcePresent = !!reopened.find(legacy.id)
    const targetPresent = !!reopened.find(target.id)
    const restored = await reopened.save(target)
    const retry = await reopened.consolidateInboxTracks([], [reopened.find(legacy.id)], [reopened.find(target.id)])
    const final = await IndexedDbTrackRepository.open()
    return { removed, migrated, sourcePresent, targetPresent, restored, retry,
      finalSource: !!final.find(legacy.id), finalTarget: !!final.find(target.id) }
  })
  expect(result).toEqual({ removed: true, migrated: false, sourcePresent: true, targetPresent: false,
    restored: true, retry: true, finalSource: false, finalTarget: true })
})

test('stores a split course in a versioned row and reopens both arms', async ({ page }) => {
  await storagePage(page)
  const result = await page.evaluate(async () => {
    const { IndexedDbTrackRepository } = await import('/src/infrastructure/storage/indexedDbTrackRepository.ts')
    const { splitStage } = await import('/tests/fixtures/splitStage.ts')
    const course = splitStage()
    const repo = await IndexedDbTrackRepository.open()
    const saved = await repo.save(course)
    const row = await new Promise((resolve, reject) => {
      const request = indexedDB.open('trackforge-track-library', 1)
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const query = db.transaction('tracks').objectStore('tracks').get(course.id)
        query.onsuccess = () => { db.close(); resolve(query.result) }
        query.onerror = () => { db.close(); reject(query.error) }
      }
    })
    const reopened = await IndexedDbTrackRepository.open()
    return { saved, row, split: reopened.find(course.id)?.splits?.[0]?.id }
  })
  expect(result).toMatchObject({ saved: true, row: { roadLayout: { version: 1 } }, split: 'detour' })
  expect(result.row).not.toHaveProperty('points')
})
