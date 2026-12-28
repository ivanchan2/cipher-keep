// 建立、解鎖、上鎖與基本安全性
runSuite(async () => {
    const app = await openApp();
    await login(app);
    check('建立保險庫', app.isVaultUnlocked());

    const evil = '<img src=x onerror="parent.hacked=1">';
    await addItem(app, evil, 'P@ss-明文');
    await addGroup(app, evil);
    app.openManageGroupsModal();
    await wait(300);
    check('使用者資料不會被當成 HTML', !window.hacked && !app.document.querySelector('img') && el(app, 'vault-list').innerText.includes('<img'));

    const stored = JSON.parse(rawVault());
    check('儲存格式為 v2、600,000 次迭代', stored.v === 2 && stored.iter === 600000, stored);
    check('儲存內容不含明文', !rawVault().includes('P@ss') && !rawVault().includes('onerror'));
    const before = stored.iv;
    await addItem(app, 'second');
    check('每次儲存都換新的 IV', JSON.parse(rawVault()).iv !== before);

    app.editCredential(idOf(app, 'second'));
    app.lockVault();
    check('上鎖後清除記憶體', itemsOf(app).length === 0 && app.eval('masterPassword === null && vaultKey === null && editingSnapshot === null'));
    check('上鎖後清除畫面', !el(app, 'vault-list').innerHTML && !el(app, 'item-password').value && !el(app, 'manage-groups-list').innerHTML && !el(app, 'generated-password-display').innerText);

    await login(app, 'wrong-password');
    check('主密碼錯誤無法解鎖', !app.isVaultUnlocked());
    await login(app);
    check('重新解鎖後資料完整', itemsOf(app).length === 2 && itemsOf(app)[0].password === 'P@ss-明文');

    const password = app.generatePassword(20, true, true, true, true);
    check('產生器長度與字元類型', password.length === 20 && /[A-Z]/.test(password) && /[a-z]/.test(password) && /[0-9]/.test(password) && /[^A-Za-z0-9]/.test(password), password);
});
