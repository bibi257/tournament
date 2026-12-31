import { test, expect } from '@playwright/test';
import { NAMES, open, importNames, acceptDialogs, enterScore, genTournament } from './helpers.js';

// 大会進行・UI の不具合修正（#108〜#113・#115）の回帰テスト

test('#115: 表の作り直し・次の大会の開始で「元に戻す」が1試合の取消にならない', async ({ page }) => {
  acceptDialogs(page);
  await open(page);
  await importNames(page, NAMES.slice(0, 4));
  await genTournament(page);
  await page.locator('g.match').first().click();
  await enterScore(page, 3, 1);

  // 配置を入れ替えて作り直す → 「表の作り直し」
  await page.click('.tabs [data-tab=setup]');
  await page.click('[data-act=gen-tournament]');
  await page.locator('#pairing-dialog [data-slot]').nth(0).click();
  await page.locator('#pairing-dialog [data-slot]').nth(1).click();
  await page.click('#pr-ok');
  await expect(page.locator('#undo-sub')).toContainText('表の作り直し');

  // 第2回大会を始める → 「次の大会の開始」
  await page.click('.tabs [data-tab=setup]');
  await page.click('#editions-card > summary');
  await page.click('#editions-card [data-edition=next]');
  await expect(page.locator('#undo-sub')).toContainText('次の大会の開始');
});

test('#113: CSV 名簿でカンマ・改行・引用符を含む名前が1人として登録される', async ({ page }) => {
  await open(page);
  await page.click('#setup-players [data-act=import]');
  const csv = '番号,氏名\n1,"Smith, John"\n2,"Smith, Mary"\n3,"山田 太郎\n(やまだ)"\n4,"山""田"" 花子"\n';
  await page.setInputFiles('#im-file', {
    name: 'roster.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv, 'utf8'),
  });
  await expect(page.locator('#im-file-name')).toContainText('4人');
  await page.click('#import-form button[type=submit]');
  await expect(page.locator('#player-count')).toHaveText('4人');
  const names = await page.locator('table.players input.name').evaluateAll((els) => els.map((e) => e.value));
  expect(names).toEqual(['Smith, John', 'Smith, Mary', '山田 太郎 (やまだ)', '山"田" 花子']);
});

test('#112: 卓の数を変えた直後に1回目で「表を作成」でき、↑↓と並べ替えでもフォーカスが外れない', async ({ page }) => {
  await open(page);
  await importNames(page, NAMES.slice(0, 4));

  // 卓の数を打ち直し、欄の外を押さずにそのまま「総当たり表を作成」を1回押す
  await page.locator('#table-count').click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('5');
  await page.click('[data-act=gen-league]');
  await expect(page.locator('#panel-league table.matrix')).toBeVisible();

  // 設定に戻って ↑ を2回押す → 2つ増え、フォーカスが #table-count に残る
  await page.click('.tabs [data-tab=setup]');
  await expect(page.locator('#table-count')).toHaveValue('5');
  await page.locator('#table-count').focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#table-count')).toHaveValue('7');
  await expect(page.locator('#table-count')).toBeFocused();

  // 並べ替えボタンで移動しても、同じ人のボタンにフォーカスが残る
  const thirdId = await page.locator('table.players tbody tr').nth(2).getAttribute('data-id');
  const upBtn = page.locator(`table.players tbody tr[data-id="${thirdId}"] button[data-act=up]`);
  await upBtn.focus();
  await page.keyboard.press('Enter');
  const focusedRowId = await page.evaluate(() => document.activeElement?.closest('tr')?.dataset.id ?? null);
  expect(focusedRowId).toBe(thirdId);
});

test('#111: 「欠席の人を除いて作る」と作り直し案内が出ず、出席に戻すと案内が出る', async ({ page }) => {
  await open(page);
  await importNames(page, NAMES.slice(0, 4));
  await page.locator('input.attend-box').nth(3).uncheck();

  // トーナメント: 欠席の人を除いて作る
  await page.click('[data-act=gen-tournament]');
  await page.locator('#choice-dialog input[value=exclude]').check();
  await page.click('#ch-ok');
  await page.click('#pr-ok');
  await expect(page.locator('#bracket-wrap svg')).toBeVisible();
  await expect(page.locator('#panel-tournament .notice')).toHaveCount(0);

  // 総当たり: 欠席の人を除いて作る
  await page.click('.tabs [data-tab=setup]');
  await page.click('[data-act=gen-league]');
  await page.locator('#choice-dialog input[value=exclude]').check();
  await page.click('#ch-ok');
  await expect(page.locator('#panel-league table.matrix')).toBeVisible();
  await expect(page.locator('#panel-league .notice')).toHaveCount(0);

  // 欠席だった人を出席に戻す → 両方の画面に案内が出る
  await page.click('.tabs [data-tab=setup]');
  await page.locator('input.attend-box').nth(3).check();
  await page.click('.tabs [data-tab=tournament]');
  await expect(page.locator('#panel-tournament .notice')).toHaveCount(1);
  await page.click('.tabs [data-tab=league]');
  await expect(page.locator('#panel-league .notice')).toHaveCount(1);
});

test('#110: 3人の表で1回戦不戦の人→別の人の順に欠席にしても決勝が不戦になり優勝が決まる', async ({ page }) => {
  await open(page);
  await importNames(page, ['山田 太郎', '佐藤 花子', '鈴木 一郎']);
  await genTournament(page);
  await expect(page.locator('#bracket-wrap svg')).toBeVisible();

  await page.click('.tabs [data-tab=setup]');
  // 山田（1回戦不戦）を欠席 → 不戦にする
  await page.locator('input.attend-box').nth(0).uncheck();
  await page.locator('#choice-dialog input[value=walkover]').check();
  await page.click('#ch-ok');
  // 佐藤を欠席 → 不戦にする
  await page.locator('input.attend-box').nth(1).uncheck();
  await page.locator('#choice-dialog input[value=walkover]').check();
  await page.click('#ch-ok');

  await page.click('.tabs [data-tab=tournament]');
  await expect(page.locator('#panel-tournament .champion')).toContainText('鈴木 一郎');
});

test('#109: 名簿の置き換えで同じ名前の人が表に残り、外れる人や全員削除では警告が出る', async ({ page }) => {
  const dialogs = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await open(page);
  await importNames(page, ['山田 太郎', '佐藤 花子', '鈴木 一郎', '高橋 次郎']);
  await genTournament(page);
  await page.locator('g.match').first().click();
  await enterScore(page, 3, 1);

  // 同じ4人＋1人で置き換え → 表に「削除された参加者」は出ない
  await page.click('.tabs [data-tab=setup]');
  await page.click('#setup-players [data-act=import]');
  await page.locator('input[name=im-mode][value=replace]').check();
  await page.fill('#im-text', '山田 太郎\n佐藤 花子\n鈴木 一郎\n高橋 次郎\n田中 五郎');
  await page.click('#import-form button[type=submit]');
  await page.click('.tabs [data-tab=tournament]');
  await expect(page.locator('#panel-tournament')).not.toContainText('削除された参加者');
  await expect(page.locator('#panel-tournament')).toContainText('山田 太郎');

  // 2人を外して置き換え → 確認に表への影響（2人・削除された参加者）が出る
  dialogs.length = 0;
  await page.click('.tabs [data-tab=setup]');
  await page.click('#setup-players [data-act=import]');
  await page.locator('input[name=im-mode][value=replace]').check();
  await page.fill('#im-text', '山田 太郎\n佐藤 花子');
  await page.click('#import-form button[type=submit]');
  expect(dialogs.at(-1)).toContain('作成済みの表に含まれる2人');
  expect(dialogs.at(-1)).toContain('削除された参加者');

  // 全員削除 → 確認に表への影響が出る
  dialogs.length = 0;
  await page.click('[data-act=clear-players]');
  expect(dialogs.at(-1)).toContain('作成済みの表に含まれる2人');
  expect(dialogs.at(-1)).toContain('削除された参加者');
});

test('#108: 開催日時をキーボードで1文字ずつ打っても違う日付にならず、保存済みの日時も消えない', async ({ page }) => {
  // 時刻のテストを安定させるため 2027-04-10 12:00 に固定
  await page.clock.install({ time: new Date(2027, 3, 10, 12, 0, 0) });
  await open(page);

  // 手順1: 空の開催日にキーボードで 1文字ずつ打つ（Chromium 既定の MM/DD/YYYY 順: 04, 15, 2027）
  // 修正前は年を打ち始めた時点で過去の日付として元に戻され、2027-04-15 を入力できなかった
  await page.locator('#meta-date').focus();
  await page.keyboard.type('04152027');
  await page.locator('#meta-title').click();
  await expect(page.locator('#meta-date')).toHaveValue('2027-04-15');
  let saved = await page.evaluate(() => JSON.parse(localStorage.getItem('bukatsu-taikai:state')));
  expect(saved.meta.date).toBe('2027-04-15');

  // 手順2: 保存済みの 2027-04-20 13:00 の年を 2028 に打ち直す（時刻が消えない）
  await page.fill('#meta-date', '2027-04-20');
  await page.fill('#meta-time', '13:00');
  await page.locator('#meta-date').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('2028');
  await page.locator('#meta-title').click();
  await expect(page.locator('#meta-date')).toHaveValue('2028-04-20');
  await expect(page.locator('#meta-time')).toHaveValue('13:00');
  saved = await page.evaluate(() => JSON.parse(localStorage.getItem('bukatsu-taikai:state')));
  expect(saved.meta.date).toBe('2028-04-20');
  expect(saved.meta.time).toBe('13:00');

  // 手順3: 開催日が今日（12:00）・開始が 13:30 のとき、キーボードで過去の時刻を途中経過として打っても戻されず、確定時だけ検証される
  await page.fill('#meta-date', '2027-04-10');
  await page.fill('#meta-time', '13:30');
  await page.locator('#meta-time').focus();
  await page.keyboard.type('0330p');
  await page.locator('#meta-title').click();
  await expect(page.locator('#meta-time')).toHaveValue('15:30');
  await expect(page.locator('#schedule-error')).toHaveText('');
  saved = await page.evaluate(() => JSON.parse(localStorage.getItem('bukatsu-taikai:state')));
  expect(saved.meta.time).toBe('15:30');

  // 確定時に過去の時刻（09:30 AM）は断られて元の値（15:30）に戻る
  await page.locator('#meta-time').focus();
  await page.keyboard.type('0930a');
  await page.locator('#meta-title').click();
  await expect(page.locator('#schedule-error')).toContainText('過去の時刻');
  await expect(page.locator('#meta-time')).toHaveValue('15:30');
});
