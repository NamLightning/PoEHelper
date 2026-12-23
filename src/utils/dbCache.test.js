import test from 'node:test'
import assert from 'node:assert/strict'

Object.defineProperty(globalThis, 'indexedDB', { configurable: true, writable: true, value: undefined })

let sequence = 0
const freshModule = () => import(`./dbCache.js?test=${++sequence}`)

function browserDatabase(t) {
  const stores = new Map()
  let reads = 0
  const database = {
    objectStoreNames: { contains: name => stores.has(name) },
    createObjectStore: name => stores.set(name, new Map()),
    close() {},
    transaction() {
      const tx = { objectStore: name => ({
        get(key) { reads++; return { result: structuredClone(stores.get(name)?.get(key)) } },
        put(value, key) { stores.get(name).set(key, structuredClone(value)); return {} },
      }) }
      setImmediate(() => tx.oncomplete?.())
      return tx
    },
  }
  t.mock.property(globalThis, 'indexedDB', { open(name, version) {
    assert.equal(name, 'poestash_db'); assert.equal(version, 1)
    const request = { result: database }
    setImmediate(() => { request.onupgradeneeded?.(); request.onsuccess?.() })
    return request
  } })
  return { stores, reads: () => reads }
}

test('F5 restores complete records from all four stores and keeps sync metadata', async t => {
  const { stores } = browserDatabase(t)
  const first = await freshModule()
  const scope = first.cacheScope('account#1234', 'League', 'Character')
  const stash = { tabs: Array.from({ length: 12 }, (_, id) => ({ id })), items: [{ description: 'x'.repeat(6 * 1024 * 1024) }] }
  await first.putCache('stash', scope, stash, 12345)
  await first.putCache('character', scope, { name: 'Character' }, 23456)
  await first.putCache('build', scope, { tree: { nodes: [1, 65536] } }, 34567)
  const refreshed = await freshModule()
  assert.deepEqual(await refreshed.getCache('stash', scope), stash)
  assert.deepEqual(await refreshed.getCache('character', scope), { name: 'Character' })
  assert.deepEqual(await refreshed.getCache('build', scope), { tree: { nodes: [1, 65536] } })
  assert.equal((await refreshed.getCache('meta', `stash:${scope}`)).syncedAt, 12345)
  assert.deepEqual([...stores.keys()], ['character', 'build', 'stash', 'meta'])
})

test('cached requests survive a fresh module without API calls; manual failure retains previous data', async t => {
  browserDatabase(t)
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return calls === 2
      ? new Response('{"error":"rate limit"}', { status: 429 })
      : new Response(JSON.stringify({ version: calls }), { headers: { 'Content-Type': 'application/json' } })
  })
  const first = await freshModule()
  assert.deepEqual(await (await first.cachedFetch('/api/build/data?_t=1')).json(), { version: 1 })
  const refreshed = await freshModule()
  assert.deepEqual(await (await refreshed.cachedFetch('/api/build/data?_t=2')).json(), { version: 1 })
  assert.equal(calls, 1)
  assert.equal((await refreshed.cachedFetch('/api/build/data', {}, { refresh: true })).status, 429)
  assert.deepEqual(await (await refreshed.cachedFetch('/api/build/data')).json(), { version: 1 })
  assert.equal(calls, 2)
  assert.deepEqual(await (await refreshed.cachedFetch('/api/build/data', {}, { refresh: true })).json(), { version: 3 })
})

test('account/league/character scopes are isolated and simultaneous cache misses share one request', async t => {
  browserDatabase(t)
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ id: ++calls })))
  const cache = await freshModule()
  const a = cache.cacheScope('A', 'Standard', 'One'), b = cache.cacheScope('A', 'League', 'Two')
  await Promise.all([cache.cachedFetch('/api/data', {}, { scope: a }), cache.cachedFetch('/api/data', {}, { scope: a })])
  assert.equal(calls, 1)
  const other = await cache.cachedFetch('/api/data', {}, { scope: b })
  assert.deepEqual(await other.json(), { id: 2 })
})

test('storage denial preserves full data in RAM and cached fetch still avoids repeat calls', async t => {
  t.mock.property(globalThis, 'indexedDB', { open() { throw new DOMException('Denied', 'SecurityError') } })
  t.mock.method(console, 'warn', () => {})
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response('{"items":[1,2,3]}') })
  const cache = await freshModule()
  assert.equal(await cache.putCache('build', 'current', { code: 'saved' }), false)
  assert.deepEqual(await cache.getCache('build', 'current'), { code: 'saved' })
  await cache.cachedFetch('/api/data')
  assert.deepEqual(await (await cache.cachedFetch('/api/data')).json(), { items: [1, 2, 3] })
  assert.equal(calls, 1)
})

test('game prefixes isolate character/build/stash/meta even for identical account scopes', async t => {
  const { stores } = browserDatabase(t)
  const cache = await freshModule()
  for (const store of ['character', 'build', 'stash', 'meta']) {
    await cache.putCache(store, 'same-account-league', { source: 'one' }, 100, 'poe1')
    await cache.putCache(store, 'same-account-league', { source: 'two' }, 200, 'poe2')
  }
  const reload = await freshModule()
  for (const store of ['character', 'build', 'stash', 'meta']) {
    assert.deepEqual(await reload.getCache(store, 'same-account-league', 'poe1'), { source: 'one' })
    assert.deepEqual(await reload.getCache(store, 'same-account-league', 'poe2'), { source: 'two' })
    assert.ok(stores.get(store).has('poe1:same-account-league'))
    assert.ok(stores.get(store).has('poe2:same-account-league'))
  }
})

test('legacy records belong only to PoE 1; PoE 2 rejects PoE 1 API paths before fetching', async t => {
  const { stores } = browserDatabase(t)
  const cache = await freshModule()
  await cache.putCache('build', 'init', {})
  stores.get('build').set('legacy', { value: { source: 'old PoE 1' }, syncedAt: 123 })
  assert.equal(await cache.getCache('build', 'legacy', 'poe2'), undefined)
  assert.deepEqual(await cache.getCache('build', 'legacy', 'poe1'), { source: 'old PoE 1' })
  assert.ok(stores.get('build').has('poe1:legacy'))
  assert.equal(await cache.getCache('build', 'legacy', 'poe2'), undefined)
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => { requests++; throw new Error('Should not fetch') })
  await assert.rejects(cache.cachedFetch('/api/stash/sync', {}, { game: 'poe2' }), /PoE 2 integration/)
  await assert.rejects(cache.cachedFetch('/api/build/character', {}, { game: 'poe2' }), /PoE 2 integration/)
  assert.equal(requests, 0)
})
