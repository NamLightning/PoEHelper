import { warnStorageFailure } from './safeStorage.js'
import { cacheStorage, getCache, cacheScope } from '../utils/dbCache.js'

export const SELECTED_CHARACTER_KEY = 'poehelper.selected-character.v1'

export function readSelectedCharacter(accountName, storage, game = 'poe1') {
  try {
    storage ??= cacheStorage('character', game)
    const character = JSON.parse(storage.getItem(`selected:${accountName}`) || storage.getItem(SELECTED_CHARACTER_KEY) || 'null')
    return character?.accountName === accountName && typeof character.name === 'string' && character.name
      ? character : null
  } catch { return null }
}

export function saveSelectedCharacter(character, storage, game = 'poe1') {
  try {
    storage ??= cacheStorage('character', game)
    if (!character?.name) storage.removeItem(SELECTED_CHARACTER_KEY)
    else {
      const serialized = JSON.stringify(Object.fromEntries(
        ['name', 'accountName', 'league', 'class', 'level'].map(key => [key, character[key]]),
      ))
      storage.setItem(SELECTED_CHARACTER_KEY, serialized)
      storage.setItem(`selected:${character.accountName}`, serialized)
    }
  } catch (error) { warnStorageFailure(error, storage) }
}

export async function restoreSelectedCharacter(accountName, settings = {}, load = getCache, game = 'poe1') {
  if (!accountName) return null
  const read = (store, key) => load(store, key, game)
  const [owned, legacy] = await Promise.all([
    read('character', `selected:${accountName}`), read('character', SELECTED_CHARACTER_KEY),
  ])
  const saved = [owned, legacy].find(character => character?.accountName === accountName && character?.name)
  if (saved) return saved
  // Recover a known selection if an older version erased the selection record.
  if (settings.accountName !== accountName || !settings.lastCharacterName) return null
  const name = settings.lastCharacterName
  const list = await read('character', `list:${accountName}`)
  const listed = Array.isArray(list) && list.find(character => character.name === name)
  if (listed) return { ...listed, accountName }
  const build = await read('build', `character:${cacheScope(accountName, settings.league, name)}`) ||
    await read('build', `latest:${cacheScope(accountName, settings.league)}`)
  if (build?.character?.name === name) return { ...build.character, accountName }
  return { name, accountName, league: settings.league || '' }
}

export function initialBuildTarget(search, history, character, accountName, serverBuild) {
  const stamp = value => Number(value) || Date.parse(value || '') || 0
  if (serverBuild) history = [...history, serverBuild].sort((a, b) => stamp(b.updatedAt) - stamp(a.updatedAt))
  const params = new URLSearchParams(search)
  const requested = params.get('build') || params.get('id')
  if (requested) {
    const saved = history.find(entry => entry.id === requested)
    if (saved) return savedTarget(saved, accountName)
    return { kind: 'pob', value: !params.get('build') && params.has('id') && /^[\w-]{1,100}$/.test(requested)
      ? `https://pobb.in/${requested}` : requested }
  }
  for (const entry of history) {
    const target = savedTarget(entry, accountName)
    if (target) return target
  }
  return character?.name ? { kind: 'ggg', character } : null
}

function savedTarget(entry, accountName) {
  if (entry.source === 'ggg') {
    return entry.character?.name && entry.character.accountName === accountName
      ? { kind: 'ggg', character: entry.character } : null
  }
  return { kind: 'pob', value: entry.sourceUrl || entry.code }
}
