// 匯入備份：確認解得開且內容完整才可覆蓋
runSuite(async () => {
    const app = await openApp();
    await login(app);
    await addItem(app, 'mine');

    const good = await makeBackup(app, JSON.stringify({ items: [{ id: '1', group: 'Z', title: 'bk', password: 'p' }], groups: ['預設群組', 'Z'] }), 'other99');
    let before = rawVault();
    const asked = () => until(() => shown(app, 'backup-password-modal'));
    const submit = async (password) => {
        el(app, 'backup-password-input').value = password;
        el(app, 'backup-password-form').requestSubmit();
        await wait(50);
        await until(() => !el(app, 'backup-password-ok-btn').disabled);
    };

    let pending = importText(app, JSON.stringify(good));
    check('主密碼不同時詢問', await asked());
    await submit('wrong99');
    check('密碼錯誤可重試', shown(app, 'backup-password-modal') && shown(app, 'backup-password-error') && rawVault() === before);
    el(app, 'backup-password-cancel-btn').click();
    await pending;
    check('取消輸入不變更資料', rawVault() === before && !el(app, 'backup-password-input').value && !shown(app, 'confirm-modal'));

    pending = importText(app, JSON.stringify(good));
    await asked();
    await submit('other99');
    check('驗證後仍需確認', await answerConfirm(app, false));
    await pending;
    check('確認時取消不變更資料', rawVault() === before);

    localStorage.setItem(BIOMETRIC_KEY, '{"keep":1}');
    pending = importText(app, JSON.stringify(good));
    await asked();
    await submit('other99');
    await answerConfirm(app, true);
    await pending;
    check('匯入成功', summary(app) === 'bk:p:Z', summary(app));
    check('保留生物辨識設定', localStorage.getItem(BIOMETRIC_KEY) === '{"keep":1}');
    localStorage.removeItem(BIOMETRIC_KEY);

    app.lockVault();
    await login(app, 'other99');
    check('備份的主密碼不能解鎖', !app.isVaultUnlocked());
    await login(app);
    check('仍使用目前的主密碼', app.isVaultUnlocked() && summary(app) === 'bk:p:Z');

    before = rawVault();
    pending = importText(app, JSON.stringify({ ...good, ciphertext: 'AAAA' + good.ciphertext.slice(4) }));
    await asked();
    await submit('other99');
    check('損毀的密文不匯入', shown(app, 'backup-password-error') && rawVault() === before);
    app.lockVault();
    await pending;
    check('上鎖時關閉密碼視窗', !shown(app, 'backup-password-modal'));
    await importText(app, JSON.stringify(good));
    check('上鎖後不可匯入', !shown(app, 'backup-password-modal') && rawVault() === before);

    await login(app);
    for (const content of ['{"groups":[]}', 'null', '{"items":[null]}', 'not json']) {
        await importText(app, JSON.stringify(await makeBackup(app, content, PASSWORD)));
        check(`拒絕無效內容 ${content}`, rawVault() === before && !shown(app, 'confirm-modal'));
    }

    const legacy = await makeBackup(app, JSON.stringify({ items: [{ id: '2', group: '預設群組', title: 'lg', password: 'q' }], groups: ['預設群組'] }), PASSWORD, { iterations: 80000, legacy: true });
    pending = importText(app, JSON.stringify(legacy));
    await answerConfirm(app, true);
    await pending;
    check('可匯入舊格式並升級', summary(app) === 'lg:q:預設群組' && JSON.parse(rawVault()).iter === 600000, summary(app));
});
