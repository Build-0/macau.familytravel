// 自動 UI 視覺驗收截圖
// 開正式網站,等 JS / Supabase 資料 / 字體 / 相片載入完成,再用 390px 及 430px 手機視窗
// 截「首屏」同「完整長頁」。結果加 manifest.json 一齊放入 OUT_DIR,由 workflow 推去 ui-review 分支。
//
// 只影公開頁面(唔會掂 /manage、唔會登入、唔會輸出任何憑證)。
import { chromium } from 'playwright'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'

const SITE = (process.env.SITE_BASE || 'https://build-0.github.io/macau.familytravel/').replace(/\/?$/, '/')
const SUPA_URL = process.env.SUPABASE_URL || ''
const SUPA_KEY = process.env.SUPABASE_ANON_KEY || ''
const REPO = process.env.REPO || 'Build-0/macau.familytravel'
const OUT = process.env.OUT_DIR || 'out/latest'
const RAW_BASE = `https://raw.githubusercontent.com/${REPO}/ui-review/latest/`
const WIDTHS = [390, 430]
const FALLBACK_SLUG = 'yangjiang-xmas-4d3n'

// 揀最新(最近更新)嘅已公開行程 —— 只攞 slug,唔攞敏感資料
async function latestSlug() {
  if (!SUPA_URL || !SUPA_KEY) return FALLBACK_SLUG
  try {
    const r = await fetch(`${SUPA_URL}/rest/v1/trips?select=slug,updated_at&published=eq.true&order=updated_at.desc&limit=1`,
      { headers: { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}` } })
    const j = await r.json()
    return (Array.isArray(j) && j[0] && j[0].slug) || FALLBACK_SLUG
  } catch { return FALLBACK_SLUG }
}

// 線上部署版本(share-manifest.json 嘅 hash)
async function deployHash() {
  try { const r = await fetch(SITE + 'share-manifest.json', { cache: 'no-store' }); const j = await r.json(); return j.hash || '' } catch { return '' }
}

// 等到真係載入完(網絡靜 + 字體 ready + 相片 complete),唔係空白或者「載入中」
async function settle(page) {
  try { await page.waitForLoadState('networkidle', { timeout: 10000 }) } catch { /* 地圖等會慢,唔阻 */ }
  try { await page.evaluate(() => (document.fonts ? document.fonts.ready : null)) } catch { /* ignore */ }
  try { await page.waitForFunction(() => { const i = [...document.images]; return i.length === 0 || i.every((x) => x.complete) }, { timeout: 10000 }) } catch { /* 有相 load 唔到都繼續 */ }
  await page.waitForTimeout(600)
}

// 掃一次成版,觸發 lazy-load 相片,再返頂
async function primeLazy(page) {
  try {
    await page.evaluate(() => new Promise((res) => {
      let y = 0
      const step = () => { window.scrollBy(0, 700); y += 700; if (y >= document.body.scrollHeight - window.innerHeight) res(); else setTimeout(step, 110) }
      step()
    }))
  } catch { /* ignore */ }
  await page.waitForTimeout(400)
}

// ── 互動:開啟各區段先截圖 ──
const openTk = (label) => async (page) => {
  const btn = page.locator('.tp2-tk', { hasText: label }).first()
  await btn.scrollIntoViewIfNeeded(); await btn.click()
  await page.waitForSelector('.tp2-panel', { timeout: 8000 })
  await page.locator('.tp2-panel').first().scrollIntoViewIfNeeded()
}
const openDay = async (page) => {
  const s = page.locator('details.tp2-it > summary').first()
  await s.scrollIntoViewIfNeeded(); await s.click()
  await page.waitForSelector('details.tp2-it[open] .tp-sched', { timeout: 8000 })
  await page.locator('details.tp2-it[open]').first().scrollIntoViewIfNeeded()
}
const openFood = async (page) => {
  await page.locator('#tp-food').first().scrollIntoViewIfNeeded()
  const c = page.locator('#tp-food .tp2-fc').first()
  await c.click(); await page.waitForSelector('.tp2-fd', { timeout: 8000 })
  await page.locator('.tp2-fd').first().scrollIntoViewIfNeeded()
}
const openPlans = async (page) => {
  await page.locator('#tp-plans').first().scrollIntoViewIfNeeded()
  const c = page.locator('#tp-plans .tp2-pc').first()
  await c.click(); await page.waitForSelector('.tp2-pd', { timeout: 8000 })
  await page.locator('.tp2-pd').first().scrollIntoViewIfNeeded()
}

const SHOTS = (slug) => ([
  { id: 'home', label: '網站首頁', url: SITE, ready: 'body', wait: 1500 },
  { id: 'macau', label: '澳門頁面', url: SITE + 'macau/', ready: 'body', wait: 3500 },
  { id: 'tw', label: '台灣頁面', url: SITE + 'tw/', ready: 'body', wait: 3500 },
  { id: 'trips', label: '旅遊行程列表', url: SITE + 'trip/#/trips', ready: '.tl-card, .tl-msg' },
  { id: 'trip-hero', label: '最新行程首頁', url: SITE + 'trip/#/t/' + slug, ready: '.tp2-herocard' },
  { id: 'trip-day', label: '每日行程詳細頁', url: SITE + 'trip/#/t/' + slug, ready: '.tp2-herocard', act: openDay },
  { id: 'food', label: '餐廳指南', url: SITE + 'trip/#/t/' + slug, ready: '.tp2-herocard', act: openFood },
  { id: 'hotel', label: '住宿資料', url: SITE + 'trip/#/t/' + slug, ready: '.tp2-herocard', act: openTk('住宿資料') },
  { id: 'plans', label: '度假方案', url: SITE + 'trip/#/t/' + slug, ready: '.tp2-herocard', act: openPlans },
  { id: 'budget', label: '旅行費用', url: SITE + 'trip/#/t/' + slug, ready: '.tp2-herocard', act: openTk('旅行費用') },
  { id: 'todo', label: '旅行待辦', url: SITE + 'trip/#/t/' + slug, ready: '.tp2-herocard', act: openTk('旅行待辦') },
])

async function run() {
  const slug = await latestSlug()
  // 部署版本:優先用 workflow 傳入嘅 signature(資料+程式),否則退返 share-manifest hash
  const hash = process.env.DEPLOY_SIG || await deployHash()
  await rm(OUT, { recursive: true, force: true })
  await mkdir(OUT, { recursive: true })

  const browser = await chromium.launch()
  const entries = []
  for (const w of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 880 }, deviceScaleFactor: 2, locale: 'zh-HK' })
    const page = await ctx.newPage()
    for (const s of SHOTS(slug)) {
      const base = `${s.id}-${w}`
      const entry = { id: s.id, label: s.label, width: w, url: s.url, time: new Date().toISOString() }
      try {
        await page.goto(s.url, { waitUntil: 'domcontentloaded', timeout: 45000 })
        if (s.ready) { try { await page.waitForSelector(s.ready, { timeout: 20000 }) } catch { /* ignore */ } }
        try { await page.waitForFunction(() => !/載入行程中|載入中…/.test(document.body.innerText || ''), { timeout: 15000 }) } catch { /* ignore */ }
        await settle(page)
        await primeLazy(page)
        await settle(page)
        if (s.wait) await page.waitForTimeout(s.wait)
        await page.evaluate(() => window.scrollTo(0, 0))
        if (s.act) { await s.act(page); await settle(page) }

        const topFile = `${base}-top.png`
        await page.screenshot({ path: path.join(OUT, topFile) })
        const fullFile = `${base}-full.png`
        await page.screenshot({ path: path.join(OUT, fullFile), fullPage: true })

        entry.shots = {
          top: { path: 'latest/' + topFile, url: RAW_BASE + topFile },
          full: { path: 'latest/' + fullFile, url: RAW_BASE + fullFile },
        }
        console.log(`✓ ${base}`)
      } catch (e) {
        entry.error = String(e.message || e).split('\n')[0]
        console.log(`✗ ${base}: ${entry.error}`)
      }
      entries.push(entry)
    }
    await ctx.close()
  }
  await browser.close()

  const manifest = {
    site: SITE,
    slug,
    deploy: hash,
    builtAt: new Date().toISOString(),
    widths: WIDTHS,
    rawBase: RAW_BASE,
    note: '自動 UI 視覺驗收截圖:公開頁面實際渲染(未登入、不含管理頁、不含任何憑證)。每次成功部署後自動更新。',
    pages: entries,
  }
  await writeFile(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2))

  const ok = entries.filter((e) => e.shots).length
  console.log(`\n完成:${ok}/${entries.length} 組截圖,slug=${slug},deploy=${hash || '(未知)'}`)
  if (ok === 0) process.exit(1) // 全部失敗先當 CI 紅
}

run().catch((e) => { console.error(e); process.exit(1) })
