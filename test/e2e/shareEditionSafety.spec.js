import { test, expect } from '@playwright/test';
import { open, importNames, acceptDialogs, genTournament, enterScore } from './helpers.js';
import { createState, serializeState } from '../../src/core/state.js';
import { makePlayers } from '../../src/core/players.js';
import { generateTournament, setTournamentResult, resolveBracket } from '../../src/core/bracket.js';
import { startNextEdition } from '../../src/core/edition.js';

// 共有と過去の大会の安全確認（#101, #102, #103）
test.use({ baseURL: 'http://localhost:4174/' });
test.describe.configure({ mode: 'serial' });

const ADMIN_PW = 'admin-pass-1';

async function withIp(context, ip) {
  await context.setExtraHTTPHeaders({ 'x-test-ip': ip });
}

async function startShare(page) {
  await page.click('[data-action=share]');
  await page.fill('#sh-apw', ADMIN_PW);
  await page.fill('#sh-apwc', ADMIN_PW);
  await page.click('[data-sh=start]');
  await expect(page.locator('.sh-code')).toHaveText(/^[a-hj-km-np-z2-9]{8}$/);
  return (await page.locator('.sh-code').textContent()).trim();
}

function buildFinishedState(title, names) {
  let st = createState();
  st.meta.title = title;
  st.players = makePlayers(names);
  let t = generateTournament(st.players.map((p) => p.id), st.settings);
  for (let i = 0; i < 10; i++) {
    const m = resolveBracket(t, st.tables).playable.find((x) => x.status === 'ready');
    if (!m) break;
    t = setTournamentResult(t, m.id, { winnerId: m.p1, score1: 3, score2: 1 }).tournament;
  }
  return { ...st, tournament: t };
}

test('#101: 共有中の編集直後に過去の大会を見ても、過去の大会は公開されず、今の大会へ戻ると変更が送られる', async ({ browser, request }) => {
  const ctx = await browser.newContext();
  await withIp(ctx, '10.101.1.1');
  const page = await ctx.newPage();
  acceptDialogs(page);

  await open(page);
  await importNames(page, ['山田 太郎', '佐藤 花子', '鈴木 一郎', '高橋 次郎']);
  await genTournament(page);
  const code = await startShare(page);
  await page.click('#sh-close');

  const viewer = await (await request.post(`/api/rooms/${code}/join`, { headers: { 'x-test-ip': '10.101.1.2' } })).json();
  const fetchRemote = async () => (await (await request.get(`/api/rooms/${code}/sync?rev=-1&crev=-1`, {
    headers: { 'x-test-ip': '10.101.1.2', Authorization: `Bearer ${viewer.token}` },
  })).json());

  // 第2回大会を始めて送信完了まで待つ
  await page.click('.tabs [data-tab=setup]');
  await page.locator('#editions-card summary').click();
  await page.click('[data-edition=next]');
  await expect.poll(async () => (await fetchRemote()).state.history.length, { timeout: 10000 }).toBe(1);
  await expect.poll(async () => (await fetchRemote()).state.tournament, { timeout: 10000 }).toBeNull();

  // 参加者の名前を変更した直後（1.5秒以内）に、第1回大会の「見る」を押す
  const firstInput = page.locator('#panel-setup input.name').first();
  await firstInput.fill('山田 改名');
  await firstInput.dispatchEvent('change');
  await page.locator('[data-edition-view="1"]').click();
  await expect(page.locator('#edition-banner')).toContainText('第1回大会の記録を見ています');

  // 予約送信の待ち時間（1.5秒）より長く待っても、サーバーに過去の大会（viewEdition / 第1回の表）が送られない
  await page.waitForTimeout(2500);
  const during = await fetchRemote();
  expect(during.state.viewEdition).toBeUndefined();
  expect(during.state.tournament).toBeNull();

  // 今の大会に戻ると、見る前に行った変更が自動で送信される
  await page.click('[data-edition=back]');
  await expect.poll(async () => (await fetchRemote()).state.players[0].name, { timeout: 10000 }).toBe('山田 改名');
  const after = await fetchRemote();
  expect(after.state.viewEdition).toBeUndefined();
  expect(after.state.tournament).toBeNull();
  expect(after.state.history.length).toBe(1);

  await ctx.close();
});

test('#101: 通信断の間に編集し、過去の大会を見ている間に通信が戻っても、過去の大会は送られず、戻ったあとに送られる', async ({ browser, request }) => {
  const ctx = await browser.newContext();
  await withIp(ctx, '10.101.2.1');
  const page = await ctx.newPage();
  acceptDialogs(page);

  await open(page);
  await importNames(page, ['山田 太郎', '佐藤 花子', '鈴木 一郎', '高橋 次郎']);
  await genTournament(page);
  const code = await startShare(page);
  await page.click('#sh-close');

  const viewer = await (await request.post(`/api/rooms/${code}/join`, { headers: { 'x-test-ip': '10.101.2.2' } })).json();
  const fetchRemote = async () => (await (await request.get(`/api/rooms/${code}/sync?rev=-1&crev=-1`, {
    headers: { 'x-test-ip': '10.101.2.2', Authorization: `Bearer ${viewer.token}` },
  })).json());

  await page.click('.tabs [data-tab=setup]');
  await page.locator('#editions-card summary').click();
  await page.click('[data-edition=next]');
  await expect.poll(async () => (await fetchRemote()).state.history.length, { timeout: 10000 }).toBe(1);

  // 通信断を再現して名前を変更 → 送信が失敗して dirty が残る
  await page.route('**/api/rooms/*/state', (route) => route.abort());
  const firstInput = page.locator('#panel-setup input.name').first();
  await firstInput.fill('通信断 変更');
  await firstInput.dispatchEvent('change');
  await expect(page.locator('#share-chip')).toContainText('通信エラー', { timeout: 10000 });

  // 第1回を見ている間に通信が復帰する（online イベント発火）
  await page.locator('[data-edition-view="1"]').click();
  await expect(page.locator('#edition-banner')).toContainText('第1回大会の記録を見ています');
  await page.unroute('**/api/rooms/*/state');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(2500);

  // 見ている間は過去の大会が送られない
  const during = await fetchRemote();
  expect(during.state.viewEdition).toBeUndefined();
  expect(during.state.tournament).toBeNull();

  // 今の大会に戻ると、通信断の間に行った変更が送られる
  await page.click('[data-edition=back]');
  await expect.poll(async () => (await fetchRemote()).state.players[0].name, { timeout: 10000 }).toBe('通信断 変更');
  const after = await fetchRemote();
  expect(after.state.viewEdition).toBeUndefined();
  expect(after.state.tournament).toBeNull();

  await ctx.close();
});

test('#102: 運営ログインで「公開済みの内容を読み込む」を選ぶと、別の大会の過去の回で公開データを上書きしない', async ({ browser, request }) => {
  const ip = `10.102.1.${Math.floor(Math.random() * 200) + 10}`;
  const headers = { 'x-test-ip': ip };

  // 端末 A の「春の大会」（過去の大会1回分: 山田・佐藤・鈴木・高橋）をサーバーに公開しておく
  const spring = startNextEdition(buildFinishedState('春の大会', ['山田 太郎', '佐藤 花子', '鈴木 一郎', '高橋 次郎'])).state;
  const created = await request.post('/api/rooms', { headers, data: { adminPassword: ADMIN_PW, title: '春の大会' } });
  expect(created.status()).toBe(201);
  const { code, token } = await created.json();
  const auth = { ...headers, Authorization: `Bearer ${token}` };
  expect((await request.put(`/api/rooms/${code}/state`, { headers: auth, data: { state: JSON.parse(serializeState(spring)) } })).status()).toBe(200);
  const readRemote = async () => (await (await request.get(`/api/rooms/${code}/sync?rev=-1&crev=-1`, { headers: auth })).json());

  // 端末 B は別の「冬の大会」（過去の大会1回分: 田中・伊藤・渡辺・小林）を持つ
  const winter = startNextEdition(buildFinishedState('冬の大会', ['田中 一郎', '伊藤 二郎', '渡辺 三郎', '小林 四郎'])).state;
  const ctx = await browser.newContext();
  await withIp(ctx, ip);
  const page = await ctx.newPage();
  acceptDialogs(page);
  await page.addInitScript((raw) => {
    if (!localStorage.getItem('bukatsu-taikai:state')) localStorage.setItem('bukatsu-taikai:state', raw);
  }, serializeState(winter));
  await page.goto('/');

  // 端末 B で運営ログインし、「公開済みの内容を、この端末に読み込む」を選ぶ
  await page.click('[data-action=share]');
  await page.locator('.sh-details summary').first().click();
  await page.fill('#sh-code2', code);
  await page.fill('#sh-apw2', ADMIN_PW);
  await page.click('[data-sh=admin]');
  await expect(page.locator('#choice-dialog')).toBeVisible();
  await page.click('#ch-ok'); // 既定選択は load
  await expect(page.locator('.sh-code')).toHaveText(code);
  await page.click('#sh-close');

  // 自動送信（1.5秒後）が走っても、端末 B もサーバーも春の大会の第1回を保つ
  await page.waitForTimeout(2500);
  const remote = await readRemote();
  expect(remote.state.history.length).toBe(1);
  expect(remote.state.history[0].players.map((p) => p.name)).toEqual(['山田 太郎', '佐藤 花子', '鈴木 一郎', '高橋 次郎']);
  const local = await page.evaluate(() => JSON.parse(localStorage.getItem('bukatsu-taikai:state')));
  expect(local.history.length).toBe(1);
  expect(local.history[0].players.map((p) => p.name)).toEqual(['山田 太郎', '佐藤 花子', '鈴木 一郎', '高橋 次郎']);

  await ctx.close();
});

test('#102: 同じ大会の端末で「公開済みの内容を読み込む」を選ぶと、共有から省かれた古い回が残る', async ({ browser, request }) => {
  const ip = `10.102.2.${Math.floor(Math.random() * 200) + 10}`;
  const headers = { 'x-test-ip': ip };

  // 同じ大会で第1回・第2回が過去にある状態を作る
  let full = buildFinishedState('定例大会', ['山田 太郎', '佐藤 花子', '鈴木 一郎', '高橋 次郎']);
  full = startNextEdition(full).state;
  let t2 = generateTournament(full.players.map((p) => p.id), full.settings);
  const m2 = resolveBracket(t2, full.tables).playable.find((x) => x.status === 'ready');
  t2 = setTournamentResult(t2, m2.id, { winnerId: m2.p1, score1: 2, score2: 0 }).tournament;
  full = startNextEdition({ ...full, tournament: t2 }).state;
  expect(full.history.map((e) => e.edition)).toEqual([1, 2]);

  // サーバー側には fitForShare で第1回が省かれた状態（history: [第2回のみ]）を置く
  const trimmed = { ...full, history: full.history.slice(1) };
  const created = await request.post('/api/rooms', { headers, data: { adminPassword: ADMIN_PW, title: '定例大会' } });
  expect(created.status()).toBe(201);
  const { code, token } = await created.json();
  const auth = { ...headers, Authorization: `Bearer ${token}` };
  expect((await request.put(`/api/rooms/${code}/state`, { headers: auth, data: { state: JSON.parse(serializeState(trimmed)) } })).status()).toBe(200);

  // 端末側には第1回・第2回の両方がある
  const ctx = await browser.newContext();
  await withIp(ctx, ip);
  const page = await ctx.newPage();
  acceptDialogs(page);
  await page.addInitScript((raw) => {
    if (!localStorage.getItem('bukatsu-taikai:state')) localStorage.setItem('bukatsu-taikai:state', raw);
  }, serializeState(full));
  await page.goto('/');

  await page.click('[data-action=share]');
  await page.locator('.sh-details summary').first().click();
  await page.fill('#sh-code2', code);
  await page.fill('#sh-apw2', ADMIN_PW);
  await page.click('[data-sh=admin]');
  await expect(page.locator('#choice-dialog')).toBeVisible();
  await page.click('#ch-ok');
  await expect(page.locator('.sh-code')).toHaveText(code);
  await page.click('#sh-close');

  const local = await page.evaluate(() => JSON.parse(localStorage.getItem('bukatsu-taikai:state')));
  expect(local.history.map((e) => e.edition)).toEqual([1, 2]);

  await ctx.close();
});

test('#103: 自分の過去の大会を見たまま閲覧リンクで入っても、閲覧専用のままで自分の大会データが上書きされない', async ({ browser }) => {
  const adminCtx = await browser.newContext();
  const viewerCtx = await browser.newContext();
  await withIp(adminCtx, '10.103.1.1');
  await withIp(viewerCtx, '10.103.1.2');
  const a = await adminCtx.newPage();
  const v = await viewerCtx.newPage();
  acceptDialogs(a);
  acceptDialogs(v);

  // 別の運営が大会（過去の大会 0回）を共有する
  await open(a);
  await importNames(a, ['公開 一郎', '公開 二郎', '公開 三郎', '公開 四郎']);
  await genTournament(a);
  const code = await startShare(a);
  await a.click('#sh-close');

  // 自分の端末には過去の大会1回分がある大会を用意する
  const mine = startNextEdition(buildFinishedState('自分の大会', ['自分 A', '自分 B', '自分 C', '自分 D'])).state;
  await v.addInitScript((raw) => {
    if (!localStorage.getItem('bukatsu-taikai:state')) localStorage.setItem('bukatsu-taikai:state', raw);
  }, serializeState(mine));
  await v.goto('/');

  // 第1回大会の「見る」を押して過去の大会を表示する
  await v.locator('[data-edition-view="1"]').click();
  await expect(v.locator('#edition-banner')).toContainText('第1回大会の記録を見ています');

  // 同じタブで別の大会の閲覧リンクを開き、確認して入る
  await v.evaluate((c) => { location.hash = `#v=${c}`; }, code);
  await expect(v.locator('#share-dialog')).toBeVisible();
  await v.click('[data-sh=join]');
  await expect(v.locator('#share-chip')).toContainText('閲覧中');
  await v.click('#sh-close');

  // 閲覧専用のまま: 設定タブは非表示、body に viewer があり archive-view は外れている
  await expect(v.locator('[data-tab=setup]')).toBeHidden();
  expect(await v.evaluate(() => document.body.classList.contains('viewer'))).toBe(true);
  expect(await v.evaluate(() => document.body.classList.contains('archive-view'))).toBe(false);

  // 運営側で結果を入力し、閲覧者へ更新が届いたあとも閲覧専用のまま
  await a.click('.tabs [data-tab=tournament]');
  await a.locator('g.match').first().click();
  await enterScore(a, 3, 1);
  await expect(async () => {
    await v.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(v.locator('.results tbody tr.st-done')).toHaveCount(1, { timeout: 1000 });
  }).toPass({ timeout: 15000, intervals: [300, 500, 1000] });

  // 試合を押しても結果入力ダイアログは開かず、自動保存も自分の大会（過去の大会1回）のまま
  await v.locator('g.match').first().click();
  await expect(v.locator('#result-dialog')).not.toBeVisible();
  await expect(v.locator('[data-tab=setup]')).toBeHidden();
  const savedWhileViewing = await v.evaluate(() => JSON.parse(localStorage.getItem('bukatsu-taikai:state')));
  expect(savedWhileViewing.meta.title).toBe('自分の大会');
  expect(savedWhileViewing.history.length).toBe(1);

  // 閲覧をやめると自分の大会に戻る
  await v.click('#share-chip');
  await v.click('[data-sh=disconnect]');
  await v.click('#sh-close');
  await expect(v.locator('[data-tab=setup]')).toBeVisible();
  await v.click('[data-tab=setup]');
  await expect(v.locator('#meta-title')).toHaveValue('自分の大会');
  await expect(v.locator('[data-edition-view="1"]')).toBeVisible();

  await adminCtx.close();
  await viewerCtx.close();
});
