import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { readLatestBuild, saveLatestBuild, chooseStartupCharacter } from './buildLatest.js'

test('fresh sessions read the persisted source for the configured account, without GGG XML or credentials', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'poestash-latest-'))
  const file = path.join(directory, 'latest.json')
  try {
    assert.equal(await readLatestBuild('owner#1', file), null)
    await saveLatestBuild('owner#1', { source: 'ggg', character: { name: 'Current', league: 'Test', poesessid: 'secret' }, code: 'old-export', poesessid: 'secret' }, file)
    const record = await readLatestBuild('owner#1', file)
    assert.equal(record.character.name, 'Current')
    assert.ok(Number.isFinite(Date.parse(record.updatedAt)))
    const contents = await readFile(file, 'utf8')
    assert.ok(!contents.includes('secret') && !contents.includes('old-export'))
    assert.equal(await readLatestBuild('other#1', file), null)
    await saveLatestBuild('owner#1', { source: 'pob', code: 'freshCode', sourceUrl: 'https://pobb.in/fresh', character: { name: 'Imported newest' } }, file)
    assert.equal((await readLatestBuild('owner#1', file)).sourceUrl, 'https://pobb.in/fresh')
    await assert.rejects(saveLatestBuild('owner#1', { accountName: 'other#1' }, file), /Account changed/)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('bootstrap only chooses a unique character in the active league; never guesses chronology from array order', () => {
  const characters = [{ name: 'First', league: 'Standard' }, { name: 'Current', league: 'Covens' }]
  assert.equal(chooseStartupCharacter(characters, 'Covens').name, 'Current')
  assert.equal(chooseStartupCharacter(characters, ''), null)
  assert.equal(chooseStartupCharacter(characters, 'Unknown'), null)
  assert.equal(chooseStartupCharacter([...characters, { name: 'Another', league: 'Covens' }], 'Covens'), null)
})
