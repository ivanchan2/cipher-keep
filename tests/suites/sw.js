// Service Worker：更新、清理與離線（伺服器會先提供快取名稱為 v0-test 的「舊版」sw.js）
runSuite(async () => {
    const PREFIX = 'cipherkeep-offline-cache-';
    const OLD = PREFIX + 'v0-test';
    const cacheNames = async () => (await caches.keys()).sort();
    const hasIndex = async (name) => !!(await (await caches.open(name)).match('/index.html'));
    const indexLoads = () => fetch('/index.html').then(async r => (await r.text()).includes('CipherKeep'), () => false);
    const idle = (reg) => until(() => !reg.installing && !reg.waiting && reg.active && reg.active.state === 'activated', 30000);
    const update = async (reg) => {
        await reg.update().catch(() => { });
        await idle(reg);
        await wait(500);
    };

    const registration = await navigator.serviceWorker.register('/sw.js');
    await idle(registration);
    await until(() => navigator.serviceWorker.controller);
    await (await caches.open('other-project-cache')).put('/index.html', new Response('OTHER'));
    check('首次安裝完成', await hasIndex(OLD), await cacheNames());

    await control('new-version-broken');
    await update(registration);
    check('核心檔案下載失敗時保留舊快取', await hasIndex(OLD), await cacheNames());
    await control('offline');
    check('更新失敗後仍可離線使用', await indexLoads());

    await control('new-version');
    await update(registration);
    const names = await cacheNames();
    const current = names.filter(name => name.startsWith(PREFIX));
    check('更新後只留下新版快取', current.length === 1 && current[0] !== OLD, names);
    check('不刪除其他專案的快取', names.includes('other-project-cache'), names);

    await control('offline');
    check('更新後可離線使用', await indexLoads());
    const missing = await fetch('/missing.txt').then(() => 'loaded', () => 'failed');
    check('離線且無快取時回報網路錯誤', missing === 'failed', missing);
    const frame = document.createElement('iframe');
    frame.src = '/unknown-path';
    const loaded = new Promise(resolve => { frame.onload = resolve; });
    document.body.append(frame);
    await loaded;
    check('離線開啟未知路徑會顯示 App', frame.contentDocument.title.includes('CipherKeep'), frame.contentDocument.title);
});
