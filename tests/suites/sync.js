// 多分頁同步：不可互相覆蓋資料
runSuite(async () => {
    let a = await openApp(), b = await openApp();

    await login(a);
    await wait(300);
    check('其他分頁的鎖定畫面切換為解鎖', !shown(b, 'confirm-password-group') && !el(b, 'lock-subtitle').innerText.includes('初次'));
    await login(b);
    check('兩個分頁都解鎖', a.isVaultUnlocked() && b.isVaultUnlocked());

    await addItem(a, 'a1');
    await wait(300);
    check('自動同步', summary(a) === summary(b) && el(b, 'vault-list').innerText.includes('a1'), summary(b));

    await Promise.all([addItem(a, 'a2'), addItem(b, 'b2'), addItem(a, 'a3'), addGroup(a, 'G1')]);
    await wait(400);
    check('同時寫入不遺失', summary(a) === summary(b) && itemsOf(a).length === 4 && groupsOf(b).join() === '預設群組,G1', [summary(a), summary(b)]);

    // 同一項目衝突
    b.editCredential(idOf(b, 'a1'));
    fill(b, 'a1', 'fromB');
    a.editCredential(idOf(a, 'a1'));
    fill(a, 'a1', 'fromA');
    await save(a);
    let pending = save(b);
    check('衝突時先詢問', await answerConfirm(b, false));
    await pending;
    check('取消時不覆蓋並保留表單', summary(b).includes('a1:fromA') && el(b, 'item-password').value === 'fromB' && shown(b, 'credential-modal'), summary(b));
    pending = save(b);
    await answerConfirm(b, true);
    await pending;
    await wait(300);
    check('確認後才覆蓋', summary(a).includes('a1:fromB') && summary(a) === summary(b), summary(a));

    // 群組與刪除
    await addGroup(a, 'G2');
    await wait(200);
    a.editCredential(idOf(a, 'a2'));
    el(a, 'item-group').value = 'G2';
    await save(a);
    await wait(300);
    b.editCredential(idOf(b, 'a2'));
    fill(b, 'a2', 'new');
    a.startRenameGroupInline('G2');
    el(a, 'inline-edit-group-input').value = 'G9';
    await a.saveRenameGroupInline('G2');
    await save(b);
    await wait(300);
    check('編輯途中群組被改名', summary(a).includes('a2:new:G9') && summary(a) === summary(b), summary(a));
    await a.deleteGroup('G9');
    await wait(300);
    check('刪除群組會同步', summary(b).includes('a2:new:預設群組') && !groupsOf(b).includes('G9'), summary(b));

    b.editCredential(idOf(b, 'a3'));
    pending = a.deleteCredential(idOf(a, 'a3'));
    await answerConfirm(a, true);
    await pending;
    await wait(200);
    check('刪除項目會同步', !summary(b).includes('a3'), summary(b));
    await save(b);
    await wait(300);
    check('編輯途中被刪除會重新建立', summary(a).includes('a3'), summary(a));

    // 儲存失敗
    const before = summary(a);
    const originalSetItem = a.Storage.prototype.setItem;
    a.Storage.prototype.setItem = () => { throw new Error('模擬空間不足'); };
    await addItem(a, 'unsaved');
    a.Storage.prototype.setItem = originalSetItem;
    check('儲存失敗時還原', summary(a) === before && shown(a, 'credential-modal'), summary(a));

    // 匯入後其他分頁同步
    const backup = rawVault();
    await addItem(a, 'later');
    pending = importText(a, backup);
    await answerConfirm(a, true);
    await pending;
    await wait(300);
    check('匯入後其他分頁同步', summary(a) === before && summary(b) === before, summary(b));

    // 保險庫被更換
    const other = JSON.stringify(await makeBackup(a, JSON.stringify({ items: [{ id: '1', group: '預設群組', title: 'old', password: 'o' }], groups: ['預設群組'] }), 'other99', { iterations: 80000, legacy: true }));
    localStorage.setItem(VAULT_KEY, other);
    await wait(400);
    check('保險庫被更換時上鎖', !b.isVaultUnlocked());
    await addItem(a, 'stale');
    check('不會用舊資料覆蓋新保險庫', rawVault() === other);

    // 舊格式同時升級
    closeAllApps();
    a = await openApp(); b = await openApp();
    await Promise.all([login(a, 'other99'), login(b, 'other99')]);
    await wait(500);
    check('兩個分頁同時升級舊格式', a.isVaultUnlocked() && b.isVaultUnlocked() && JSON.parse(rawVault()).iter === 600000);
    check('升級後資料完整', summary(a) === summary(b) && summary(a) === 'old:o:預設群組', summary(a));

    // 清除
    await a.clearVaultAndWipe();
    await wait(300);
    check('清除後其他分頁上鎖', !b.isVaultUnlocked() && shown(b, 'confirm-password-group'));
    await addItem(a, 'ghost');
    check('清除後不會寫回', rawVault() === null);

    closeAllApps();
    a = await openApp(); b = await openApp();
    await Promise.all([login(a), login(b, 'different')]);
    await wait(500);
    check('同時建立只有一個成功', a.isVaultUnlocked() !== b.isVaultUnlocked());
});
