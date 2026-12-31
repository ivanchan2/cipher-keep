# CLAUDE.md

本檔案提供 Claude Code 在此專案中工作時所需的背景與規範。

## 專案概述

CipherKeep（密碼守護者）是一個**純前端、零後端**的離線密碼管理 PWA。所有資料以使用者的主密碼在瀏覽器端加密後存放於 `localStorage`，不會傳送到任何伺服器。

## 檔案結構

| 檔案 | 用途 |
| --- | --- |
| `index.html` | 整個應用程式：HTML 版面、CSP、內嵌 `<style>` 與全部 JavaScript（單一 `<script>` 區塊） |
| `tailwind.css` | 預先產生的 Tailwind CSS v3 樣式（取代 `cdn.tailwindcss.com` 腳本） |
| `tailwind.config.js` | 重新產生 `tailwind.css` 用的設定（色票、字型） |
| `manifest.json` | PWA 安裝設定（名稱、主題色、圖示） |
| `sw.js` | Service Worker，負責離線快取（Offline First） |
| `tests/` | 自動測試：`run.py` 為執行入口，`suites/` 為各組瀏覽器測試 |
| `.github/workflows/test.yml` | 推送到 `main` 或開 PR 時自動執行測試 |
| `icons/` | PWA 與主畫面圖示：`icon.svg` 為設計母版，其餘 PNG 由它產生 |

沒有建置步驟、沒有套件管理器；測試只用 Python 標準函式庫與系統上的 Chrome / Edge，不安裝任何套件。**頁面不載入任何第三方腳本**；外部資源只有樣式與字型：Font Awesome 6.4.0（cdnjs，含 SRI）、Google Fonts（Inter、Noto Sans TC）。

## 本機執行

Service Worker 與 Web Crypto 只能在 `http(s)://`（或 `localhost`）下運作，直接以 `file://` 開啟時無法使用。請用任一靜態伺服器：

```powershell
npx serve .
```

或

```powershell
python -m http.server 8000
```

測試時注意 Service Worker 採快取優先：改了檔案後若看到舊版，需遞增 `CACHE_NAME`，或在 DevTools 取消註冊 Service Worker。

## 測試

**修改 `index.html`、`sw.js` 或 `tailwind.css` 後，提交前必須執行並全部通過：**

```powershell
python tests/run.py
```

- 靜態檢查：快取清單的檔案都存在、被快取的檔案有變更時 `CACHE_NAME` 已遞增（與 `origin/main` 比較，可用 `--base` 指定）、`index.html` 用到的 class 都在 `tailwind.css` 中。
- 瀏覽器測試（`basic`、`reorder`、`sync`、`backup`、`import`、`sw`）：可指定只跑其中幾組，例如 `python tests/run.py sync`。使用獨立的暫存設定檔，不會碰到真實資料。
- 測試以 iframe 模擬多個分頁，並在 CSP 加上 `'unsafe-eval'` 以讀取 App 內部狀態；正式檔案不受影響。生物辨識沒有自動測試，需手動驗證。
- 修改資料流程或加密格式時，要一併新增或更新 `tests/suites/` 的測試。

## 重新產生 tailwind.css

`tailwind.css` 只包含 `index.html` 目前用到的 class。**新增或修改 Tailwind class 後必須重新產生**，否則新樣式不會生效：

```powershell
npx tailwindcss@3 -c tailwind.config.js -o tailwind.css --minify
```

（沒有 Node.js 時，可改用 Tailwind v3 standalone CLI，參數相同。）產生後記得遞增 `sw.js` 的 `CACHE_NAME`。

## 架構重點

### 加密流程
- `deriveKey(password, salt, iterations)`：PBKDF2-SHA256 → AES-GCM 256 位元金鑰。新資料使用 `PBKDF2_ITERATIONS`（**600,000**）。
- 儲存格式 v2：`{ v: 2, iter, salt, iv, ciphertext }`（Base64）。沒有 `iter` 欄位的舊格式視為 `LEGACY_PBKDF2_ITERATIONS`（80,000）；超過 `MAX_PBKDF2_ITERATIONS` 的值一律拒絕。
- 解鎖後金鑰保存在 `vaultKey` / `vaultSalt` / `vaultIterations`，每次儲存只換新的 12 位元組 IV，不重跑 PBKDF2。
- `decryptVault()` 成功回傳 `{ text, key, salt, iterations }`，失敗回傳 `null`（用來判斷主密碼是否正確）。
- 解鎖舊格式時會自動以新的 salt 與迭代次數重新加密（`setNewVaultKey()` + 儲存）。
- `saveVaultToLocalStorage()`：將 `{ items, groups }` 加密後寫入 `localStorage[VAULT_STORAGE_KEY]`。只負責寫入，**一般修改不要直接呼叫**，請用 `commitVaultChange()`。

### 多分頁同步
- 每個分頁各有一份記憶體資料。**任何修改 `vaultItems` / `groups` 的操作都必須寫在 `commitVaultChange(mutate)` 的 `mutate` 內**：它會在 Web Locks 互斥鎖中先載入其他分頁的最新內容，再執行修改並儲存。
- `mutate` 必須是同步函式，且要在裡面重新檢查前提（例如名稱是否重複），回傳 `false` 代表放棄。`commitVaultChange()` 回傳 `true` 才算已儲存。
- 直接寫入或刪除 `localStorage[VAULT_STORAGE_KEY]` 時（建立、清除、格式升級），必須包在 `withVaultLock()` 內。鎖不可巢狀呼叫，也不要在鎖內等待使用者操作。
- 其他分頁有變更時，`storage` 事件會觸發 `syncVaultFromStorage()`；無法以目前金鑰解開（已更換主密碼或清除）時直接上鎖。
- 編輯憑證時以 `editingSnapshot` 判斷同一項目是否被其他分頁改過，有衝突需經使用者確認才覆蓋。

### 自動上鎖與剪貼簿
- 閒置 `AUTO_LOCK_IDLE_MS`（5 分鐘），或離開頁面 `AUTO_LOCK_HIDDEN_MS`（1 分鐘）會自動 `lockVault()`。
- `lockVault(message)` 會清除金鑰、記憶體資料，以及畫面上殘留的敏感內容（表單、列表、產生器、開啟中的視窗）。新增顯示敏感資料的元素時，要一併加入清除。
- `copyToClipboard()` 複製後 60 秒（`CLIPBOARD_CLEAR_MS`）會清空剪貼簿；若當下頁面不在前景，會在使用者回到頁面或下一次互動時再清除。

### 備份提醒與持久儲存
- `localStorage[BACKUP_STATE_KEY]` 以明文保存 `{ lastBackupAt, pendingSince, snoozedUntil, persistAskedAt }`，只含時間，不可放入任何保險庫內容。
- `commitVaultChange()` 成功後會呼叫 `markBackupPending()`；匯出後清除 `pendingSince`。有未備份的變更超過 7 天（`BACKUP_REMIND_AFTER_MS`）時，保險庫頁顯示提醒，可延後 3 天。
- 建立新保險庫、清除保險庫時，必須重設此狀態。
- 解鎖後由 `requestPersistentStorage()` 請求 `navigator.storage.persist()`；被拒後 30 天才會自動重試，使用者可在設定頁手動啟用。

### 生物辨識解鎖（WebAuthn PRF）
- 啟用（`enableBiometric()`）：建立平台通行金鑰（`authenticatorAttachment: "platform"`、`userVerification: "required"`），取得 PRF 輸出 → HKDF-SHA256（info `cipherkeep-biometric-v1`）→ AES-GCM 金鑰，用它加密**主密碼**，存到 `localStorage[BIOMETRIC_STORAGE_KEY]`：`{ v: 1, credentialId, prfSalt, iv, ciphertext }`。
- 解鎖（`handleBiometricUnlock()`）：`navigator.credentials.get()` 取得 PRF 輸出 → 解開主密碼 → 走與主密碼相同的 `unlockExistingVault(password)`。全程在裝置上完成，**可離線使用**；只有第一次建立通行金鑰可能需要連網（UI 已提示）。
- **不支援 PRF 時一律不啟用**，絕不能退回「把主密碼或金鑰明文存在本機、只用生物辨識擋畫面」的做法。
- 不強制定期輸入主密碼（使用者要求移除）；啟用後可一直用生物辨識解鎖，主密碼仍可隨時使用。
- 主密碼改變時（建立新保險庫、清除保險庫），必須呼叫 `removeBiometricRecord()`；解開的主密碼無法解鎖保險庫時也會自動移除。
- 本機測試時請用模擬的 `navigator.credentials` 或 DevTools 虛擬驗證器，避免跳出真實的系統驗證視窗。

### 全域狀態
`masterPassword`、`vaultKey`、`vaultSalt`、`vaultIterations`、`biometricAvailable`、`vaultItems`、`groups`（第一個元素 `預設群組` 為不可刪除的預設群組）、`activeTab`、`groupFilter`、`editingGroupName`、`editingSnapshot`、`lastVaultRaw`、`reorder`（進行中的長按拖曳）。用 `isVaultUnlocked()` 判斷是否已解鎖。

### 資料模型
憑證項目：`{ id, group, title, username, password, notes }`。刪除群組時，其項目會遷移至 `groups[0]`。

### UI
- 三個分頁：`vault`（保險庫）、`generator`（產生器）、`tools`（設定備份），以 `switchTab()` 切換。
- 畫面以 `hidden` class 切換顯示；靜態按鈕使用 inline `onclick`。
- 列表使用字串模板動態產生 DOM，**使用者資料只能以 `escapeHtml()` 放進文字內容；絕不可放進 inline `onclick` 等屬性**。動態元素一律用 `data-action` 標記，再以 `addEventListener` 綁定事件，以避免 XSS 與跳脫錯誤。
- 長按拖曳排序：`vaultItems` 的陣列順序就是顯示順序，「全部」與各群組共用。按住卡片 `REORDER_PRESS_MS`（0.1 秒）後拖曳（`REORDER_TAP_MS` 內放開且沒有移動仍視為點擊，會開啟編輯），放開時由 `dropReorder()` 只移動該項目，緊貼新鄰居。搜尋中不可排序；`renderVault()` 與 `lockVault()` 會取消進行中的拖曳。
- 產生器參數（長度、四種字元類型）每次變更即以明文 `{ length, upper, lower, numbers, symbols }` 存入 `localStorage[GENERATOR_SETTINGS_KEY]`，啟動時由 `loadGeneratorSettings()` 還原；表單的「帶入隨機密碼」也沿用這組參數。不屬敏感資料，上鎖時不清除，清除保險庫時一併刪除。
- 需要使用者確認的破壞性操作（刪除、覆蓋）使用 `await showConfirm(title, message, okText)`，回傳 `true` / `false`。

### 匯出 / 匯入
匯出即為 `localStorage` 中的加密 JSON 原文。匯入時先以目前主密碼嘗試解密，失敗則由 `promptBackupPassword()` 詢問備份檔的主密碼。**必須確認解得開且 `isValidVaultPayload()` 通過，才能覆蓋現有保險庫**。不論備份原本的主密碼為何，匯入後一律以目前金鑰重新加密，主密碼與生物辨識設定維持不變。

## 開發規範

- 使用者介面文字與程式註解一律使用**繁體中文**。
- 維持單一 `index.html` 的架構，除非使用者明確要求拆分。
- 風格沿用既有的 Tailwind 色票：`brand-*`（紫色系，只定義了 50/100/500/600/700/900）與 `android-darkBg / darkSurface / darkSurfaceVariant`，深色、Material/Android 風格，版面寬度上限 `max-w-md`。
- **修改 `sw.js` 快取內容或任何被快取的資源後，務必遞增 `CACHE_NAME` 版本號**，否則已安裝的使用者會一直讀到舊版。
- **不要加入任何第三方 `<script>`**。若新增外部樣式或字型，需同時：加入 `sw.js` 的 `ASSETS_TO_CACHE`、調整 `index.html` 的 CSP，並盡量加上 SRI（`integrity`）。
- `localStorage` 只能操作 CipherKeep 自己的鍵（`VAULT_STORAGE_KEY`、`BIOMETRIC_STORAGE_KEY`、`GENERATOR_SETTINGS_KEY`、`BACKUP_STATE_KEY`），**不可使用 `localStorage.clear()`**（GitHub Pages 同網域的其他專案共用儲存空間）。
- 變更加密參數或資料格式時，必須沿用 `v` / `iter` 欄位做向下相容，讓舊保險庫與舊備份仍可解密。

## 已知注意事項

- 所有與密碼相關的亂數一律使用 `secureRandomInt()`（`crypto.getRandomValues()` 加拒絕取樣），**不要使用 `Math.random()`**；洗牌使用 Fisher-Yates。
- 主密碼於解鎖期間仍以明文保存在 `masterPassword`（匯入其他備份時需要用它解密）。
- App 圖示位於 `icons/`，皆已加入 `sw.js` 快取：
  - `icon.svg`：設計母版，也當作瀏覽器分頁圖示（圓角、透明背景）。
  - `icon-192.png`、`icon-512.png`：manifest 的 `any`（圓角、透明背景）。
  - `icon-maskable-512.png`：manifest 的 `maskable`（滿版，盾牌在中央 80% 安全區內）。
  - `apple-touch-icon.png`（180×180）：iOS 主畫面（滿版不透明，iOS 會自行裁圓角）。
  - `favicon-32.png`：不支援 SVG 圖示的瀏覽器使用。
  - 設計：背景為 `#7c3aed → #6366f1` 漸層（與鎖定畫面 Logo 相同），白色／`#ede9fe` 雙色盾牌加 `#6d28d9` 鑰匙孔。修改時請同步重新產生所有 PNG。
