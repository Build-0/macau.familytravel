import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabase.js'
import { SITE_BASE } from '../site.js'
import { loadTemplate, saveTemplate, makeItem, loadTripList, progress, tripDays, cacheGet, cacheSet, subscribeRow, subscribeTable, idSet } from './prepData.js'
import { DEFAULT_CONFIG } from './seed.js'
import { FilterGlyph, MemberFilter } from './PrepFilters.jsx'
import { isPackable, suggestedBackpackLimit } from './packing.js'
import './prep.css'

const go = (hash) => { window.location.hash = hash }

// #/prep:揀旅行 + 永久範本管理
export default function PrepHome() {
  const [tab, setTab] = useState('trips')
  // 由本地快取即時顯示(stale-while-revalidate),fetch 返到再更新
  const [trips, setTrips] = useState(() => cacheGet('trips') ?? null)
  const [lists, setLists] = useState(() => cacheGet('lists') ?? {}) // slug -> {done,total,pct}
  const [tpl, setTpl] = useState(() => cacheGet('tpl') ?? null)
  const [err, setErr] = useState('')
  const [saveState, setSaveState] = useState('idle') // idle | saving | saved | error
  const idleT = useRef(0)
  const lastNext = useRef(null)
  const topRef = useRef(null)
  const [topH, setTopH] = useState(0)
  const baseIds = useRef(new Set())   // 範本基準 item id 集合(合併儲存用)
  const lastWrittenMs = useRef(0)     // 上次本地寫入範本嘅 server updated_at(ms)

  useEffect(() => {
    // 旅行清單 tab 只需要 trips(日數) + 各清單進度 —— 先載呢兩樣,盡快顯示。
    // trips 只攞 days 陣列(算日數用),唔好攞成份行程 data(住宿/交通/預算等),慳 payload。
    (async () => {
      try {
        const [{ data: tr, error: te }, listRows] = await Promise.all([
          supabase.from('trips').select('slug,title,days:data->days').order('updated_at', { ascending: false }),
          supabase.from('prep_trip_lists').select('trip_slug,data'),
        ])
        if (te) throw te
        const shaped = (tr || []).map((r) => ({ slug: r.slug, title: r.title, data: { days: r.days } }))
        setTrips(shaped); cacheSet('trips', shaped)
        const m = {}
        ;(listRows.data || []).forEach((r) => { m[r.trip_slug] = progress(r.data?.items || []) })
        setLists(m); cacheSet('lists', m)
      } catch (e) { setErr(e.message || String(e)) }
    })()
    // 永久範本獨立載入(只喺「永久範本」tab / 建立清單時先用到),唔好阻住旅行清單顯示。
    loadTemplate().then((t) => {
      setTpl(t); cacheSet('tpl', t)
      baseIds.current = idSet(t.items)
      lastWrittenMs.current = t._updatedAt ? new Date(t._updatedAt).getTime() : 0
    }).catch((e) => setErr(e.message || String(e)))
  }, [])

  // 即時同步:各行程清單進度(別部機勾選)即時反映喺首頁。
  useEffect(() => subscribeTable('prep_trip_lists', (row) => {
    if (!row.trip_slug) return
    setLists((m) => { const n = { ...m, [row.trip_slug]: progress(row.data?.items || []) }; cacheSet('lists', n); return n })
  }), [])

  // 即時同步:永久範本(別部機編輯)自動更新;忽略自己回音同更舊事件。
  useEffect(() => subscribeRow('prep_templates', 'id', 'family', ({ data, updatedAt }) => {
    const ms = updatedAt ? new Date(updatedAt).getTime() : 0
    if (ms && ms <= lastWrittenMs.current) return
    lastWrittenMs.current = ms
    const t = { config: { ...DEFAULT_CONFIG, ...(data.config || {}) }, items: Array.isArray(data.items) ? data.items : [] }
    baseIds.current = idSet(t.items)
    setTpl(t); cacheSet('tpl', t)
  }), [])

  useEffect(() => {
    const el = topRef.current
    if (!el) return
    const measure = () => setTopH(el.offsetHeight)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener('resize', measure)
    return () => { ro.disconnect(); window.removeEventListener('resize', measure) }
  }, [])

  const toIdle = () => { clearTimeout(idleT.current); idleT.current = setTimeout(() => setSaveState('idle'), 1600) }

  // 改範本:即時更新本地 + 存 Supabase
  const persist = async (next) => {
    setTpl(next); cacheSet('tpl', next); lastNext.current = next; setSaveState('saving'); clearTimeout(idleT.current)
    try {
      const merged = await saveTemplate(next, baseIds.current)
      baseIds.current = idSet(merged.items)
      if (merged._updatedAt) lastWrittenMs.current = new Date(merged._updatedAt).getTime()
      // 若 DB 有別部機新增嘅項目,合併後會多過本地 → 採用合併版本
      if ((merged.items || []).length !== (next.items || []).length) {
        const m = { config: merged.config, items: merged.items }
        setTpl(m); cacheSet('tpl', m); lastNext.current = m
      }
      setSaveState('saved'); toIdle()
    }
    catch (e) { setSaveState('error') }
  }
  const retry = () => { if (lastNext.current) persist(lastNext.current) }

  return (
    <div className="pp-wrap pp-wrap-home">
      <header ref={topRef} className="pp-top">
        <a href={SITE_BASE} className="pp-back">‹ 首頁</a>
        <b className="pp-top-t">出遊準備</b>
        <SaveBadge state={saveState} onRetry={retry} />
      </header>

      {err && <div className="pp-err">{err}</div>}

      <div className="pp-tabs">
        <button type="button" className={tab === 'trips' ? 'on' : ''} onClick={() => setTab('trips')}>旅行清單</button>
        <button type="button" className={tab === 'template' ? 'on' : ''} onClick={() => setTab('template')}>永久範本</button>
      </div>

      {tab === 'trips' && (
        <section className="pp-sec pp-trips-sec">
          {trips === null && <p className="pp-muted">載入中…</p>}
          {trips && !trips.length && <p className="pp-muted">仲未有行程。</p>}
          {(trips || []).map((t) => {
            const p = lists[t.slug]
            return (
              <button key={t.slug} type="button" className="pp-trip" onClick={() => go('#/prep/' + t.slug)}>
                <div className="pp-trip-main">
                  <b>{t.title}</b>
                  <small>{tripDays(t)} 日 · {p ? `已準備 ${p.done}/${p.total}` : '未建立清單'}</small>
                </div>
                {p ? (
                  <div className="pp-trip-pct"><div className="pp-trip-track"><span style={{ width: p.pct + '%' }} /></div><em>{p.pct}%</em></div>
                ) : (
                  <span className="pp-trip-new">建立 ›</span>
                )}
              </button>
            )
          })}
          <p className="pp-hint">每次旅行各自一份獨立清單,勾選同備註唔會互相影響。</p>
        </section>
      )}

      {tab === 'template' && tpl && <TemplateEditor tpl={tpl} persist={persist} topH={topH} />}
      {tab === 'template' && !tpl && <p className="pp-muted">載入中…</p>}
    </div>
  )
}

function SaveBadge({ state, onRetry }) {
  if (state === 'error') return <button type="button" className="pp-save error" onClick={onRetry}>儲存失敗 · 重試</button>
  const t = state === 'saving' ? '儲存中…' : state === 'saved' ? '已儲存 ✓' : ''
  return <span className={'pp-save ' + state}>{t}</span>
}

// ── 永久範本編輯:分類分組 + 新增/編輯/刪除/排序 + config ──
function TemplateEditor({ tpl, persist, topH }) {
  const { config, items } = tpl
  const [openId, setOpenId] = useState(null)
  const [showCfg, setShowCfg] = useState(false)
  const [member, setMember] = useState('')
  const [category, setCategory] = useState('')
  const [prepTime, setPrepTime] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [q, setQ] = useState('')

  const cats = config.categories || []
  const times = config.times || []
  const members = config.members || []
  const effectiveCategory = category === '（未分類）' || cats.includes(category) ? category : ''
  const effectiveTime = prepTime === '（未定時間）' || times.includes(prepTime) ? prepTime : ''
  const effectiveMember = members.includes(member) ? member : ''
  const catOf = (it) => cats.includes(it.category) ? it.category : '（未分類）'
  const timeOf = (it) => times.includes(it.prepTime) ? it.prepTime : '（未定時間）'
  const filtered = Boolean(effectiveMember || effectiveCategory || effectiveTime || q.trim())
  const search = q.trim().toLowerCase()
  const visibleItems = items.filter((it) => {
    // 保持正在編輯的列可見，避免改名、改分類或成員途中被篩走。
    if (it.id === openId) return true
    if (effectiveMember && !(it.members || []).includes(effectiveMember)) return false
    if (effectiveCategory && catOf(it) !== effectiveCategory) return false
    if (effectiveTime && timeOf(it) !== effectiveTime) return false
    if (search && ![it.name, it.note, it.condition].some((x) => String(x || '').toLowerCase().includes(search))) return false
    return true
  })
  const clearFilters = () => { setMember(''); setCategory(''); setPrepTime(''); setQ(''); setSearchOpen(false); setOpenId(null) }
  const changeFilter = (setter, value) => { setOpenId(null); setter(value) }

  const setItems = (next) => persist({ ...tpl, items: next.map((it, i) => ({ ...it, sort: i })) })
  const setConfig = (next) => persist({ ...tpl, config: next })

  const addItem = (category) => {
    const it = makeItem({
      category: category === '（未分類）' ? '' : category,
      members: effectiveMember ? [effectiveMember] : [],
      prepTime: effectiveTime && effectiveTime !== '（未定時間）' ? effectiveTime : '',
    })
    setQ('')
    setItems([...items, it])
    setOpenId(it.id)
  }
  const updItem = (id, patch) => setItems(items.map((it) => (it.id === id ? { ...it, ...patch } : it)))
  const delItem = (id) => { setItems(items.filter((it) => it.id !== id)); if (openId === id) setOpenId(null) }
  const move = (id, dir) => {
    const i = items.findIndex((it) => it.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= items.length) return
    const next = items.slice()
    ;[next[i], next[j]] = [next[j], next[i]]
    setItems(next)
  }

  // 類別排序分組
  const byCat = {}
  ;[...cats, '（未分類）'].forEach((c) => (byCat[c] = []))
  visibleItems.forEach((it) => { const c = catOf(it); (byCat[c] = byCat[c] || []).push(it) })

  return (
    <section className="pp-sec pp-template-editor">
      <div className="pp-controls pp-template-controls" style={{ top: topH }}>
        <MemberFilter members={members} value={effectiveMember} onChange={(v) => changeFilter(setMember, v)} />
        <div className="pp-filter-toolbar">
          <div className={'pp-filter-select' + (effectiveCategory ? ' active' : '')}>
            <FilterGlyph name="grid" className="pp-select-leading" />
            <select aria-label="篩選物資類別" value={effectiveCategory} onChange={(e) => changeFilter(setCategory, e.target.value)}>
              <option value="">所有類別</option>
              {cats.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value="（未分類）">未分類</option>
            </select>
            <FilterGlyph name="chevron" className="pp-select-chevron" />
          </div>
          <div className={'pp-filter-select' + (effectiveTime ? ' active' : '')}>
            <FilterGlyph name="calendar" className="pp-select-leading" />
            <select aria-label="篩選準備時間" value={effectiveTime} onChange={(e) => changeFilter(setPrepTime, e.target.value)}>
              <option value="">所有時間</option>
              {times.map((t) => <option key={t} value={t}>{t}</option>)}
              <option value="（未定時間）">未定時間</option>
            </select>
            <FilterGlyph name="chevron" className="pp-select-chevron" />
          </div>
          <button type="button" className={'pp-search-toggle' + (searchOpen ? ' on' : '')}
            aria-label={searchOpen ? '關閉並清除搜尋' : '搜尋物資'} aria-expanded={searchOpen}
            onClick={() => { if (searchOpen) changeFilter(setQ, ''); setSearchOpen(!searchOpen) }}>
            <FilterGlyph name={searchOpen ? 'close' : 'search'} />
          </button>
        </div>
        {searchOpen && <div className="pp-search-wrap">
          <FilterGlyph name="search" />
          <input className="pp-search" autoFocus value={q} aria-label="搜尋範本物資"
            onChange={(e) => changeFilter(setQ, e.target.value)} placeholder="搜尋物資或備註…" />
        </div>}
        <div className="pp-template-results">
          <span aria-live="polite">{filtered ? `顯示 ${visibleItems.length} / ${items.length} 項` : `${items.length} 項物資`}</span>
          {filtered && <button type="button" onClick={clearFilters}>清除篩選</button>}
        </div>
      </div>
      <div className="pp-cfg-row">
        <button type="button" className="pp-btn ghost sm" onClick={() => setShowCfg((v) => !v)}>
          {showCfg ? '收起分類設定' : '分類設定'}
        </button>

      </div>
      {showCfg && <ConfigEditor config={config} setConfig={setConfig} />}

      {visibleItems.length === 0 && <p className="pp-muted">冇符合篩選條件嘅物資。</p>}
      {filtered && visibleItems.length === 0 && !effectiveCategory &&
        <button type="button" className="pp-add" onClick={() => addItem('')}>+ 新增物資</button>}
      <div className="pp-cats">
      {Object.keys(byCat).map((c) => (
        (byCat[c].length > 0 || (!filtered && c !== '（未分類）') || (effectiveCategory === c && c !== '（未分類）')) && (
          <div key={c} className="pp-cat">
            <div className="pp-cat-h"><b>{c}</b><span>{byCat[c].length}</span></div>
            {byCat[c].map((it) => (
              <ItemRow key={it.id} it={it} config={config} open={openId === it.id}
                onOpen={() => setOpenId(openId === it.id ? null : it.id)}
                onUpd={(p) => updItem(it.id, p)} onDel={() => delItem(it.id)}
                onUp={() => move(it.id, -1)} onDown={() => move(it.id, 1)} />
            ))}
            {c !== '（未分類）' && (
              <button type="button" className="pp-add" onClick={() => addItem(c)}>+ 加入「{c}」物資</button>
            )}
          </div>
        )
      ))}
      </div>
    </section>
  )
}

function ItemRow({ it, config, open, onOpen, onUpd, onDel, onUp, onDown }) {
  const suggested = suggestedBackpackLimit(it)
  const bagDefault = it.backpackDefault == null ? suggested : Number(it.backpackDefault)
  const tags = [...(it.members || []), it.prepTime, it.condition, isPackable(it) && bagDefault > 0 ? ('背囊預設 ' + (bagDefault === Infinity ? '全部' : bagDefault)) : ''].filter(Boolean)
  return (
    <div className={'pp-item' + (open ? ' open' : '')}>
      <button type="button" className="pp-item-head" onClick={onOpen}>
        <span className="pp-item-name">{it.name || '（未命名）'}</span>
        <span className="pp-item-tags">{tags.join(' · ')}</span>
      </button>
      {open && (
        <div className="pp-item-edit">
          <label>名稱<input value={it.name} onChange={(e) => onUpd({ name: e.target.value })} placeholder="物資名稱" /></label>
          <label>類別
            <select value={it.category} onChange={(e) => onUpd({ category: e.target.value })}>
              <option value="">（未分類）</option>
              {(config.categories || []).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label>準備時間
            <select value={it.prepTime} onChange={(e) => onUpd({ prepTime: e.target.value })}>
              <option value="">—</option>
              {(config.times || []).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <fieldset className="pp-members">
            <legend>使用成員</legend>
            {(config.members || []).map((m) => {
              const on = (it.members || []).includes(m)
              return (
                <button type="button" key={m} className={'pp-chip' + (on ? ' on' : '')}
                  onClick={() => onUpd({ members: on ? it.members.filter((x) => x !== m) : [...(it.members || []), m] })}>{m}</button>
              )
            })}
          </fieldset>
          <label>預設數量<input type="number" min="0" value={it.defaultQty ?? ''} onChange={(e) => onUpd({ defaultQty: e.target.value === '' ? null : Number(e.target.value) })} /></label>
          <QtyRuleEditor rule={it.qtyRule} onChange={(r) => onUpd({ qtyRule: r })} />
          {isPackable(it) && <label>背囊預設數量
            <input type="number" min="0" step="1" value={it.backpackDefault ?? ''} placeholder={'自動：' + (suggested === Infinity ? '全部' : suggested)}
              onChange={(e) => onUpd({ backpackDefault: e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0) })} />
            <small className="pp-muted">留空用輕量建議；0 = 全部放行李箱。每次旅行可獨立調整，不影響舊行程。</small>
          </label>}
          <label>適用條件<input value={it.condition} onChange={(e) => onUpd({ condition: e.target.value })} placeholder="例如:按需 / 夏天 / 野外" /></label>
          <label>備註<input value={it.note} onChange={(e) => onUpd({ note: e.target.value })} placeholder="備註" /></label>
          <div className="pp-item-actions">
            <button type="button" onClick={onUp}>↑</button>
            <button type="button" onClick={onDown}>↓</button>
            <button type="button" className="del" onClick={onDel}>刪除</button>
          </div>
        </div>
      )}
    </div>
  )
}

// 數量規則:perDay×天數 + addDays×天數 + add
function QtyRuleEditor({ rule, onChange }) {
  const r = rule || {}
  const set = (k, v) => {
    const n = { ...r, [k]: v === '' ? 0 : Number(v) }
    if (!n.perDay && !n.addDays && !n.add) onChange(null)
    else onChange(n)
  }
  return (
    <div className="pp-qr">
      <span className="pp-qr-lbl">自動數量規則（可留空用預設數量）</span>
      <div className="pp-qr-fields">
        <label>每日<input type="number" min="0" value={r.perDay || ''} onChange={(e) => set('perDay', e.target.value)} /></label>
        <label>×天數加<input type="number" min="0" value={r.addDays || ''} onChange={(e) => set('addDays', e.target.value)} /></label>
        <label>額外<input type="number" min="0" value={r.add || ''} onChange={(e) => set('add', e.target.value)} /></label>
      </div>
      <small className="pp-muted">數量 = 每日×天數 + (×天數加)×天數 + 額外</small>
    </div>
  )
}

// 分類設定:類別 / 準備時間 / 成員,可改
function CfgList({ label, k, config, setConfig }) {
  const arr = config[k] || []
  const [add, setAdd] = useState('')
  return (
    <div className="pp-cfg-list">
      <b>{label}</b>
      <div className="pp-cfg-items">
        {arr.map((v, i) => (
          <span key={i} className="pp-cfg-tag">
            {v}
            <button type="button" onClick={() => setConfig({ ...config, [k]: arr.filter((_, j) => j !== i) })}>×</button>
          </span>
        ))}
      </div>
      <div className="pp-cfg-add">
        <input value={add} onChange={(e) => setAdd(e.target.value)} placeholder={'新增' + label} />
        <button type="button" onClick={() => { if (add.trim()) { setConfig({ ...config, [k]: [...arr, add.trim()] }); setAdd('') } }}>加</button>
      </div>
    </div>
  )
}

function ConfigEditor({ config, setConfig }) {
  return (
    <div className="pp-cfg">
      <CfgList label="物資類別" k="categories" config={config} setConfig={setConfig} />
      <CfgList label="準備時間" k="times" config={config} setConfig={setConfig} />
      <CfgList label="使用成員" k="members" config={config} setConfig={setConfig} />
    </div>
  )
}
