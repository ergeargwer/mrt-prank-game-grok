# 北都捷運 P0：車廂物理戲弄

P0 技術驗證：橫式 3D 車廂、真物理 ragdoll、雙引擎（Rapier / Jolt）對照、怒氣滿結束。

人物目前是**膠囊佔位素體**（頭球＋軀幹／四肢分段），不是全骨骼蒙皮。P1 再換成統一素體。場景使用架空名稱「北都捷運」，沒有真實商標或站名。

## 玩法

橫向看進車廂。列車沿 **+X** 前進（畫面右）。

- **加速**（按住，或 `D` / `→`）：列車加速，乘客受到向後慣性。
- **減速**（按住，或 `A` / `←`）：列車減速，乘客向前傾。
- **緊急停止**（單擊，或 `Space`）：車速 ≥ 5 m/s 且冷卻結束時可用，短脈衝急煞。

乘客站姿：抓吊環 GRIP、滑手機 PHONE、空手 IDLE。失衡會進入 ragdoll，撞到站立乘客可連鎖擊倒。爬起後依位移計分。怒氣到 100 結束本局。

## 執行

```bash
npm install
npm run dev
npm test
npm run typecheck
npm run build
npm run preview
```

Vite `base` 為 `./`，建置產物使用相對路徑，可放到 GitHub Pages。

## 切換

- 畫面上方可切換引擎、乘客數 12/18/24、重置。
- URL：`?engine=jolt|rapier`（預設 rapier）、`?passengers=12|18|24`、`?maxRagdoll=16`、`?debug=1`

## 壓測

```
?benchmark=1&tier=1
?benchmark=1&tier=2
?benchmark=1&tier=3
?engine=jolt&benchmark=1&tier=2
```

- T1：12 人 / ragdoll 上限 8
- T2：18 人 / 上限 16（驗收目標）
- T3：24 人 / 上限 16

壓測使用 seed=42，自動以 20 m/s 連續急煞脈衝 5 秒。結束後結果寫入 `window.__P0_BENCHMARK_RESULT__`，並可用 HUD 複製或下載 JSON。

欄位：`engine,userAgent,tier,totalPassengers,maxRagdollCap,avgFps,p1LowFps,avgPhysicsMs,p95PhysicsMs,maxPhysicsMs,nanDetected,brokenGrips`

iPad Safari 實機幀率與物理耗時需在裝置上量測，本倉庫的 Node / VM 數字不能代替 iPad 結果。

## 操作熱區

加速 / 減速 / 緊急停止按鈕至少 96×64 px，使用 Pointer Events，並保留鍵盤。
