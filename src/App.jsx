import { lazy, Suspense, useEffect, useState } from 'react'
import Topbar from './components/Topbar'
import WealthChartCard from './components/WealthChartCard'
import GoalCard from './components/GoalCard'
import MethodGrid from './components/MethodGrid'
import AccountSettingsModal from './components/AccountSettingsModal'
import { MarketView, StashView } from './components/SectionViews'
import { CONTEXTS, createSnapshot, totalOf } from './data/mock'
import { recordPoeCooldown } from './lib/poeCooldown.js'
import { readStashCache, writeStashCache } from './services/stashService'
import { readSelectedCharacter, restoreSelectedCharacter, saveSelectedCharacter } from './lib/buildStartup'
import { initializeCache, cachedFetch, getCache, putCache, readSettings, saveSettings, cacheScope } from './utils/dbCache.js'
import { setStashScope, flushStashCache } from './services/stashCache.js'
import { readActiveGame, saveActiveGame, normalizeGame } from './utils/gameStorage.js'
import Poe2Workspace from './components/Poe2Workspace.jsx'

const fetch = cachedFetch

const BuildView = lazy(() => import('./components/BuildView'))

function cacheTimestamp(value) {
  const numeric = Number(value)
  if (Number.isFinite(numeric) && numeric > 0) return numeric
  const parsed = Date.parse(String(value || ''))
  return Number.isFinite(parsed) ? parsed : 0
}

export default function App() {
  const [activeGame, setActiveGame] = useState(readActiveGame)
  const [gameSwitching, setGameSwitching] = useState(false)

  async function switchGame(value) {
    const game = normalizeGame(value)
    if (game === activeGame || gameSwitching) return
    setGameSwitching(true)
    try {
      if (activeGame === 'poe1' && Array.isArray(readStashCache().tabs)) await flushStashCache()
      saveActiveGame(game)
      setActiveGame(game)
    } finally { setGameSwitching(false) }
  }

  return activeGame === 'poe2'
    ? <Poe2Workspace onGameChange={switchGame} gameSwitching={gameSwitching} />
    : <Poe1Workspace onGameChange={switchGame} gameSwitching={gameSwitching} />
}

function Poe1Workspace({ onGameChange, gameSwitching }) {
  const [nav, setNav] = useState(() => /[?&](?:id|build)=/.test(window.location.search) ? 'build' : readSettings().activePage || 'home')
  const [query, setQuery] = useState('')
  const contextId = 'covens'
  const [goalTab, setGoalTab] = useState('goal')
  const [syncedAt, setSyncedAt] = useState(() => Date.now() - 12 * 60 * 1000)
  const [now, setNow] = useState(() => Date.now())
  const [syncing, setSyncing] = useState(false)
  const [snapshot, setSnapshot] = useState(createSnapshot)
  const [marketRate, setMarketRate] = useState(null)
  const [marketRateError, setMarketRateError] = useState('')
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false)
  const [accountName, setAccountName] = useState(() => readSettings().accountName || '')
  const [selectedCharacter, setSelectedCharacter] = useState(() => readSelectedCharacter(readSettings().accountName || ''))
  const [accountReady, setAccountReady] = useState(false)
  const [startupReady, setStartupReady] = useState(false)
  const [latestBuild, setLatestBuild] = useState(null)
  const [startupError, setStartupError] = useState('')
  const [selectedLeague, setSelectedLeague] = useState(() => readSettings().league || '')
  const [marketLeague, setMarketLeague] = useState('')
  const [storageReady, setStorageReady] = useState(false)
  const [stashItems, setStashItems] = useState(() => readStashCache().pricedItems || [])
  const [stashTabs, setStashTabs] = useState(() => readStashCache().tabs || [])
  const [selectedTabs, setSelectedTabs] = useState(() => readStashCache().selectedTabs || [])
  const [lastStashSyncedAt, setLastStashSyncedAt] = useState(() => {
    const cache = readStashCache()
    return cacheTimestamp(cache.lastSyncedAt || cache.syncedAt)
  })
  const [stashSyncStatusText, setStashSyncStatusText] = useState(() => readStashCache().syncStatusText || '')
  const [stashCacheReady, setStashCacheReady] = useState(false)

  const context = CONTEXTS.find((item) => item.id === contextId) ?? CONTEXTS[2]
  const activeLeague = selectedCharacter?.league || selectedLeague || marketRate?.league || context.priceLabel.split(',')[0]
  const stashAccountName = String(accountName || '').split('#')[0].trim()
  const total = totalOf(snapshot) * context.factor
  const sessionGain = snapshot.sessionGain * context.factor
  const perHour = sessionGain / (snapshot.sessionMs / 3_600_000)
  const series = snapshot.series.map((point) => ({
    ...point,
    value: Math.round(point.value * context.factor * 10) / 10,
  }))

  useEffect(() => {
    let active = true
    initializeCache().finally(() => { if (active) setStorageReady(true) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!storageReady || !accountReady) return
    saveSettings({ accountName, lastCharacterName: selectedCharacter?.name || '', league: activeLeague,
      activePage: nav, ...(stashCacheReady ? { activeTabId: selectedTabs[0] || '' } : {}) })
  }, [storageReady, accountReady, accountName, selectedCharacter?.name, activeLeague, nav, selectedTabs, stashCacheReady])

  useEffect(() => {
    if (accountReady && accountName && marketLeague) void putCache('meta', `market-league:${accountName}`, marketLeague)
  }, [accountReady, accountName, marketLeague])

  useEffect(() => {
    if (!stashCacheReady) return
    writeStashCache({ ...readStashCache(), pricedItems: stashItems, tabs: stashTabs,
      selectedTabs, syncedAt: lastStashSyncedAt, syncStatusText: stashSyncStatusText })
  }, [stashCacheReady, lastStashSyncedAt, selectedTabs, stashItems, stashSyncStatusText, stashTabs])

  useEffect(() => {
    if (!storageReady || !accountReady || !startupReady) return
    let active = true
    const controller = new AbortController()
    setStashCacheReady(false)
    const apply = cache => {
      setStashItems(cache.pricedItems || cache.items || [])
      setStashTabs(cache.tabs || [])
      setSelectedTabs(cache.selectedTabs || (readSettings().activeTabId ? [readSettings().activeTabId] : []))
      setLastStashSyncedAt(cacheTimestamp(cache.syncedAt || cache.lastSyncedAt))
      setStashSyncStatusText(cache.syncStatusText || '')
    }
    ;(async () => {
      let cache = await setStashScope(accountName, activeLeague)
      if (!active) return
      if (!Array.isArray(cache.tabs) || !Array.isArray(cache.pricedItems || cache.items)) {
        const response = await globalThis.fetch('/api/stash/cache', { cache: 'no-store', signal: controller.signal })
        const result = await response.json()
        if (!active) return
        if (!response.ok) throw new Error(result.error || 'Could not load stash')
        const owner = await getCache('meta', 'legacy-stash-owner')
        if (!active) return
        if ((owner && owner !== cacheScope(accountName, activeLeague)) || (result.league && result.league !== activeLeague) || (accountName && !result.tabs?.length)) {
          const synced = await globalThis.fetch(`/api/stash/sync?league=${encodeURIComponent(activeLeague)}`, { cache: 'no-store', signal: controller.signal })
          cache = await synced.json()
          if (!synced.ok) throw new Error(cache.error || 'Could not sync stash')
        } else cache = result
        if (!active) return
        writeStashCache({ ...cache, pricedItems: cache.items || [], syncedAt: cacheTimestamp(cache.lastSyncedAt) })
        await flushStashCache()
        await putCache('meta', 'legacy-stash-owner', cacheScope(accountName, activeLeague))
      }
      if (active) { apply(readStashCache()); setStashCacheReady(true) }
    })().catch(error => {
      if (active) { apply(readStashCache()); setStashSyncStatusText(error.message); setStashCacheReady(true) }
    })
    return () => { active = false; controller.abort() }
  }, [storageReady, accountReady, startupReady, accountName, activeLeague])

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    if (!storageReady) return
    const controller = new AbortController()

    restoreSelectedCharacter(readSettings().accountName || '', readSettings())
      .then(character => {
        if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
        if (character) setSelectedCharacter(character)
        return fetch(`/api/account/config?_t=${Date.now()}`, { signal: controller.signal, cache: 'no-store' })
      })
      .then(async (response) => {
        const result = await response.json()
        if (!response.ok) {
          throw new Error(result.error || `Account API returned HTTP ${response.status}.`)
        }
        return result
      })
      .then(async (config) => {
        const [character, savedMarketLeague] = await Promise.all([
          restoreSelectedCharacter(config.accountName || '', readSettings()),
          getCache('meta', `market-league:${config.accountName || ''}`),
        ])
        if (controller.signal.aborted) return
        setAccountName(config.accountName || '')
        setSelectedCharacter(character)
        setMarketLeague(savedMarketLeague || '')
        if (character?.league) setSelectedLeague(character.league)
      })
      .catch((error) => {
        if (error.name !== 'AbortError') {
          console.error('Could not load local account configuration:', error)
        }
      })
      .finally(() => { if (!controller.signal.aborted) setAccountReady(true) })

    return () => controller.abort()
  }, [storageReady])

  useEffect(() => {
    if (accountReady && accountName) saveSelectedCharacter(selectedCharacter)
  }, [accountReady, accountName, selectedCharacter])

  useEffect(() => {
    if (!accountReady) return undefined
    if (!accountName) { setStartupReady(true); return undefined }
    const controller = new AbortController()
    const league = selectedLeague || context.priceLabel.split(',')[0]
    setStartupReady(false); setStartupError('')
    getCache('build', `latest:${cacheScope(accountName, league)}`).then(async saved => {
      const old = !saved && await getCache('build', `latest:${accountName}`)
      if (old && (!old.character?.league || old.character.league === league)) saved = old
      return saved ? new Response(JSON.stringify({ build: saved })) : cachedFetch(`/api/build/latest?league=${encodeURIComponent(league)}`, { signal: controller.signal }, { store: 'build', scope: accountName }) })
      .then(async response => {
        const result = await response.json()
        if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`)
        return result
      }).then(result => {
        if (controller.signal.aborted) return
        setLatestBuild(result.build)
        if (result.build?.source === 'ggg' && !selectedCharacter?.name) setSelectedCharacter(result.build.character)
      }).catch(error => {
        if (!controller.signal.aborted) setStartupError(`Không tải được nguồn build thật: ${error.message}`)
      }).finally(() => { if (!controller.signal.aborted) setStartupReady(true) })
    return () => controller.abort()
  }, [accountReady, accountName, selectedLeague])

  useEffect(() => {
    if (!storageReady) return
    const controller = new AbortController()

    async function loadMarketRate() {
      const leaguesResponse = await fetch('/api/market/leagues', { signal: controller.signal })
      const leaguesResult = await leaguesResponse.json()
      if (!leaguesResponse.ok) {
        throw new Error(leaguesResult.details || leaguesResult.error || `Market API returned HTTP ${leaguesResponse.status}.`)
      }

      const league = leaguesResult.defaultLeague
      if (typeof league !== 'string' || !league) {
        throw new Error('poe.ninja did not provide an active PoE 1 league.')
      }

      const marketResponse = await fetch(`/api/market/rate?league=${encodeURIComponent(league)}`, {
        signal: controller.signal,
      })
      const marketResult = await marketResponse.json()
      if (!marketResponse.ok) {
        throw new Error(marketResult.details || marketResult.error || `Market API returned HTTP ${marketResponse.status}.`)
      }
      if (!Number.isFinite(marketResult.divineToChaos) || marketResult.divineToChaos <= 0) {
        throw new Error('poe.ninja did not provide a valid Divine Orb rate.')
      }

      setMarketRate({ divineToChaos: marketResult.divineToChaos, league: marketResult.league })
      setMarketRateError('')
    }

    loadMarketRate().catch((error) => {
      if (error.name !== 'AbortError') {
        setMarketRate(null)
        setMarketRateError(error.message || 'Could not load the poe.ninja Divine Orb rate.')
      }
    })

    return () => controller.abort()
  }, [storageReady])

  async function syncNow() {
    if (syncing) return
    setSyncing(true)
    setStartupError('')
    try {
      const response = await globalThis.fetch(`/api/stash/sync?league=${encodeURIComponent(activeLeague)}`, { cache: 'no-store' })
      const result = await response.json()
      recordPoeCooldown(response, result)
      if (!response.ok) throw new Error(result.error?.message || result.error || `HTTP ${response.status}`)
      const stamp = Date.now()
      setStashItems(result.items || []); setStashTabs(result.tabs || []); setSelectedTabs([])
      setLastStashSyncedAt(stamp)
      writeStashCache({ ...readStashCache(), pricedItems: result.items || [], tabs: result.tabs || [], selectedTabs: [], syncedAt: stamp })
      await flushStashCache()
      setSnapshot(prev => ({ ...prev, tabsTracked: result.tabs?.length || 0 }))
      setSyncedAt(stamp)
      setNow(stamp)
    } catch (error) {
      setStartupError(error.message || 'Không thể đồng bộ. Dữ liệu đã lưu được giữ nguyên.')
    } finally {
      setSyncing(false)
    }
  }

  return (
    <div className="relative min-h-screen bg-transparent text-[var(--text)]">
        <Topbar
          active={nav}
          activeGame="poe1"
          onGameChange={onGameChange}
          gameSwitching={gameSwitching}
          onNavigate={setNav}
          accountName={accountName}
          selectedCharacter={selectedCharacter}
          characterReady={accountReady}
          onOpenAccount={() => setAccountSettingsOpen(true)}
        />
        <main className="mx-auto min-w-0 w-full max-w-[1600px] px-4 pb-10 pt-20 sm:px-6 lg:px-8">
          {nav === 'stash' && !stashCacheReady && <p role="status" className="text-sm text-[var(--muted)]">Đang đọc Stash đã lưu…</p>}
          {nav === 'home' ? (
            <>
              <header className="mb-5">
                <h1 className="text-[28px] font-semibold tracking-tight">{!startupReady ? 'Đang tải dữ liệu tài khoản…' : `Welcome back, ${latestBuild?.character?.name || selectedCharacter?.name || accountName || 'PoeStash'}`}</h1>
                {latestBuild?.updatedAt && <p className="mt-1 text-sm text-[var(--muted)]">Nguồn build: {latestBuild.source === 'ggg' ? 'GGG API' : 'PoB / pobb.in'} · Lưu lần cuối: {new Date(latestBuild.updatedAt).toLocaleString('vi-VN')}</p>}
                {startupError && <p role="alert" className="mt-1 text-sm text-[var(--muted)]">{startupError}</p>}
                <p className="mt-1 text-sm text-[var(--muted)]">
                  Everything below is priced in {context.priceLabel}.
                </p>
              </header>
              <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
                <WealthChartCard
                  series={series}
                  total={total}
                  sessionGain={sessionGain}
                  sessionMs={snapshot.sessionMs}
                  tabsTracked={stashCacheReady ? stashTabs.length : snapshot.tabsTracked}
                  syncedAt={lastStashSyncedAt || syncedAt}
                  now={now}
                  divineToChaos={marketRate?.divineToChaos}
                  league={marketRate?.league}
                  rateError={marketRateError}
                  syncing={syncing}
                  onSync={syncNow}
                  onOpenStash={() => setNav('stash')}
                />
                <GoalCard
                  wealth={total}
                  perHour={perHour}
                  target={context.target}
                  tab={goalTab}
                  onTab={setGoalTab}
                />
              </div>
              <div className="mt-5">
                <MethodGrid query={query} factor={context.factor} />
              </div>
            </>
          ) : null}
          {nav === 'stash' && stashCacheReady ? (
            <StashView key={accountName + activeLeague}
              query={query}
              league={activeLeague}
              divineToChaos={marketRate?.divineToChaos}
              accountName={stashAccountName}
              stashItems={stashItems}
              onStashItems={setStashItems}
              stashTabs={stashTabs}
              onStashTabs={setStashTabs}
              selectedTabs={selectedTabs}
              onSelectedTabs={setSelectedTabs}
              lastSyncedAt={lastStashSyncedAt}
              onLastSyncedAt={setLastStashSyncedAt}
              syncStatusText={stashSyncStatusText}
              onSyncStatusText={setStashSyncStatusText}
            />
          ) : null}
          {nav === 'market' && accountReady ? (
            <div className="mx-auto w-full max-w-[1320px] px-4">
              <MarketView
                query={query}
                selectedLeague={marketLeague || activeLeague}
                onLeagueChange={setMarketLeague}
                onClearQuery={() => setQuery('')}
                onNavigate={setNav}
              />
            </div>
          ) : null}
          {nav === 'build' ? <Suspense fallback={<p className="text-sm text-[var(--muted)]" role="status">Đang tải Build…</p>}><BuildView league={activeLeague} selectedCharacter={selectedCharacter} accountName={accountName} accountReady={accountReady && startupReady} initialBuild={latestBuild} onBuildSaved={build => { setLatestBuild(build); void putCache('build', `latest:${cacheScope(accountName, activeLeague)}`, build, build.updatedAt || 0) }} onOpenAccount={() => setAccountSettingsOpen(true)} /></Suspense> : null}
        </main>
      <AccountSettingsModal
        open={accountSettingsOpen}
        onClose={() => setAccountSettingsOpen(false)}
        league={activeLeague}
        onAccountName={setAccountName}
        onAccountSaved={(name) => {
          if (accountName && accountName !== name) {
            setSelectedCharacter(null)
            setSelectedLeague('')
          }
          setAccountName(name)
        }}
        onSelectCharacter={(character) => {
          const latest = { source: 'ggg', character }
          setLatestBuild(latest)
          void putCache('build', `active:${cacheScope(character.accountName, character.league)}`, `character:${cacheScope(character.accountName, character.league, character.name)}`)
          void putCache('build', `latest:${cacheScope(character.accountName, character.league)}`, latest)
          setSelectedCharacter(character)
          setAccountName(character.accountName)
          if (character.league) setSelectedLeague(character.league)
        }}
        selectedCharacter={selectedCharacter}
      />
    </div>
  )
}
