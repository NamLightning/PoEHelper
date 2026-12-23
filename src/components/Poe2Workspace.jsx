import { useEffect, useState } from 'react'
import Topbar from './Topbar.jsx'
import { getCache, initializeCache } from '../utils/dbCache.js'
import { readGameSettings, saveGameSettings } from '../utils/gameStorage.js'
import { readSelectedCharacter, restoreSelectedCharacter, saveSelectedCharacter } from '../lib/buildStartup.js'

const sections = {
  home: ['PoE 2 Home', 'Tổng quan tài khoản PoE 2 đang được chuẩn bị.'],
  stash: ['PoE 2 Stash', 'Đọc Stash cá nhân PoE 2 chưa được tích hợp trong PoeStash.'],
  market: ['PoE 2 Market', 'Nguồn giá và bộ lọc Market cho PoE 2 đang được chuẩn bị.'],
  build: ['PoE 2 Build', 'Bộ đọc nhân vật, Build và Passive Tree PoE 2 đang được chuẩn bị.'],
}

export default function Poe2Workspace({ onGameChange, gameSwitching }) {
  const [nav, setNav] = useState(() => readGameSettings('poe2').activePage || readGameSettings('poe1').activePage || 'home')
  const [accountName] = useState(() => readGameSettings('poe2').accountName || readGameSettings('poe1').accountName || '')
  const [character, setCharacter] = useState(() => readSelectedCharacter(accountName, undefined, 'poe2'))
  const [ready, setReady] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [title, description] = sections[nav] || sections.home

  useEffect(() => {
    let active = true
    initializeCache().then(() => restoreSelectedCharacter(accountName, readGameSettings('poe2'), getCache, 'poe2'))
      .then(saved => { if (active) setCharacter(saved) })
      .catch(error => console.warn('Could not restore the PoE 2 selection.', error))
      .finally(() => { if (active) setReady(true) })
    return () => { active = false }
  }, [accountName])

  useEffect(() => {
    if (!ready) return
    saveGameSettings('poe2', { accountName, activePage: nav,
      lastCharacterName: character?.name || '', league: character?.league || '' })
    if (character) saveSelectedCharacter(character, undefined, 'poe2')
  }, [ready, nav, accountName, character])

  useEffect(() => {
    if (!accountOpen) return
    const close = event => { if (event.key === 'Escape') setAccountOpen(false) }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [accountOpen])

  return <div className="min-h-screen text-[var(--text)]">
    <Topbar active={nav} activeGame="poe2" onGameChange={onGameChange} gameSwitching={gameSwitching}
      onNavigate={setNav} accountName={accountName} selectedCharacter={character} characterReady={ready}
      onOpenAccount={() => setAccountOpen(true)} />
    <main className="mx-auto w-full max-w-[1600px] px-4 pb-10 pt-20 sm:px-6 lg:px-8">
      <section className="panel mx-auto mt-6 max-w-3xl rounded-xl border border-[var(--line)] bg-[var(--panel)] p-6 sm:p-10">
        <p className="text-xs font-semibold uppercase tracking-widest text-[var(--mint)]">Path of Exile 2</p>
        <h1 className="mt-2 text-2xl font-semibold">{title}</h1>
        <span className="mt-5 inline-flex rounded-full border border-[var(--line)] bg-black/20 px-3 py-1 text-sm text-[var(--muted)]">Coming Soon</span>
        <p className="mt-4 text-sm leading-relaxed text-[var(--muted)]">{description}</p>
        <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">Nhân vật và dữ liệu PoE 1 được giữ riêng khi chuyển game.</p>
        <button type="button" disabled={gameSwitching} onClick={() => onGameChange('poe1')} className="mt-6 rounded-lg border border-[var(--line)] px-4 py-2 text-sm hover:border-[var(--mint)] disabled:opacity-60">Quay lại PoE 1</button>
      </section>
    </main>
    {accountOpen && <div className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4" onMouseDown={event => { if (event.target === event.currentTarget) setAccountOpen(false) }}>
      <section role="dialog" aria-modal="true" aria-labelledby="poe2-account-title" className="panel w-full max-w-md rounded-xl border border-[var(--line)] bg-[var(--panel)] p-6">
        <div className="flex items-center justify-between gap-4"><h2 id="poe2-account-title" className="text-lg font-semibold">PoE 2 Account</h2><button type="button" aria-label="Close PoE 2 account" onClick={() => setAccountOpen(false)} className="px-2 text-xl">×</button></div>
        <p className="mt-4 text-sm leading-relaxed text-[var(--muted)]">Tích hợp tài khoản PoE 2 đang được chuẩn bị. Nhân vật PoE 2 đã lưu trên máy sẽ được khôi phục tự động.</p>
      </section>
    </div>}
  </div>
}
