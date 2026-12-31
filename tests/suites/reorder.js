// 長按拖曳排序
runSuite(async () => {
    const PRESS_MS = 450;
    const order = (app) => itemsOf(app).map(i => i.title).join();
    const cardOf = (app, title) => [...el(app, 'vault-list').children].find(card => card.querySelector('h4')?.textContent === title);
    const dragging = (app) => !!app.document.querySelector('.reorder-dragging');

    const middle = (element) => {
        const rect = element.getBoundingClientRect();
        return { x: rect.left + 40, y: rect.top + rect.height / 2 };
    };
    const pointer = (app, target, type, { x, y }) => target.dispatchEvent(new app.PointerEvent(type, {
        bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, pointerType: 'touch',
        button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y
    }));

    async function lift(app, title) {
        const target = cardOf(app, title).querySelector('h4');
        const start = middle(cardOf(app, title));
        pointer(app, target, 'pointerdown', start);
        await wait(PRESS_MS);
        return { target, start };
    }
    // 拖到另一張卡片的位置後放開，並模擬瀏覽器接著送出的 click
    async function drag(app, title, overTitle) {
        const { target } = await lift(app, title);
        const end = middle(cardOf(app, overTitle));
        pointer(app, target, 'pointermove', end);
        pointer(app, target, 'pointerup', end);
        target.click();
        await wait(300);
    }

    let a = await openApp();
    await login(a);
    await addGroup(a, 'A');
    await addGroup(a, 'B');
    for (const title of ['A1', 'B1', 'A2', 'B2', 'A3']) {
        a.openAddModal();
        fill(a, title, 'x');
        el(a, 'item-group').value = title[0];
        await save(a);
    }
    check('新增的項目在最下面', order(a) === 'A1,B1,A2,B2,A3', order(a));
    const b = await openApp();
    await login(b);

    // 基本拖曳
    localStorage.removeItem(BACKUP_KEY);
    await drag(a, 'A1', 'A2');
    check('往下拖曳', order(a) === 'B1,A2,A1,B2,A3', order(a));
    check('放開後不會開啟編輯', !shown(a, 'credential-modal'));
    check('順序變更會同步到其他分頁', order(b) === order(a), order(b));
    check('順序變更列入未備份的變更', Number.isFinite(JSON.parse(localStorage.getItem(BACKUP_KEY)).pendingSince));
    await drag(a, 'A1', 'B1');
    check('往上拖曳', order(a) === 'A1,B1,A2,B2,A3', order(a));

    // 群組內拖曳只移動該項目
    a.setGroupFilter('A');
    await drag(a, 'A3', 'A1');
    check('群組內往上拖，其他項目先後不變', order(a) === 'A3,A1,B1,A2,B2', order(a));
    await drag(a, 'A3', 'A1');
    check('群組內往下拖，緊貼新鄰居', order(a) === 'A1,A3,B1,A2,B2', order(a));
    a.setGroupFilter('all');

    // 不應觸發排序的操作
    let stored = rawVault();
    let press = await lift(a, 'B1');
    check('長按後卡片浮起', dragging(a));
    pointer(a, press.target, 'pointerup', press.start);
    press.target.click();
    await wait(400);
    check('位置沒變就不儲存', rawVault() === stored && !dragging(a) && !shown(a, 'credential-modal'));
    press.target.click();
    check('點一下仍可編輯', shown(a, 'credential-modal'));
    a.closeCredentialModal();

    // 稍慢的點擊：卡片已浮起，但很快放開且沒有移動
    const slowTap = async (title) => {
        const element = cardOf(a, title).querySelector('h4');
        const point = middle(element);
        pointer(a, element, 'pointerdown', point);
        await wait(150);
        const lifted = dragging(a);
        pointer(a, element, 'pointerup', point);
        element.click();
        const opened = shown(a, 'credential-modal');
        a.closeCredentialModal();
        return { lifted, opened };
    };
    let tap = await slowTap('B1');
    check('稍慢的點擊仍可編輯', tap.lifted && tap.opened && !dragging(a) && rawVault() === stored, tap);

    let target = cardOf(a, 'A1').querySelector('h4');
    let start = middle(target);
    pointer(a, target, 'pointerdown', start);
    pointer(a, target, 'pointermove', { x: start.x, y: start.y + 40 });
    await wait(PRESS_MS);
    check('快速滑動不會拖曳', !dragging(a));
    pointer(a, target, 'pointerup', start);

    target = cardOf(a, 'A1').querySelector('[data-action="delete"]');
    pointer(a, target, 'pointerdown', middle(target));
    await wait(PRESS_MS);
    check('長按按鈕不會拖曳', !dragging(a));
    pointer(a, target, 'pointerup', middle(target));

    el(a, 'search-input').value = 'A';
    a.renderVault();
    tap = await slowTap('A1');
    check('搜尋中點擊仍可編輯', tap.opened && !el(a, 'toast-text').innerText.includes('清除搜尋'), tap);
    press = await lift(a, 'A1');
    check('搜尋中不能排序並提示', !dragging(a) && el(a, 'toast-text').innerText.includes('清除搜尋'));
    pointer(a, press.target, 'pointerup', press.start);
    press.target.click();
    check('搜尋中長按不會開啟編輯', !shown(a, 'credential-modal'));
    el(a, 'search-input').value = '';
    a.renderVault();

    // 取消拖曳
    press = await lift(a, 'A1');
    const move = new a.Event('touchmove', { bubbles: true, cancelable: true });
    press.target.dispatchEvent(move);
    check('拖曳中阻止頁面捲動', move.defaultPrevented);
    pointer(a, press.target, 'pointermove', middle(cardOf(a, 'B2')));
    pointer(a, press.target, 'pointercancel', press.start);
    await wait(300);
    check('系統中斷時取消', !dragging(a) && rawVault() === stored && !cardOf(a, 'B1').style.transform);

    press = await lift(a, 'A1');
    pointer(a, press.target, 'pointermove', middle(cardOf(a, 'B2')));
    await addItem(b, 'new');
    await until(() => order(a).includes('new'));
    stored = rawVault();
    check('其他分頁變更時取消', !dragging(a));
    pointer(a, a.document, 'pointerup', press.start);
    await wait(200);
    check('取消後放開不會儲存', rawVault() === stored && order(a) === 'A1,A3,B1,A2,B2,new', order(a));

    // 放開後、儲存前，新鄰居剛被其他分頁刪除
    let release;
    const held = navigator.locks.request('cipherkeep-vault', () => new Promise(resolve => { release = resolve; }));
    await until(() => release);
    const deleting = b.deleteCredential(idOf(b, 'B2'));
    await answerConfirm(b, true);
    await wait(100);
    await drag(a, 'A1', 'B2');
    release();
    await Promise.all([held, deleting]);
    await wait(400);
    check('新鄰居已被刪除時放棄並提示', order(a) === 'A1,A3,B1,A2,new' && el(a, 'toast-text').innerText.includes('順序未調整'), [order(a), el(a, 'toast-text').innerText]);

    // 儲存失敗
    const before = order(a);
    const originalSetItem = a.Storage.prototype.setItem;
    a.Storage.prototype.setItem = () => { throw new Error('模擬空間不足'); };
    await drag(a, 'A1', 'A2');
    a.Storage.prototype.setItem = originalSetItem;
    check('儲存失敗時還原順序', order(a) === before && cardOf(a, 'A1') === el(a, 'vault-list').firstElementChild, order(a));

    // 長列表自動捲動
    for (let i = 0; i < 8; i++) await addItem(a, `L${i}`);
    const list = el(a, 'vault-list');
    list.scrollTop = 0;
    press = await lift(a, 'A1');
    const bottom = { x: press.start.x, y: list.getBoundingClientRect().bottom - 5 };
    pointer(a, press.target, 'pointermove', bottom);
    const reachedEnd = await until(() => list.scrollTop + list.clientHeight >= list.scrollHeight - 1);
    await wait(100);
    pointer(a, press.target, 'pointerup', bottom);
    await wait(300);
    check('拖到邊緣自動捲動', reachedEnd && order(a).endsWith('L7,A1'), order(a));
    check('儲存後保留捲動位置', list.scrollTop > 0);

    // 拖曳中上鎖
    stored = rawVault();
    list.scrollTop = 0;
    press = await lift(a, 'A3');
    a.lockVault();
    pointer(a, a.document, 'pointerup', { x: press.start.x, y: press.start.y + 200 });
    await wait(200);
    check('拖曳中上鎖會取消', rawVault() === stored && !list.innerHTML && a.eval('reorder === null'));

    const expected = order(b);
    await login(a);
    check('重新解鎖後順序不變', order(a) === expected && expected.endsWith('L7,A1'), order(a));
});
