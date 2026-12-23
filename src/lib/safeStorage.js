export function clearLegacyStashCache(storage) {
  try {
    storage ??= globalThis.localStorage
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
    for (const key of keys) {
      if (/^poe\.stash\.cache\.v\d+$/.test(key || '')) storage.removeItem(key)
    }
  } catch (error) {
    console.warn('Could not remove legacy stash cache.', error)
  }
}

export function warnStorageFailure(error, storage) {
  console.warn('Could not persist browser cache; continuing with data in memory.', error)
  if (error?.name === 'QuotaExceededError' || error?.code === 22 || error?.code === 1014) {
    clearLegacyStashCache(storage)
  }
}

export function setStorageItem(key, value, storage) {
  try {
    storage ??= globalThis.localStorage
    storage.setItem(key, value)
    return true
  } catch (error) {
    warnStorageFailure(error, storage)
    return false
  }
}
