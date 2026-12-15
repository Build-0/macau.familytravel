import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase.js'
import { watchFreshness } from './freshness.js'
import { APP_BASE, SITE_BASE } from './site.js'
import './trip.css'

// 公開行程頁(唔使登入):網址 #/t/<slug>。版面固定,內容全部來自 trips.data(JSON)。
// 定位:資訊清晰嘅旅行手冊 —— 文字同時間表為主,相片只係點綴(細圖),唔用全幅大圖。
// 次序:標題+封面 → 摘要(住宿/景點/交通) → 每日時間表 → 交通+地圖 → 酒店 → 預算 → 出發前確認+資料來源
export const tripSlug = () => {
  const m = window.location.hash.match(/^#\/t\/([^/?]+)/)
  return m ? decodeURIComponent(m[1]) : null
}

const mapUrl = (m) => {
  if (!m) return ''
  if (m.url) return m.url
  const q = m.lat != null && m.lng != null ? `${m.lat},${m.lng}` : m.q
  return q ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) : ''
}

// 有座標就用 OpenStreetMap 內嵌小地圖(免金鑰,所有手機都開到)
const osmEmbed = (m) => {
  if (!m || m.lat == null || m.lng == null) return ''
  const d = 0.007
  return `https://www.openstreetmap.org/export/embed.html?bbox=${m.lng - d},${m.lat - d * 0.7},${m.lng + d},${m.lat + d * 0.7}&layer=mapnik&marker=${m.lat},${m.lng}`
}
// 圖下面嘅相片說明用精簡版;完整來源(連同「Wikimedia Commons」等)集中放喺「相片來源」
const shortCredit = (c) => String(c || '').replace(/\s*\/\s*(Wikimedia Commons|Pexels|Unsplash|Pixabay)/i, '')
// Wikimedia 原圖好大(成 1400px),手機每次入都要慢慢 load 先顯示 → 閃/窒。
// 按用途縮到合適寬度(封面大啲、縮圖細啲),load 快好多、少好多閃。
const wikiThumb = (u, w) => {
  if (!u || !/wiki\/Special:FilePath/i.test(u)) return u
  if (/[?&]width=/i.test(u)) return u.replace(/([?&]width=)\d+/i, '$1' + w)
  return u + (u.includes('?') ? '&' : '?') + 'width=' + w
}
const isTbd = (v) => /待定|待確認|待查/.test(String(v))

const BASE = APP_BASE
let IMGMAP = {}
let mapP
// 建置時 gen-share.mjs 會將行程相片鏡像到 trip-img/,map.json 係「原網址 → 本站副本」
const loadImgMap = () => (mapP ||= fetch(BASE + 'trip-img/map.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})).then((m) => { IMGMAP = m }))

// 同一張相只出現一次(封面 → 每日 → 項目 → 酒店 → 交通),重複嘅自動拎走
function dedupeImages(d) {
  const c = JSON.parse(JSON.stringify(d || {}))
  const seen = new Set()
  const take = (o) => {
    if (!o || !o.image) return
    if (seen.has(o.image)) { delete o.image; delete o.credit } else seen.add(o.image)
  }
  take(c.cover)
  for (const day of c.days || []) {
    take(day)
    for (const g of day.gallery || []) take(g)
    for (const it of day.items || []) take(it)
  }
  take(c.hotel)
  for (const t of c.transport || []) take(t)
  return c
}

// 圖片:先用本站副本 → 失敗退返原網址 → 再失敗顯示柔和底色 + 標題
// 冇指定 pos 時按相片方向自動揀裁切:直幅放入橫框 → 取偏上;橫幅放入直框 → 取中間
function Pic({ src, alt, credit, cls = '', ratio, pos, eager }) {
  const [bad, setBad] = useState(false)
  const ext = wikiThumb(src, eager ? 1000 : 520) // 外部圖縮到合適寬度,手機 load 快、少閃
  const [cur, setCur] = useState(() => (src && IMGMAP[src] ? BASE + IMGMAP[src] : ext))
  const [auto, setAuto] = useState('')
  const [loaded, setLoaded] = useState(false)
  const imgRef = useRef(null)
  const slotW = ratio ? (() => { const [a, b] = String(ratio).split('/').map(Number); return b ? a / b : 0 })() : 0
  const mark = (im) => {
    setLoaded(true)
    if (pos || !im) return
    const ir = im.naturalWidth / im.naturalHeight
    if (slotW && ir < slotW) setAuto('50% 30%')
  }
  // 防快取 gotcha:圖已喺快取、onLoad 喺掛 handler 前已觸發,就喺掛載後補認
  useEffect(() => {
    const im = imgRef.current
    if (im && im.complete && im.naturalWidth > 0) mark(im)
  }, [cur])
  if (!src) return null
  const onLoad = (e) => mark(e.currentTarget)
  return (
    <figure className={'tp-fig ' + cls}>
      <div className={'tp-img' + (loaded || bad ? ' tp-done' : '')} style={ratio ? { aspectRatio: ratio } : undefined}>
        {bad ? <div className="tp-ph"><span>{alt}</span></div> : <img ref={imgRef} className={loaded ? 'tp-in' : ''} src={cur} alt={alt || ''} loading={eager ? 'eager' : 'lazy'} fetchpriority={eager ? 'high' : undefined} referrerPolicy="no-referrer" style={pos || auto ? { objectPosition: pos || auto } : undefined} onLoad={onLoad} onError={() => (cur !== ext ? setCur(ext) : setBad(true))} />}
      </div>
      {credit && !bad && <figcaption>{shortCredit(credit)}</figcaption>}
    </figure>
  )
}

const Verify = ({ show }) => (show ? <em className="tp-verify">待確認</em> : null)

const Links = ({ item }) => {
  const mu = mapUrl(item.map)
  const ls = item.links || []
  if (!mu && !ls.length) return null
  return (
    <p className="tp-act">
      {mu && <a href={mu} target="_blank" rel="noopener noreferrer">地圖 ↗</a>}
      {ls.map((l, i) => <a key={i} href={l.url} target="_blank" rel="noopener noreferrer">{l.label} ↗</a>)}
    </p>
  )
}

// 「詳細」:較長介紹、注意事項、連結全部收埋,撳開先見
const SHORT = 44
function Detail({ text, tips, item }) {
  const mu = mapUrl(item.map)
  const ls = item.links || []
  if (!text && !(tips && tips.length) && !mu && !ls.length) return null
  return (
    <details className="tp-more">
      <summary>詳細</summary>
      {text && <p>{text}</p>}
      {tips && tips.length > 0 && <ul>{tips.map((t, i) => <li key={i}>{t}</li>)}</ul>}
      <Links item={item} />
    </details>
  )
}

// kind: core 核心體驗 | transport 交通 | meal 餐飲 | note 注意事項
// importance: 3 主要(粗體 + 有相就顯示縮圖) | 2 次要(有相就顯示縮圖) | 1 一般
const importanceOf = (it) => {
  if (it.importance) return it.importance
  if (it.level === 'feature') return 3
  if (it.level === 'minor') return 1
  if (['transport', 'meal', 'note'].includes(it.kind)) return 1
  return it.image ? 3 : 1
}

// 時間表一行:左邊時間、右邊活動名稱 + 一兩句說明;有相就放右上角細縮圖(唔佔行高)
function Row({ it }) {
  const imp = importanceOf(it)
  const k = it.kind || 'core'
  const mu = mapUrl(it.map)
  // 冇提示、說明唔長 → 直接顯示(地圖連結接喺句尾),唔使撳「詳細」
  const inline = !!it.text && it.text.length <= SHORT && !(it.tips && it.tips.length)
  return (
    <li className={'tp-row k-' + k + ' i' + imp}>
      <span className="tp-rt">{it.time}{it.end && <small>– {it.end}</small>}{it.verify && <em className="tp-verify">待確認</em>}</span>
      <div className="tp-rb">
        <h3>{it.icon && <i>{it.icon}</i>}{it.title}</h3>
        {inline ? <p>{it.text}{mu && <> <a className="tp-ilink" href={mu} target="_blank" rel="noopener noreferrer">地圖 ↗</a></>}{(it.links || []).map((l, i) => <a key={i} className="tp-ilink" href={l.url} target="_blank" rel="noopener noreferrer"> {l.label} ↗</a>)}</p> : <Detail text={it.text && it.text.length > SHORT ? it.text : ''} tips={it.tips} item={it} />}
      </div>
      {it.image && imp >= 2 && <Pic src={it.image} alt={it.title} cls="tp-th" ratio="1 / 1" pos={it.pos} />}
    </li>
  )
}

// 由 "12月21日（一）" 拎出日數同星期,做左邊日曆格
const parseDate = (s) => {
  const m = String(s || '').match(/(\d{1,2})月(\d{1,2})日(?:（(.)）)?/)
  if (!m) return null
  return { mon: m[1], day: m[2], wd: m[3] ? '星期' + m[3] : '' }
}
// 「方案」唔算正式一日,會歸入「度假方案比較」而唔出現喺每日列表
const isPlan = (day) => /^\s*方案/.test(day.label || '') || /^\s*方案/.test(day.title || '')

// 每日行程:一行(日曆格 + 標題 + 查看詳細行程 + 箭嘴),撳一下展開當日完整時間表
function DayRow({ day, n }) {
  const dt = parseDate(day.date)
  const sub = day.theme && day.title && day.theme !== day.title ? day.title : ''
  return (
    <details className="tp2-day">
      <summary>
        <span className="tp2-daybox">
          {dt ? <><b>{dt.day}</b><small>{dt.wd || (dt.mon + '月')}</small></> : <><b>{n}</b><small>DAY</small></>}
        </span>
        <span className="tp2-dayt">
          <h3>{day.theme || day.title}</h3>
          <span className="tp2-daysub">查看詳細行程</span>
        </span>
        <span className="tp2-chev" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 6 15 12 9 18" /></svg>
        </span>
      </summary>
      <div className="tp2-daybody">
        {sub && <p className="tp2-dayfull">{sub}</p>}
        {day.intro && <p className="tp-dayintro">{day.intro}</p>}
        <ol className="tp-sched">{(day.items || []).map((it, i) => <Row key={i} it={it} />)}</ol>
      </div>
    </details>
  )
}

// 細線圖示(資料專區六格)
const ICONS = {
  food: 'M6 2v7a3 3 0 0 0 3 3v10M6 2v7M9 2v7M12 2v20M18 2c-1.5 0-3 1.5-3 5s1.5 5 3 5v8',
  bed: 'M3 7v11M3 11h18v7M21 18v-5a3 3 0 0 0-3-3h-7v5M7 11.5h.01',
  car: 'M5 11l1.5-4.5A2 2 0 0 1 8.4 5h7.2a2 2 0 0 1 1.9 1.5L19 11m-14 0h14m-14 0a2 2 0 0 0-2 2v3h2m14-5a2 2 0 0 1 2 2v3h-2m-2 0H7m0 0v1.5M17 16v1.5M6.5 14h1M16.5 14h1',
  wallet: 'M3 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2M3 7v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3M3 7h16a2 2 0 0 1 2 2v2h-5a2 2 0 0 0 0 4h5M16 13h.01',
  branch: 'M6 3v12M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 6a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 0a9 9 0 0 1-9 9',
  check: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
}
const Ico = ({ k }) => (
  <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[k]} /></svg>
)

const money = (n, cur) => (n == null ? '待查' : (cur || '¥') + n.toLocaleString())

// 出發前確認:真可以撳嘅剔,撳一下打剔、再撳取消,狀態存喺本機(按行程 slug)
function CheckList({ items, storeKey }) {
  const [done, setDone] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem(storeKey) || '[]')) } catch { return new Set() }
  })
  const toggle = (key) => {
    setDone((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      try { localStorage.setItem(storeKey, JSON.stringify([...next])) } catch { /* ignore */ }
      return next
    })
  }
  return (
    <ul className="tp-todo">
      {items.map((c, i) => {
        const on = done.has(c)
        return (
          <li key={i} className={on ? 'on' : ''} role="checkbox" aria-checked={on} tabIndex={0}
              onClick={() => toggle(c)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(c) } }}>
            {c}
          </li>
        )
      })}
    </ul>
  )
}

// 旅行資料專區:六格卡片(餐廳/住宿/交通/費用/方案比較/待辦),撳一格喺下面展開該欄內容
function InfoZone({ d, days, plans, slug, pending, hasL3, credits, total, unknown, allTbd }) {
  const [open, setOpen] = useState(null)
  const panelRef = useRef(null)
  useEffect(() => {
    if (open && panelRef.current) panelRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [open])
  // 餐廳指南:每日「餐飲」項目中有地圖或地址嗰啲(即真正有名有址嘅餐廳)
  const restaurants = []
  days.forEach((day) => (day.items || []).forEach((it) => {
    if (it.kind === 'meal' && (it.map || (it.tips || []).some((t) => /地址|營業/.test(t)))) restaurants.push({ it, day })
  }))
  const cards = [
    restaurants.length && { key: 'food', icon: 'food', label: '餐廳指南' },
    d.hotel && { key: 'hotel', icon: 'bed', label: '住宿資料' },
    (d.transport || []).length && { key: 'transport', icon: 'car', label: '交通安排' },
    d.budget && { key: 'budget', icon: 'wallet', label: '旅行費用' },
    plans.length >= 2 && { key: 'plans', icon: 'branch', label: '度假方案比較' },
    (pending.length || hasL3) && { key: 'todo', icon: 'check', label: '旅行待辦' },
  ].filter(Boolean)
  if (!cards.length) return null
  const toggle = (k) => setOpen((o) => (o === k ? null : k))
  return (
    <section className="tp2-zone">
      <h2 className="tp2-zh">旅行資料專區</h2>
      <div className="tp2-grid">
        {cards.map((c) => (
          <button key={c.key} type="button" className={'tp2-zcard' + (open === c.key ? ' on' : '')} aria-expanded={open === c.key} onClick={() => toggle(c.key)}>
            <span className="tp2-zico"><Ico k={c.icon} /></span>
            <span className="tp2-zlab">{c.label}</span>
          </button>
        ))}
      </div>
      {open && (
        <div className="tp2-panel" ref={panelRef}>
          {open === 'food' && (
            <div className="tp2-foods">
              {restaurants.map(({ it, day }, i) => (
                <div key={i} className="tp2-food">
                  <div className="tp2-food-h">
                    <h3>{it.icon && <i>{it.icon}</i>}{it.title}<Verify show={it.verify} /></h3>
                    <span className="tp2-food-day">{day.label || day.theme}</span>
                  </div>
                  {it.text && <p>{it.text}</p>}
                  {(it.tips || []).length > 0 && <ul className="tp2-food-tips">{it.tips.map((t, k) => <li key={k}>{t}</li>)}</ul>}
                  <Links item={it} />
                </div>
              ))}
            </div>
          )}
          {open === 'hotel' && d.hotel && (
            <div className="tp2-block">
              {(() => { const m = d.hotel.name.match(/^(.*?)\s+([A-Za-z].*)$/); return <h3 className="tp2-bh">{m ? m[1] : d.hotel.name}<Verify show={d.hotel.verify} />{m && <small className="tp-en">{m[2]}</small>}</h3> })()}
              {d.hotel.text && <p className="tp2-bp">{d.hotel.text}</p>}
              {(d.hotel.highlights || []).length > 0 && <ul className="tp-bul">{d.hotel.highlights.map((h, i) => <li key={i}>{h}</li>)}</ul>}
              {osmEmbed(d.hotel.map) && <iframe className="tp-map" title="酒店位置" loading="lazy" src={osmEmbed(d.hotel.map)} />}
              <Links item={{ map: d.hotel.map, links: d.hotel.links }} />
              {osmEmbed(d.hotel.map) && <p className="tp-cap">地圖 © OpenStreetMap</p>}
            </div>
          )}
          {open === 'transport' && (
            <div className="tp2-block">
              {(d.transport || []).map((t, i) => (
                <div key={i} className="tp2-tr">
                  <h3 className="tp2-bh">{t.title}<Verify show={t.verify} /></h3>
                  {t.text && <p className="tp2-bp">{t.text}</p>}
                  {t.steps && <ol className="tp2-steps">{t.steps.map((s, k) => <li key={k}>{s}</li>)}</ol>}
                  <Links item={t} />
                </div>
              ))}
            </div>
          )}
          {open === 'budget' && d.budget && (
            <div className="tp2-block">
              {allTbd ? (
                <ul className="tp-bud">{d.budget.items.map((x, i) => <li key={i}><span>{x.label}</span>{x.note && <small>{x.note}</small>}</li>)}</ul>
              ) : (
                <table className="tp-table"><tbody>
                  {d.budget.items.map((x, i) => (<tr key={i}><td>{x.label}{x.note && <small>{x.note}</small>}</td><td className={x.amount == null ? 'na' : ''}>{money(x.amount, d.budget.currency)}</td></tr>))}
                  {total > 0 && <tr className="sum"><td>已知小計{unknown ? '(未計「待查」項目)' : ''}</td><td>{money(total, d.budget.currency)}</td></tr>}
                </tbody></table>
              )}
              {d.budget.note && <p className="tp-note">{d.budget.note}</p>}
            </div>
          )}
          {open === 'plans' && (
            <div className="tp2-plans">
              {plans.map((p, i) => {
                const nm = (p.title || '').split(/[｜|]/).pop()
                return (
                  <div key={i} className="tp2-plan">
                    <div className="tp2-plan-h">
                      <span className="tp2-plan-tag">{p.label}</span>
                      <h3>{nm}</h3>
                      {p.theme && <span className="tp2-plan-sub">{p.theme}</span>}
                    </div>
                    {p.intro && <p className="tp2-plan-intro">{p.intro}</p>}
                    <ol className="tp-sched">{(p.items || []).map((it, k) => <Row key={k} it={it} />)}</ol>
                  </div>
                )
              })}
            </div>
          )}
          {open === 'todo' && (
            <div className="tp2-block">
              {pending.length > 0 && <CheckList items={pending} storeKey={'trip:checks:' + slug} />}
              {(d.tips || []).length > 0 && <details className="tp-acc"><summary>小提醒<em className="tp-count">{d.tips.length}</em></summary><div><ul>{d.tips.map((t, i) => <li key={i}>{t}</li>)}</ul></div></details>}
              {(d.links || []).length > 0 && <details className="tp-acc"><summary>有用連結<em className="tp-count">{d.links.length}</em></summary><div><p className="tp-act">{d.links.map((l, i) => <a key={i} href={l.url} target="_blank" rel="noopener noreferrer">{l.label} ↗</a>)}</p></div></details>}
              {(d.sources || []).length > 0 && <details className="tp-acc"><summary>資料來源<em className="tp-count">{d.sources.length}</em></summary><div><ul>{d.sources.map((s, i) => <li key={i}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.label}</a></li>)}</ul></div></details>}
              {credits.length > 0 && <details className="tp-acc"><summary>相片來源<em className="tp-count">{credits.length}</em></summary><div><ul>{credits.map((c, i) => <li key={i}><b>{c.where}</b>:{c.credit}</li>)}</ul></div></details>}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

export default function TripPage({ slug }) {
  const [st, setSt] = useState({ s: 'loading' }) // loading | ok | missing | error
  const [tick, setTick] = useState(0)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let alive = true
    // 快取優先:上次睇過嘅行程即時出,唔使等網絡
    let hadCache = false
    try {
      const c = localStorage.getItem('trip:' + slug)
      if (c) { setSt({ s: 'ok', trip: JSON.parse(c) }); hadCache = true }
    } catch { /* ignore */ }
    if (!hadCache) setSt({ s: 'loading' })
    ;(async () => {
      let last = ''
      for (let a = 0; a < 3; a++) {
        try {
          // 匿名用戶只見到已發布行程;登入嘅主人亦見到自己嘅草稿(RLS 控制)
          const [{ data, error }] = await Promise.all([
            supabase.from('trips').select('slug,title,data,updated_at,published').eq('slug', slug).maybeSingle(),
            loadImgMap(),
          ])
          if (!alive) return
          if (!error) {
            if (data) { try { localStorage.setItem('trip:' + slug, JSON.stringify(data)) } catch { /* ignore */ } setSt({ s: 'ok', trip: data }) }
            else { try { localStorage.removeItem('trip:' + slug) } catch { /* ignore */ } if (!hadCache) setSt({ s: 'missing' }) }
            return
          }
          last = error.message
        } catch (e) { last = e.message }
        if (a < 2) await new Promise((r) => setTimeout(r, 900 * (a + 1)))
      }
      // 有快取就保留住上次內容,唔好突然變錯誤畫面
      if (alive && !hadCache) setSt({ s: 'error', msg: last })
    })()
    return () => { alive = false }
  }, [slug, tick])

  // 統一更新提示:呢個行程喺 Supabase 有改動(updated_at 變)就彈「有新版本」
  useEffect(() => watchFreshness(async () => {
    const { data } = await supabase.from('trips').select('updated_at').eq('slug', slug).eq('published', true).maybeSingle()
    return data ? { sig: data.updated_at, time: data.updated_at } : null
  }), [slug])

  const trip = st.s === 'ok' ? st.trip : null
  useEffect(() => { if (trip) document.title = trip.title }, [trip])
  const d = useMemo(() => dedupeImages(trip?.data), [trip])

  if (st.s === 'loading') return <div className="tp-center">載入行程中…</div>
  if (st.s === 'missing') return <div className="tp-center"><div><p>搵唔到呢個行程。</p><p className="tp-sub">網址可能有誤,或者行程仲未公開。</p></div></div>
  if (st.s === 'error') return (
    <div className="tp-center"><div>
      <p>載入行程失敗,可能係網絡問題。</p>
      <p className="tp-sub">{st.msg}</p>
      <button type="button" className="tp-retry" onClick={() => setTick((x) => x + 1)}>重試</button>
    </div></div>
  )

  const cov = d.cover || {}
  const days = d.days || []
  // 標題有「｜」就分做小標 + 主標
  const tparts = trip.title.split(/\s*[｜|]\s*/)
  // 分享用靜態預覽頁(有封面圖預覽卡),人打開會自動跳返呢頁
  const url = SITE_BASE + 't/' + slug + '/'
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: trip.title, url }); return } catch { /* 取消 */ } }
    window.open('https://wa.me/?text=' + encodeURIComponent(`${trip.title}\n${url}`), '_blank')
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1800) } catch { /* 忽略 */ }
  }
  const total = (d.budget?.items || []).reduce((a, x) => a + (x.amount || 0), 0)
  const unknown = (d.budget?.items || []).some((x) => x.amount == null)
  const allTbd = d.budget && d.budget.items.every((x) => x.amount == null)
  const pending = [...(d.checks || []), ...(d.summary || []).filter((s) => isTbd(s.value)).map((s) => `${s.label}:${s.value}`)]
  // 相片來源清單(完整授權資訊)
  const credits = []
  const addCr = (where, o) => { if (o && o.image && o.credit) credits.push({ where, credit: o.credit }) }
  addCr('封面', cov)
  days.forEach((day, i) => { addCr(`Day ${i + 1}`, day); (day.items || []).forEach((it) => addCr(`Day ${i + 1}・${it.title}`, it)) })
  addCr('酒店', d.hotel)
  ;(d.transport || []).forEach((t) => addCr(`交通・${t.title}`, t))
  const hasL3 = (d.tips || []).length > 0 || (d.links || []).length > 0 || (d.sources || []).length > 0 || credits.length > 0
  // 每個行程可以有自己嘅主色(cover.accent),冇寫就用預設
  const theme = {}
  if (cov.accent) theme['--coral'] = cov.accent
  if (cov.dark) theme['--navy'] = cov.dark
  // 每日行程只列正式日子;「方案 A/B」歸入資料專區「度假方案比較」
  const realDays = days.filter((x) => !isPlan(x))
  const plans = days.filter(isPlan)
  // Hero 文字:cover 可自訂(kicker/heroTitle/dateline/metaLine),冇就由標題同摘要推算
  const sumVal = (re) => (d.summary || []).find((s) => re.test(s.label))?.value
  const kicker = cov.kicker || ''
  const heroTitle = cov.heroTitle || (tparts.length > 1 ? tparts[0] : trip.title)
  const dateVal = sumVal(/日期/)
  const dateline = cov.dateline || (dateVal && !isTbd(dateVal) ? dateVal : '') || (tparts.length > 1 ? tparts.slice(1).join(' · ') : '')
  const metaLine = cov.metaLine || ''

  return (
    <div className="trip tp2" style={theme}>
      {trip.published === false && <div className="tp-draft">草稿預覽 · 未公開,只有你登入後睇到</div>}
      <div className="tp2-wrap">
        <div className="tp2-top">
          <a href={SITE_BASE} className="tp2-home">‹ 首頁</a>
          <div className="tp-share">
            <button type="button" onClick={share}>分享</button>
            <button type="button" onClick={copy}>{copied ? '已複製 ✓' : '複製連結'}</button>
          </div>
        </div>

        <header className="tp2-hero" id="tp-top">
          {cov.image && <Pic src={cov.image} alt={heroTitle} cls="tp2-cover" ratio="16 / 9" pos={cov.pos} credit={cov.credit} eager />}
          <div className="tp2-herocard">
            {kicker && <span className="tp2-kick">{kicker}</span>}
            <h1>{heroTitle}</h1>
            {dateline && <p className="tp2-dateline">{dateline}</p>}
            {metaLine && <p className="tp2-metaline">{metaLine}</p>}
            {cov.tags && cov.tags.length > 0 && <div className="tp2-herotags">{cov.tags.map((t) => <span key={t}>{t}</span>)}</div>}
          </div>
          {cov.subtitle && <p className="tp2-lead">{cov.subtitle}</p>}
        </header>

        {realDays.length > 0 && (
          <section className="tp2-sec">
            <h2 className="tp2-zh">每日行程</h2>
            <div className="tp2-days">
              {realDays.map((day, i) => <DayRow key={i} day={day} n={i + 1} />)}
            </div>
          </section>
        )}

        <InfoZone d={d} days={days} plans={plans} slug={slug} pending={pending} hasL3={hasL3} credits={credits} total={total} unknown={unknown} allTbd={allTbd} />

        <footer className="tp2-foot">
          <p>票價、班次、開放時間可能更改,出發前請以官方公告為準。</p>
          {trip.updated_at && <p>更新於 {new Date(trip.updated_at).toLocaleDateString('zh-HK')}</p>}
        </footer>
      </div>
    </div>
  )
}
