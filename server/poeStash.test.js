import test from 'node:test'
import assert from 'node:assert/strict'
import { collectStashTabs, aggregateStashItems } from './poeStash.js'
import { stashSidebarTabs, selectStashItems, stashTabToken } from '../src/lib/stashTabs.js'

test('sync fetches every tab including normal/numeric tabs in real index order and keeps colours', async () => {
  const names = ['Currency', 'Map', 'Essence', 'Bán', 'Gem', '1', '2', '3', '6']
  const tabs = names.map((n, i) => ({ n, i: i < 5 ? i : i + 2, type: i < 5 ? 'PremiumStash' : 'NormalStash', colour: {r: i,g: 10,b: 20} }))
  const calls = []
  const result = await collectStashTabs({ tabs: [...tabs].reverse(), items: [{ name: 'Orb', stackSize: 1 }] }, async i => {
    calls.push(i)
    return { items: [{ name: 'Orb', stackSize: i + 1 }] }
  }, async () => {})
  assert.equal(result.tabs.length, 9)
  assert.deepEqual(result.tabs.map(t => t.name), names)
  assert.deepEqual(calls, tabs.slice(1).map(t => t.i))
  assert.equal(result.rawItems.at(-1).tab, '6')
  assert.equal(result.rawItems.at(-1).tabIndex, 10)
  assert.deepEqual(result.tabs.at(-1).colour, {r:8,g:10,b:20})
  const items = aggregateStashItems(result.rawItems.map(i => ({...i,priceChaos:2})), 200)
  assert.equal(items[0].tabLocations.length, 9)
  const sidebar = stashSidebarTabs(result.tabs, items)
  assert.equal(sidebar.length, 9)
  assert.equal(sidebar.reduce((s,t)=>s+t.quantity,0),items[0].quantity)
  assert.equal(sidebar.reduce((s,t)=>s+t.totalChaos,0),items[0].totalChaos)
  assert.equal(selectStashItems(items, result.tabs, [stashTabToken(result.tabs.at(-1))])[0].quantity, 11)
})

test('filter uses selected location quantities, preserves duplicate names by ID and displays actual names', () => {
  const tabs = [{id:'a',index:0,name:'1'}, {id:'b',index:3,name:'1'}]
  const items = [{name:'Orb of Scouring',quantity:646,priceChaos:1,tabLocations:[{tabId:'a',tabName:'1',quantity:642},{tabId:'b',tabName:'1',quantity:4}]}]
  assert.equal(stashSidebarTabs(tabs,items).length,2)
  const filtered = selectStashItems(items,tabs,['tab:b'])
  assert.equal(filtered[0].quantity,4)
  assert.equal(filtered[0].totalChaos,4)
  assert.equal(filtered[0].tabLocations.length,1)
  assert.equal(selectStashItems(items,tabs,[])[0].quantity,646)
})

test('folder entries are listed without fetching folder contents; absent metadata never fabricates five tabs', async () => {
  const calls=[]
  const result=await collectStashTabs({tabs:[{i:0,n:'Folder',type:'Folder'},{i:5,n:'2',type:'NormalStash'}]},async i=>{calls.push(i);return {items:[]}},async()=>{})
  assert.deepEqual(calls,[5])
  assert.equal(result.tabs.length,2)
  await assert.rejects(collectStashTabs({},async()=>{}), /metadata/)
})
