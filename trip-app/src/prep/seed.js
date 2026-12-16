// 出遊準備:預設「config」(類別／準備時間／成員)—— 全部係通用標籤,唔含私隱。
// 真實物資清單(含藥物等私隱)唔放呢度,日後先喺 Supabase 匯入。
// 「德德」成員預留,暫時無 item。

export const DEFAULT_CATEGORIES = [
  '證件及票券',
  '財務及交通',
  '飲食',
  '衣物',
  '藥物及護理',
  '電子設備',
  '其他',
  '家居檢查',
]

// 準備時間有次序,由最早到最後
export const DEFAULT_TIMES = ['確認行程時', '提前兩天', '前一天', '出發當天', '出門前']

export const DEFAULT_MEMBERS = ['全家共用', '大人', '仁仁', '德德']

export const DEFAULT_CONFIG = {
  categories: DEFAULT_CATEGORIES,
  times: DEFAULT_TIMES,
  members: DEFAULT_MEMBERS,
}

// 新範本預設:只有 config,冇 item(真實物資遲啲匯入)
export const EMPTY_TEMPLATE = { config: DEFAULT_CONFIG, items: [] }

export const STATUS = { todo: '未準備', done: '已準備', na: '此次不適用' }
