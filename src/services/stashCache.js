import { clearLegacyStashCache, warnStorageFailure } from '../lib/safeStorage.js'
import { cacheScope, getCache, putCache } from '../utils/dbCache.js'
import { gameCacheKey, normalizeGame } from '../utils/gameStorage.js'

export const STASH_DATABASE = 'poestash-cache'
export const STASH_STORE = 'cache'
const STASH_KEY = 'stash'

// Connections are short lived; blocked/private-mode databases must never block the UI.
function databaseRequest(mode, value) {
  return new Promise((resolve, reject) => {
    let settled = false
    let database
    const finish = (error, result) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      database?.close()
      if (error) reject(error)
      else resolve(result)
    }
    const timeout = setTimeout(() => finish(new Error('Stash IndexedDB request timed out.')), 5000)
    try {
      const request = globalThis.indexedDB.open(STASH_DATABASE, 1)
      request.onupgradeneeded = () => {
        try {
          if (!request.result.objectStoreNames.contains(STASH_STORE)) request.result.createObjectStore(STASH_STORE)
        } catch (error) {
          request.transaction?.abort()
          finish(error)
        }
      }
      request.onerror = () => finish(request.error)
      request.onblocked = () => finish(new Error('Stash IndexedDB is blocked.'))
      request.onsuccess = () => {
        database = request.result
        if (settled) { database.close(); return }
        database.onversionchange = () => database.close()
        try {
          const transaction = database.transaction(STASH_STORE, mode)
          const store = transaction.objectStore(STASH_STORE)
          const operation = mode === 'readonly' ? store.get(STASH_KEY) : store.put(value, STASH_KEY)
          transaction.oncomplete = () => finish(null, operation.result)
          transaction.onerror = () => finish(transaction.error || operation.error)
          transaction.onabort = () => finish(transaction.error || new Error('Stash cache transaction aborted.'))
        } catch (error) { finish(error) }
      }
    } catch (error) { finish(error) }
  })
}

const timestamp = cache => {
  const value = cache?.syncedAt || cache?.lastSyncedAt || 0
  return Number(value) || Date.parse(value) || 0
}

// Injected adapters keep race/error behaviour testable without an IndexedDB library.
export function createStashCache({
  load = () => databaseRequest('readonly'),
  save = value => databaseRequest('readwrite', value),
  storage = () => globalThis.localStorage,
  delay = 250,
} = {}) {
  let memory = {}
  let revision = 0
  let hydration
  let timer
  let queue = Promise.resolve()

  const persist = () => {
    clearTimeout(timer)
    timer = undefined
    const value = memory
    queue = queue.then(async () => {
      try {
        await save(value)
        clearLegacyStashCache(storage())
        return true
      } catch (error) {
        warnStorageFailure(error)
        return false
      }
    })
    return queue
  }

  return {
    read: () => memory,
    write(value) {
      memory = value
      revision += 1
      clearTimeout(timer)
      timer = setTimeout(persist, delay)
    },
    hydrate() {
      if (hydration) return hydration
      const startRevision = revision
      hydration = (async () => {
        // Capture legacy data before another optional preference write can evict it.
        let legacy
        try {
          const local = storage()
          for (const key of ['poe.stash.cache.v2', 'poe.stash.cache.v1']) {
            try {
              const candidate = JSON.parse(local.getItem(key) || 'null')
              if (candidate && typeof candidate === 'object' && !Array.isArray(candidate) &&
                  (!legacy || timestamp(candidate) > timestamp(legacy))) legacy = candidate
            } catch (error) { console.warn('Could not read legacy stash cache.', error) }
          }
        } catch (error) { console.warn('Could not read legacy stash cache.', error) }
        let stored
        try { stored = await load() } catch (error) { warnStorageFailure(error) }
        const candidate = legacy && (!stored || timestamp(legacy) > timestamp(stored)) ? legacy : stored
        // A sync completed while the database was opening: keep its newer RAM state.
        if (revision === startRevision && candidate && typeof candidate === 'object' && !Array.isArray(candidate)) memory = candidate
        if (legacy) await persist() // Remove old keys only after the migration commits.
        return memory
      })()
      return hydration
    },
    flush: persist,
  }
}

let activeScope = ''
let activeGame = 'poe1'
const caches = new Map()
function scopedCache(key, game = activeGame) {
  const id = gameCacheKey(game, key)
  if (!caches.has(id)) caches.set(id, createStashCache({
    load: async () => {
      const saved = await getCache('stash', key, game)
      if (saved !== undefined) return saved
      if (game !== 'poe1') return undefined
      const claimed = await getCache('meta', 'legacy-stash-owner')
      if (claimed && claimed !== key) return undefined
      const legacy = await getCache('meta', 'poe.stash.cache.v2') || await getCache('meta', 'poe.stash.cache.v1') || await databaseRequest('readonly').catch(() => undefined)
      if (legacy?.tabs) {
        await putCache('stash', key, legacy, timestamp(legacy))
        await putCache('meta', 'legacy-stash-owner', key)
        return legacy
      }
    },
    save: async value => {
      if (!await putCache('stash', key, value, timestamp(value), game)) throw new Error('Stash saved in RAM only.')
    },
  }))
  return caches.get(id)
}
export async function setStashScope(account, league, game = 'poe1') {
  const key = cacheScope(account, league)
  activeGame = normalizeGame(game)
  activeScope = key
  return scopedCache(key, activeGame).hydrate()
}
export const readStashCache = () => scopedCache(activeScope).read()
export const writeStashCache = value => scopedCache(activeScope).write(value)
export const hydrateStashCache = () => scopedCache(activeScope).hydrate()
export const flushStashCache = () => scopedCache(activeScope).flush()
