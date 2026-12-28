// 測試共用工具：在 iframe 中開啟 App，每個 iframe 等同一個獨立分頁
const VAULT_KEY = 'cipherkeep_encrypted_vault';
const BACKUP_KEY = 'cipherkeep_backup_state';
const BIOMETRIC_KEY = 'cipherkeep_biometric';
const PASSWORD = 'secret1';

const results = [];
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function check(name, ok, detail) {
    results.push({ name, ok: !!ok, detail: ok ? undefined : detail });
}

async function until(condition, timeoutMs = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (await condition()) return true;
        await wait(50);
    }
    return false;
}

function openApp() {
    return new Promise(resolve => {
        const frame = document.createElement('iframe');
        frame.style = 'width:400px;height:700px';
        frame.src = '/index.html';
        frame.onload = () => {
            const app = frame.contentWindow;
            app.addEventListener('error', e => check('頁面沒有錯誤', false, e.message));
            app.addEventListener('unhandledrejection', e => check('沒有未處理的例外', false, String(e.reason)));
            setTimeout(() => resolve(app), 200);
        };
        document.body.append(frame);
    });
}

const closeAllApps = () => document.querySelectorAll('iframe').forEach(frame => frame.remove());
const el = (app, id) => app.document.getElementById(id);
const shown = (app, id) => !el(app, id).classList.contains('hidden');
const rawVault = () => localStorage.getItem(VAULT_KEY);

async function login(app, password = PASSWORD) {
    el(app, 'master-password-input').value = password;
    el(app, 'confirm-password-input').value = password;
    await app.handleMasterPasswordSubmit();
}

function fill(app, title, password) {
    el(app, 'item-title').value = title;
    el(app, 'item-password').value = password;
}

const save = (app) => app.saveCredential({ preventDefault() { } });

function addItem(app, title, password = 'x') {
    app.openAddModal();
    fill(app, title, password);
    return save(app);
}

function addGroup(app, name) {
    el(app, 'new-group-name-input').value = name;
    return app.addGroup();
}

// App 的狀態以 let 宣告，不在 window 上，需透過 eval 讀取
const itemsOf = (app) => app.eval('vaultItems');
const groupsOf = (app) => app.eval('groups');
const idOf = (app, title) => itemsOf(app).find(item => item.title === title).id;
const summary = (app) => itemsOf(app).map(i => `${i.title}:${i.password}:${i.group}`).sort().join();

async function answerConfirm(app, accept) {
    const appeared = await until(() => shown(app, 'confirm-modal'));
    el(app, accept ? 'confirm-ok-btn' : 'confirm-cancel-btn').click();
    return appeared;
}

function importText(app, text) {
    return app.importEncryptedVault({ target: { files: [new app.File([text], 'backup.json')], value: '' } });
}

// 以指定的主密碼與迭代次數製作加密備份；legacy 為沒有 v / iter 欄位的舊格式
async function makeBackup(app, text, password, { iterations = 600000, legacy = false } = {}) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await app.deriveKey(password, salt, iterations);
    const backup = await app.encryptWithKey(text, key, salt, iterations);
    if (legacy) { delete backup.v; delete backup.iter; }
    return backup;
}

const control = (action, body = '') => fetch(`/__control__/${action}`, { method: 'POST', body });

async function runSuite(suite) {
    try {
        await suite();
    } catch (err) {
        check('測試執行完成', false, err.stack);
    }
    await control('report', JSON.stringify(results));
}
