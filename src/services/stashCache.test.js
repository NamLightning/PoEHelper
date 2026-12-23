import test from 'node:test'
import assert from 'node:assert/strict'
import { createStashCache } from './stashCache.js'
import { setStorageItem } from '../lib/safeStorage.js'

function localStorageMock(entries = []) {
  const values = new Map(entries)
  return {
    get length() { return values.size },
    key: index => [...values.keys()][index],
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
}

test('large stash persists without localStorage writes or truncating tabs/items', async () => {
  const local = localStorageMock()
  local.setItem = () => { throw new DOMException('Full', 'QuotaExceededError') }
  let stored
  const cache = createStashCache({ load: async () => stored, save: async value => { stored = structuredClone(value) }, storage: () => local })
  const tabs = ['Currency', 'Map', 'Essence', 'Bán', 'Gem', '1', '2', '3', '6'].map((name, index) => ({ id: String(index), name }))
  const data = { tabs, pricedItems: [{ id: 'large', description: 'x'.repeat(6 * 1024 * 1024) }], syncedAt: 123 }
  cache.write(data)
  assert.equal(await cache.flush(), true)
  const reopened = createStashCache({ load: async () => stored, storage: () => local })
  assert.deepEqual(await reopened.hydrate(), data)
})

test('migration restores newest legacy data then removes only obsolete stash keys after commit', async () => {
  const local = localStorageMock([
    ['poe.stash.cache.v1', JSON.stringify({ tabs: ['old'], syncedAt: 1 })],
    ['poe.stash.cache.v2', JSON.stringify({ tabs: ['new'], pricedItems: [1, 2], syncedAt: 3 })],
    ['keep-preference', 'keep'],
  ])
  const cache = createStashCache({ storage: () => local, load: async () => ({ syncedAt: 2 }), save: async data => {
    assert.equal(local.getItem('poe.stash.cache.v2') !== null, true)
    assert.deepEqual(data.pricedItems, [1, 2])
  } })
  assert.deepEqual((await cache.hydrate()).tabs, ['new'])
  assert.equal(local.getItem('poe.stash.cache.v1'), null)
  assert.equal(local.getItem('poe.stash.cache.v2'), null)
  assert.equal(local.getItem('keep-preference'), 'keep')
})

test('late database hydration cannot overwrite a new sync and writes are coalesced', async () => {
  let resolveLoad
  const saves = []
  const cache = createStashCache({ load: () => new Promise(resolve => { resolveLoad = resolve }), save: async value => saves.push(value), storage: () => localStorageMock() })
  const hydrated = cache.hydrate()
  cache.write({ tabs: [1], syncedAt: 2 })
  cache.write({ tabs: [1, 2], syncedAt: 3 })
  resolveLoad({ tabs: ['stale'], syncedAt: 1 })
  assert.deepEqual((await hydrated).tabs, [1, 2])
  await cache.flush()
  assert.equal(saves.length, 1)
  assert.deepEqual(saves[0].tabs, [1, 2])
})

test('IndexedDB unavailable or full warns but keeps all RAM data', async t => {
  const warnings = t.mock.method(console, 'warn', () => {})
  const cache = createStashCache({ load: async () => { throw new Error('Blocked') }, save: async () => { throw new DOMException('Full', 'QuotaExceededError') }, storage: () => localStorageMock() })
  await cache.hydrate()
  cache.write({ tabs: [1, 2, 3], pricedItems: [4, 5] })
  assert.equal(await cache.flush(), false)
  assert.deepEqual(cache.read(), { tabs: [1, 2, 3], pricedItems: [4, 5] })
  assert.ok(warnings.mock.callCount() >= 2)
})

test('quota failure on small preferences cleans legacy stash caches and never throws', t => {
  t.mock.method(console, 'warn', () => {})
  const local = localStorageMock([['poe.stash.cache.v1', 'old'], ['poe.stash.cache.v2', 'old'], ['other', 'keep']])
  local.setItem = () => { throw new DOMException('Full', 'QuotaExceededError') }
  assert.equal(setStorageItem('small', 'value', local), false)
  assert.equal(local.getItem('poe.stash.cache.v1'), null)
  assert.equal(local.getItem('poe.stash.cache.v2'), null)
  assert.equal(local.getItem('other'), 'keep')
})

test('failed migration keeps legacy data for recovery when IndexedDB is disabled', async t => {
  t.mock.method(console, 'warn', () => {})
  const local = localStorageMock([['poe.stash.cache.v2', JSON.stringify({ tabs: ['saved'], syncedAt: 1 })]])
  const cache = createStashCache({ load: async () => null, save: async () => { throw new Error('Disabled') }, storage: () => local })
  assert.deepEqual((await cache.hydrate()).tabs, ['saved'])
  assert.notEqual(local.getItem('poe.stash.cache.v2'), null)
})
