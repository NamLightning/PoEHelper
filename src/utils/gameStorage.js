import { warnStorageFailure } from '../lib/safeStorage.js'

export const normalizeGame = game => game === 'poe2' ? 'poe2' : 'poe1'
export const gameCacheKey = (game, key) => `${normalizeGame(game)}:${key}`
const SETTINGS_FIELDS = ['accountName', 'lastCharacterName', 'league', 'activePage', 'activeTabId']
const preferences = new Map()
let activeGame

function settingsObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

export function readGameSettings(game = 'poe1', storage) {
  game = normalizeGame(game)
  if (!storage && preferences.has(game)) return preferences.get(game)
  let value = {}
  try {
    storage ??= globalThis.localStorage
    const key = `poestash.settings.${game}.v1`
    const text = storage.getItem(key)
    const legacy = !text && game === 'poe1' ? storage.getItem('poestash.settings.v1') : null
    value = settingsObject(JSON.parse(text || legacy || '{}'))
    if (legacy) {
      storage.setItem(key, JSON.stringify(value))
      storage.removeItem('poestash.settings.v1')
    }
  } catch (error) { console.warn('Could not restore game preferences; using RAM.', error) }
  preferences.set(game, value)
  return value
}

export function saveGameSettings(game, patch, storage) {
  game = normalizeGame(game)
  const combined = { ...readGameSettings(game, storage), ...patch }
  const value = Object.fromEntries(SETTINGS_FIELDS.map(key => [key, String(combined[key] || '').slice(0, 500)]))
  preferences.set(game, value)
  try { (storage || globalThis.localStorage).setItem(`poestash.settings.${game}.v1`, JSON.stringify(value)) }
  catch (error) { warnStorageFailure(error, storage) }
}

export function readActiveGame(storage) {
  if (!storage && activeGame) return activeGame
  try { activeGame = normalizeGame((storage || globalThis.localStorage).getItem('poestash.activeGame')) }
  catch { activeGame = 'poe1' }
  return activeGame
}

export function saveActiveGame(game, storage) {
  activeGame = normalizeGame(game)
  try { (storage || globalThis.localStorage).setItem('poestash.activeGame', activeGame) }
  catch (error) { warnStorageFailure(error, storage) }
}
