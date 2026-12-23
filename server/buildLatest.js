import { readFile, writeFile, rename } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { normalizePobbinUrl } from '../shared/buildInput.js'

export const LATEST_BUILD_PATH = path.resolve('build.latest.local.json')

export async function readLatestBuild(accountName, file = LATEST_BUILD_PATH) {
  try {
    const record = JSON.parse(await readFile(file, 'utf8'))
    return record.accountName === accountName && record.schemaVersion === 1 ? record : null
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null
    throw error
  }
}

export async function saveLatestBuild(accountName, value, file = LATEST_BUILD_PATH) {
  if (value.accountName && value.accountName !== accountName) throw new Error('Account changed while saving build. Reload and try again.')
  const source = value.source === 'ggg' ? 'ggg' : 'pob'
  const character = Object.fromEntries(['name', 'class', 'league', 'level'].map(key => [key, value.character?.[key]]))
  if (source === 'ggg' && (!character.name || character.name.length > 64)) throw new Error('Invalid character name.')
  const code = typeof value.code === 'string' ? value.code.trim() : ''
  if (source === 'pob' && (!code || code.length > 512 * 1024 || !/^[A-Za-z0-9+/_=-]+$/.test(code))) throw new Error('Invalid PoB code.')
  const previous = await readLatestBuild(accountName, file)
  const record = { schemaVersion: 1, accountName, source, character: { ...character, accountName },
    updatedAt: new Date().toISOString(),
    ...(source === 'pob' ? { code, sourceUrl: normalizePobbinUrl(value.sourceUrl || '') || '' } : {}),
  }
  // GGG is fetched again on restore; never store its exported XML as a default.
  const temp = `${file}.${randomUUID()}.tmp`
  await writeFile(temp, JSON.stringify(record), { mode: 0o600 })
  await rename(temp, file)
  return { ...record, previousUpdatedAt: previous?.updatedAt }
}

export function chooseStartupCharacter(characters, league) {
  const matching = league ? characters.filter(character => character.league === league) : characters
  // GGG's list has no last-updated timestamp. Never call its first entry "latest".
  return matching.length === 1 ? matching[0] : null
}
