// 一件物資只存一個旅行總數 qty；backpackQty 是其中一部分，行李箱數量由差額計算。
// 舊清單沒有 backpackQty 時用輕量建議；不改變原有數量、狀態或物資名稱。
export const quantity = (value, fallback = 0) => {
  if (value === null || value === undefined || value === '') return fallback
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, n) : fallback
}

export function isPackable(item) {
  const name = String(item?.name || '').trim()
  if (!name || item?.category === '家居檢查') return false
  // 行前任務／大型用品毋須硬塞入背囊或行李箱，但仍保留原清單。
  if (/確保帳戶|衣服提早洗好|提前充電|開通.*網[路絡]|購買.*網[路絡]|離線影片|電制要關|垃圾要倒|填寫.*入境/.test(name)) return false
  if (/^(?:BB車|BB車（按需）|嬰兒車|安全座椅|兒童安全座椅)$/i.test(name)) return false
  return true
}

// 預設只放途中常用、輕便的物資。用家可按行程修改；不是建議全日用量。
export function suggestedBackpackLimit(item) {
  if (!isPackable(item)) return 0
  const name = String(item.name || '')
  const members = Array.isArray(item.members) ? item.members : []
  if (item.category === '證件及票券' || /護照|身份證|身分證|回鄉證|回乡证|入台證|駕駛證|入場券|車票|船票|機票/.test(name)) return Infinity
  // 飲食類嘅零食／麵包／飲品:途中肚餓止渴要隨手攞,預設全放背囊(奶粉/配方奶/母乳/奶瓶等唔計)
  if (item.category === '飲食' && /麵包|面包|餅乾|餅|零食|小食|威化|薯片|米餅|糖果|軟糖|果乾|提子乾|果汁|飲品|汽水|電解質|運動飲|樽裝水|瓶裝水|礦泉水|椰子水|益力多|養樂多|乳酸/.test(name)) return Infinity
  if (/水奶|即飲.*奶|奶.*即飲/.test(name)) return 2
  if (/尿片|紙尿褲|片片/.test(name) && (members.includes('德德') || /德德|嬰兒|BB/.test(name))) return 4
  if (/濕巾|濕紙巾|濕紙|紙巾|水壺|飲水杯|水杯|小玩具|玩具|隔尿墊|口水巾|保溫飲水杯/.test(name)) return 1
  return 0
}

export function defaultBackpackQty(item, total) {
  if (!isPackable(item)) return 0
  const limit = item.backpackDefault === undefined || item.backpackDefault === null || item.backpackDefault === ''
    ? suggestedBackpackLimit(item) : quantity(item.backpackDefault)
  return Math.min(quantity(total), limit)
}

export function packingAllocation(item) {
  const total = quantity(item?.qty, 1)
  const eligible = isPackable(item) && item?.status !== 'na'
  if (!eligible) return { total, backpack: 0, suitcase: 0, eligible }
  const stored = item.backpackQty
  const backpack = stored === undefined || stored === null || stored === ''
    ? defaultBackpackQty(item, total) : Math.min(total, quantity(stored))
  return { total, backpack, suitcase: total - backpack, eligible }
}

export const inPackingLocation = (item, location) =>
  location === 'all' || (location === 'backpack' || location === 'suitcase') && packingAllocation(item)[location] > 0

export const packingLabel = (location) => ({ all: '全部位置', backpack: '背囊', suitcase: '行李箱' }[location] || '全部位置')
