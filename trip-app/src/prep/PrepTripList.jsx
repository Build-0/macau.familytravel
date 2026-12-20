import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase.js'
import {
  loadTemplate, loadTripList, saveTripList, buildListFromTemplate,
  syncNewFromTemplate, extraTripItem, computeQty, progress, tripDays,
  cacheGet, cacheSet, subscribeRow,
} from './prepData.js'
import { FilterGlyph, MemberFilter } from './PrepFilters.jsx'
import { quantity, isPackable, packingAllocation, inPackingLocation, packingLabel } from './packing.js'
import './prep.css'

const back = () => { window.location.hash = '#/prep' }
const shortTitle = (t) => (t || '').split('｜').pop().trim() || t
function dateRange(trip) {
  const ds = (trip?.data?.days || []).map((d) => d && d.date).filter((d) => d && !/待定/.test(d))
  if (!ds.length) return ''
  return ds.length > 1 ? ds[0] + ' – ' + ds[ds.length - 1] : ds[0]
}

// 列印頁(新視窗)用嘅自帶樣式 —— 新視窗冇 prep.css,要內嵌。
// iOS(尤其加咗落主畫面嘅 standalone 模式)對頁內 window.print() 唔可靠,
// 所以改為開一個乾淨列印頁,頁頂有掣可手動列印/存 PDF,自動亦會試彈一次。
const PRINT_DOC_CSS = `*{box-sizing:border-box}
body{margin:0;background:#fff;color:#000;font-family:-apple-system,"PingFang TC","Noto Sans TC",system-ui,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pp-bar{position:sticky;top:0;display:flex;justify-content:space-between;align-items:center;gap:10px;background:#0f6f54;color:#fff;padding:12px 16px;font-weight:700;font-size:15px}
.pp-bar button{border:0;border-radius:99px;background:#fff;color:#0b5a44;font:700 14px/1 inherit;padding:9px 18px;cursor:pointer}
.pp-doc{max-width:720px;margin:0 auto;padding:18px 16px 40px}
.pp-print-head h1{font-size:20px;margin:0 0 3px;font-weight:800}
.pp-print-sub{font-size:12.5px;color:#222}
.pp-print-filters{font-size:12px;color:#666;margin-top:4px}
.pp-print-empty{font-size:13px;color:#555}
.pp-print-group{margin-top:15px}
.pp-print-group h2{font-size:14.5px;font-weight:800;margin:0 0 6px;padding-bottom:3px;border-bottom:1.5px solid #000;display:flex;justify-content:space-between;align-items:baseline}
.pp-print-group h2 span{font-size:11px;font-weight:600;color:#666}
.pp-doc ul{list-style:none;margin:0;padding:0}
.pp-doc li{display:flex;flex-wrap:wrap;align-items:flex-start;gap:8px;padding:4px 0;border-bottom:1px dotted #bbb;font-size:13px}
.pp-doc li .box{flex:none;width:14px;height:14px;border:1.5px solid #000;border-radius:3px;margin-top:1px;font-size:11px;line-height:12px;text-align:center}
.pp-doc li.s-na{color:#999}
.pp-doc li.s-na .box{border-style:dashed}
.pp-doc li.s-done .box{background:#000;color:#fff}
.pp-doc .nm{font-weight:700}
.pp-doc .mt{color:#666;font-size:11px;font-weight:400}
.pp-doc .nt{width:100%;padding-left:22px;color:#555;font-size:11px}
.pp-print-tripnote{margin-top:16px;font-size:12px;border:1px solid #999;border-radius:6px;padding:9px 11px}
.pp-print-tripnote b{display:block;margin-bottom:3px}
@media print{.pp-bar{display:none !important}@page{margin:14mm}}`

// #/prep/<slug>:某次旅行嘅獨立準備清單
export default function PrepTripList({ slug }) {
  // 由本地快取即時顯示(stale-while-revalidate),fetch 返到再更新
  const [trip, setTrip] = useState(() => cacheGet('trip_' + slug) ?? null)
  const [tpl, setTpl] = useState(() => cacheGet('tpl') ?? null)
  const [list, setList] = useState(() => cacheGet('list_' + slug)) // undefined=載入中, null=未建立, {note,items}
  const [err, setErr] = useState('')
  const [saveState, setSaveState] = useState('idle') // idle | saving | saved | error
  const [msg, setMsg] = useState('')
  const [groupBy, setGroupBy] = useState('category') // 預設按類別
  const [member, setMember] = useState('')
  const [location, setLocation] = useState('all')
  const [statusFilter, setStatusFilter] = useState(() => [...ALL_STATUSES]) // 多選 todo | done | na
  const [q, setQ] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [sortMode, setSortMode] = useState(false) // 排序模式:↑↓ 或拖曳自訂次序
  const [dragId, setDragId] = useState(null)       // 拖緊嗰件
  const [dragOverId, setDragOverId] = useState(null) // 拖到邊件之上
  const [busy, setBusy] = useState(false)
  const idleT = useRef(0)
  const msgT = useRef(0)
  const lastNext = useRef(null)
  const topRef = useRef(null)
  const printRef = useRef(null)
  const base = useRef({ note: '', items: [] })  // 本地基準:上次載入/儲存/收到嘅完整清單(三方合併用)
  const lastWrittenMs = useRef(0)     // 上次本地寫入嘅 server updated_at(ms):realtime echo 判斷
  const [topH, setTopH] = useState(0) // 綠色頂欄高度 → 篩選列 sticky 貼喺其下
  const [chromeHidden, setChromeHidden] = useState(false) // 向下碌收起頂欄+篩選列,向上碌彈返

  // 列印 / 匯出 PDF:開乾淨列印頁(新視窗),自帶樣式,頁頂有掣可手動列印/存 PDF。
  const printList = () => {
    const node = printRef.current
    const title = shortTitle(trip?.title || '') + ' · 出遊準備'
    if (!node) { try { window.print() } catch (e) {} ; return }
    const doc = '<!doctype html><html lang="zh-HK"><head><meta charset="utf-8">'
      + '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title>'
      + '<style>' + PRINT_DOC_CSS + '</style></head><body>'
      + '<div class="pp-bar"><span>出遊準備清單</span><button type="button" onclick="window.print()">列印 / 儲存 PDF</button></div>'
      + '<div class="pp-doc">' + node.innerHTML + '</div>'
      + '<scr' + 'ipt>setTimeout(function(){try{window.focus();window.print()}catch(e){}},600)</scr' + 'ipt>'
      + '</body></html>'
    const w = window.open('', '_blank')
    if (!w) { try { window.print() } catch (e) {} ; return } // 彈窗被擋 → 退用本頁列印
    w.document.open(); w.document.write(doc); w.document.close()
  }

  // 寫快取:本次清單 + 更新「旅行清單 index」嘅進度快取(令返到 index 即時睇到新進度)
  const cacheList = (data) => {
    cacheSet('list_' + slug, data)
    const m = cacheGet('lists') || {}
    m[slug] = progress(data?.items || [])
    cacheSet('lists', m)
  }

  useEffect(() => {
    // trip 只攞 days(含每日日期做日期範圍),唔攞成份行程 data(住宿/交通/預算等),慳 payload。
    // 範本留喺一齊載:items 分組要用範本 config 排序,否則會先出空白再彈 items。
    // 切換行程時先套返該 slug 嘅快取(即時顯示),再 fetch
    setTrip(cacheGet('trip_' + slug) ?? null)
    setList(cacheGet('list_' + slug))
    ;(async () => {
      try {
        const [{ data: tr, error: te }, t, l] = await Promise.all([
          supabase.from('trips').select('slug,title,days:data->days').eq('slug', slug).maybeSingle(),
          loadTemplate(),
          loadTripList(slug),
        ])
        if (te) throw te
        const shaped = tr ? { slug: tr.slug, title: tr.title, data: { days: tr.days } } : null
        setTrip(shaped); if (shaped) cacheSet('trip_' + slug, shaped)
        setTpl(t); cacheSet('tpl', t)
        setList(l); cacheList(l)
        base.current = { note: l?.note || '', items: l?.items || [] }
        lastWrittenMs.current = l?._updatedAt ? new Date(l._updatedAt).getTime() : 0
      } catch (e) { setErr(e.message || String(e)) }
    })()
  }, [slug])

  // 即時同步:別部機(或電話)改咗同一份清單,呢度自動更新,唔使手動 refresh。
  // 用 server updated_at 做判斷:忽略自己寫入嘅回音同更舊嘅事件。
  useEffect(() => {
    const off = subscribeRow('prep_trip_lists', 'trip_slug', slug, ({ data, updatedAt }) => {
      const ms = updatedAt ? new Date(updatedAt).getTime() : 0
      if (ms && ms <= lastWrittenMs.current) return
      lastWrittenMs.current = ms
      const next = { note: data.note || '', items: Array.isArray(data.items) ? data.items : [] }
      base.current = { note: next.note, items: next.items }
      setList(next); cacheList(next)
    })
    return off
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

  // 向下碌 → 收起綠色頂欄 + 篩選列(騰返空間睇清單);向上碌 / 近頂 → 彈返出嚟
  useEffect(() => {
    let lastY = window.scrollY
    let ticking = false
    const onScroll = () => {
      if (ticking) return
      ticking = true
      requestAnimationFrame(() => {
        const y = window.scrollY
        const dy = y - lastY
        if (y < 24) setChromeHidden(false)
        else if (dy > 6 && y > 120) setChromeHidden(true)
        else if (dy < -6) setChromeHidden(false)
        lastY = y
        ticking = false
      })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const days = tripDays(trip)
  const toIdle = () => { clearTimeout(idleT.current); idleT.current = setTimeout(() => setSaveState('idle'), 1600) }
  const flashMsg = (m) => { setMsg(m); clearTimeout(msgT.current); msgT.current = setTimeout(() => setMsg(''), 2600) }

  const persist = async (next) => {
    setList(next); cacheList(next); lastNext.current = next; setSaveState('saving'); clearTimeout(idleT.current)
    try {
      const merged = await saveTripList(slug, next, base.current)
      base.current = { note: merged.note || '', items: merged.items || [] }
      if (merged._updatedAt) lastWrittenMs.current = new Date(merged._updatedAt).getTime()
      // 採用合併結果:若 DB 有別部機/後台改動,合併後會同本地唔同 → 即時反映,唔會覆蓋
      const m = { note: merged.note || '', items: merged.items || [] }
      setList(m); cacheList(m); lastNext.current = m
      setSaveState('saved'); toIdle()
    }
    catch (e) { setSaveState('error') }
  }
  const retry = () => { if (lastNext.current) persist(lastNext.current) }

  const create = async () => {
    setBusy(true); setErr('')
    try {
      const l = buildListFromTemplate(tpl, days)
      setSaveState('saving')
      const merged = await saveTripList(slug, l, { note: '', items: [] })
      const m = { note: merged.note, items: merged.items }
      setList(m); cacheList(m)
      base.current = { note: merged.note || '', items: merged.items || [] }
      if (merged._updatedAt) lastWrittenMs.current = new Date(merged._updatedAt).getTime()
      setSaveState('saved'); toIdle()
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
  const addExtra = () => { setLocation('all'); persist({ ...list, items: [...list.items, extraTripItem({ name: '' })] }) }

  // 自訂排序共用:將所有 sort 正規化成唯一遞增整數(保持現有次序),避免重複值換唔郁。
  const computeRanks = () => {
    const ranked = list.items.map((it, i) => ({ it, i }))
      .sort((x, y) => (Number(x.it.sort) || 0) - (Number(y.it.sort) || 0) || x.i - y.i)
    return new Map(ranked.map((o, r) => [o.it.id, r]))
  }
  // ↑↓:將兩件相鄰(同一分組內)物資對調位置。
  const swapSort = (idA, idB) => {
    const rank = computeRanks()
    const ra = rank.get(idA), rb = rank.get(idB)
    if (ra == null || rb == null) return
    persist({ ...list, items: list.items.map((it) => ({ ...it, sort: it.id === idA ? rb : it.id === idB ? ra : rank.get(it.id) })) })
  }
  // 拖曳:將 fromId 搬到同組 toId 位置(向下拖 → 放喺目標之後,向上拖 → 之前)。
  // 只重排該組佔用嘅 sort 槽位,唔影響其他分組。
  const moveInGroup = (groupIds, fromId, toId) => {
    if (!fromId || fromId === toId || !groupIds.includes(fromId) || !groupIds.includes(toId)) return
    const rank = computeRanks()
    const origFrom = groupIds.indexOf(fromId), origTo = groupIds.indexOf(toId)
    const newOrder = groupIds.filter((id) => id !== fromId)
    let at = newOrder.indexOf(toId)
    if (origFrom < origTo) at += 1
    newOrder.splice(at, 0, fromId)
    const slots = groupIds.map((id) => rank.get(id)).sort((a, b) => a - b)
    const slotFor = new Map(newOrder.map((id, i) => [id, slots[i]]))
    persist({ ...list, items: list.items.map((it) => ({ ...it, sort: slotFor.has(it.id) ? slotFor.get(it.id) : rank.get(it.id) })) })
  }
  const dragRef = useRef(null)
  const onDragStartItem = (id) => { dragRef.current = id; setDragId(id) }
  const onDragOverItem = (id) => setDragOverId((v) => (v === id ? v : id))
  const onDragEndItem = () => { dragRef.current = null; setDragId(null); setDragOverId(null) }
  const onDropItem = (groupIds, targetId) => { const from = dragRef.current; onDragEndItem(); moveInGroup(groupIds, from, targetId) }

  // 篩選 + 分組
  const matching = useMemo(() => {
    if (!list) return []
    let arr = list.items
    if (member) arr = arr.filter((it) => (it.members || []).includes(member))
    if (statusFilter.length !== ALL_STATUSES.length) arr = arr.filter((it) => statusFilter.includes(it.status))
    if (q.trim()) { const s = q.trim().toLowerCase(); arr = arr.filter((it) => (it.name || '').toLowerCase().includes(s) || (it.note || '').toLowerCase().includes(s)) }
    return arr
  }, [list, member, statusFilter, q])

  const visible = useMemo(() => matching.filter((it) => inPackingLocation(it, location)), [matching, location])
  const groups = useMemo(() => tpl ? groupItems(visible, groupBy, tpl.config) : [], [visible, groupBy, tpl])
  const overall = list ? progress(list.items) : null
  const naCount = list ? list.items.filter((it) => it.status === 'na').length : 0

  // 列印抬頭嘅篩選摘要(反映用家目前揀咗嘅成員／狀態／分組／搜尋)
  const memberLabel = member ? (member === '全家共用' ? '共用' : member === '仁德共用' ? '兄弟' : member) : '全部成員'
  const statusLabel = statusFilter.length === ALL_STATUSES.length ? '全部狀態'
    : STATUS_OPTIONS.filter((o) => statusFilter.includes(o.value)).map((o) => o.label).join('／') || '冇揀狀態'
  const groupLabel = groupBy === 'category' ? '按類別' : '按時間'
  const filterSummary = [memberLabel, statusLabel, groupLabel, packingLabel(location), q.trim() ? '搜尋「' + q.trim() + '」' : '']
    .filter(Boolean).join('　·　')

  if (err) return <div className="pp-wrap"><header className="pp-top"><button className="pp-back" onClick={back}>‹ 出遊準備</button></header><div className="pp-err">{err}</div></div>
  if (list === undefined || !trip) return <div className="pp-wrap"><p className="pp-muted" style={{ padding: 20 }}>載入中…</p></div>

  return (
    <div className="pp-wrap pp-wrap-list">
      <header ref={topRef} className={'pp-top pp-trip-top' + (chromeHidden ? ' pp-chrome-hide' : '')}>
        <button type="button" className="pp-back" onClick={back}>‹ 出遊準備</button>
        <b className="pp-top-t">物資準備</b>
        {list !== null ? (
          <button type="button" className="pp-top-print" aria-label="列印 / 匯出 PDF"
            title="列印 / 匯出 PDF（按目前篩選）" onClick={printList}>
            <FilterGlyph name="print" />
          </button>
        ) : <span aria-hidden="true" />}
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

          <div className={'pp-controls' + (chromeHidden ? ' pp-chrome-hide' : '')} style={{ top: topH, transform: chromeHidden ? `translateY(calc(-100% - ${topH}px))` : undefined }}>
            <MemberFilter members={tpl?.config?.members || []} value={member} onChange={setMember} />
            <div className="pp-filter-toolbar pp-filter-toolbar-2btn">
              <div className="pp-filter-select">
                <FilterGlyph name={groupBy === 'category' ? 'grid' : 'calendar'} className="pp-select-leading" />
                <select aria-label="分組方式" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
                  <option value="category">按類別分組</option>
                  <option value="prepTime">按時間分組</option>
                </select>
                <FilterGlyph name="chevron" className="pp-select-chevron" />
              </div>
              <StatusMultiFilter value={statusFilter} onChange={setStatusFilter} />
              <button type="button" className={'pp-search-toggle' + (searchOpen ? ' on' : '')}
                aria-label={searchOpen ? '關閉並清除搜尋' : '搜尋物資'} aria-expanded={searchOpen}
                onClick={() => { if (searchOpen) setQ(''); setSearchOpen(!searchOpen) }}>
                <FilterGlyph name={searchOpen ? 'close' : 'search'} />
              </button>
              <button type="button" className={'pp-search-toggle pp-sort-toggle' + (sortMode ? ' on' : '')}
                aria-label={sortMode ? '完成排序' : '自訂排序'} aria-pressed={sortMode} title="自訂排序(上下移動)"
                onClick={() => setSortMode((v) => !v)}>
                {sortMode ? <span className="pp-sort-done">完成</span> : SORT_ICON}
              </button>
            </div>
            {searchOpen && <div className="pp-search-wrap">
              <FilterGlyph name="search" />
              <input className="pp-search" value={q} autoFocus aria-label="搜尋物資名稱或備註"
                onChange={(e) => setQ(e.target.value)} placeholder="搜尋物資…" />
            </div>}
            <PackingLocationFilter items={matching} location={location} onChange={setLocation} />
          </div>

          {msg && <div className="pp-inline-msg">{msg}</div>}
          {sortMode && <div className="pp-sort-hint">排序模式:直接拖曳卡片,或用 ↑ ↓ 喺同一分組內移動;搞掂撳「完成」。</div>}

          {groups.length === 0 && <p className="pp-muted" style={{ padding: '14px' }}>冇符合嘅物資。</p>}
          <div className="pp-groups">
          {groups.map(([key, gitems]) => {
            const gp = progress(gitems)
            const groupIds = gitems.map((g) => g.id)
            return (
              <div key={key} className="pp-group">
                <div className="pp-group-h"><b>{key}</b><span className="pp-group-p">{gp.done}/{gp.total}</span></div>
                <div className="pp-rows">
                  {gitems.map((it, idx) => (
                    <ItemRow key={it.id} it={it} days={days} groupBy={groupBy} location={location} menuUp={idx === gitems.length - 1}
                      sortMode={sortMode}
                      dragging={dragId === it.id} dragOver={dragOverId === it.id && dragId !== it.id}
                      onDragStart={() => onDragStartItem(it.id)}
                      onDragOver={() => onDragOverItem(it.id)}
                      onDrop={() => onDropItem(groupIds, it.id)}
                      onDragEnd={onDragEndItem}
                      onMoveUp={idx > 0 ? () => swapSort(it.id, gitems[idx - 1].id) : null}
                      onMoveDown={idx < gitems.length - 1 ? () => swapSort(it.id, gitems[idx + 1].id) : null}
                      onStatus={(s) => upd(it.id, { status: s })}
                      onQty={(qv) => upd(it.id, { qty: qv })}
                      onPacking={(qty, backpackQty) => upd(it.id, { qty, backpackQty })}
                      onDel={it.fromTemplateId ? null : () => del(it.id)}
                      onName={it.fromTemplateId ? null : (v) => upd(it.id, { name: v })} />
                  ))}
                </div>
              </div>
            )
          })}
          </div>

          <div className="pp-extra">
            <button type="button" className="pp-add" onClick={addExtra}>+ 新增本次專用物資</button>
            <button type="button" className="pp-btn ghost sm" onClick={sync} disabled={!tpl}>同步範本新增項目</button>
          </div>

          <label className="pp-tripnote">
            本次旅行備註
            <textarea value={list.note} onChange={(e) => setList({ ...list, note: e.target.value })} onBlur={() => persist(list)} rows={3} placeholder="例如:今次唔帶 BB 車 / 酒店有風筒…" />
          </label>

          {/* 列印區:平時收埋,@media print 先顯示;內容跟當前篩選(groups)動態輸出 */}
          <div className="pp-print" aria-hidden="true" ref={printRef}>
            <div className="pp-print-head">
              <h1>{shortTitle(trip.title)}</h1>
              <div className="pp-print-sub">{days} 日{dateRange(trip) ? ' · ' + dateRange(trip) : ''}　|　已準備 {overall.done}/{overall.total}</div>
              <div className="pp-print-filters">{filterSummary}</div>
            </div>
            {groups.length === 0 && <p className="pp-print-empty">冇符合嘅物資。</p>}
            {groups.map(([key, gitems]) => {
              const gp = progress(gitems)
              return (
                <div key={key} className="pp-print-group">
                  <h2>{key}<span>{gp.done}/{gp.total}</span></h2>
                  <ul>
                    {gitems.map((it) => {
                      const pmeta = [...(it.members || [])]
                      if (groupBy !== 'prepTime' && it.prepTime) pmeta.push(it.prepTime)
                      if (it.condition) pmeta.push(it.condition)
                      const box = it.status === 'done' ? '✓' : it.status === 'na' ? '–' : ''
                      const allocation = packingAllocation(it)
                      const printQty = location === 'all' ? allocation.total : allocation[location]
                      if (allocation.eligible) pmeta.push(location === 'all' ? [allocation.backpack > 0 ? '背囊 ' + allocation.backpack : '', allocation.suitcase > 0 ? '行李箱 ' + allocation.suitcase : ''].filter(Boolean).join('／') || '未分配' : packingLabel(location))
                      return (
                        <li key={it.id} className={'s-' + it.status}>
                          <span className="box">{box}</span>
                          <span className="nm">{it.name}{allocation.eligible || Number(it.qty) > 1 ? ' ×' + printQty : ''}</span>
                          {pmeta.length > 0 && <span className="mt">{pmeta.join(' · ')}</span>}
                          {it.note && <span className="nt">{it.note}</span>}
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )
            })}
            {list.note && <div className="pp-print-tripnote"><b>本次備註</b>{list.note}</div>}
          </div>
        </>
      )}
    </div>
  )
}


const STATUS_OPTIONS = [
  { value: 'todo', label: '未準備' },
  { value: 'done', label: '已準備' },
  { value: 'na', label: '不適用' },
]
const ALL_STATUSES = STATUS_OPTIONS.map((s) => s.value)

function StatusMultiFilter({ value, onChange }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const all = ALL_STATUSES.every((s) => value.includes(s))
  const label = all ? '所有狀態' : !value.length ? '未選狀態'
    : value.length === 1 ? STATUS_OPTIONS.find((s) => s.value === value[0])?.label
    : value.includes('done') && value.includes('todo') ? '已／未準備' : value.length + ' 項狀態'
  useEffect(() => {
    if (!open) return
    const outside = (e) => { if (!rootRef.current?.contains(e.target)) setOpen(false) }
    const escape = (e) => {
      if (e.key === 'Escape') { setOpen(false); triggerRef.current?.focus() }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return (
    <div ref={rootRef} className={'pp-filter-select pp-status-filter' + (!all ? ' active' : '')}>
      <button ref={triggerRef} type="button" className="pp-status-trigger" aria-label={'準備狀態：' + label}
        aria-expanded={open} aria-controls="pp-status-options" onClick={() => setOpen((v) => !v)}>
        <FilterGlyph name="filter" className="pp-select-leading" />
        <span>{label}</span>
        <FilterGlyph name="chevron" className="pp-select-chevron" />
      </button>
      {open && <div className="pp-status-pop" id="pp-status-options" role="group" aria-label="準備狀態（可多選）">
        {STATUS_OPTIONS.map((s) => (
          <label key={s.value} className="pp-status-option">
            <input type="checkbox" checked={value.includes(s.value)}
              onChange={() => onChange(value.includes(s.value) ? value.filter((v) => v !== s.value) : [...value, s.value])} />
            <span>{s.label}</span>
          </label>
        ))}
        <div className="pp-status-actions">
          <button type="button" onClick={() => onChange([...ALL_STATUSES])}>全選</button>
          <button type="button" className="pp-status-done" onClick={() => { setOpen(false); triggerRef.current?.focus() }}>完成</button>
        </div>
      </div>}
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

// 「自訂排序」掣嘅上下箭嘴 icon
const SORT_ICON = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 4v16M8 4L5 7M8 4l3 3M16 20V4M16 20l-3-3M16 20l3-3" />
  </svg>
)

// 拖曳手柄(六點)icon
const GRIP_ICON = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
    <circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" />
    <circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" />
    <circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" />
  </svg>
)

// 存放位置與原有成員、狀態、文字搜尋可同時使用；不建立重複物資。
function PackingLocationFilter({ items, location, onChange }) {
  const options = [
    { value: 'all', label: '全部', icon: 'grid' },
    { value: 'backpack', label: '背囊', icon: 'backpack' },
    { value: 'suitcase', label: '行李箱', icon: 'luggage' },
  ]
  return <div className="pp-packing-filter">
    <div className="pp-packing-filter-head"><b>存放位置</b><span aria-live="polite">{items.filter((i) => inPackingLocation(i, location)).length} 項</span></div>
    <div className="pp-packing-locations" role="group" aria-label="存放位置">
      {options.map((o) => <button type="button" key={o.value} aria-label={o.label + '位置'} aria-pressed={location === o.value}
        className={'pp-packing-location' + (location === o.value ? ' on' : '')} onClick={() => onChange(o.value)}>
        <FilterGlyph name={o.icon} /><span>{o.label}</span><small>{items.filter((i) => inPackingLocation(i, o.value)).length}</small>
      </button>)}
    </div>
  </div>
}

function PackingEditor({ it, allocation, auto, onSave, onClose }) {
  const [total, setTotal] = useState(allocation.total)
  const [bag, setBag] = useState(allocation.backpack)
  const changeTotal = (raw) => {
    const next = quantity(raw)
    setTotal(next); setBag((b) => Math.min(b, next))
  }
  const changeBag = (raw) => setBag(Math.min(total, quantity(raw)))
  const changeCase = (raw) => setBag(total - Math.min(total, quantity(raw)))
  return <div className="pp-packing-editor">
    <div className="pp-packing-editor-title"><b>數量及存放</b>
      {auto != null && auto !== total && (
        <button type="button" className="pp-btn ghost sm" onClick={() => changeTotal(auto)}>自動 {auto}</button>
      )}
    </div>
    <div className="pp-packing-fields">
      <label className="pp-f-total"><span>總數</span>
        <input type="number" min="0" step="any" inputMode="decimal" aria-label={'修改' + it.name + '總數'} value={total}
          onChange={(e) => changeTotal(e.target.value)} /></label>
      <label className="pp-f-bag"><span><FilterGlyph name="backpack" />背囊</span>
        <input type="number" min="0" max={total} step="any" inputMode="decimal" value={bag} aria-label={'修改' + it.name + '背囊數量'} onChange={(e) => changeBag(e.target.value)} /></label>
      <label className="pp-f-case"><span><FilterGlyph name="luggage" />行李箱</span>
        <input type="number" min="0" max={total} step="any" inputMode="decimal" value={Number((total - bag).toFixed(8))} aria-label={'修改' + it.name + '行李箱數量'} onChange={(e) => changeCase(e.target.value)} /></label>
    </div>
    <div className="pp-packing-editor-foot">
      <button type="button" className="pp-btn ghost sm" onClick={onClose}>取消</button>
      <button type="button" className="pp-btn primary sm" onClick={() => { onSave(total, bag); onClose() }}>完成</button>
    </div>
  </div>
}

function ItemRow({ it, days, groupBy, location, sortMode, dragging, dragOver, onDragStart, onDragOver, onDrop, onDragEnd, onMoveUp, onMoveDown, onStatus, onQty, onPacking, onDel, onName, menuUp }) {
  const [qtyOpen, setQtyOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const rowRef = useRef(null)
  // 收埋「編輯數量及存放位置」面板(好高)時,瀏覽器會靜悄悄 shift 個 scroll,令剛改嘅件嘢走位。
  // 收埋前鎖住當時嘅 scroll 位置,之後約 400ms 內持續壓返(無論 shift 幾時發生都捉到),
  // 件嘢留喺原位繼續執下一件。
  const closeQty = () => {
    const keepY = window.scrollY
    setQtyOpen(false)
    const start = performance.now()
    const hold = () => {
      if (Math.abs(window.scrollY - keepY) > 1) window.scrollTo(0, keepY)
      if (performance.now() - start < 400) requestAnimationFrame(hold)
    }
    requestAnimationFrame(hold)
  }
  const auto = it.qtyRule ? computeQty(it, days) : null
  const na = it.status === 'na'
  const done = it.status === 'done'
  const isExtra = !it.fromTemplateId
  const allocation = packingAllocation(it)
  const shownQty = location === 'all' || !allocation.eligible ? allocation.total : allocation[location]
  // 衣物／藥物及護理／飲食 呢啲「物資」類,數量成日要調整(衫褲襪、尿片、濕巾、奶等),一律可改;
  // 其餘(證件/財務/家居檢查/其他等)維持淨係 qty>1、有數量規則或本次專用項目先顯示。
  const qtyCat = it.category === '衣物' || it.category === '藥物及護理' || it.category === '飲食'
  // noQty:提早要做嘅事項(例如「衣服提早洗好」)只係勾選做咗未,冇帶幾多之分,唔顯示數量。
  const showQty = !it.noQty && (allocation.eligible || qtyCat || Number(it.qty) > 1 || !!it.qtyRule || isExtra)

  // meta:移除同當前分組標題重複嘅文字
  const meta = []
  if (groupBy !== 'member') meta.push(...(it.members || []))
  if (groupBy !== 'prepTime' && it.prepTime) meta.push(it.prepTime)
  if (it.condition) meta.push(it.condition)
  if (allocation.eligible && location !== 'all' && shownQty !== allocation.total) meta.push('共 ' + allocation.total)

  const toggle = () => { if (!na) onStatus(done ? 'todo' : 'done') }

  return (
    <div ref={rowRef}
      className={'pp-row pp-packing-row s-' + it.status + (sortMode ? ' pp-sortable' : '') + (dragging ? ' pp-dragging' : '') + (dragOver ? ' pp-dragover' : '')}
      draggable={sortMode || undefined}
      onDragStart={sortMode ? (e) => { e.dataTransfer.effectAllowed = 'move'; onDragStart && onDragStart() } : undefined}
      onDragOver={sortMode ? (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; onDragOver && onDragOver() } : undefined}
      onDrop={sortMode ? (e) => { e.preventDefault(); onDrop && onDrop() } : undefined}
      onDragEnd={sortMode ? () => onDragEnd && onDragEnd() : undefined}>
      {na ? (
        <span className="pp-check" aria-label="此次不適用"><span className="pp-check-box na">–</span></span>
      ) : (
        <button type="button" className={'pp-check' + (done ? ' on' : '')} onClick={toggle}
          aria-pressed={done} aria-label={(done ? '已準備:' : '未準備:') + it.name}>
          <span className="pp-check-box">{done && CHECK}</span>
        </button>
      )}

      <div className="pp-row-main" onClick={na || isExtra || sortMode ? undefined : toggle}>
        {isExtra && onName ? (
          <input className="pp-row-nameinput" value={it.name} onChange={(e) => onName(e.target.value)} placeholder="物資名稱" onClick={(e) => e.stopPropagation()} />
        ) : (
          <span className="pp-row-name">{it.name}</span>
        )}
        {(meta.length > 0 || na) && <span className="pp-row-meta">{na ? ('此次不適用' + (meta.length ? ' · ' + meta.join(' · ') : '')) : meta.join(' · ')}</span>}
        {it.note && <span className="pp-row-note">{it.note}</span>}
        {allocation.eligible && <button type="button" className="pp-packing-tags" aria-label={'編輯' + it.name + '存放位置'}
          onClick={(e) => { e.stopPropagation(); setQtyOpen((v) => !v) }}>
          {allocation.backpack > 0 && <span className="pp-packing-tag bag"><FilterGlyph name="backpack" />背囊 {allocation.backpack}</span>}
          {allocation.suitcase > 0 && <span className="pp-packing-tag"><FilterGlyph name="luggage" />行李箱 {allocation.suitcase}</span>}
          {allocation.total === 0 && <span className="pp-packing-tag">未分配</span>}
        </button>}
      </div>

      {sortMode ? (
        <div className="pp-sort-ctrl">
          <span className="pp-drag-grip" aria-hidden="true">{GRIP_ICON}</span>
          <button type="button" className="pp-sort-btn" aria-label={'上移 ' + it.name} disabled={!onMoveUp} onClick={onMoveUp || undefined}>↑</button>
          <button type="button" className="pp-sort-btn" aria-label={'下移 ' + it.name} disabled={!onMoveDown} onClick={onMoveDown || undefined}>↓</button>
        </div>
      ) : (<>
      {showQty && (
        <div className="pp-qty">
          {qtyOpen && !allocation.eligible ? (
            <div className="pp-qty-ctl">
              <button type="button" onClick={() => onQty(Math.max(0, (it.qty || 0) - 1))} aria-label="減少">−</button>
              <input type="number" min="0" aria-label={'修改' + it.name + '數量'} value={it.qty} onChange={(e) => onQty(Math.max(0, Number(e.target.value) || 0))} />
              <button type="button" onClick={() => onQty((it.qty || 0) + 1)} aria-label="增加">+</button>
              {auto != null && auto !== it.qty && <button type="button" className="pp-qty-auto" onClick={() => onQty(auto)}>自動{auto}</button>}
              <button type="button" className="pp-qty-done" onClick={closeQty} aria-label="完成">✓</button>
            </div>
          ) : (
            <button type="button" className="pp-qty-chip" onClick={() => setQtyOpen((v) => !v)} aria-label={'數量 ' + shownQty + ',點擊修改'}>×{shownQty}</button>
          )}
        </div>
      )}

      <div className="pp-menu">
        <button type="button" className="pp-menu-btn" onClick={() => setMenuOpen((v) => !v)} aria-label="更多操作">⋮</button>
        {menuOpen && (
          <>
            <div className="pp-menu-back" onClick={() => setMenuOpen(false)} />
            <div className={'pp-menu-pop' + (menuUp ? ' up' : '')}>
              {allocation.eligible && <button type="button" onClick={() => { setQtyOpen(true); setMenuOpen(false) }}>編輯存放位置</button>}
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
      </>)}
      {qtyOpen && allocation.eligible && <PackingEditor it={it} allocation={allocation} auto={auto}
        onSave={onPacking} onClose={closeQty} />}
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
  // 每個分組內:不適用(na)沉到最底,其餘按 item 原本 sort 次序排
  const bySort = (a, b) => {
    const naDiff = (a.status === 'na' ? 1 : 0) - (b.status === 'na' ? 1 : 0)
    if (naDiff) return naDiff
    return (Number(a.sort) || 0) - (Number(b.sort) || 0)
  }
  return keys.map((k) => [k, groups.get(k).slice().sort(bySort)])
}
