// 人に配る用のページを作る。コメントを消し、変数や関数の名前を意味の無い短い名前に変えて、コードを読みにくくする
// 使い方（リポジトリ直下で）: node --expose-internals game/build_share.js <出力フォルダ>
//   できたフォルダを、配る用のページ（Artifact「灯守りの迷宮（体験版）」）へ送る。変わったファイルだけでよい
//   --log=<受け口のURL> を付けると、遊んだ記録を送る版になる（外のサイトに置く物。Artifact からは外へ送れない）。受け口は game/log/receiver.gs、手順は game/log/README.md
//   最後に alias を付けると、index.html だけを、元の名前でも触れる形で作る（テスト用。配らない）。node game/test/play.js と同じ確認を、縮めた後の物でもできる
// 隠せるのはコードの読みやすさだけ。絵・曲・画面の文章・数の表は、調べれば取り出せる（ブラウザで動くゲームは、中身を相手に送らないと遊べないため）
const acorn = require('internal/deps/acorn/acorn/dist/acorn'), fs = require('fs'), path = require('path');
const args = process.argv.slice(2), LOG = (args.find(a => a.startsWith('--log=')) || '').slice(6), LOCAL = args.includes('--local'), [DIR, ALIAS] = args.filter(a => !a.startsWith('--')); if (!DIR) { console.error('出力フォルダを書いてください'); process.exit(1); }
const G = __dirname, TITLE = '灯守りの迷宮（体験版）';
const SEARCH = '地下の迷宮を灯りを頼りに降りていくハクスラのアクションゲーム。スマホは左側をなぞって移動、右下のボタンで攻撃とスキル。PCはキーボードとマウス。敵を倒して装備と灯火の欠片を集め、灯台で強化してまた潜る。暗い地下とドット絵、航海日誌と真鍮の見た目。ローグライト、ダンジョン探索。';
const ABOUT = '灯りを頼りに、地下の迷宮を降りていくアクションゲーム。スマホでもPCでも、開けばすぐ遊べます。';
let html = fs.readFileSync(path.join(G, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
if (LOG) { // 送り先と版を入れる。--local は、手元の受け口で試す時だけ（game/log/test.js）
  if (!(LOCAL ? /^http:\/\/127\.0\.0\.1:\d+\/\w+$/ : /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/).test(LOG)) { console.error('受け口のURLは https://script.google.com/macros/s/…/exec の形'); process.exit(1); }
  const a = "const LOG_URL = '', LOG_VER = '';", v = require('crypto').createHash('sha1').update(html).digest('hex').slice(0, 7); if (html.split(a).length !== 2) throw new Error('送り先を入れる所が見つからない');
  html = html.replace(a, `const LOG_URL = '${LOG}', LOG_VER = '${v}';`); console.log('版 ' + v);
}
if (!ALIAS) { // ゲームは中身だけのファイルなので、ページの骨組みで包む
  const t = html.match(/^<title>.*?<\/title>\n/)[0], i = html.indexOf('</style>') + 8;
  html = `<!DOCTYPE html>\n<html lang="ja">\n<head>\n<meta charset="utf-8">\n<title>${TITLE}</title>\n${LOG ? `<meta name="description" content="${ABOUT}">\n<meta property="og:title" content="${TITLE}">\n<meta property="og:description" content="${ABOUT}">\n<meta name="robots" content="noindex">\n<link rel="icon" href="art/item_shard.png">` : `<meta name="claude:search" content="${SEARCH}">`}\n<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0}[hidden]{display:none!important}</style>\n${html.slice(t.length, i)}\n</head>\n<body>${html.slice(i)}\n</body>\n</html>\n`;
}
const blocks = []; html = html.replace(/<script>([\s\S]*?)<\/script>/g, (_, js) => `<script>\u0000${blocks.push(js) - 1}\u0000</script>`);

// ---- 読み解く ----
const files = blocks.map(src => { const comments = [], tokens = []; const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', ranges: false, onComment: comments, onToken: tokens, allowHashBang: true }); return { src, ast, tokens }; });

// ---- どの名前が、どこで決めた変数か ----
class Scope { constructor(up, fn) { this.up = up; this.fn = fn; this.names = new Map(); } add(n) { if (!this.names.has(n)) this.names.set(n, { name: n, global: !this.up, to: null }); return this.names.get(n); } find(n) { for (let s = this; s; s = s.up) if (s.names.has(n)) return s.names.get(n); return null; } }
const root = new Scope(null, true), refs = [], free = new Set(), onWindow = new Set();
const FN = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const patNames = (p, f) => { if (!p) return; switch (p.type) { case 'Identifier': f(p.name); break; case 'ObjectPattern': p.properties.forEach(q => patNames(q.type === 'RestElement' ? q.argument : q.value, f)); break; case 'ArrayPattern': p.elements.forEach(q => patNames(q, f)); break; case 'AssignmentPattern': patNames(p.left, f); break; case 'RestElement': patNames(p.argument, f); break; default: break; } };
// var は関数の頭まで、let・const・class・関数は、書いてあるブロックまで
function hoistVar(node, scope) { if (!node || typeof node !== 'object') return; if (Array.isArray(node)) { node.forEach(n => hoistVar(n, scope)); return; } if (!node.type) return; if (FN.has(node.type)) return; if (node.type === 'VariableDeclaration' && node.kind === 'var') node.declarations.forEach(d => patNames(d.id, n => scope.add(n))); for (const k in node) if (k !== 'type' && node[k] && typeof node[k] === 'object') hoistVar(node[k], scope); }
const declare = (body, scope) => { for (const s of body) { if (s.type === 'VariableDeclaration' && s.kind !== 'var') s.declarations.forEach(d => patNames(d.id, n => scope.add(n))); else if (s.type === 'FunctionDeclaration' || s.type === 'ClassDeclaration') scope.add(s.id.name); } };
for (const f of files) { hoistVar(f.ast.body, root); declare(f.ast.body, root); }
const ref = (file, id, scope, short) => { const b = scope.find(id.name); if (b) refs.push({ file, id, b, short }); else free.add(id.name); };
function walk(n, scope, file) {
  if (!n) return; if (Array.isArray(n)) { n.forEach(x => walk(x, scope, file)); return; }
  switch (n.type) {
    case 'Identifier': ref(file, n, scope); return;
    case 'MemberExpression': walk(n.object, scope, file); if (n.computed) walk(n.property, scope, file); else if (n.object.type === 'Identifier' && ['window', 'self', 'globalThis'].includes(n.object.name)) onWindow.add(n.property.name); return;
    case 'Property': if (n.computed) walk(n.key, scope, file);
      if (n.shorthand) { const v = n.value; if (v.type === 'AssignmentPattern') { ref(file, v.left, scope, true); walk(v.right, scope, file); } else ref(file, v, scope, true); } else walk(n.value, scope, file); return;
    case 'MethodDefinition': case 'PropertyDefinition': if (n.computed) walk(n.key, scope, file); walk(n.value, scope, file); return;
    case 'LabeledStatement': walk(n.body, scope, file); return;
    case 'BreakStatement': case 'ContinueStatement': return;
    case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunctionExpression': {
      if (n.type === 'FunctionDeclaration') ref(file, n.id, scope); let s = new Scope(scope, true); if (n.type === 'FunctionExpression' && n.id) { s.add(n.id.name); ref(file, n.id, s); s = new Scope(s, true); }
      n.params.forEach(p => patNames(p, x => s.add(x))); if (n.body.type === 'BlockStatement') { hoistVar(n.body.body, s); declare(n.body.body, s); } n.params.forEach(p => walk(p, s, file)); if (n.body.type === 'BlockStatement') walk(n.body.body, s, file); else walk(n.body, s, file); return; }
    case 'ClassDeclaration': case 'ClassExpression': { if (n.type === 'ClassDeclaration') ref(file, n.id, scope); let s = scope; if (n.type === 'ClassExpression' && n.id) { s = new Scope(scope, false); s.add(n.id.name); ref(file, n.id, s); } walk(n.superClass, s, file); walk(n.body.body, s, file); return; }
    case 'BlockStatement': case 'StaticBlock': { const s = new Scope(scope, false); declare(n.body, s); walk(n.body, s, file); return; }
    case 'SwitchStatement': { walk(n.discriminant, scope, file); const s = new Scope(scope, false); n.cases.forEach(c => declare(c.consequent, s)); n.cases.forEach(c => { walk(c.test, s, file); walk(c.consequent, s, file); }); return; }
    case 'ForStatement': case 'ForInStatement': case 'ForOfStatement': { const s = new Scope(scope, false), d = n.type === 'ForStatement' ? n.init : n.left; if (d && d.type === 'VariableDeclaration') declare([d], s); for (const k of ['init', 'left', 'right', 'test', 'update', 'body']) if (n[k]) walk(n[k], s, file); return; }
    case 'CatchClause': { const s = new Scope(scope, false); patNames(n.param, x => s.add(x)); walk(n.param, s, file); walk(n.body, s, file); return; }
    default: for (const k in n) { const v = n[k]; if (k !== 'type' && v && typeof v === 'object' && (Array.isArray(v) ? v.some(x => x && x.type) : v.type)) walk(v, scope, file); }
  }
}
files.forEach((f, i) => walk(f.ast.body, root, i));

// ---- 新しい名前。どの変数にも別々の名前を付けるので、取り違えが起きない ----
// 元の名前（VH など）と同じ短い名前は使わない。ぶつかると、alias の版で元の名前から触れなくなる
const KEEP = new Set(['SOUND_DATA']), used = new Set([...free, ...onWindow, ...KEEP, ...root.names.keys()]), RES = new Set('do if in for let new try var case else enum eval null this true void with await break catch class const false super throw while yield delete export import public return static switch typeof default extends finally package private continue debugger function arguments interface protected implements instanceof undefined NaN Infinity of async get set'.split(' '));
const A = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ', B = A + '0123456789$_'; let c = 0; const next = () => { for (;;) { let i = c++, s = A[i % 52]; i = Math.floor(i / 52); while (i > 0) { i--; s += B[i % 64]; i = Math.floor(i / 64); } if (!RES.has(s) && !used.has(s)) return s; } };
// よく出る名前から、短い名前を付ける
const count = new Map(); for (const r of refs) count.set(r.b, (count.get(r.b) || 0) + 1);
for (const [b] of [...count].sort((x, y) => y[1] - x[1])) b.to = b.global && (KEEP.has(b.name) || onWindow.has(b.name)) ? b.name : next();

// ---- 書き出す ----
const edit = files.map(() => new Map()); for (const r of refs) { if (r.b.to === r.id.name) continue; edit[r.file].set(r.id.start, r.short ? `${r.id.name}:${r.b.to}` : r.b.to); }
const idc = /[\w$\u0080-\uffff]/;
const out = files.map((f, i) => { let o = '', end = 0; for (const t of f.tokens) { if (t.type.label === 'eof') break; const gap = f.src.slice(end, t.start), text = edit[i].get(t.start) ?? f.src.slice(t.start, t.end); if (gap) { const p = o[o.length - 1], n = text[0]; if (gap.includes('\n') && p && !'{(,;['.includes(p) && !'}),;]'.includes(n)) o += '\n'; else if (p && (idc.test(p) && idc.test(n) || (p === '+' || p === '-' || p === '/') && p === n || p === '/' && (n === '*' || idc.test(n)) || idc.test(p) && n === '/' && /\s/.test(gap))) o += ' '; } o += text; end = t.end; } return o; });
out.forEach((js, i) => { try { acorn.parse(js, { ecmaVersion: 'latest', sourceType: 'script' }); } catch (e) { throw new Error(`${i}番目の書き出しが壊れている ${e.message} …${js.slice(Math.max(0, e.pos - 60), e.pos + 40)}`); } });
const alias = ALIAS ? `<script>Object.defineProperties(window,{${[...root.names.values()].filter(b => b.to && b.to !== b.name).map(b => `${JSON.stringify(b.name)}:{configurable:true,get(){return ${b.to}},set(v){${b.to}=v}}`).join(',')}});</script>\n` : '';
let n = 0; html = html.replace(/\u0000(\d+)\u0000/g, (_, k) => (n++, out[k]));
html = html.replace(/<style>([\s\S]*?)<\/style>/g, (_, css) => `<style>${css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*/g, '\n').replace(/\n+/g, '\n')}</style>`).replace(/<!--(?!\[if)[\s\S]*?-->/g, '');
if (alias) html = html.includes('</body>') ? html.replace('</body>', () => alias + '</body>') : html + '\n' + alias;
fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(path.join(DIR, 'index.html'), html);
if (!ALIAS) { // 絵はそのまま、音と曲は頭のコメントだけ消して置く
  fs.cpSync(path.join(G, 'art'), path.join(DIR, 'art'), { recursive: true }); fs.mkdirSync(path.join(DIR, 'snd'), { recursive: true });
  for (const f of fs.readdirSync(path.join(G, 'snd'))) if (/^(sounds|bgm_\w+)\.js$/.test(f)) fs.writeFileSync(path.join(DIR, 'snd', f), fs.readFileSync(path.join(G, 'snd', f), 'utf8').replace(/\r\n/g, '\n').replace(/^\s*\/\/[^\n]*\n/gm, ''));
}
if (LOG && !ALIAS) { // 外のサイト（Cloudflare Pages）用。無いファイルを聞かれた時にゲームを返さない・検索に出さない・ほかのサイトに埋め込ませない
  fs.writeFileSync(path.join(DIR, '404.html'), '<!DOCTYPE html>\n<html lang="ja"><meta charset="utf-8"><title>ページがありません</title><p>ページがありません。<a href="/">ゲームへ</a></p></html>\n');
  fs.writeFileSync(path.join(DIR, '_headers'), '/*\n  X-Robots-Tag: noindex\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  X-Frame-Options: DENY\n');
}
console.log(`${blocks.join('').length} → ${out.join('').length} 文字（変えた名前 ${[...count.keys()].filter(b => b.to !== b.name).length}）`);
