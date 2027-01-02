/**
 * @OnlyCurrentDoc
 * 「灯守りの迷宮」体験版の、遊んだ記録の受け口。スプレッドシートに付けて使う（このスクリプトが触れるのは、付けたスプレッドシートだけ）。
 *
 * 置き方
 *  1. 新しいスプレッドシートを作り、「拡張機能」→「Apps Script」を開いて、これを丸ごと貼る
 *  2. 「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」。次のユーザーとして実行「自分」、アクセスできるユーザー「全員」
 *  3. 出てきた URL（https://script.google.com/macros/s/…/exec）を、ゲームを作る時に渡す
 * 中身を直した時は、「デプロイを管理」→ 編集 → バージョン「新バージョン」で、同じ URL のまま新しくする
 */
const SHEET = '記録', MAX_BODY = 20000, MAX_ROWS = 200000, MAX_PER_DAY = 5000;
const COLS = ['受け取った時刻', '種類', '番号', '挑戦', '通し', '版', '端末', '階', 'Lv', '秒', '終わり方', '画面', '最後に受けた攻撃', '武器', '中身'];
const KINDS = ['yes', 'open', 'floor', 'leave', 'end', 'error'];

// ゲームから1件届くたびに呼ばれる。ゲームは返事を読まないので、何が起きても短い文字だけを返す
function doPost(e) {
  try {
    const row = toRow_(e && e.postData && e.postData.contents);
    if (!row) return say_('ng');
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) return say_('busy');
    try {
      if (!countToday_()) return say_('full');
      const sheet = sheet_();
      if (sheet.getLastRow() >= MAX_ROWS) return say_('full');
      sheet.appendRow(row);
    } finally { lock.releaseLock(); }
    return say_('ok');
  } catch (err) { console.error(err); return say_('error'); }
}
// ブラウザで URL を開いた時。動いているかの確認用で、記録の中身は見せない
function doGet() { return say_('灯守りの迷宮の受け口は動いています'); }

// 届いた文字を、表の1行にする。決めた形でなければ null
function toRow_(body) {
  if (typeof body !== 'string' || body.length < 2 || body.length > MAX_BODY) return null;
  let d; try { d = JSON.parse(body); } catch (e) { return null; }
  if (!d || typeof d !== 'object' || Array.isArray(d) || KINDS.indexOf(d.k) < 0 || !/^[0-9a-z]{6,20}$/.test(d.pid)) return null;
  return [new Date(), d.k, 'p' + d.pid, word_(d.rid), num_(d.seq), word_(d.v), Array.isArray(d.dev) ? word_(d.dev.slice(0, 5).join(' ')) : '', num_(d.f), num_(d.lv), num_(d.t), word_(d.end), word_(d.st), word_(d.by), word_(d.wp), JSON.stringify(d)];
}
const num_ = v => typeof v === 'number' && isFinite(v) ? v : '';
// 文字は短くする。= や + などで始まると式として動いてしまうので、頭の記号は落とす
const word_ = v => typeof v === 'string' ? v.slice(0, 60).replace(/^[=+\-@\t\r\n']+/, '') : '';
function sheet_() {
  const book = SpreadsheetApp.getActiveSpreadsheet(); let s = book.getSheetByName(SHEET);
  if (!s) { s = book.insertSheet(SHEET); s.appendRow(COLS); s.setFrozenRows(1); }
  return s;
}
// 1日に受け取る数の上限。いたずらで大量に送られても、表があふれないようにする
function countToday_() {
  const p = PropertiesService.getScriptProperties(), day = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd'), v = (p.getProperty('count') || '').split(':'), n = v[0] === day ? Number(v[1]) : 0;
  if (n >= MAX_PER_DAY) return false;
  p.setProperty('count', day + ':' + (n + 1)); return true;
}
function say_(t) { return ContentService.createTextOutput(t); }

// 遊んだ人から「消してほしい」と言われた時に使う。下の '番号' を書きかえて、エディタで実行する
function forgetPlayer() { Logger.log(forget_('番号') + '行を消しました'); }
function forget_(pid) {
  const s = sheet_(), rows = s.getDataRange().getValues(); let n = 0;
  for (let i = rows.length - 1; i > 0; i--) if (rows[i][2] === 'p' + pid) { s.deleteRow(i + 1); n++; }
  return n;
}
