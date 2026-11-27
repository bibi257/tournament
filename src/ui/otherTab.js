// 同じブラウザの別のタブ・ウィンドウで保存された大会データへの追従（PLAN D70・D71）

import { adoptSaved, wroteRecently } from './store.js';
import { toast } from './io.js';

/**
 * 開いた時点の大会データを使って、あとで保存するダイアログ（結果入力・組み合わせの確認・選択）。
 * 開いているあいだに別のタブの内容を取り込んだら閉じる（そのまま保存すると、開いた時点の古い表を書き戻し、別のタブの変更を消すため）
 */
const STALE_DIALOGS = ['result-dialog', 'pairing-dialog', 'choice-dialog'];

/** この画面の変更が、ほぼ同時の別のタブの保存で置き換わったとみなす時間（ミリ秒） */
const OVERWRITTEN_MS = 5000;

/**
 * 別のタブ・ウィンドウで保存された内容を取り込む（storage イベントから呼ぶ）。
 * 共有への送信は、保存したタブが行う（共有の設定もタブのあいだで合わせているため。share.js の followOtherTabShare）
 */
export function onOtherTabSaved(raw) {
  const mine = wroteRecently(OVERWRITTEN_MS); // 取り込む前に見る（取り込むと分からなくなるため）
  if (!adoptSaved(raw)) return;
  const open = STALE_DIALOGS.map((id) => document.getElementById(id)).filter((d) => d?.open);
  open.forEach((d) => d.close());
  if (mine) {
    // 確認（confirm）を開いているあいだなどに、2つのタブがほぼ同時に保存した。後から保存したほうにそろえたので、この画面の直前の変更は残っていないことがある
    toast('別のタブでもほぼ同時に変更があったため、そちらの内容に合わせました。この画面での直前の変更が残っているか確かめてください', { error: true });
  } else if (open.length) {
    toast('別のタブで大会データが変わったため、入力を閉じました。もう一度開いてください', { error: true });
  }
}
