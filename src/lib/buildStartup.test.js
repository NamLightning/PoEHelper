import test from 'node:test'
import assert from 'node:assert/strict'
import { initialBuildTarget, readSelectedCharacter, restoreSelectedCharacter, saveSelectedCharacter, SELECTED_CHARACTER_KEY } from './buildStartup.js'
import { BUILD_CACHE_KEY, recentBuilds, cacheBuild } from './buildCodec.js'

const storage = entries => {
  const values = new Map([[BUILD_CACHE_KEY, JSON.stringify(entries || [])]])
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
}

test('startup sorts by updated/created timestamp, prioritizes explicit URL and revalidates linked snapshots', () => {
  const history = recentBuilds(storage([{ code: 'old', updatedAt: 10 }, { code: 'fresh', createdAt: '2026-12-23T00:00:00Z', sourceUrl: 'https://pobb.in/latest' }]))
  assert.equal(history[0].code, 'fresh')
  assert.equal(initialBuildTarget('', history, null, '').value, 'https://pobb.in/latest')
  assert.equal(initialBuildTarget('?id=explicit', history, null, '').value, 'https://pobb.in/explicit')
  assert.equal(initialBuildTarget('?build=rawCode&id=ignored', history, null, '').value, 'rawCode')
})

test('live histories re-fetch the character and cannot cross the configured account', () => {
  const character = { name: 'LatestCharacter', accountName: 'owner#1234', league: 'Standard' }
  const store = storage()
  cacheBuild('live-code', store, 'Live', '', { source: 'ggg', character })
  const history = recentBuilds(store)
  assert.deepEqual(initialBuildTarget('', history, null, character.accountName), { kind: 'ggg', character: history[0].character })
  assert.equal(initialBuildTarget('', history, null, 'other#1234'), null)
  assert.equal(initialBuildTarget(`?id=${history[0].id}`, history, null, character.accountName).kind, 'ggg')
})

test('a server record is available without browser storage and newer server data outranks stale local history', () => {
  const server = { source: 'ggg', updatedAt: '2026-12-23T06:00:00Z', character: { name: 'Live newest', accountName: 'owner#1' } }
  assert.equal(initialBuildTarget('', [], null, 'owner#1', server).character.name, 'Live newest')
  assert.equal(initialBuildTarget('', [{code:'old',updatedAt:1}], null, 'owner#1', server).kind, 'ggg')
  assert.equal(initialBuildTarget('?id=explicit', [], null, 'owner#1', server).value, 'https://pobb.in/explicit')
})

test('new snapshots replace the same character or URL without filling history with stale versions', () => {
  const store = storage(['legacy-a', 'legacy-b'])
  const character = { name: 'Live', accountName: 'owner#1' }
  cacheBuild('v1', store, 'Version 1', '', { source: 'ggg', character })
  const id = recentBuilds(store)[0].id
  cacheBuild('v2', store, 'Version 2', '', { source: 'ggg', character })
  assert.equal(recentBuilds(store).length, 3)
  assert.equal(recentBuilds(store)[0].id, id)
  assert.equal(recentBuilds(store)[0].code, 'v2')
  assert.equal(initialBuildTarget('', recentBuilds(storage(['legacy-a', 'legacy-b'])), null, '').value, 'legacy-a')
})

test('selected character restores only for its account, stores no credentials, and handles blocked storage', () => {
  const store = storage()
  saveSelectedCharacter({ name: 'Current', accountName: 'owner#1', poesessid: 'must-not-store' }, store)
  assert.equal(readSelectedCharacter('owner#1', store).name, 'Current')
  assert.equal(readSelectedCharacter('other', store), null)
  assert.ok(!store.getItem(SELECTED_CHARACTER_KEY).includes('must-not-store'))
  saveSelectedCharacter(null, store)
  assert.equal(store.getItem(SELECTED_CHARACTER_KEY), undefined)
  assert.equal(readSelectedCharacter('owner#1', store).name, 'Current')
  assert.equal(readSelectedCharacter('owner#1', { getItem() { throw Error('blocked') } }), null)
  assert.doesNotThrow(() => saveSelectedCharacter(null, { removeItem() { throw Error('blocked') } }))
})

test('header restores an account-owned selection before hints or build metadata, without API requests', async () => {
  const current = { name: 'Chosen', accountName: 'owner#1', class: 'Chieftain', league: 'Covens', level: 97 }
  const records = new Map([['selected:owner#1', current], [SELECTED_CHARACTER_KEY, { name: 'Other', accountName: 'other#2' }]])
  const load = async (_store, key) => records.get(key)
  assert.deepEqual(await restoreSelectedCharacter('owner#1', { accountName: 'owner#1', lastCharacterName: 'Stale' }, load), current)
  assert.equal(await restoreSelectedCharacter('unknown', {}, load), null)
})

test('a known last character recovers from cached character list after a legacy null write', async () => {
  const listed = { name: 'Chosen', class: 'Chieftain', level: 97, league: 'Covens' }
  const load = async (store, key) => store === 'character' && key === 'list:owner#1' ? [listed] : null
  const restored = await restoreSelectedCharacter('owner#1', { accountName: 'owner#1', lastCharacterName: 'Chosen', league: 'Covens' }, load)
  assert.deepEqual(restored, { ...listed, accountName: 'owner#1' })
  assert.equal(await restoreSelectedCharacter('other#2', { accountName: 'owner#1', lastCharacterName: 'Chosen' }, load), null)
})

test('missing metadata preserves a known name and account switching keeps each selection', async () => {
  const restored = await restoreSelectedCharacter('owner#1', { accountName: 'owner#1', lastCharacterName: 'Chosen', league: 'Covens' }, async () => null)
  assert.deepEqual(restored, { name: 'Chosen', accountName: 'owner#1', league: 'Covens' })
  const store = storage()
  saveSelectedCharacter({ name: 'One', accountName: 'owner#1' }, store)
  saveSelectedCharacter({ name: 'Two', accountName: 'owner#2' }, store)
  assert.equal(readSelectedCharacter('owner#1', store).name, 'One')
  assert.equal(readSelectedCharacter('owner#2', store).name, 'Two')
})
