// 「元に戻す」で戻る操作の名前（「結果の保存（No.3）」など）。前後の大会データを比べて決める。DOM に依存しない

import { resolveBracket } from './bracket.js';
import { resolveLeague } from './league.js';

export const DEFAULT_LABEL = '直前の操作';

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const keys = (o) => Object.keys(o ?? {});

/** その種類（tournament / league）の試合番号。見つからなければ空 */
function matchNo(st, kind, id) {
  try {
    const matches = kind === 'league' ? resolveLeague(st.league, st.tables).matches : resolveBracket(st.tournament, st.tables).matches;
    const no = matches.find((m) => m.id === id)?.no;
    return no ? `（No.${no}）` : '';
  } catch {
    return '';
  }
}

/** 結果が変わった試合（追加・変更は added、取り消しは removed）。複数あるときは、番号が最初のもの */
function resultChange(prev, next, kind) {
  const a = prev[kind]?.results;
  const b = next[kind]?.results;
  if (!prev[kind] || !next[kind] || same(a, b)) return null;
  const ids = [...new Set([...keys(a), ...keys(b)])].filter((id) => !same(a?.[id], b?.[id]));
  const added = ids.filter((id) => b?.[id]);
  if (added.length) return { kind: 'save', id: added[0] };
  return ids.length ? { kind: 'clear', id: ids[0] } : null;
}

/** 開始（進行中）が変わった試合 */
function startChange(prev, next, kind) {
  const a = prev[kind]?.started;
  const b = next[kind]?.started;
  if (!prev[kind] || !next[kind] || same(a, b)) return null;
  const added = keys(b).filter((id) => !a?.[id]);
  if (added.length) return { kind: 'start', id: added[0] };
  const removed = keys(a).filter((id) => !b?.[id]);
  return removed.length ? { kind: 'unstart', id: removed[0] } : null;
}

const stripAbsent = (ps) => (ps ?? []).map(({ absent, ...rest }) => rest);

/** 同じ種類の表どうしで、選手一覧や配置（枠・試合）が替わったか（表の作り直し） */
function tableStructureChanged(a, b, kind) {
  if (!a || !b) return false;
  if (!same(a.playerIds, b.playerIds)) return true;
  if (kind === 'tournament') {
    return a.size !== b.size || !same(a.slots, b.slots) || !!a.thirdPlace !== !!b.thirdPlace;
  }
  return !same(a.matches, b.matches);
}

/**
 * 大会データを prev から next に置き換える操作の名前。
 * @returns {string} 例:「結果の保存（No.3）」「試合の開始（No.1）」「参加者の変更」。分からなければ「直前の操作」
 */
export function describeChange(prev, next) {
  if (!prev || !next) return DEFAULT_LABEL;
  const prevHist = prev.history ?? [];
  const nextHist = next.history ?? [];
  if (!same(prevHist, nextHist)) {
    // 過去の大会が末尾に1件以上増え、今の表が空になったときは「次の大会の開始」
    if (nextHist.length > prevHist.length && same(prevHist, nextHist.slice(0, prevHist.length)) && !next.tournament && !next.league) {
      return '次の大会の開始';
    }
    return DEFAULT_LABEL;
  }
  const tableChanged = !same(prev.tournament, next.tournament) || !same(prev.league, next.league);
  const rosterChanged = !same(stripAbsent(prev.players), stripAbsent(next.players));
  const metaChanged = !same({ ...prev.meta, updatedAt: '' }, { ...next.meta, updatedAt: '' });
  // 表と名簿・大会名が同時に替わったときは、ファイルの読込・新規など全体の置き換えとみなす（#115）
  if (tableChanged && (rosterChanged || metaChanged)) return DEFAULT_LABEL;
  for (const kind of ['tournament', 'league']) {
    if (tableStructureChanged(prev[kind], next[kind], kind)) return '表の作り直し';
  }
  for (const kind of ['tournament', 'league']) {
    const r = resultChange(prev, next, kind);
    if (r) return `${r.kind === 'save' ? '結果の保存' : '結果の取消'}${matchNo(r.kind === 'save' ? next : prev, kind, r.id)}`;
  }
  for (const kind of ['tournament', 'league']) {
    const s = startChange(prev, next, kind);
    if (s) return `${s.kind === 'start' ? '試合の開始' : '開始の取り消し'}${matchNo(next.tournament || next.league ? next : prev, kind, s.id)}`;
  }
  for (const kind of ['tournament', 'league']) {
    if (!same(prev[kind]?.tableOverrides, next[kind]?.tableOverrides) && prev[kind] && next[kind]) return '卓の変更';
  }
  if (tableChanged) {
    const made = (!prev.tournament && next.tournament) || (!prev.league && next.league);
    const gone = (prev.tournament && !next.tournament) || (prev.league && !next.league);
    if (made) return '表の作成';
    if (gone) return '表の削除';
    return '表の作り直し';
  }
  if (!same(prev.players, next.players)) {
    return rosterChanged ? '参加者の変更' : '出欠の変更';
  }
  if (!same(prev.tables, next.tables)) return '卓の変更';
  if (!same(prev.settings, next.settings)) return '設定の変更';
  if (metaChanged) return '大会名・開催日時の変更';
  return DEFAULT_LABEL;
}
