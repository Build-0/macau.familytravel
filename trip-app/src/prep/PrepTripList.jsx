import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase.js'
import {
  loadTemplate, loadTripList, saveTripList, buildListFromTemplate,
  syncNewFromTemplate, extraTripItem, computeQty, progress, tripDays,
} from './prepData.js'
import './prep.css'

const back = () => { window.location.hash = '#/prep' }

// #/prep/<slug>:某次旅行嘅獨立準備清單
export default function PrepTripList({ slug }) {
  const [trip, setTrip] = useState(null)
  const [tpl, setTpl] = useState(null)
  const [list, setList] = useState(undefined) // undefined=載入中, null=未建立, {note,items}
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [groupBy, setGroupBy] = useState('prepTime')
  const [member, setMember] = useState('')     // 成員篩選,'' = 全部
  const [onlyTodo, setOnlyTodo] = useState(false)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const flashT = useRef(0)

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

  const days = tripDays(trip)
  const flash = (m) => { setNote(m); clearTimeout(flashT.current); flashT.current = setTimeout(() => setNote(''), 2000) }

  const persist = async (next) => {
    setList(next)
    try { await saveTripList(slug, next); flash('已儲存') } catch (e) { setErr('儲存失敗:' + (e.message || e)) }
  }

  const create = async () => {
    setBusy(true); setErr('')
    try { const l = buildListFromTemplate(tpl, days); await saveTripList(slug, l); setList(l); flash('已由範本建立清單') }
    catch (e) { setErr(e.message || String(e)) }
    setBusy(false)
  }
  const sync = async () => {
    const { added, items } = syncNewFromTemplate(list, tpl, days)
    if (!added) { flash('冇新項目'); return }
    await persist({ ...list, items })
    flash('由範本加入 ' + added + ' 項')
  }

  const upd = (id, patch) => persist({ ...list, items: list.items.map((it) => (it.id === id ? { ...it, ...patch } : it)) })
  const del = (id) => persist({ ...list, items: list.items.filter((it) => it.id !== id) })
  const addExtra = () => {
    const it = extraTripItem({ name: '', category: '', prepTime: '' })
    persist({ ...list, items: [...list.items, it] })
  }

  // 篩選 + 分組
  const visible = useMemo(() => {
    if (!list) return []
    let arr = list.items
    if (member) arr = arr.filter((it) => (it.members || []).includes(member))
    if (onlyTodo) arr = arr.filter((it) => it.status === 'todo')
    if (q.trim()) { const s = q.trim().toLowerCase(); arr = arr.filter((it) => (it.name || '').toLowerCase().includes(s) || (it.note || '').toLowerCase().includes(s)) }
    return arr
  }, [list, member, onlyTodo, q])

  const groups = useMemo(() => tpl ? groupItems(visible, groupBy, tpl.config) : [], [visible, groupBy, tpl])
  const overall = list ? progress(list.items) : null

  if (err) return <div className="pp-wrap"><header className="pp-top"><button className="pp-back" onClick={back}>‹ 出遊準備</button></header><div className="pp-err">{err}</div></div>
  if (list === undefined || !trip) return <div className="pp-wrap"><p className="pp-muted" style={{ padding: 20 }}>載入中…</p></div>

  return (
    <div className="pp-wrap">
      <header className="pp-top">
        <button type="button" className="pp-back" onClick={back}>‹ 出遊準備</button>
        <b className="pp-top-t">{trip.title}</b>
        <button type="button" className="pp-logout" onClick={() => supabase.auth.signOut()}>登出</button>
      </header>
      {note && <div className="pp-note">{note}</div>}

      {list === null ? (
        <div className="pp-empty">
          <p>呢個行程仲未有準備清單。</p>
          <button type="button" className="pp-btn primary" disabled={busy || !tpl} onClick={create}>由永久範本建立清單（{days} 日）</button>
          <p className="pp-hint">建立後係獨立副本,之後改範本唔會覆蓋呢份清單。</p>
        </div>
      ) : (
        <>
          <div className="pp-prog-big">
            <div className="pp-prog-bar"><span style={{ width: overall.pct + '%' }} /></div>
            <div className="pp-prog-txt"><b>{overall.pct}%</b> 已準備 {overall.done}/{overall.total}<small>（{days} 日 · 此次不適用唔計）</small></div>
          </div>

          <div className="pp-controls">
            <div className="pp-seg">
              {[['prepTime', '按時間'], ['category', '按類別'], ['member', '按成員']].map(([k, l]) => (
                <button key={k} type="button" className={groupBy === k ? 'on' : ''} onClick={() => setGroupBy(k)}>{l}</button>
              ))}
            </div>
            <input className="pp-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋物資…" />
            <div className="pp-filter-row">
              <button type="button" className={'pp-chip' + (member === '' ? ' on' : '')} onClick={() => setMember('')}>全部成員</button>
              {(tpl.config.members || []).map((m) => (
                <button type="button" key={m} className={'pp-chip' + (member === m ? ' on' : '')} onClick={() => setMember(member === m ? '' : m)}>{m}</button>
              ))}
            </div>
            <label className="pp-only"><input type="checkbox" checked={onlyTodo} onChange={(e) => setOnlyTodo(e.target.checked)} /> 只顯示未準備</label>
          </div>

          {groups.length === 0 && <p className="pp-muted" style={{ padding: '10px 2px' }}>冇符合嘅物資。</p>}
          {groups.map(([key, gitems]) => {
            const gp = progress(gitems)
            return (
              <div key={key} className="pp-group">
                <div className="pp-group-h"><b>{key}</b><span className="pp-group-p">{gp.done}/{gp.total}</span></div>
                {gitems.map((it) => (
                  <ItemRow key={it.id} it={it} days={days} onStatus={(s) => upd(it.id, { status: s })}
                    onQty={(qv) => upd(it.id, { qty: qv })} onDel={it.fromTemplateId ? null : () => del(it.id)}
                    onName={it.fromTemplateId ? null : (v) => upd(it.id, { name: v })} />
                ))}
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

const STATUS_BTNS = [['todo', '○', '未準備'], ['done', '✓', '已準備'], ['na', '⊘', '此次不適用']]

function ItemRow({ it, days, onStatus, onQty, onDel, onName }) {
  const auto = it.qtyRule ? computeQty(it, days) : null
  const tags = [...(it.members || []), it.condition].filter(Boolean)
  return (
    <div className={'pp-row s-' + it.status}>
      <div className="pp-row-status">
        {STATUS_BTNS.map(([s, g, lbl]) => (
          <button key={s} type="button" aria-label={lbl} title={lbl} className={'pp-st' + (it.status === s ? ' on ' + s : '')} onClick={() => onStatus(s)}>{g}</button>
        ))}
      </div>
      <div className="pp-row-main">
        {onName ? (
          <input className="pp-row-nameinput" value={it.name} onChange={(e) => onName(e.target.value)} placeholder="物資名稱" />
        ) : (
          <span className="pp-row-name">{it.name}</span>
        )}
        {tags.length > 0 && <span className="pp-row-tags">{tags.join(' · ')}</span>}
        {it.note && <span className="pp-row-note">{it.note}</span>}
      </div>
      <div className="pp-row-qty">
        <button type="button" onClick={() => onQty(Math.max(0, (it.qty || 0) - 1))} aria-label="減少">−</button>
        <span>{it.qty}</span>
        <button type="button" onClick={() => onQty((it.qty || 0) + 1)} aria-label="增加">+</button>
        {auto != null && auto !== it.qty && <button type="button" className="pp-qty-auto" title="套用自動數量" onClick={() => onQty(auto)}>自動{auto}</button>}
        {onDel && <button type="button" className="pp-row-del" onClick={onDel} aria-label="刪除">🗑</button>}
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
