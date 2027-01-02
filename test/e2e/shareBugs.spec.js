import { test, expect } from '@playwright/test';
import { NAMES, open, importNames, acceptDialogs, enterScore, genTournament } from './helpers.js';

// 共有の不具合修正（#104・#105・#106・#107）の回帰テスト
test.use({ baseURL: 'http://localhost:4174/' });
test.describe.configure({ mode: 'serial' });

const ADMIN_PW = 'admin-pass-1';

async function withIp(context, ip) {
  await context.setExtraHTTPHeaders({ 'x-test-ip': ip });
}

async function untilSynced(page, check, timeout = 15000) {
  await expect(async () => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await check();
  }).toPass({ timeout, intervals: [300, 500, 1000] });
}

async function startShare(page) {
  await page.click('[data-action=share]');
  await page.fill('#sh-apw', ADMIN_PW);
  await page.fill('#sh-apwc', ADMIN_PW);
  await page.click('[data-sh=start]');
  await expect(page.locator('.sh-code')).toHaveText(/^[a-hj-km-np-z2-9]{8}$/);
  const code = (await page.locator('.sh-code').textContent()).trim();
  const link = await page.inputValue('#sh-link');
  await page.click('#sh-close');
  return { code, link };
}

async function makeTournament(page, title = 'テスト大会') {
  await open(page);
  await page.fill('#meta-title', title);
  await importNames(page, NAMES.slice(0, 4));
  await genTournament(page);
  await page.waitForSelector('#bracket-wrap svg');
}

test('#106: 前の共有が終わったあと、新しい閲覧リンクを1回開けば入れる。運営は別リンクで切れない', async ({ browser }) => {
  const adminCtx = await browser.newContext();
  const viewerCtx = await browser.newContext();
  await withIp(adminCtx, '10.90.1.1');
  await withIp(viewerCtx, '10.90.1.2');
  const a = await adminCtx.newPage();
  const v = await viewerCtx.newPage();
  acceptDialogs(a);
  acceptDialogs(v);

  // 共有 A を作り、閲覧者が入る
  await makeTournament(a, '春の大会');
  const shareA = await startShare(a);
  await v.goto(shareA.link);
  await expect(v.locator('#share-chip')).toContainText('閲覧中');
  await expect(v.locator('#bracket-wrap svg')).toBeVisible();
  // 「閲覧をやめる」を押さずにタブを閉じる
  await v.close();

  // 運営が共有 A を終了し、共有 B を作る
  await a.click('#share-chip');
  await a.click('[data-sh=close]');
  await expect(a.locator('#share-chip')).toBeHidden();
  await a.click('#sh-close');
  await a.click('.tabs [data-tab=setup]');
  await a.fill('#meta-title', '夏の大会');
  const shareB = await startShare(a);

  // 閲覧者が新しいタブで共有 B の閲覧リンクを1回開くだけで入れる
  const v2 = await viewerCtx.newPage();
  acceptDialogs(v2);
  await v2.goto(shareB.link);
  await expect(v2.locator('#share-chip')).toContainText('閲覧中');
  await expect(v2.locator('#bracket-wrap svg')).toBeVisible();
  await expect(v2.locator('#share-dialog')).not.toBeVisible();

  // 運営が別の共有リンクを開いても、運営の共有は切れない
  await a.goto(`http://localhost:4174/#v=${shareA.code}`);
  await expect(a.locator('.toast')).toContainText('すでに別の共有に接続しています');
  await expect(a.locator('#share-chip')).toContainText(shareB.code);

  await adminCtx.close();
  await viewerCtx.close();
});

test('#105: 別タブで閲覧をやめても運営タブは切断されず、結果が送られる。運営どうしは切断される', async ({ browser }) => {
  const otherAdminCtx = await browser.newContext();
  const sameBrowserCtx = await browser.newContext();
  const checkViewerCtx = await browser.newContext();
  await withIp(otherAdminCtx, '10.90.2.1');
  await withIp(sameBrowserCtx, '10.90.2.2');
  await withIp(checkViewerCtx, '10.90.2.3');

  // 別の運営が共有 A を作る
  const other = await otherAdminCtx.newPage();
  acceptDialogs(other);
  await makeTournament(other, '他校の大会');
  const shareA = await startShare(other);

  // 同じブラウザのタブ2で自分の大会を開く
  const tab2 = await sameBrowserCtx.newPage();
  acceptDialogs(tab2);
  await makeTournament(tab2, '自分の大会');

  // タブ1で共有 A を閲覧する（同じブラウザに自分の大会データがあるため、確認ダイアログから「見る」を押す）
  const tab1 = await sameBrowserCtx.newPage();
  acceptDialogs(tab1);
  await tab1.goto(shareA.link);
  await tab1.click('[data-sh=join]');
  await tab1.click('#sh-close');
  await expect(tab1.locator('#share-chip')).toContainText('閲覧中');

  // タブ2で自分の大会を共有する（運営）
  const shareB = await startShare(tab2);
  await expect(tab2.locator('#share-chip')).toContainText(shareB.code);

  // タブ1で「閲覧をやめる」を押す
  await tab1.click('#share-chip');
  await tab1.click('[data-sh=disconnect]');
  await expect(tab1.locator('#share-chip')).toBeHidden();

  // タブ2は共有中のまま維持され、結果を入力するとサーバーに送られる
  await expect(tab2.locator('#share-chip')).toContainText(shareB.code);
  await tab2.click('.tabs [data-tab=tournament]');
  await tab2.locator('g.match').first().click();
  await enterScore(tab2, 3, 1);

  const checker = await checkViewerCtx.newPage();
  acceptDialogs(checker);
  await checker.goto(shareB.link);
  await untilSynced(checker, () => expect(checker.locator('.results tbody tr.st-done')).toHaveCount(1, { timeout: 1000 }));
  await expect(checker.locator('.results tbody tr.st-done')).toContainText('3-1');

  // 運営どうしの別タブで切断すると、両方が切断される
  const tab3 = await sameBrowserCtx.newPage();
  acceptDialogs(tab3);
  await tab3.goto('http://localhost:4174/');
  await expect(tab3.locator('#share-chip')).toContainText(shareB.code);
  await tab3.click('#share-chip');
  await tab3.click('[data-sh=disconnect]');
  await expect(tab3.locator('#share-chip')).toBeHidden();
  await expect(tab2.locator('#share-chip')).toBeHidden();

  await otherAdminCtx.close();
  await sameBrowserCtx.close();
  await checkViewerCtx.close();
});

test('#104: 認証切れの端末で入り直したとき、サーバーが新しければ選択画面が出て、無編集なら上書きしない', async ({ browser }) => {
  const devACtx = await browser.newContext();
  const devBCtx = await browser.newContext();
  const viewerCtx = await browser.newContext();
  await withIp(devACtx, '10.90.3.1');
  await withIp(devBCtx, '10.90.3.2');
  await withIp(viewerCtx, '10.90.3.3');

  const a = await devACtx.newPage();
  const b = await devBCtx.newPage();
  const v = await viewerCtx.newPage();
  acceptDialogs(a);
  acceptDialogs(b);
  acceptDialogs(v);

  // 端末 A で共有開始（結果 0件）
  await makeTournament(a, '引き継ぎ大会');
  const share = await startShare(a);

  // 端末 B で運営として参加し、公開済みを読み込んで 1試合の結果を入れる
  await open(b);
  await b.click('[data-action=share]');
  await b.locator('.sh-details summary').click();
  await b.fill('#sh-code2', share.code);
  await b.fill('#sh-apw2', ADMIN_PW);
  await b.click('[data-sh=admin]');
  await b.locator('#choice-dialog input[value=load]').check();
  await b.click('#ch-ok');
  await b.click('#sh-close');
  await b.click('.tabs [data-tab=tournament]');
  await b.locator('g.match').first().click();
  await enterScore(b, 3, 0);

  // 閲覧者で端末 B の結果がサーバーに届いたことを確認
  await v.goto(share.link);
  await untilSynced(v, () => expect(v.locator('.results tbody tr.st-done')).toHaveCount(1, { timeout: 1000 }));

  // 端末 A のトークン期限切れを再現して再読み込み
  await a.evaluate(() => {
    const cfg = JSON.parse(localStorage.getItem('bukatsu-taikai:share'));
    cfg.exp = 1;
    localStorage.setItem('bukatsu-taikai:share', JSON.stringify(cfg));
  });
  await a.reload();
  await expect(a.locator('#share-chip')).toContainText('再ログインが必要');

  // 端末 A で入り直す → サーバーのほうが新しいので選択画面が出る
  await a.click('#share-chip');
  await a.fill('#sh-pw', ADMIN_PW);
  await a.click('[data-sh=relogin]');
  await expect(a.locator('#choice-dialog')).toBeVisible();

  // 「公開済みの内容を、この端末に読み込む」を選ぶ → 端末 B の結果が失われない
  await a.locator('#choice-dialog input[value=load]').check();
  await a.click('#ch-ok');
  await expect(a.locator('.toast')).toContainText('公開済みの大会データを読み込みました');
  await a.click('#sh-close');
  await a.click('.tabs [data-tab=tournament]');
  await expect(a.locator('.results tbody tr.st-done')).toHaveCount(1);
  await expect(a.locator('.results tbody tr.st-done')).toContainText('3-0');

  // 次に、他端末の更新が無い状態で期限切れ中に端末 A で 2試合目を入力 → 入り直すと選択画面なしで送信される
  await a.evaluate(() => {
    const cfg = JSON.parse(localStorage.getItem('bukatsu-taikai:share'));
    cfg.exp = 1;
    localStorage.setItem('bukatsu-taikai:share', JSON.stringify(cfg));
  });
  await a.reload();
  await expect(a.locator('#share-chip')).toContainText('再ログインが必要');
  await a.click('.tabs [data-tab=tournament]');
  await a.locator('g.match').nth(1).click();
  await enterScore(a, 2, 1);
  await a.click('#share-chip');
  await a.fill('#sh-pw', ADMIN_PW);
  await a.click('[data-sh=relogin]');
  await expect(a.locator('#choice-dialog')).not.toBeVisible();
  await untilSynced(v, () => expect(v.locator('.results tbody tr.st-done')).toHaveCount(2, { timeout: 1000 }));

  await devACtx.close();
  await devBCtx.close();
  await viewerCtx.close();
});

test('#107: 前の大会の結果報告は第2回で承認できず、同じ人が第2回の同じ試合を新しく報告できる', async ({ browser }) => {
  const adminCtx = await browser.newContext();
  const viewerCtx = await browser.newContext();
  await withIp(adminCtx, '10.90.4.1');
  await withIp(viewerCtx, '10.90.4.2');
  const a = await adminCtx.newPage();
  const v = await viewerCtx.newPage();
  acceptDialogs(a);
  acceptDialogs(v);

  // 第1回を作成・共有し、閲覧者が R1-M1 を報告
  await makeTournament(a, '定例大会');
  const share = await startShare(a);
  await v.goto(share.link);
  await expect(v.locator('#share-chip')).toContainText('閲覧中');

  await v.click('#tab-comments');
  await v.fill('#rf-s1', '3');
  await v.fill('#rf-s2', '1');
  await v.fill('#rf-name', '報告者');
  await v.click('#report-form button[type=submit]');
  await expect(v.locator('.toast')).toContainText('運営に報告しました');

  // 運営は承認せず、自分で結果を入れて第2回大会を始める
  await a.click('.tabs [data-tab=tournament]');
  await a.locator('g.match').first().click();
  await enterScore(a, 3, 2);
  await a.click('.tabs [data-tab=setup]');
  await a.click('#editions-card > summary');
  await a.click('#editions-card [data-edition=next]');
  await genTournament(a);
  await a.waitForSelector('#bracket-wrap svg');
  await a.click('#share-chip');
  await a.click('[data-sh=push]');
  await a.click('#sh-close');

  // 運営の結果報告一覧: 第1回の報告は承認ボタンが出ず、理由が表示される
  await a.click('#tab-comments');
  await untilSynced(a, () => expect(a.locator('.report')).toHaveCount(1, { timeout: 1000 }));
  await expect(a.locator('.report [data-approve]')).toHaveCount(0);
  await expect(a.locator('.report .report-stale')).toContainText('前の大会または作り直す前の表');

  // 同じ閲覧者が第2回の同じ試合（R1-M1）を報告できる
  await untilSynced(v, () => expect(v.locator('#print-title')).toContainText('第2回', { timeout: 1000 }));
  await v.click('#tab-comments');
  await v.fill('#rf-s1', '2');
  await v.fill('#rf-s2', '0');
  await v.click('#report-form button[type=submit]');
  await expect(v.locator('.toast')).toContainText('運営に報告しました');

  // 運営側: 新しい報告（2件目）だけは承認できる
  await untilSynced(a, () => expect(a.locator('.report')).toHaveCount(2, { timeout: 1000 }));
  await expect(a.locator('.report [data-approve]')).toHaveCount(1);

  await adminCtx.close();
  await viewerCtx.close();
});
