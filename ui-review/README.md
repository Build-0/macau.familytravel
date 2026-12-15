# UI 視覺驗收系統（自動截圖）

每次網站成功部署後，GitHub Actions 會用 **Playwright + Chromium** 開正式網站，等 JS／Supabase 資料／字體／相片載入完成，再用 **390px 及 430px** 手機視窗截取「首屏」同「完整長頁」，供 ChatGPT 長期設計審查，唔使用戶手動截圖。

## 固定存取路徑（供 ChatGPT）

截圖放喺 **`ui-review` 分支**（orphan，每次 force-push 覆蓋，唔會脹大 repo、唔會觸發部署）。

- **Manifest（總目錄）：**
  `https://raw.githubusercontent.com/Build-0/macau.familytravel/ui-review/latest/manifest.json`
- **單張截圖：**
  `https://raw.githubusercontent.com/Build-0/macau.familytravel/ui-review/latest/<檔名>.png`
  （檔名格式：`<頁面id>-<寬度>-<top|full>.png`，例如 `trip-hero-390-full.png`）

`manifest.json` 記錄：每頁 `label`（對應頁面）、`width`（視窗尺寸）、`url`（原網址）、`time`（截圖時間）、`shots.top/full`（圖片路徑同 raw URL），以及頂層 `deploy`（部署版本 hash）同 `builtAt`。

## 截取頁面

網站首頁、澳門頁、台灣頁、旅遊行程列表、最新行程首頁、每日行程詳細頁、餐廳指南、住宿資料、度假方案、旅行費用、旅行待辦。每頁 ×（390/430）×（首屏/完整）。

## 觸發

- **自動：** 「Build trips」部署成功後觸發；閘門只喺線上 `share-manifest.json` 嘅 hash 有變先真正截圖（避免 15 分鐘 cron 空跑）。
- **手動：** Actions → 「UI Review Screenshots」→ Run workflow（`workflow_dispatch`）。

## 防無限循環

截圖只 force-push 去 `ui-review` 分支（唔係 Pages 來源 main），所以唔會觸發 `deploy.yml`、唔會重建 Pages、亦唔會再觸發自己。

## 私隱

只影公開頁面；唔會登入、唔會開 `/manage`、唔會輸出任何憑證（Supabase anon 公開金鑰只喺 CI 內部用嚟揀最新行程 slug，本身已公開喺前端）。

## 本機測試

```bash
cd ui-review
npm install
npx playwright install chromium
SITE_BASE=https://build-0.github.io/macau.familytravel/ node screenshot.mjs
```
