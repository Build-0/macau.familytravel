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

// ── 三方合併式儲存 + 即時同步(防舊分頁覆寫)──
// 每次儲存前先讀 DB 最新,用「三方合併」:base = 本地今次編輯前載入(或上次成功儲存/收到)嗰份完整資料;
// local = 本地現時;remote = DB 現時。逐個 item、逐個欄位比對:
//   • 本地相對 base 真係改過嗰啲欄位 → 用本地(尊重本地編輯)
//   • 本地冇改過嗰啲 → 用遠端最新(保留別部機/後台改動,唔會被舊分頁蓋走)
//   • 新增:base 未見過嘅 → 兩邊都保留
//   • 刪除:一邊刪咗、而另一邊自 base 以嚟冇改過 → 跟隨刪除(唔會翻生)
// items 以外嘅頂層欄位(範本 config、清單 note)同樣:本地改過先用本地,否則用遠端。
// 回傳合併後資料 + server updated_at(_updatedAt),供呼叫方更新基準同 realtime echo 判斷。
const eqJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

// 兩邊都存在同一 id:由遠端最新做底,疊返本地相對 base 真正改過嘅欄位
function mergeItem(base, local, remote) {
  const out = { ...remote }
  const keys = new Set([...Object.keys(base || {}), ...Object.keys(local || {}), ...Object.keys(remote || {})])
  for (const k of keys) {
    if (!eqJson(local ? local[k] : undefined, base ? base[k] : undefined)) out[k] = local ? local[k] : undefined
  }
  return out
}

function mergeItems(baseItems, localItems, remoteItems) {
  const baseMap = new Map((baseItems || []).map((i) => [i.id, i]))
  const localMap = new Map((localItems || []).map((i) => [i.id, i]))
  const remoteMap = new Map((remoteItems || []).map((i) => [i.id, i]))
  const out = []
  for (const it of localItems || []) {
    const r = remoteMap.get(it.id)
    if (r) out.push(mergeItem(baseMap.get(it.id), it, r))   // 兩邊都有 → 逐欄合併
    else if (!baseMap.has(it.id)) out.push(it)              // 本地新增 → 保留
    else if (!eqJson(it, baseMap.get(it.id))) out.push(it)  // 遠端刪咗但本地改過 → 保留本地
    // else:遠端刪咗、本地自 base 以嚟冇改過 → 跟隨刪除
  }
  for (const r of remoteItems || []) {
    if (localMap.has(r.id)) continue
    if (!baseMap.has(r.id)) out.push(r)                     // 遠端新增 → 保留
    else if (!eqJson(r, baseMap.get(r.id))) out.push(r)     // 本地刪咗但遠端改過 → 保留遠端
    // else:本地刪咗、遠端自 base 以嚟冇改過 → 跟隨刪除
  }
  return out
}

async function mergeUpsert(table, keyCol, keyVal, cleanData, base) {
  const { data: row } = await supabase.from(table).select('data').eq(keyCol, keyVal).maybeSingle()
  const remote = row?.data && typeof row.data === 'object' ? row.data : {}
  const b = base && typeof base === 'object' ? base : {}
  const finalData = { items: mergeItems(b.items, cleanData.items, remote.items) }
  // items 以外嘅頂層欄位(config / note):本地改過用本地,否則用遠端最新
  const keys = new Set([...Object.keys(cleanData), ...Object.keys(remote)])
  keys.delete('items')
  for (const k of keys) {
    finalData[k] = !eqJson(cleanData[k], b[k]) ? cleanData[k] : (k in remote ? remote[k] : cleanData[k])
  }
  const { data: up, error } = await supabase.from(table)
    .upsert({ [keyCol]: keyVal, data: finalData }, { onConflict: keyCol })
    .select('updated_at').single()
  if (error) throw error
  return { ...finalData, _updatedAt: up?.updated_at || null }
}

// 訂閱某一行嘅即時變更;onRow 收到 {data, updatedAt}。回傳取消訂閱函數。
export function subscribeRow(table, keyCol, keyVal, onRow) {
  const ch = supabase
    .channel('pp_' + table + '_' + keyVal)
    .on('postgres_changes',
      { event: '*', schema: 'public', table, filter: keyCol + '=eq.' + keyVal },
      (payload) => { const n = payload.new; if (n && n.data) onRow({ data: n.data, updatedAt: n.updated_at }) })
    .subscribe()
  return () => { try { supabase.removeChannel(ch) } catch { /* 略 */ } }
}

// 訂閱整張表(唔分行);onRow 收到完整新 row。回傳取消訂閱函數。
export function subscribeTable(table, onRow) {
  const ch = supabase
    .channel('pp_' + table + '_all')
    .on('postgres_changes', { event: '*', schema: 'public', table },
      (payload) => { const n = payload.new; if (n) onRow(n) })
    .subscribe()
  return () => { try { supabase.removeChannel(ch) } catch { /* 略 */ } }
}

// ── 範本 ──
export async function loadTemplate() {
  const { data, error } = await supabase.from('prep_templates').select('data,updated_at').eq('id', TPL_ID).maybeSingle()
  if (error) throw error
  if (!data) return { ...EMPTY_TEMPLATE, _updatedAt: null }
  const d = data.data || {}
  return {
    config: { ...DEFAULT_CONFIG, ...(d.config || {}) },
    items: Array.isArray(d.items) ? d.items : [],
    _updatedAt: data.updated_at || null,
  }
}

// 合併式儲存;base = 上次同步到嘅完整範本 {config, items};回傳 {config, items, _updatedAt}
export async function saveTemplate(tpl, base) {
  return mergeUpsert('prep_templates', 'id', TPL_ID, { config: tpl.config, items: tpl.items }, base)
}

export const makeItem = (over = {}) => ({
  id: newId(), name: '', members: [], category: '', prepTime: '',
  defaultQty: 1, qtyRule: null, condition: '', note: '', sort: 0, ...over,
})

// ── 每次旅行清單 ──
export async function loadTripList(slug) {
  const { data, error } = await supabase.from('prep_trip_lists').select('data,updated_at').eq('trip_slug', slug).maybeSingle()
  if (error) throw error
  if (!data) return null
  const d = data.data || {}
  return { note: d.note || '', items: Array.isArray(d.items) ? d.items : [], _updatedAt: data.updated_at || null }
}

// 合併式儲存;base = 上次同步到嘅完整清單 {note, items};回傳 {note, items, _updatedAt}
export async function saveTripList(slug, data, base) {
  return mergeUpsert('prep_trip_lists', 'trip_slug', slug, { note: data.note || '', items: data.items || [] }, base)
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
