# P0 派工單 V2：捷運戲弄乘客遊戲（Grok 執行版）

- 工單：WO-P0-GROK-001；階段：P0 技術驗證（物理笑點、雙引擎壓測、iPad 效能）
- 技術棧：Vite + TypeScript + Three.js + Vitest；部署：GitHub Pages 靜態頁
- 執行者：Grok CLI（主要程式碼）；協調/驗收：Mia 子代理

## 0. 讀前須知與假設清單（治理層）
1. 本檔是唯一需求來源；與舊版 P0-BRIEF 或其他模型意見衝突時以本檔為準。
2. 已裁決不可改：橫式 3D、真物理 ragdoll、怒氣滿結束、寫實北捷配色車廂、
   人物降半檔（P0 膠囊佔位素體，非全骨骼蒙皮）、Jolt/Rapier 雙測。
3. 未寫明處選最簡單方案並在回報「假設清單」記錄；不得自行擴大範圍。
4. 禁止改驗收門檻、寫恆真測試、mock 冒充真實物理、用 VM 數據冒充 iPad 數據。
5. 所有可調數值集中在 `src/config.ts` 單一檔案，遊戲邏輯不得散落魔術數字。
6. 里程碑依序推進，每段 typecheck/test/build 全綠才進下一段（見第 8 節）。

## 1. 範圍界定
### 1.1 要做
- 雙物理引擎（Jolt、Rapier）統一抽象層，URL 參數與 UI 可切換，量化對照。
- 18 名膠囊佔位乘客（12/18/24 三檔切換），三種站姿，ragdoll 飛出與爬起。
- 分級物理：同時活躍 ragdoll 上限 16；可斷裂抓握約束；連鎖撞倒。
- 三鈕操作（加速/減速/緊急停止）、計分、怒氣、結算、HUD 遙測、壓測 JSON。
### 1.2 明確不做
- 不做商業美術、PBR 貼圖、真實商標/站名/品牌廣告（架空名稱如「北都捷運」）。
- 不呼叫 Banana/Meshy 等付費生成；不做 Capacitor 打包；不做多站上下車。
- 不引入外部音檔；不做換裝、成就彈窗、存檔。
- 不使用 cannon-es/cannon/ammo.js；不依賴 SharedArrayBuffer/COOP-COEP。
- 不呈現弱勢族群乘客標籤；零流血、零斷肢、零暴力特效。
- 不修改 `~/workspace/mrt-prank-game/` 任何檔案；只在本目錄工作。

## 2. 專案結構
```
index.html  package.json  tsconfig.json  vite.config.ts
src/main.ts  src/config.ts  src/types.ts  src/style.css
src/physics/PhysicsAdapter.ts  src/physics/JoltAdapter.ts  src/physics/RapierAdapter.ts
src/scene/carriage.ts  src/passengers/passenger.ts  src/game/game.ts  src/ui/hud.ts
tests/contract.test.ts  tests/game.test.ts  tests/bench.test.ts
README.md
```
- Vite `base: './'`；scripts 固定：`dev/build/preview/test/typecheck`。
- 套件：three、jolt-physics（wasm-compat）、@dimforge/rapier3d-compat；
  dev：typescript、vite、vitest、@types/three。版本用安裝當下穩定版並鎖定。

## 3. 座標、車廂、鏡頭
- 1 unit = 1m；+X 行進方向（畫面右）、+Y 上、Z 車廂寬；重力 (0,-9.81,0)。
- 車廂長 14m（X -7..7）、高 2.3m、深 3m（Z -1.5..1.5）；前牆 Z=1.5 透明碰撞牆。
- 地板深灰 #3a3d40；後牆/車門淺灰白 #d8dde2；藍色座椅 #1b5e91 沿後牆
  Z=-1.25、高 0.45m、深 0.5m、靜態碰撞；不鏽鋼立柱 #c0c6cc 中軸每 2.5m 一根
  共 5 根半徑 0.03m；頂桿 Y=1.95m、Z=±0.55m，吊環錨點每 0.7m 一個。
- 廣告燈箱發光面、車頂燈、窗外隧道流動光帶（速度隨車速）；急煞鏡頭前衝。
- 鏡頭透視 FOV 42°，位置 (0,1.7,7.8) 看向 (0,1.1,0)，慣性微晃上限 ±0.25m。

## 4. 乘客與狀態機
- 膠囊人形：頭球、軀幹膠囊、上下臂、大小腿分段 Group；配色/身高/體型隨機
  多樣（seed 固定時可重現）；README 註明佔位素體、P1 換統一素體。
- 站姿比例：GRIP 35%（錨點 0.55m 內、手臂上舉）、PHONE 35%（低頭雙手前舉）、
  IDLE 30%（手臂下垂輕晃）；穩定度 GRIP> IDLE> PHONE，體重影響受力。
- 狀態機：ANIMATED（kinematic 膠囊高 1.7m 半徑 0.24m，站姿程式動畫＋上身傾斜）
  → RAGDOLL（至少軀幹/頭/四肢段多剛體＋關節限角與阻尼，transform 同步回
  視覺分段）→ GETTING_UP（骨盆速度 <0.35m/s 持續 1.0s 觸發，0.8s 插值回
  站姿）→ ANIMATED；GRIP 爬起後距錨點 >0.65m 降級 IDLE。
- 失衡門檻 |a_eff|：PHONE ≥3.5（延遲 0.10–0.25s）、IDLE ≥5.2（延遲
  0.05–0.20s）、GRIP ≥5.5 進 ragdoll 但手部約束連錨點，≥9.5 或高速撞擊斷開。
- 連鎖：ragdoll 撞 ANIMATED 相對速度 ≥1.8m/s 強制倒地；撞 GRIP ≥3.5 震斷抓握。
- 上限控管：活躍 ragdoll ≤ maxRagdoll（預設 16，參數 8–24）；超額時優先讓
  速度最低且倒地 >1.2s 者提前爬起，無名額則新觸發者維持搖晃不切換。

## 5. 操作、動力學、計分、怒氣
- 三鈕觸控熱區 ≥96×64px，Pointer Events＋鍵盤（D/→、A/←、Space）。
- 加速（按住）：a=+4.5m/s²，v 上限 22m/s，乘客受 -4.5 慣性；放開滑行 -0.4。
- 減速（按住）：v>0 時 a=-4.8 至 0，乘客受 +4.8 慣性。
- 緊急停止（單擊）：v≥5 且冷卻外才可按；0.65s 內 +11.5 慣性脈衝，冷卻 4.0s
  顯示倒數；加速/減速另有 1.2s 操作冷卻顯示（比照原版手感）。
- 計分：進 ragdoll 記 x0，爬起/結算算位移 Δd，Δd≥0.6m 得 round(Δd*100)；
  同波連段每連鎖撞倒一次倍率 +0.25x（1.0 起、上限 5.0），波次結束歸 1.0；
  浮動分數文字顯示。
- 怒氣 0–100：每人進 ragdoll +3，緊急停止 +8，活躍 ragdoll=0 時 -2/s 消退；
  達 100 凍結操作、結算面板（總分/最高倍率/擊倒人次/存活秒數/再玩一次）。

## 6. HUD 與壓測（Neon 壓測段）
- HUD：車速 km/h、總分、連段倍率、怒氣條（>75% 紅閃）、三鈕、引擎切換、
  乘客數 12/18/24 切換、重置鈕。
- 遙測面板（可收合、等寬字體）：引擎名、FPS（1s 平均＋5s 1% low）、
  Physics Step ms、Render ms、三狀態人數、Broken Grips 累計。
- URL 參數：`?engine=jolt|rapier`（預設 rapier）、`?passengers=12|18|24`、
  `?maxRagdoll=16`、`?benchmark=1&tier=1|2|3`、`?debug=1`。
- Tier 分檔：T1=12 人/上限 8；T2=18 人/上限 16（驗收目標）；T3=24 人/上限 16。
- 確定性劇本：seed=42 生成站位與站姿；壓測自動重置、v=20m/s、連續前後急煞
  脈衝 5.0s 強制滿載 ragdoll；同劇本雙引擎各跑一次可對照。
- JSON 匯出（複製＋下載，掛 `window.__P0_BENCHMARK_RESULT__`）：欄位固定
  engine,userAgent,tier,totalPassengers,maxRagdollCap,avgFps,p1LowFps,
  avgPhysicsMs,p95PhysicsMs,maxPhysicsMs,nanDetected,brokenGrips。
- 物理步進固定 dt=1/60，maxSubSteps=2；單執行緒 WASM，GitHub Pages 可載入。

## 7. 驗收（可測）
### 7.1 A 類：執行者自驗（全過才可回報完成）
1. `npm run typecheck` exit 0；核心物理介面無 `any` 逃避。
2. `npm run build` exit 0；dist 資源皆相對路徑 `./assets/...`。
3. `npm test` 全過，至少含：雙引擎契約（掉落重力、120 step 無 NaN/Infinity）、
   可斷裂約束（低力距離誤差 <0.15m、高力斷開 >0.8m）、上限控管（同時觸發
   斷言活躍 ≤ maxRagdoll 且座標 |X|≤7.5、-0.5≤Y≤3、|Z|≤2）、狀態機全週期、
   計分/倍率/怒氣 100 觸發 gameOver、bench（20 人 ragdoll 600 步雙引擎
   avg/p95 ms 記錄，不設 VM 硬門檻但須輸出數值）。
4. 壓測 JSON 欄位齊全、nanDetected=false；README 含玩法、切換、壓測、佔位註明。
### 7.2 B 類：Mia/使用者實機（執行者提供程序，不冒充結果）
- iPad Safari 開 Pages 網址，雙引擎各開一次、24 人檔急煞看 HUD FPS；
  目標 ≥50 FPS、avgPhysicsMs <8ms（未實測前一律標 NOT VERIFIED）。

## 8. 里程碑、風險、停損
- M1 骨架＋車廂＋HUD；M2 雙引擎 adapter＋乘客狀態機；M3 操作/計分/怒氣；
  M4 壓測＋測試＋README。每段全綠才進下一段。
- 風險：Jolt WASM 載入路徑（用 wasm-compat）、關節爆炸（限角＋阻尼＋速度上限）、
  爬起穿模（插值＋碰撞暫停）、iPad 效能（分級上限＋Tier 降檔備案）。
- 停損：同一錯誤連續 2 次停下重新分類；總重試 ≤3；引擎任一無法載入時先完成
  另一引擎並回報阻塞，不假裝雙引擎完成；不超額度硬跑。

## 9. 回報格式
依序回報：建置/測試摘要（通過數、dist 大小）、雙引擎壓測對照表、核心檔案
清單、假設清單、偏差、未驗證項、iPad 測試 URL 範例。不得只報「完成」。

## 10. 介面契約（PhysicsAdapter）
- `init(): Promise<void>`：載入 WASM、建立 world、重力與固定步進設定。
- `addStaticBox(center, halfExtents, friction)`：地板/牆/座椅/立柱碰撞體。
- `createPassenger(id, position, mass)`：回傳 handle；含 kinematic 代理膠囊。
- `setAnimated(handle, transform)`：站立態同步代理膠囊位置，不啟用多剛體。
- `activateRagdoll(handle, impulse)`：啟用多剛體與關節，套用初始衝量。
- `attachGrip(handle, anchor)` / `breakGrip(handle)`：抓握約束建立與斷開，
  斷開須記錄事件供 Broken Grips 計數與測試斷言。
- `step(dt)`：固定步進並回傳耗時 ms；`getTransforms(handle)` 讀各段 transform。
- `getContacts()`：回傳本步碰撞事件（雙方 id、相對速度），供連鎖判定。
- `dispose()`：釋放 world；切換引擎時完整重建場景，不殘留剛體。
- 遊戲邏輯只依賴此介面；引擎專屬型別不得洩漏到 game/passengers 模組。

## 11. 數值表（集中 config.ts，驗收以此為準）
| 參數 | 值 | 參數 | 值 |
|---|---|---|---|
| 重力 | -9.81 m/s² | 固定步進 dt | 1/60 s |
| 車速上限 | 22 m/s | 加速 a | +4.5 m/s² |
| 減速 a | -4.8 m/s² | 滑行阻力 | -0.4 m/s² |
| 緊急脈衝 | +11.5 m/s² / 0.65s | 緊急冷卻 | 4.0 s |
| PHONE 門檻 | 3.5 m/s² | IDLE 門檻 | 5.2 m/s² |
| GRIP 進 ragdoll | 5.5 m/s² | GRIP 斷裂 | 9.5 m/s² |
| 連鎖撞倒速度 | 1.8 m/s | 撞 GRIP 震斷 | 3.5 m/s |
| 爬起觸發 | <0.35 m/s 持續 1.0s | 爬起插值 | 0.8 s |
| 計分門檻 | Δd ≥ 0.6 m | 倍率步進/上限 | +0.25x / 5.0x |
| 怒氣：倒地/緊急/消退 | +3 / +8 / -2 每秒 | 怒氣上限 | 100 |
| 活躍 ragdoll 上限 | 16（8–24） | 乘客預設/檔位 | 18（12/18/24） |
| 壓測 seed/時長 | 42 / 5.0 s | bench 步數 | 600 步 |

## 12. 偏差與升級
- 規格互相矛盾或引擎 API 不支援時，停下記錄矛盾點與選項，不自行改標準。
- 效能未達 B 類目標時，先降 Tier/上限驗證，不暗中縮減人數或關碰撞刷 FPS。
- 交付狀態分開標示：執行完成（程式/測試）與交付驗收（實機）不得混為一談。
