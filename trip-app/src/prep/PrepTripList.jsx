import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase.js'
import {
  loadTemplate, loadTripList, saveTripList, buildListFromTemplate,
  syncNewFromTemplate, extraTripItem, computeQty, progress, tripDays,
} from './prepData.js'
import './prep.css'

const back = () => { window.location.hash = '#/prep' }
const shortTitle = (t) => (t || '').split('｜').pop().trim() || t
function dateRange(trip) {
  const ds = (trip?.data?.days || []).map((d) => d && d.date).filter((d) => d && !/待定/.test(d))
  if (!ds.length) return ''
  return ds.length > 1 ? ds[0] + ' – ' + ds[ds.length - 1] : ds[0]
}

// #/prep/<slug>:某次旅行嘅獨立準備清單
export default function PrepTripList({ slug }) {
  const [trip, setTrip] = useState(null)
  const [tpl, setTpl] = useState(null)
  const [list, setList] = useState(undefined) // undefined=載入中, null=未建立, {note,items}
  const [err, setErr] = useState('')
  const [saveState, setSaveState] = useState('idle') // idle | saving | saved | error
  const [msg, setMsg] = useState('')
  const [groupBy, setGroupBy] = useState('prepTime') // 預設按準備時間
  const [member, setMember] = useState('')
  const [statusFilter, setStatusFilter] = useState('all') // all | todo | done | na
  const [q, setQ] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const idleT = useRef(0)
  const msgT = useRef(0)
  const lastNext = useRef(null)
  const topRef = useRef(null)
  const [topH, setTopH] = useState(0) // 綠色頂欄高度 → 篩選列 sticky 貼喺其下

  useEffect(() => {
    (async () => {
      try {
        const [{ data: tr, error: te }, t, l] = await Promise.all([
          supabase.from('trips').select('slug,title,data').eq('slug', slug).maybeSingle(),
          loadTemplate(),
          loadTripList(slug),
        ])
        if (te) throw te
        setTrip(tr); setTpl(t); setList(l)
      } catch (e) { setErr(e.message || String(e)) }
    })()
  }, [slug])

  // 量度綠色頂欄高度,令篩選列 sticky 時貼喺頂欄下面(唔會被遮)
  useEffect(() => {
    const el = topRef.current
    if (!el) return
    const upd = () => setTopH(el.offsetHeight)
    upd()
    const ro = new ResizeObserver(upd); ro.observe(el)
    window.addEventListener('resize', upd)
    return () => { ro.disconnect(); window.removeEventListener('resize', upd) }
  }, [list, trip])

  const days = tripDays(trip)
  const toIdle = () => { clearTimeout(idleT.current); idleT.current = setTimeout(() => setSaveState('idle'), 1600) }
  const flashMsg = (m) => { setMsg(m); clearTimeout(msgT.current); msgT.current = setTimeout(() => setMsg(''), 2600) }

  const persist = async (next) => {
    setList(next); lastNext.current = next; setSaveState('saving'); clearTimeout(idleT.current)
    try { await saveTripList(slug, next); setSaveState('saved'); toIdle() }
    catch (e) { setSaveState('error') }
  }
  const retry = () => { if (lastNext.current) persist(lastNext.current) }

  const create = async () => {
    setBusy(true); setErr('')
    try {
      const l = buildListFromTemplate(tpl, days)
      setSaveState('saving'); await saveTripList(slug, l)
      setList(l); setSaveState('saved'); toIdle()
    } catch (e) { setErr(e.message || String(e)); setSaveState('error') }
    setBusy(false)
  }
  const sync = async () => {
    const { added, items } = syncNewFromTemplate(list, tpl, days)
    if (!added) { flashMsg('冇新項目可加入'); return }
    await persist({ ...list, items })
    flashMsg('由範本加入 ' + added + ' 項')
  }

  const upd = (id, patch) => persist({ ...list, items: list.items.map((it) => (it.id === id ? { ...it, ...patch } : it)) })
  const del = (id) => persist({ ...list, items: list.items.filter((it) => it.id !== id) })
  const addExtra = () => persist({ ...list, items: [...list.items, extraTripItem({ name: '' })] })

  // 篩選 + 分組
  const visible = useMemo(() => {
    if (!list) return []
    let arr = list.items
    if (member) arr = arr.filter((it) => (it.members || []).includes(member))
    if (statusFilter !== 'all') arr = arr.filter((it) => it.status === statusFilter)
    if (q.trim()) { const s = q.trim().toLowerCase(); arr = arr.filter((it) => (it.name || '').toLowerCase().includes(s) || (it.note || '').toLowerCase().includes(s)) }
    return arr
  }, [list, member, statusFilter, q])

  const groups = useMemo(() => tpl ? groupItems(visible, groupBy, tpl.config) : [], [visible, groupBy, tpl])
  const overall = list ? progress(list.items) : null
  const naCount = list ? list.items.filter((it) => it.status === 'na').length : 0

  if (err) return <div className="pp-wrap"><header className="pp-top"><button className="pp-back" onClick={back}>‹ 出遊準備</button></header><div className="pp-err">{err}</div></div>
  if (list === undefined || !trip) return <div className="pp-wrap"><p className="pp-muted" style={{ padding: 20 }}>載入中…</p></div>

  return (
    <div className="pp-wrap">
      <header ref={topRef} className="pp-top">
        <button type="button" className="pp-back" onClick={back}>‹ 出遊準備</button>
        <b className="pp-top-t">物資準備</b>
        <span className="pp-back" aria-hidden="true" style={{ visibility: 'hidden' }}>‹ 出遊準備</span>
      </header>

      {list === null ? (
        <div className="pp-empty">
          <p>呢個行程仲未有準備清單。</p>
          <button type="button" className="pp-btn primary" disabled={busy || !tpl} onClick={create}>由永久範本建立清單（{days} 日）</button>
          <p className="pp-hint">建立後係獨立副本,之後改範本唔會覆蓋呢份清單。</p>
        </div>
      ) : (
        <>
          <div className="pp-head">
            <div className="pp-head-top">
              <div className="pp-head-info">
                <b className="pp-head-title">{shortTitle(trip.title)}</b>
                <span className="pp-head-sub">{days} 日{dateRange(trip) ? ' · ' + dateRange(trip) : ''}</span>
              </div>
              <SaveBadge state={saveState} onRetry={retry} />
            </div>
            <div className="pp-prog-bar"><span style={{ width: overall.pct + '%' }} /></div>
            <div className="pp-prog-stats">
              <span className="pct">{overall.pct}%</span>
              <span>已準備 {overall.done}/{overall.total}</span>
              <span className="dim">未準備 {overall.total - overall.done}</span>
              {naCount > 0 && <span className="dim">不適用 {naCount}</span>}
            </div>
          </div>

          <div className="pp-controls" style={{ top: topH }}>
            <div className="pp-member-icons" role="group" aria-label="成員篩選">
              <button type="button" className={'pp-member-icon' + (member === '' ? ' on' : '')}
                aria-pressed={member === ''} aria-label="全部成員" onClick={() => setMember('')}>
                <span className="pp-member-tile"><FilterGlyph name="users" /></span>
                <span className="pp-member-label">全部</span>
              </button>
              {(tpl?.config?.members || []).map((m) => {
                const appearance = memberAppearance(m)
                return (
                  <button type="button" key={m} className={'pp-member-icon' + (member === m ? ' on' : '')}
                    aria-pressed={member === m} aria-label={m} onClick={() => setMember(m)}>
                    <span className="pp-member-tile"><FilterGlyph name={appearance.icon} /></span>
                    <span className="pp-member-label">{appearance.label}</span>
                  </button>
                )
              })}
            </div>
            <div className="pp-filter-toolbar">
              <div className="pp-filter-select">
                <FilterGlyph name={groupBy === 'category' ? 'grid' : 'calendar'} className="pp-select-leading" />
                <select aria-label="分組方式" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
                  <option value="prepTime">按時間分組</option>
                  <option value="category">按類別分組</option>
                </select>
                <FilterGlyph name="chevron" className="pp-select-chevron" />
              </div>
              <div className={'pp-filter-select' + (statusFilter !== 'all' ? ' active' : '')}>
                <FilterGlyph name="filter" className="pp-select-leading" />
                <select aria-label="準備狀態" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="all">所有狀態</option>
                  <option value="todo">未準備</option>
                  <option value="done">已準備</option>
                  <option value="na">不適用</option>
                </select>
                <FilterGlyph name="chevron" className="pp-select-chevron" />
              </div>
              <button type="button" className={'pp-search-toggle' + (searchOpen ? ' on' : '')}
                aria-label={searchOpen ? '關閉並清除搜尋' : '搜尋物資'} aria-expanded={searchOpen}
                onClick={() => { if (searchOpen) setQ(''); setSearchOpen(!searchOpen) }}>
                <FilterGlyph name={searchOpen ? 'close' : 'search'} />
              </button>
            </div>
            {searchOpen && <div className="pp-search-wrap">
              <FilterGlyph name="search" />
              <input className="pp-search" value={q} autoFocus aria-label="搜尋物資名稱或備註"
                onChange={(e) => setQ(e.target.value)} placeholder="搜尋物資…" />
            </div>}
          </div>

          {msg && <div className="pp-inline-msg">{msg}</div>}

          {groups.length === 0 && <p className="pp-muted" style={{ padding: '14px' }}>冇符合嘅物資。</p>}
          {groups.map(([key, gitems]) => {
            const gp = progress(gitems)
            return (
              <div key={key} className="pp-group">
                <div className="pp-group-h"><b>{key}</b><span className="pp-group-p">{gp.done}/{gp.total}</span></div>
                <div className="pp-rows">
                  {gitems.map((it, idx) => (
                    <ItemRow key={it.id} it={it} days={days} groupBy={groupBy} menuUp={idx === gitems.length - 1}
                      onStatus={(s) => upd(it.id, { status: s })}
                      onQty={(qv) => upd(it.id, { qty: qv })}
                      onDel={it.fromTemplateId ? null : () => del(it.id)}
                      onName={it.fromTemplateId ? null : (v) => upd(it.id, { name: v })} />
                  ))}
                </div>
              </div>
            )
          })}

          <div className="pp-extra">
            <button type="button" className="pp-add" onClick={addExtra}>+ 新增本次專用物資</button>
            <button type="button" className="pp-btn ghost sm" onClick={sync} disabled={!tpl}>同步範本新增項目</button>
          </div>

          <label className="pp-tripnote">
            本次旅行備註
            <textarea value={list.note} onChange={(e) => setList({ ...list, note: e.target.value })} onBlur={() => persist(list)} rows={3} placeholder="例如:今次唔帶 BB 車 / 酒店有風筒…" />
          </label>
        </>
      )}
    </div>
  )
}

function memberAppearance(member) {
  switch (member) {
    case '全家共用': return { label: '共用', icon: 'luggage' }
    case '大人': return { label: member, icon: 'adult' }
    case '仁仁': return { label: member, icon: 'child' }
    case '德德': return { label: member, icon: 'baby' }
    case '仁德共用': return { label: '兄弟', icon: 'siblings' }
    default: return { label: member, icon: 'adult' }
  }
}

function FilterGlyph({ name, className = '' }) {
  const paths = {
    users: <><circle cx="9" cy="7" r="3" /><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 4.5a3 3 0 0 1 0 5.9M17 13a5 5 0 0 1 4 5v2" /></>,
    luggage: <><rect x="5" y="7" width="14" height="14" rx="2" /><path d="M9 7V4h6v3M9 10v7M15 10v7" /></>,
    adult: <><circle cx="12" cy="7" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></>,
    child: <><circle cx="12" cy="12" r="9" /><path d="M8 10h.01M16 10h.01M8.5 14a4 4 0 0 0 7 0" /></>,
    baby: <><path d="M12 3a9 9 0 1 0 9 9A9 9 0 0 0 12 3c-2 0-3 3-1 4 1 .5 2 0 2-1" /><path d="M8 11h.01M16 11h.01M9 15c1.5 2 4.5 2 6 0" /></>,
    siblings: <><circle cx="7" cy="8" r="3" /><circle cx="17" cy="8" r="3" /><path d="M2 20v-2a5 5 0 0 1 10 0v2M12 20v-2a5 5 0 0 1 10 0v2" /></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18M8 14h2m4 0h2m-8 3h2" /></>,
    grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    filter: <><path d="M4 6h16M7 12h10M10 18h4" /></>,
    chevron: <path d="m6 9 6 6 6-6" />,
    search: <><circle cx="11" cy="11" r="7" /><path d="m16 16 5 5" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
  }
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

function SaveBadge({ state, onRetry }) {
  if (state === 'error') return <button type="button" className="pp-save error" onClick={onRetry}>儲存失敗 · 重試</button>
  const t = state === 'saving' ? '儲存中…' : state === 'saved' ? '已儲存 ✓' : ''
  return <span className={'pp-save ' + state}>{t}</span>
}

const CHECK = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>
)

function ItemRow({ it, days, groupBy, onStatus, onQty, onDel, onName, menuUp }) {
  const [qtyOpen, setQtyOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const auto = it.qtyRule ? computeQty(it, days) : null
  const na = it.status === 'na'
  const done = it.status === 'done'
  const isExtra = !it.fromTemplateId
  const showQty = Number(it.qty) > 1 || !!it.qtyRule || isExtra

  // meta:移除同當前分組標題重複嘅文字
  const meta = []
  if (groupBy !== 'member') meta.push(...(it.members || []))
  if (groupBy !== 'prepTime' && it.prepTime) meta.push(it.prepTime)
  if (it.condition) meta.push(it.condition)

  const toggle = () => { if (!na) onStatus(done ? 'todo' : 'done') }

  return (
    <div className={'pp-row s-' + it.status}>
      {na ? (
        <span className="pp-check" aria-label="此次不適用"><span className="pp-check-box na">–</span></span>
      ) : (
        <button type="button" className={'pp-check' + (done ? ' on' : '')} onClick={toggle}
          aria-pressed={done} aria-label={(done ? '已準備:' : '未準備:') + it.name}>
          <span className="pp-check-box">{done && CHECK}</span>
        </button>
      )}

      <div className="pp-row-main" onClick={na || isExtra ? undefined : toggle}>
        {isExtra && onName ? (
          <input className="pp-row-nameinput" value={it.name} onChange={(e) => onName(e.target.value)} placeholder="物資名稱" onClick={(e) => e.stopPropagation()} />
        ) : (
          <span className="pp-row-name">{it.name}</span>
        )}
        {(meta.length > 0 || na) && <span className="pp-row-meta">{na ? ('此次不適用' + (meta.length ? ' · ' + meta.join(' · ') : '')) : meta.join(' · ')}</span>}
        {it.note && <span className="pp-row-note">{it.note}</span>}
      </div>

      {showQty && (
        <div className="pp-qty">
          {qtyOpen ? (
            <div className="pp-qty-ctl">
              <button type="button" onClick={() => onQty(Math.max(0, (it.qty || 0) - 1))} aria-label="減少">−</button>
              <input type="number" min="0" value={it.qty} onChange={(e) => onQty(Math.max(0, Number(e.target.value) || 0))} />
              <button type="button" onClick={() => onQty((it.qty || 0) + 1)} aria-label="增加">+</button>
              {auto != null && auto !== it.qty && <button type="button" className="pp-qty-auto" onClick={() => onQty(auto)}>自動{auto}</button>}
              <button type="button" className="pp-qty-done" onClick={() => setQtyOpen(false)} aria-label="完成">✓</button>
            </div>
          ) : (
            <button type="button" className="pp-qty-chip" onClick={() => setQtyOpen(true)} aria-label={'數量 ' + it.qty + ',點擊修改'}>×{it.qty}</button>
          )}
        </div>
      )}

      <div className="pp-menu">
        <button type="button" className="pp-menu-btn" onClick={() => setMenuOpen((v) => !v)} aria-label="更多操作">⋮</button>
        {menuOpen && (
          <>
            <div className="pp-menu-back" onClick={() => setMenuOpen(false)} />
            <div className={'pp-menu-pop' + (menuUp ? ' up' : '')}>
              {na ? (
                <button type="button" onClick={() => { onStatus('todo'); setMenuOpen(false) }}>恢復準備</button>
              ) : (
                <button type="button" onClick={() => { onStatus('na'); setMenuOpen(false) }}>此次不適用</button>
              )}
              {onDel && <button type="button" className="danger" onClick={() => { onDel(); setMenuOpen(false) }}>刪除此項</button>}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function groupItems(items, groupBy, config) {
  const groups = new Map()
  const push = (k, it) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it) }
  items.forEach((it) => {
    if (groupBy === 'member') {
      const ms = (it.members && it.members.length) ? it.members : ['（未分成員）']
      ms.forEach((m) => push(m, it))
    } else if (groupBy === 'category') {
      push(it.category || '（未分類）', it)
    } else {
      push(it.prepTime || '（未定時間）', it)
    }
  })
  const order = groupBy === 'member' ? (config.members || []) : groupBy === 'category' ? (config.categories || []) : (config.times || [])
  const keys = [...groups.keys()].sort((a, b) => {
    const ia = order.indexOf(a), ib = order.indexOf(b)
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)
  })
  return keys.map((k) => [k, groups.get(k)])
}
