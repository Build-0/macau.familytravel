import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase.js'
import { watchFreshness } from './freshness.js'
import { APP_BASE, SITE_BASE } from './site.js'
import './trip.css'

// 公開行程頁(唔使登入):網址 #/t/<slug>。內容全部來自 trips.data(JSON)。
// 版面次序:封面 → 每日行程 → 地道美食 → 度假方案 → 旅行工具箱。
// 定位:家庭旅行 App / 精品旅遊雜誌質感 —— 視覺導向、資訊清晰,唔刪減任何原有資料。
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
// 圖下面嘅相片說明用精簡版;完整來源集中放喺「相片來源」
const shortCredit = (c) => String(c || '').replace(/\s*\/\s*(Wikimedia Commons|Pexels|Unsplash|Pixabay)/i, '')
// Wikimedia 原圖好大,按用途縮到合適寬度,load 快好多、少好多閃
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

// 同一張相只出現一次,重複嘅自動拎走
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
  for (const h of c.hotels || (c.hotel ? [c.hotel] : [])) take(h)
  for (const t of c.transport || []) take(t)
  return c
}

// 圖片:先用本站副本 → 失敗退返原網址 → 再失敗顯示柔和底色 + 標題
// ai=true:AI 生成/示意圖,會喺左上角標「示意圖」,唔可以當商戶實景
function Pic({ src, alt, credit, cls = '', ratio, pos, eager, ai }) {
  const [bad, setBad] = useState(false)
  const ext = wikiThumb(src, eager ? 1200 : 640)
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
        {ai && !bad && <span className="tp-aimark">示意圖</span>}
      </div>
      {credit && !bad && <figcaption>{shortCredit(credit)}</figcaption>}
    </figure>
  )
}

// 細狀態標籤(只用於真正「待定/待訂」嘅安排狀態,唔用於資料核實)
const Status = ({ it }) => { const s = statusOf(it); return s ? <em className="tp-status">{s}</em> : null }

const Links = ({ item }) => {
  const mu = mapUrl(item.map)
  const ls = item.links || []
  if (!mu && !ls.length) return null
  return (
    <p className="tp-act">
      {mu && <a href={mu} target="_blank" rel="noopener noreferrer">導航 ↗</a>}
      {ls.map((l, i) => <a key={i} href={l.url} target="_blank" rel="noopener noreferrer">{l.label} ↗</a>)}
    </p>
  )
}

// kind: core 核心 | transport 交通 | meal 餐飲 | note 注意
const importanceOf = (it) => {
  if (it.importance) return it.importance
  if (it.level === 'feature') return 3
  if (it.level === 'minor') return 1
  if (['transport', 'meal', 'note'].includes(it.kind)) return 1
  return it.image ? 3 : 1
}

// 時間軸一行:左邊時間、右邊活動名稱 + 說明 + 細線圖標資訊(營業時間/費用/地址);有相放右上角細縮圖。
// 已安排嘅項目唔標狀態;只有標題/說明真係「待定」先顯示細狀態(見 statusOf)。
function Row({ it }) {
  const imp = importanceOf(it)
  const k = it.kind || 'core'
  const status = statusOf(it)
  // 標題如果已經用括號寫咗狀態(例「午餐（待定）」),就剝走括號,淨係靠細標籤顯示,唔好重複
  const dispTitle = (status ? String(it.title || '').replace(/[（(][^）)]*(待定|待確認|待查|未定|待決定|待安排|待訂|二擇一)[^）)]*[）)]/g, '').trim() : String(it.title || '')) || String(it.title || '')
  const desc = dedupText(it.text, it.title)
  const tips = restTips(it)
  return (
    <li className={'tp-row k-' + k + ' i' + imp}>
      <span className="tp-rt">{it.time}{it.end && <small>– {it.end}</small>}</span>
      <div className="tp-rb">
        <h3>{it.icon && <i>{it.icon}</i>}{dispTitle}{status && <em className="tp-status">{status}</em>}</h3>
        {desc && <p>{desc}</p>}
        <InfoList it={it} />
        {tips.length > 0 && <div className="tp-tips">{tips.map((t, i) => <p key={i}>{t}</p>)}</div>}
        <Links item={it} />
      </div>
      {it.image && imp >= 2 && <Pic src={it.image} alt={it.title} cls="tp-th" ratio="1 / 1" pos={it.pos} ai={it.aiImage} />}
    </li>
  )
}

// 由 "12月21日（一）" 拎出日數同星期
const parseDate = (s) => {
  const m = String(s || '').match(/(\d{1,2})月(\d{1,2})日(?:（(.)）)?/)
  if (!m) return null
  return { mon: m[1], day: m[2], wd: m[3] || '' }
}
// 「方案」唔算正式一日,歸入「度假方案」
const isPlan = (day) => /^\s*方案/.test(day.label || '') || /^\s*方案/.test(day.title || '')

// 餐別前綴 → 由標題拎出(午餐・麻橋飯店 → 午餐)
const MEALS = '早餐|早飯|早茶|午餐|午飯|中餐|晚餐|晚飯|下午茶|夜宵|宵夜'
const mealOf = (it) => { const m = String(it.title || '').match(new RegExp('^(' + MEALS + ')')); return m ? m[1] : (it.kind === 'meal' ? '餐飲' : '') }
// 乾淨名(去餐別前綴 + 括號註)
const cleanName = (t) => { const s = String(t || '').replace(new RegExp('^(' + MEALS + ')[・:：]?\\s*'), '').replace(/（[^）]*）/g, '').trim(); return s || String(t || '').trim() }
// 由 tips 拎資訊(營業時間 / 地址 / 人均 / 推薦)
const pickTip = (it, re) => (it.tips || []).find((t) => re.test(t)) || ''
// 去開頭標籤(例:「營業時間 10:30」「地址：…」「人均 ¥65」),保留餘下文字(唔好誤咬時間入面嘅冒號)
const afterLabel = (s, labels) => String(s || '').replace(new RegExp('^\\s*(?:' + labels + ')\\s*[:：]?\\s*'), '').trim()
const hoursOf = (it) => afterLabel(pickTip(it, /營業|開放|時間/), '營業時間|營業|開放時間|開放|時間')
const addrOf = (it) => afterLabel(pickTip(it, /地址|位置/), '地址|位置')
const perCapOf = (it) => afterLabel(pickTip(it, /人均|消費|價位/), '人均消費|人均|消費|價位')
const recOf = (it) => afterLabel(pickTip(it, /推薦|招牌|必食|必點|名菜/), '推薦菜式|推薦|招牌菜|招牌|必食|必點|名菜')
// 餐飲項目中「真正有名有址嘅餐廳」
const isRestaurant = (it) => it.kind === 'meal' && (mapUrl(it.map) || (it.tips || []).some((t) => /地址|營業|人均/.test(t)))

// 行程「安排狀態」:只有真正未定/未訂/待行動先顯示;已選定項目唔標狀態。
// 注意:同「資料核實(verify)」分開 —— verify 淨係代表未向商戶核實營業時間等,唔喺度顯示。
const statusOf = (it) => {
  const s = String(it.title || '') + ' ' + String(it.text || '')
  const m = s.match(/待預訂|未預訂|待決定|待確定|待安排|待定|未定|待查|待確認/)
  return m ? (m[0] === '未定' ? '待定' : m[0]) : ''
}
// 去重複描述(req 6):說明同標題完全一樣 → 唔顯示;說明開頭係「標題 + 標點」嘅回響 → 剝走開頭,只留有資訊嘅餘下部分
const norm = (s) => String(s || '').replace(/[①-⓿]/g, '').replace(/\s+/g, '').replace(/[。.!！,，、]+$/, '')
const dedupText = (text, title) => {
  const raw = String(text || '').trim()
  if (!raw) return ''
  const nt = norm(raw)
  const titles = [norm(cleanName(title)), norm(title)].filter((x) => x && x.length >= 2)
  for (const tt of titles) { if (nt === tt) return '' }        // 完全重複
  for (const tt of titles) {
    if (!nt.startsWith(tt)) continue
    let i = 0, matched = 0
    while (i < raw.length && matched < tt.length) { if (!/[\s，,。.、:：]/.test(raw[i])) matched++; i++ }
    if (i < raw.length && /[，,。.、:：\-–]/.test(raw[i])) {     // 標題之後緊接標點先當回響
      while (i < raw.length && /[\s，,。.、:：\-–]/.test(raw[i])) i++
      const rest = raw.slice(i).trim()
      if (rest) return rest
    }
  }
  return raw
}
// 一組細線圖標資訊行(營業時間 🕒 / 費用 💰 / 推薦 ★ / 地址 📍)
function InfoList({ it, col }) {
  const hrs = hoursOf(it), per = perCapOf(it), rec = recOf(it), addr = addrOf(it)
  if (!hrs && !per && !rec && !addr) return null
  return (
    <div className={'tp-info' + (col ? ' tp-info-col' : '')}>
      {hrs && <span className="tp-info-l"><Ico k="clock" />{hrs}</span>}
      {per && <span className="tp-info-l"><Ico k="wallet" />{per}</span>}
      {rec && <span className="tp-info-l"><Ico k="star" />{rec}</span>}
      {addr && <span className="tp-info-l"><Ico k="pin" />{addr}</span>}
    </div>
  )
}
// 已被 InfoList 吸收嘅 tips 唔再重複顯示;淨低先當「提示」逐行列(唔用項目符號)
const INFO_RE = /營業|開放|時間|地址|位置|人均|消費|價位|推薦|招牌|必食|必點|名菜/
// 「未向商戶確認 / 未核實 / 待核實」呢類核實提示:已統一放頁尾,唔喺每項重複(資料仍保留喺 DB)
const CAVEAT_RE = /未向[^。]*確認|未確認|未重新核實|未核實|待核實|沿用[^。]*查詢/
const restTips = (it) => (it.tips || []).filter((t) => !INFO_RE.test(t) && !CAVEAT_RE.test(t))
// 每日行程摘要:優先真實餐廳 → 重點景點 → 其他餐飲 → 其他,最多兩個,由實際資料生成
const dayHighlights = (day) => {
  const its = day.items || []
  const tiers = [
    its.filter(isRestaurant),
    its.filter((it) => importanceOf(it) >= 3 && !isRestaurant(it)),
    its.filter((it) => it.kind === 'meal' && !isRestaurant(it)),
    its.filter((it) => it.kind !== 'note' && it.kind !== 'transport'),
    its,
  ]
  const names = []
  for (const tier of tiers) {
    for (const it of tier) { const n = cleanName(it.title); if (n && !/待定|待確認|待查|未定/.test(n) && !names.includes(n)) names.push(n); if (names.length >= 2) break }
    if (names.length >= 2) break
  }
  return names.join('・')
}
// 方案封面冇相時嘅佔位圖示(按主題揀 emoji)
const planEmoji = (p) => { const s = (p.title || '') + (p.theme || '') + (p.label || ''); if (/溫泉|泉|湯/.test(s)) return '♨️'; if (/動物|長隆|野生|樂園|熊貓/.test(s)) return '🐼'; if (/海|灘|島|漁/.test(s)) return '🏖️'; if (/山|林|谷/.test(s)) return '⛰️'; return '🌴' }

// 細線圖示(工具箱)
const ICONS = {
  food: 'M6 2v7a3 3 0 0 0 3 3v10M6 2v7M9 2v7M12 2v20M18 2c-1.5 0-3 1.5-3 5s1.5 5 3 5v8',
  bed: 'M3 7v11M3 11h18v7M21 18v-5a3 3 0 0 0-3-3h-7v5M7 11.5h.01',
  car: 'M5 11l1.5-4.5A2 2 0 0 1 8.4 5h7.2a2 2 0 0 1 1.9 1.5L19 11m-14 0h14m-14 0a2 2 0 0 0-2 2v3h2m14-5a2 2 0 0 1 2 2v3h-2m-2 0H7m0 0v1.5M17 16v1.5M6.5 14h1M16.5 14h1',
  wallet: 'M3 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2M3 7v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3M3 7h16a2 2 0 0 1 2 2v2h-5a2 2 0 0 0 0 4h5M16 13h.01',
  branch: 'M6 3v12M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 6a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 0a9 9 0 0 1-9 9',
  check: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  clock: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  pin: 'M12 21s7-5.686 7-11a7 7 0 1 0-14 0c0 5.314 7 11 7 11zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  star: 'M12 3.2l2.6 5.27 5.82.85-4.21 4.1.99 5.79L12 16.98l-5.2 2.73.99-5.79-4.21-4.1 5.82-.85z',
}
const Ico = ({ k }) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[k]} /></svg>
)
const Chev = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 6 15 12 9 18" /></svg>
)

const money = (n, cur) => (n == null ? '待查' : (cur || '¥') + n.toLocaleString())

// 出發前確認:真可以撳嘅剔,狀態存喺本機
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

// ── 每日行程:一行(日曆格 + 主題 + 活動亮點 + 箭嘴),撳開展開當日時間軸 ──
function DayRow({ day, n }) {
  const dt = parseDate(day.date)
  const theme = day.theme || day.title
  const hl = dayHighlights(day)
  const sub = day.theme && day.title && day.theme !== day.title ? day.title : ''
  return (
    <details className="tp2-it">
      <summary>
        <span className="tp2-it-d">
          {dt ? <><b>{dt.day}</b><small>{dt.wd ? '週' + dt.wd : dt.mon + '月'}</small></> : <><b>D{n}</b><small>DAY</small></>}
        </span>
        <span className="tp2-it-c">
          <h3>{theme}</h3>
          {hl && <p>{hl}</p>}
        </span>
        <span className="tp2-it-x" aria-hidden="true"><Chev /></span>
      </summary>
      <div className="tp2-it-b">
        {sub && <p className="tp2-it-full">{sub}</p>}
        {day.intro && <p className="tp-dayintro">{day.intro}</p>}
        <ol className="tp-sched">{(day.items || []).map((it, i) => <Row key={i} it={it} />)}</ol>
      </div>
    </details>
  )
}

// ── 地道美食:橫向滑動相卡,撳一下展開地址/人均/推薦/導航 ──
function FoodRail({ items }) {
  const [open, setOpen] = useState(null)
  const ref = useRef(null)
  useEffect(() => { if (open != null && ref.current) ref.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' }) }, [open])
  if (!items.length) return null
  return (
    <section className="tp2-sec" id="tp-food">
      <h2 className="tp2-zh">地道美食</h2>
      <div className="tp2-rail">
        {items.map(({ it, day }, i) => {
          const nm = cleanName(it.title); const meal = mealOf(it); const hrs = hoursOf(it)
          return (
            <button key={i} type="button" className={'tp2-fc' + (open === i ? ' on' : '')} aria-expanded={open === i} onClick={() => setOpen((o) => (o === i ? null : i))}>
              <span className="tp2-fc-img">
                {it.image ? <Pic src={it.image} alt={nm} ratio="4 / 3" pos={it.pos} ai={it.aiImage} /> : <span className="tp2-ph tp2-ph-food">🍽️</span>}
              </span>
              <span className="tp2-fc-nm">{nm}<Status it={it} /></span>
              <span className="tp2-fc-meta">{day.label || day.theme}{meal ? ' · ' + meal : ''}</span>
              {hrs && <span className="tp2-fc-hr"><Ico k="clock" />{hrs}</span>}
            </button>
          )
        })}
      </div>
      {open != null && (() => {
        const { it } = items[open]; const tips = restTips(it)
        const desc = dedupText(it.text, it.title)
        return (
          <div className="tp2-fd" ref={ref}>
            <h3>{cleanName(it.title)}<Status it={it} /></h3>
            {desc && <p className="tp2-fd-desc">{desc}</p>}
            <InfoList it={it} col />
            {tips.length > 0 && <div className="tp-tips">{tips.map((t, k) => <p key={k}>{t}</p>)}</div>}
            <Links item={it} />
          </div>
        )
      })()}
    </section>
  )
}

// ── 度假方案:並排直幅相卡,撳一下展開完整行程 ──
function PlanCards({ plans }) {
  const [open, setOpen] = useState(null)
  const ref = useRef(null)
  useEffect(() => { if (open != null && ref.current) ref.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' }) }, [open])
  if (!plans.length) return null
  const nameOf = (p) => (p.title || '').split(/[｜|]/).pop().trim()
  return (
    <section className="tp2-sec" id="tp-plans">
      <h2 className="tp2-zh">度假方案</h2>
      <div className="tp2-pcs">
        {plans.map((p, i) => (
          <button key={i} type="button" className={'tp2-pc' + (open === i ? ' on' : '')} aria-expanded={open === i} onClick={() => setOpen((o) => (o === i ? null : i))}>
            <span className="tp2-pc-img">
              {p.image ? <Pic src={p.image} alt={nameOf(p)} ratio="3 / 4" pos={p.pos} ai={p.aiImage} /> : <span className="tp2-ph tp2-ph-plan">{planEmoji(p)}</span>}
            </span>
            <span className="tp2-pc-cap">
              <span className="tp2-pc-tag">{p.label}</span>
              <span className="tp2-pc-nm">{nameOf(p)}</span>
              {p.theme && <span className="tp2-pc-kw">{p.theme}</span>}
              {p.date && <span className="tp2-pc-date">{p.date}</span>}
            </span>
          </button>
        ))}
      </div>
      {open != null && (() => {
        const p = plans[open]
        return (
          <div className="tp2-pd" ref={ref}>
            <h3>{p.label}<span>{nameOf(p)}</span><Status it={p} /></h3>
            {p.intro && <p className="tp2-pd-intro">{p.intro}</p>}
            <ol className="tp-sched">{(p.items || []).map((it, k) => <Row key={k} it={it} />)}</ol>
          </div>
        )
      })()}
    </section>
  )
}

// ── 旅行工具箱:兩格一行,圖示 + 名稱 + 實際資料摘要 + 箭嘴 ──
function Toolkit({ d, slug, restaurants, plans, pending, hasL3, credits, total, unknown, allTbd, hotelSum, transSum }) {
  const [open, setOpen] = useState(null)
  const ref = useRef(null)
  useEffect(() => { if (open && ref.current) ref.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' }) }, [open])
  // 「地道美食」「度假方案」本身已經係頁面上獨立 section,工具箱唔再放跳轉掣(撳落去只係捲去已見嘅位,似冇反應)。
  // 以下四格係撳落原地展開真實內容,先放工具箱。
  const hotels = d.hotels || (d.hotel ? [d.hotel] : [])
  const cards = [
    hotels.length && { key: 'hotel', icon: 'bed', label: '住宿資料', sum: hotelSum },
    (d.transport || []).length && { key: 'transport', icon: 'car', label: '交通安排', sum: transSum },
    d.budget && { key: 'budget', icon: 'wallet', label: '旅行費用', sum: total > 0 ? '已知小計 ' + money(total, d.budget.currency) : '待整理' },
    (pending.length || hasL3) && { key: 'todo', icon: 'check', label: '旅行待辦', sum: pending.length ? pending.length + '項待完成' : '資料與來源' },
  ].filter(Boolean)
  if (!cards.length) return null
  const click = (c) => setOpen((o) => (o === c.key ? null : c.key))
  return (
    <section className="tp2-sec">
      <h2 className="tp2-zh">旅行工具箱</h2>
      <div className="tp2-tks">
        {cards.map((c) => (
          <button key={c.key} type="button" className={'tp2-tk' + (open === c.key ? ' on' : '')} aria-expanded={open === c.key} onClick={() => click(c)}>
            <span className="tp2-tk-i"><Ico k={c.icon} /></span>
            <span className="tp2-tk-t"><b>{c.label}</b><small>{c.sum}</small></span>
            <span className="tp2-tk-x"><Chev /></span>
          </button>
        ))}
      </div>
      {/* 出遊準備:導航去呢個行程嘅物資準備清單(要登入,家庭工具) */}
      <a className="tp2-prep" href={'#/prep/' + slug}>
        <span className="tp2-prep-i">🧳</span>
        <span className="tp2-prep-t"><b>出遊準備</b><small>物資清單・執行李</small></span>
        <span className="tp2-prep-x">›</span>
      </a>
      {open && (
        <div className="tp2-panel" ref={ref}>
          {open === 'hotel' && hotels.length > 0 && (
            <div className="tp2-block">
              {hotels.map((h, hi) => (
                <div key={hi} className={hi > 0 ? 'tp2-hotel-more' : undefined}>
                  {(() => { const m = (h.name || '').match(/^(.*?)\s+([A-Za-z].*)$/); return <h3 className="tp2-bh">{m ? m[1] : h.name}<Status it={h} />{m && <small className="tp-en">{m[2]}</small>}</h3> })()}
                  {h.text && <p className="tp2-bp">{h.text}</p>}
                  {(h.highlights || []).length > 0 && <ul className="tp-bul">{h.highlights.map((x, i) => <li key={i}>{x}</li>)}</ul>}
                  {osmEmbed(h.map) && <iframe className="tp-map" title="酒店位置" loading="lazy" src={osmEmbed(h.map)} />}
                  <Links item={{ map: h.map, links: h.links }} />
                  {osmEmbed(h.map) && <p className="tp-cap">地圖 © OpenStreetMap</p>}
                </div>
              ))}
            </div>
          )}
          {open === 'transport' && (
            <div className="tp2-block">
              {(d.transport || []).map((t, i) => (
                <div key={i} className="tp2-tr">
                  <h3 className="tp2-bh">{t.title}<Status it={t} /></h3>
                  {t.text && <p className="tp2-bp">{t.text}</p>}
                  {t.steps && <ol className="tp2-steps">{t.steps.map((s, k) => <li key={k}>{s}</li>)}</ol>}
                  <Links item={t} />
                </div>
              ))}
            </div>
          )}
          {open === 'budget' && d.budget && (
            <div className="tp2-block">
              {!allTbd && total > 0 && (
                <div className="tp2-bignum"><span>已知小計{unknown ? '(未計待查項)' : ''}</span><b>{money(total, d.budget.currency)}</b></div>
              )}
              {allTbd ? (
                <ul className="tp-bud">{d.budget.items.map((x, i) => <li key={i}><span>{x.label}</span>{x.note && <small>{x.note}</small>}</li>)}</ul>
              ) : (
                <table className="tp-table"><tbody>
                  {d.budget.items.map((x, i) => (<tr key={i}><td>{x.label}{x.note && <small>{x.note}</small>}</td><td className={x.amount == null ? 'na' : ''}>{money(x.amount, d.budget.currency)}</td></tr>))}
                </tbody></table>
              )}
              {d.budget.note && <p className="tp-note">{d.budget.note}</p>}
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
  const [st, setSt] = useState({ s: 'loading' })
  const [tick, setTick] = useState(0)
  const [copied, setCopied] = useState(false)
  const [view, setView] = useState('actual') // 'actual' 實際記錄 | 'plan' 原計劃(有 daysPlan 先顯示切換)

  useEffect(() => {
    let alive = true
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
      if (alive && !hadCache) setSt({ s: 'error', msg: last })
    })()
    return () => { alive = false }
  }, [slug, tick])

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
  // 原計劃版本:存喺 data.daysPlan;有先顯示「實際記錄 ↔ 原計劃」切換,切換連地道美食一齊變。
  const planDays = d.daysPlan || []
  const hasPlan = planDays.length > 0
  const activeDays = view === 'plan' && hasPlan ? planDays : days
  const tparts = trip.title.split(/\s*[｜|]\s*/)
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
  const credits = []
  const addCr = (where, o) => { if (o && o.image && o.credit) credits.push({ where, credit: o.credit }) }
  addCr('封面', cov)
  days.forEach((day, i) => { addCr(day.label || `Day ${i + 1}`, day); (day.items || []).forEach((it) => addCr(`${day.label || 'Day ' + (i + 1)}・${it.title}`, it)) })
  const hotels = d.hotels || (d.hotel ? [d.hotel] : [])
  hotels.forEach((h, i) => addCr(hotels.length > 1 ? `酒店${i + 1}` : '酒店', h))
  ;(d.transport || []).forEach((t) => addCr(`交通・${t.title}`, t))
  const hasL3 = (d.tips || []).length > 0 || (d.links || []).length > 0 || (d.sources || []).length > 0 || credits.length > 0

  // 配色:預設深森林綠;逐個行程仍可用 cover.accent / cover.dark 自訂
  const theme = {}
  if (cov.accent) theme['--coral'] = cov.accent
  if (cov.dark) theme['--navy'] = cov.dark

  // 每日行程只列正式日子;「方案 A/B」歸入「度假方案」
  const realDays = activeDays.filter((x) => !isPlan(x))
  const plans = activeDays.filter(isPlan)
  // 餐廳(地道美食)由正式日子嘅餐飲項目收集
  const restaurants = []
  realDays.forEach((day) => (day.items || []).forEach((it) => { if (isRestaurant(it)) restaurants.push({ it, day }) }))
  // 工具箱摘要
  const hotelSum = hotels.length === 0 ? '' : hotels.length > 1 ? `${hotels.length} 間住宿` : ((h) => {
    const booked = (h.highlights || []).some((x) => /預訂|已訂|訂金|已付|入住/.test(x))
    const short = (h.name || '').replace(/\s+[A-Za-z].*$/, '').trim()
    return h.sum || (booked ? '已預訂' : (short.length > 10 ? short.slice(0, 10) : short) || '住宿資料')
  })(hotels[0])
  const transSum = (d.transport || [])[0]?.title || '已安排'

  // Hero 文字:只顯示名稱、日期、天數、人數、交通(cover 可自訂,否則由標題/摘要推算)
  const sumVal = (re) => (d.summary || []).find((s) => re.test(s.label))?.value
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
          <div className="tp2-herocard">
            {cov.image && <div className="tp2-heroimg"><Pic src={cov.image} alt={heroTitle} ratio="16 / 9" pos={cov.pos} eager ai={cov.aiImage} /></div>}
            <div className="tp2-heroinfo">
              <h1>{heroTitle}</h1>
              {dateline && <p className="tp2-dateline">{dateline}</p>}
              {metaLine && <p className="tp2-metaline">{metaLine}</p>}
              {cov.image && cov.credit && <p className="tp2-herocredit">圖:{shortCredit(cov.credit)}</p>}
            </div>
          </div>
        </header>

        {realDays.length > 0 && (
          <section className="tp2-sec">
            <div className="tp2-dayhead">
              <h2 className="tp2-zh">每日行程</h2>
              {hasPlan && (
                <div className="tp2-viewtog" role="group" aria-label="行程版本">
                  <button type="button" className={view === 'actual' ? 'on' : ''} aria-pressed={view === 'actual'} onClick={() => setView('actual')}>實際記錄</button>
                  <button type="button" className={view === 'plan' ? 'on' : ''} aria-pressed={view === 'plan'} onClick={() => setView('plan')}>原計劃</button>
                </div>
              )}
            </div>
            {view === 'plan' && hasPlan && <p className="tp2-viewnote">呢個係出發前嘅原計劃，實際行程部分有調整（撳「實際記錄」睇返真實版本）。</p>}
            <div className="tp2-its">
              {realDays.map((day, i) => <DayRow key={view + '-' + i} day={day} n={i + 1} />)}
            </div>
          </section>
        )}

        <FoodRail items={restaurants} />

        <PlanCards plans={plans} />

        <Toolkit d={d} slug={slug} restaurants={restaurants} plans={plans} pending={pending} hasL3={hasL3} credits={credits} total={total} unknown={unknown} allTbd={allTbd} hotelSum={hotelSum} transSum={transSum} />

        <footer className="tp2-foot">
          <p>營業時間、票價、班次及開放時間或有變動,部分資料未向商戶逐一核實,出發前請以商戶或官方最新公告為準。</p>
          {trip.updated_at && <p>更新於 {new Date(trip.updated_at).toLocaleDateString('zh-HK')}</p>}
        </footer>
      </div>
    </div>
  )
}
