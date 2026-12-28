// 備份提醒
runSuite(async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const state = () => JSON.parse(localStorage.getItem(BACKUP_KEY));
    const setState = (changes) => localStorage.setItem(BACKUP_KEY, JSON.stringify({ ...state(), ...changes }));
    const reminded = (app) => shown(app, 'backup-reminder');
    const statusText = (app) => el(app, 'backup-status-text').innerText;

    const a = await openApp(), b = await openApp();
    let downloads = 0;
    a.HTMLAnchorElement.prototype.click = () => { downloads++; };

    await login(a);
    await login(b);
    await wait(300);
    check('空保險庫不提醒', !reminded(a));

    await addItem(a, 'a1');
    await wait(200);
    check('新變更會記錄但尚未到期', !reminded(a) && state().pendingSince > 0 && statusText(a).includes('尚未備份'), state());
    const firstPending = state().pendingSince;
    await addItem(a, 'a2');
    check('保留最早的變更時間', state().pendingSince === firstPending);

    setState({ pendingSince: Date.now() - 8 * DAY });
    a.updateBackupUI();
    await wait(200);
    check('逾期時提醒，其他分頁同步', reminded(a) && reminded(b));

    b.snoozeBackupReminder();
    await wait(200);
    check('可以延後提醒', !reminded(a) && !reminded(b));
    setState({ snoozedUntil: Date.now() - 1 });
    a.updateBackupUI();
    check('延後到期會再提醒', reminded(a));

    a.exportEncryptedVault();
    await wait(200);
    check('匯出後清除提醒', downloads === 1 && !reminded(a) && !reminded(b) && state().pendingSince === null && !statusText(b).includes('有變更'), state());
    await addItem(a, 'a3');
    check('匯出後的新變更重新計時', state().pendingSince > firstPending);

    a.lockVault();
    localStorage.removeItem(BACKUP_KEY);
    a.updateBackupUI();
    check('上鎖時不寫入狀態', !reminded(a) && state() === null);
    await login(a);
    await wait(200);
    check('沒有備份紀錄的既有保險庫立即提醒', reminded(a), state());

    await a.clearVaultAndWipe();
    await wait(300);
    check('清除保險庫時移除紀錄', state() === null, state());
});
