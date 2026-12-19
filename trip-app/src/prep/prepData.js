import { supabase } from '../supabase.js'
import { EMPTY_TEMPLATE, DEFAULT_CONFIG } from './seed.js'
import { defaultBackpackQty } from './packing.js'

// ── 出遊準備:Supabase 讀寫 + 數量計算 + 由範本建立清單 ──
// 免登入、全家共用:prep_templates 係單一共用列(id='family'),
// prep_trip_lists 以 trip_slug 為主鍵,anon 可讀寫(同 kids / 功課網一樣)。

const TPL_ID = 'family'

const newId = () => (crypto?.randomUUID ? crypto.randomUUID() : 'x' + Date.now() + Math.random().toString(16).slice(2))

// ── 本地快取(stale-while-revalidate)──
// Supabase 免費版每個查詢都要 ~0.7–1 秒,令每次入 prep 都要「載入中…」。
// 快取上次結果,一入頁即刻用快取顯示,背景再 fetch 最新、靜靜更新。
// 快取只係加速顯示,真實資料永遠以 Supabase fetch 為準。
const CK = (k) => 'pp_cache_' + k
export function cacheGet(k) {
  try { const s = localStorage.getItem(CK(k)); return s ? JSON.parse(s) : undefined } catch { return undefined }
}
export function cacheSet(k, v) {
  try { localStorage.setItem(CK(k), JSON.stringify(v)) } catch { /* 容量滿/私密模式:略過 */ }
}

// 出遊天數 = 行程 days 陣列長度(至少 1)
export const tripDays = (trip) => Math.max(1, (trip?.data?.days || []).length || 0)

// 自動數量:perDay×天數 + addDays×天數 + add;冇規則用 defaultQty
export function computeQty(item, days) {
  const r = item?.qtyRule
  if (r && ((r.perDay || 0) || (r.addDays || 0) || (r.add || 0))) {
    return (r.perDay || 0) * days + (r.addDays || 0) * days + (r.add || 0)
  }
  const d = Number(item?.defaultQty)
  return Number.isFinite(d) && d > 0 ? d : 1
}

// 由一個範本 item 做一個行程 item 快照
const snapshot = (t, days) => ({
  id: t.id,
  fromTemplateId: t.id,
  name: t.name,
  members: Array.isArray(t.members) ? t.members : [],
  category: t.category || '',
  prepTime: t.prepTime || '',
  qty: computeQty(t, days),
  backpackQty: defaultBackpackQty(t, computeQty(t, days)),
  qtyRule: t.qtyRule || null,
  condition: t.condition || '',
  note: t.note || '',
  status: 'todo',
  sort: t.sort ?? 0,
})

// ── 範本 ──
export async function loadTemplate() {
  const { data, error } = await supabase.from('prep_templates').select('data').eq('id', TPL_ID).maybeSingle()
  if (error) throw error
  if (!data) return { ...EMPTY_TEMPLATE }
  const d = data.data || {}
  return {
    config: { ...DEFAULT_CONFIG, ...(d.config || {}) },
    items: Array.isArray(d.items) ? d.items : [],
  }
}

export async function saveTemplate(tpl) {
  const { error } = await supabase
    .from('prep_templates')
    .upsert({ id: TPL_ID, data: tpl, updated_at: new Date().toISOString() }, { onConflict: 'id' })
  if (error) throw error
}

export const makeItem = (over = {}) => ({
  id: newId(), name: '', members: [], category: '', prepTime: '',
  defaultQty: 1, qtyRule: null, condition: '', note: '', sort: 0, ...over,
})

// ── 每次旅行清單 ──
export async function loadTripList(slug) {
  const { data, error } = await supabase.from('prep_trip_lists').select('data').eq('trip_slug', slug).maybeSingle()
  if (error) throw error
  if (!data) return null
  const d = data.data || {}
  return { note: d.note || '', items: Array.isArray(d.items) ? d.items : [] }
}

export async function saveTripList(slug, data) {
  const { error } = await supabase
    .from('prep_trip_lists')
    .upsert({ trip_slug: slug, data, updated_at: new Date().toISOString() }, { onConflict: 'trip_slug' })
  if (error) throw error
}

// 由最新範本建立一份新清單(快照,獨立保存)
export function buildListFromTemplate(tpl, days) {
  const items = (tpl.items || []).map((t) => snapshot(t, days))
  return { note: '', items }
}

// 手動同步:只加入「範本有、本清單未有」嘅 item,唔重置已完成狀態
export function syncNewFromTemplate(list, tpl, days) {
  const have = new Set((list.items || []).map((i) => i.fromTemplateId).filter(Boolean))
  const added = (tpl.items || []).filter((t) => !have.has(t.id)).map((t) => snapshot(t, days))
  return { added: added.length, items: [...(list.items || []), ...added] }
}

export const extraTripItem = (over = {}) => ({
  id: newId(), fromTemplateId: null, name: '', members: [], category: '', prepTime: '',
  qty: 1, qtyRule: null, condition: '', note: '', status: 'todo', sort: 999, ...over,
})

// 進度:na 唔計入;回傳 {done, total, pct}
export function progress(items) {
  const counted = (items || []).filter((i) => i.status !== 'na')
  const done = counted.filter((i) => i.status === 'done').length
  const total = counted.length
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 }
}
