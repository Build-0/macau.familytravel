import { useState } from 'react'
import Login from '../Login.jsx'
import { SITE_BASE } from '../site.js'
import './prep.css'

// 未有家庭帳戶前嘅休眠態:顯示「建置中」,登入表單收埋(有帳戶先展開)。
export default function PrepLocked() {
  const [showLogin, setShowLogin] = useState(false)
  return (
    <div className="pp-wrap">
      <div className="pp-locked">
        <div className="pp-locked-ic">🧳</div>
        <h1>出遊準備</h1>
        <p className="pp-locked-sub">永久家庭物資範本 + 每次旅行獨立準備清單。</p>
        <p className="pp-locked-note">功能建置中,登入帳戶稍後開通。</p>
        {!showLogin ? (
          <button type="button" className="pp-btn ghost" onClick={() => setShowLogin(true)}>我有帳戶,登入</button>
        ) : (
          <div className="pp-locked-login"><Login /></div>
        )}
        <a href={SITE_BASE} className="pp-locked-home">‹ 返回首頁</a>
      </div>
    </div>
  )
}
