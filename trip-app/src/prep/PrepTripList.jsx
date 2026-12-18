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
  const [statusFilter, setStatusFilter] = useState('all') // all | todo | na
  const [q, setQ] = useState('')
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
            <div className="pp-search-wrap">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-3.8-3.8" /></svg>
              <input className="pp-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋物資…" />
            </div>
            {/* 成員:文字分頁 + 底線,可左右滑 */}
            <div className="pp-mtabs">
              <button type="button" className={'pp-mtab' + (member === '' ? ' on' : '')} onClick={() => setMember('')}>全部</button>
              {(tpl.config.members || []).map((m) => (
                <button type="button" key={m} className={'pp-mtab' + (member === m ? ' on' : '')} onClick={() => setMember(m)}>{m}</button>
              ))}
            </div>
            {/* 底行:左=分組方式,右=狀態篩選(一次過涵蓋 未準備 / 不適用) */}
            <div className="pp-ctl-row">
              <div className="pp-seg g">
                {[['prepTime', '時間'], ['category', '類別']].map(([k, l]) => (
                  <button key={k} type="button" className={groupBy === k ? 'on' : ''} onClick={() => setGroupBy(k)}>{l}</button>
                ))}
              </div>
              <div className="pp-seg s">
                {[['all', '全部'], ['todo', '未準備'], ['na', '不適用']].map(([k, l]) => (
                  <button key={k} type="button" className={statusFilter === k ? 'on' : ''} onClick={() => setStatusFilter(k)}>{l}</button>
                ))}
              </div>
            </div>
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
