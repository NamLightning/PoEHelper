import { warnStorageFailure } from '../lib/safeStorage.js'
import { gameCacheKey, normalizeGame, readGameSettings, saveGameSettings } from './gameStorage.js'

export const DB_NAME = 'poestash_db'
export const STORES = ['character', 'build', 'stash', 'meta']
const memory = new Map()
const pending = new Map()
const slot = (store, key) => `${store}:${key}`
let opening

function openDatabase() {
  if (opening) return opening
  opening = new Promise((resolve, reject) => {
    let request, expired = false
    const timer = setTimeout(() => { expired = true; reject(new Error('IndexedDB timed out')) }, 4000)
    const fail = error => { clearTimeout(timer); reject(error) }
    try {
      request = globalThis.indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => {
        try { for (const name of STORES) if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name) }
        catch (error) { request.transaction?.abort(); fail(error) }
      }
      request.onblocked = () => { expired = true; fail(new Error('IndexedDB blocked')) }
      request.onerror = () => fail(request.error)
      request.onsuccess = () => {
        clearTimeout(timer)
        if (expired) { request.result.close(); return }
        request.result.onversionchange = () => { request.result.close(); opening = null }
        resolve(request.result)
      }
    } catch (error) { fail(error) }
  })
  return opening
}

export const peekCache = (store, key, game = 'poe1') => memory.get(slot(store, gameCacheKey(game, key)))?.value
export const peekSyncedAt = (store, key, game = 'poe1') => memory.get(slot(store, gameCacheKey(game, key)))?.syncedAt || 0

export async function getCache(store, key, game = 'poe1') {
  game = normalizeGame(game)
  const prefixed = gameCacheKey(game, key)
  const id = slot(store, prefixed)
  if (memory.has(id)) return memory.get(id)?.value
  try {
    const db = await openDatabase()
    const { record, legacyRecord } = await new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readonly'), request = tx.objectStore(store).get(prefixed)
      const legacy = game === 'poe1' ? tx.objectStore(store).get(key) : null
      tx.oncomplete = () => resolve({ record: request.result || legacy?.result, legacyRecord: !request.result && !!legacy?.result })
      tx.onerror = () => reject(tx.error || request.error)
      tx.onabort = () => reject(tx.error)
    })
    // A manual sync can finish while this read is pending.
    if (!memory.has(id) && record) {
      memory.set(id, record)
      // Adopt legacy PoE 1 records without ever exposing them to PoE 2.
      if (legacyRecord) await putCache(store, key, record.value, record.syncedAt, game)
    }
  } catch (error) { console.warn('IndexedDB read unavailable; using RAM.', error) }
  return peekCache(store, key, game)
}

export async function putCache(store, key, value, syncedAt = Date.now(), game = 'poe1') {
  game = normalizeGame(game)
  const prefixed = gameCacheKey(game, key)
  const record = { value, syncedAt }
  memory.set(slot(store, prefixed), record)
  const meta = { syncedAt, store, key, game }
  memory.set(slot('meta', gameCacheKey(game, `${store}:${key}`)), { value: meta, syncedAt })
  try {
    const db = await openDatabase()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(store === 'meta' ? ['meta'] : [store, 'meta'], 'readwrite')
      tx.objectStore(store).put(record, prefixed)
      if (store !== 'meta') tx.objectStore('meta').put({ value: meta, syncedAt }, gameCacheKey(game, `${store}:${key}`))
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
    return true
  } catch (error) { warnStorageFailure(error); return false }
}

export const cacheScope = (account = '', league = '', character = '') => JSON.stringify([account.trim(), league, character])

export async function cachedImage(url) {
  const key = `image:${url}`
  let blob = await getCache('build', key)
  if (!blob) {
    const response = await fetch(url, { cache: 'no-store' })
    if (!response.ok) throw new Error('Passive icon unavailable')
    blob = await response.blob()
    await putCache('build', key, blob)
  }
  return URL.createObjectURL(blob)
}

// Synchronous adapters are for existing codecs only; all persistence goes to IDB.
export const cacheStorage = (store, game = 'poe1') => ({
  getItem: key => { const value = peekCache(store, key, game); return value == null ? null : JSON.stringify(value) },
  setItem: (key, text) => { void putCache(store, key, JSON.parse(text), Date.now(), game) },
  removeItem: key => { void putCache(store, key, null, Date.now(), game) },
})

export async function cachedFetch(url, options = {}, { store = 'meta', refresh = false, scope = '', game = 'poe1' } = {}) {
  const normalized = new URL(url, globalThis.location?.origin || 'http://localhost')
  game = normalizeGame(game)
  if (game === 'poe2' && !normalized.pathname.startsWith('/api/poe2/')) throw new Error('PoE 2 integration is not available for this endpoint.')
  normalized.searchParams.delete('_t')
  refresh ||= ['1', 'true'].includes(normalized.searchParams.get('refresh'))
  normalized.searchParams.delete('refresh')
  const key = `http:${scope}:${normalized.pathname}${normalized.search}:${options.body || ''}`
  const requestKey = gameCacheKey(game, key)
  let cached = refresh ? undefined : await getCache(store, key, game)
  if (!refresh && cached === undefined && store !== 'meta') {
    cached = await getCache('meta', key, game)
    if (cached !== undefined) await putCache(store, key, cached, Date.now(), game)
  }
  if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (cached !== undefined) return new Response(JSON.stringify(cached), { headers: { 'Content-Type': 'application/json' } })
  // Share requests without sharing a subscriber's AbortSignal (StrictMode/unmount).
  if (!pending.has(requestKey)) pending.set(requestKey, (async () => {
    const response = await fetch(url, { ...options, signal: undefined, cache: 'no-store' })
    const text = await response.text()
    if (response.ok) {
      try { await putCache(store, key, JSON.parse(text), Date.now(), game) } catch { /* Not a JSON response. */ }
    }
    return { text, status: response.status, headers: [...response.headers] }
  })().finally(() => pending.delete(requestKey)))
  const result = await pending.get(requestKey)
  if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  return new Response(result.text, { status: result.status, headers: result.headers })
}

let migration
export function initializeCache() {
  return migration ??= (async () => {
    // Migrate app-owned bulky localStorage keys once; never touch other apps' keys.
    try {
      const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
      for (const key of keys) {
        if (/^poestash\.(?:activeGame|settings(?:\.(?:poe1|poe2))?\.v1)$/.test(key || '') || !/^(?:poe\.|poehelper\.|poestash\.)/.test(key || '')) continue
        try {
          const value = JSON.parse(localStorage.getItem(key))
          const store = /builds/.test(key) ? 'build' : /selected-character/.test(key) ? 'character' : 'meta'
          if (await getCache(store, key) === undefined && !await putCache(store, key, value)) continue
          localStorage.removeItem(key)
        } catch (error) { console.warn('Could not migrate browser cache.', key, error) }
      }
    } catch (error) { console.warn('localStorage unavailable; using IndexedDB/RAM.', error) }
    await Promise.all([getCache('build', 'poehelper.builds.v1'), getCache('character', 'poehelper.selected-character.v1')])
  })()
}

export const readSettings = () => readGameSettings('poe1')
export const saveSettings = patch => saveGameSettings('poe1', patch)
