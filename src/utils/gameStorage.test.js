import test from 'node:test'
import assert from 'node:assert/strict'
import { readGameSettings, saveGameSettings, readActiveGame, saveActiveGame, gameCacheKey } from './gameStorage.js'

const storage = entries => {
  const values = new Map(entries)
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
}

test('legacy settings migrate only to PoE 1 and switching retains each game selection', () => {
  const old = { accountName: 'Owner', lastCharacterName: 'Karui', league: 'Covens', activePage: 'stash' }
  const local = storage([['poestash.settings.v1', JSON.stringify(old)]])
  assert.deepEqual(readGameSettings('poe1', local), old)
  assert.equal(local.getItem('poestash.settings.v1'), null)
  assert.deepEqual(readGameSettings('poe2', local), {})
  saveGameSettings('poe2', { accountName: 'Owner', lastCharacterName: 'Warrior', league: 'Standard', activePage: 'build' }, local)
  saveActiveGame('poe2', local)
  assert.equal(readActiveGame(local), 'poe2')
  assert.equal(readGameSettings('poe1', local).lastCharacterName, 'Karui')
  saveActiveGame('poe1', local)
  assert.equal(readActiveGame(local), 'poe1')
  assert.equal(readGameSettings('poe2', local).lastCharacterName, 'Warrior')
})

test('preferences stay small, exclude payloads, and invalid game/JSON fall back safely', () => {
  const local = storage([['poestash.settings.poe2.v1', 'null'], ['poestash.activeGame', 'unknown']])
  assert.deepEqual(readGameSettings('poe2', local), {})
  assert.equal(readActiveGame(local), 'poe1')
  saveGameSettings('poe2', { accountName: 'Owner', items: ['large'], code: 'raw-build', lastCharacterName: 'x'.repeat(2000) }, local)
  const raw = local.getItem('poestash.settings.poe2.v1')
  assert.ok(raw.length < 1000)
  assert.ok(!raw.includes('items') && !raw.includes('raw-build'))
  assert.equal(gameCacheKey('poe1', 'selected:Owner'), 'poe1:selected:Owner')
  assert.equal(gameCacheKey('poe2', 'selected:Owner'), 'poe2:selected:Owner')
})

test('disabled localStorage keeps game and preference changes in RAM', t => {
  t.mock.method(console, 'warn', () => {})
  const blocked = { getItem() { throw new Error('Blocked') }, setItem() { throw new Error('Blocked') } }
  assert.doesNotThrow(() => saveGameSettings('poe2', { lastCharacterName: 'Cached' }, blocked))
  assert.equal(readGameSettings('poe2').lastCharacterName, 'Cached')
  assert.doesNotThrow(() => saveActiveGame('poe2', blocked))
  assert.equal(readActiveGame(), 'poe2')
})
