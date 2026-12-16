import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabase.js'
import { SITE_BASE } from '../site.js'
import { loadTemplate, saveTemplate, makeItem, loadTripList, progress, tripDays } from './prepData.js'
import './prep.css'

const go = (hash) => { window.location.hash = hash }

// #/prep:揀旅行 + 永久範本管理
export default function PrepHome() {
  const [tab, setTab] = useState('trips')
  const [trips, setTrips] = useState(null)
  const [lists, setLists] = useState({}) // slug -> {done,total,pct}
  const [tpl, setTpl] = useState(null)
  const [err, setErr] = useState('')
  const [saveState, setSaveState] = useState('idle') // idle | saving | saved | error
  const idleT = useRef(0)
  const lastNext = useRef(null)

  useEffect(() => {
    (async () => {
      try {
        const [{ data: tr, error: te }, listRows, t] = await Promise.all([
          supabase.from('trips').select('slug,title,data').order('updated_at', { ascending: false }),
          supabase.from('prep_trip_lists').select('trip_slug,data'),
          loadTemplate(),
        ])
        if (te) throw te
        setTrips(tr || [])
        const m = {}
        ;(listRows.data || []).forEach((r) => { m[r.trip_slug] = progress(r.data?.items || []) })
        setLists(m)
        setTpl(t)
      } catch (e) { setErr(e.message || String(e)) }
    })()
  }, [])

  const toIdle = () => { clearTimeout(idleT.current); idleT.current = setTimeout(() => setSaveState('idle'), 1600) }

  // 改範本:即時更新本地 + 存 Supabase
  const persist = async (next) => {
    setTpl(next); lastNext.current = next; setSaveState('saving'); clearTimeout(idleT.current)
    try { await saveTemplate(next); setSaveState('saved'); toIdle() }
    catch (e) { setSaveState('error') }
  }
  const retry = () => { if (lastNext.current) persist(lastNext.current) }

  return (
    <div className="pp-wrap">
      <header className="pp-top">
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
        <section className="pp-sec">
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

      {tab === 'template' && tpl && <TemplateEditor tpl={tpl} persist={persist} />}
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
function TemplateEditor({ tpl, persist }) {
  const { config, items } = tpl
  const [openId, setOpenId] = useState(null)
  const [showCfg, setShowCfg] = useState(false)

  const setItems = (next) => persist({ ...tpl, items: next.map((it, i) => ({ ...it, sort: i })) })
  const setConfig = (next) => persist({ ...tpl, config: next })

  const addItem = (category) => {
    const it = makeItem({ category })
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
  const cats = config.categories || []
  const byCat = {}
  ;[...cats, '（未分類）'].forEach((c) => (byCat[c] = []))
  items.forEach((it) => { const c = cats.includes(it.category) ? it.category : '（未分類）'; (byCat[c] = byCat[c] || []).push(it) })

  return (
    <section className="pp-sec">
      <div className="pp-cfg-row">
        <button type="button" className="pp-btn ghost sm" onClick={() => setShowCfg((v) => !v)}>
          {showCfg ? '收起分類設定' : '分類設定'}
        </button>
        <small className="pp-muted">{items.length} 項物資</small>
      </div>
      {showCfg && <ConfigEditor config={config} setConfig={setConfig} />}

      {Object.keys(byCat).map((c) => (
        (byCat[c].length > 0 || c !== '（未分類）') && (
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
    </section>
  )
}

function ItemRow({ it, config, open, onOpen, onUpd, onDel, onUp, onDown }) {
  const tags = [...(it.members || []), it.prepTime, it.condition].filter(Boolean)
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
