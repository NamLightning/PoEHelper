export const stashTabToken = tab => `tab:${tab.id ?? tab.index ?? tab.name ?? tab.label}`

export function resolveStashLocation(location, tabs) {
  const tab = tabs.find(t => location.tabId != null && String(t.id) === String(location.tabId)) ||
    tabs.find(t => location.tabIndex != null && Number(t.index) === Number(location.tabIndex)) ||
    tabs.find(t => (t.name || t.label) === (location.tabName || location.tab))
  return { ...location, ...(tab ? { tabId: tab.id, tabIndex: tab.index, tabName: tab.name || tab.label, tabType: tab.type, tabColour: tab.colour ?? tab.color } : {}) }
}

export function stashLocationSelected(location, selected, tabs) {
  const value = resolveStashLocation(location, tabs)
  return selected.has(stashTabToken({ id: value.tabId ?? value.tabIndex ?? value.tabName })) || selected.has(String(value.tabName || '').trim().toLowerCase())
}

export function selectStashItems(items, tabs, selectedTabs) {
  if (!selectedTabs.length) return items
  const selected = new Set(selectedTabs.map(value => String(value).toLowerCase()))
  return items.flatMap(item => {
    const locations = (item.tabLocations?.length ? item.tabLocations : [{ tabId: item.tabId, tabIndex: item.tabIndex, tabName: item.tab, quantity: item.quantity }])
      .map(location => resolveStashLocation(location, tabs)).filter(location => stashLocationSelected(location, selected, tabs))
    if (!locations.length) return []
    const quantity = locations.reduce((sum, location) => sum + (Number(location.quantity) || 0), 0)
    return [{ ...item, tabLocations: locations, quantity, totalChaos: quantity * (Number(item.priceChaos ?? item.price) || 0) }]
  })
}

export function stashSidebarTabs(tabs, items) {
  const result = tabs.map((tab, position) => ({ ...tab, index: tab.index ?? position,
    id: tab.id ?? String(tab.index ?? position), name: tab.name || tab.label,
    label: tab.name || tab.label, colour: tab.colour ?? tab.metadata?.colour ?? tab.color, totalChaos: 0, quantity: 0 }))
    .sort((a, b) => a.index - b.index)
  for (const item of items) {
    const locations = item.tabLocations?.length ? item.tabLocations : [{ tabId: item.tabId, tabIndex: item.tabIndex, tabName: item.tab, quantity: item.quantity }]
    for (const raw of locations) {
      const location = resolveStashLocation(raw, result)
      const tab = result.find(t => String(t.id) === String(location.tabId))
      if (tab) { tab.quantity += Number(location.quantity) || 0; tab.totalChaos += (Number(location.quantity) || 0) * (Number(item.priceChaos ?? item.price) || 0) }
    }
  }
  return result
}
