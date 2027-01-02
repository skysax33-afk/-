// 灯守りの迷宮の自動プレイテスト。ブラウザ（Playwright の Chromium）で実際にゲームを動かして確かめる。
// NG が1つでもあれば終了コード1。
//
// 初回だけ:  cd game/test && npm install && npx playwright install chromium
// 実行:      node game/test/play.js            （リポジトリのどこからでも可）
//            node game/test/play.js --shots    （画面写真を一時フォルダに保存し、その場所を表示）
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const GAME = path.join(__dirname, '..', 'index.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lantern-test-'));
const PAGE = path.join(TMP, 'page.html');
const SHOTS = process.argv.includes('--shots');

// 公開時と同じく、ゲームのファイルを HTML の骨組みで包む
fs.writeFileSync(PAGE, '<!doctype html><html><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
  + '<style>:root{padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)}body{margin:0}[hidden]{display:none!important}</style>'
  + '</head><body>' + fs.readFileSync(GAME, 'utf8')
  // テストで部屋を自作する時の、まっさらな地図（60×60）。ふつうの階の広さに左右されない。確かめたい物だけを見るため、階のろうそくは燃やさない（ろうそくは 33 で確かめる）
  + '<script>window.__blank = m => { const N = 60 * 60; Object.assign(m, { W: 60, H: 60, t: new Uint8Array(N), explored: new Uint8Array(N), flow: new Int16Array(N).fill(-1), dist: new Int16Array(N).fill(99) }); flowFrom = -1; miniDirty = true; if (run) run.candle = { left: 1e9, next: 1e9, told: 2 }; };</script>'
  + '</body></html>');
fs.cpSync(path.join(__dirname, '..', 'art'), path.join(TMP, 'art'), { recursive: true }); // 絵は公開時と同じ相対パス（art/）から読む
fs.cpSync(path.join(__dirname, '..', 'snd'), path.join(TMP, 'snd'), { recursive: true }); // 音も同じ

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'OK' : 'NG'}  ${name}${detail ? `  （${detail}）` : ''}`);
}

// 仕様（game/ART_SPEC.md）で決めた主の順番
const BOSS_ORDER = ['岩殻の王 ドルグ', '灯喰いの母 ネルヴァ', '沈鐘の巨蟹', '溺れた大司教', '堕ちた灯守り', '灯を呑むもの'];

// ページの中で動かす道具（自動で戦う bot と、テスト用の無敵）
const HELPERS = `
window.__t = {
  hits: 0,
  // 被ダメージを無効にして回数だけ数える。攻撃力も上げて主戦を早く終わらせる
  god(atk) {
    window.__origDamage = window.__origDamage || damagePlayer;
    damagePlayer = () => { __t.hits++; };
    if (atk) { player.mods.atk = atk; computeStats(); }
  },
  skipLevelUps() {
    while (run.pendingLv > 0) { state = 'levelup'; buildCards(); chooseCard(0); }
    show('levelup', false); state = 'play';
  },
  jumpTo(f) { __t.skipLevelUps(); run.floor = f - 1; map.stairs = { x: player.x, y: player.y }; onStairs = true; descend(); __t.skipLevelUps(); },
  // 一番近い敵（いなければ階段）へ向かって戦う。sec 秒ぶんを早回しで進める
  bot(sec, opts = {}) {
    const log = { floors: [], died: false, error: null, bossKilled: false };
    let nav = null, navT = 0;
    const ticks = Math.round(sec * 30);
    for (let i = 0; i < ticks; i++) {
      if (state === 'levelup') { chooseCard(i % 3); continue; }
      if (state === 'dead') { deadT = 0; endRun('dead'); log.died = true; break; }
      if (state !== 'play') break;
      let tgt = null, bd = 1e9;
      for (const e of enemies) { if (e.hp <= 0) continue; const f = flowAt(e); if (f >= 0 && f < bd) { bd = f; tgt = e; } }
      if (!tgt && map.stairs) tgt = map.stairs;
      input.keys.clear(); input.atkKey = false;
      if (tgt) {
        if (navT-- <= 0) { nav = bfs(map, Math.floor(tgt.x / TILE), Math.floor(tgt.y / TILE)); navT = 6; }
        const d = Math.sqrt(dist2(player, tgt));
        let dx = tgt.x - player.x, dy = tgt.y - player.y;
        if (!los(player, tgt) && nav) {
          const tx = Math.floor(player.x / TILE), ty = Math.floor(player.y / TILE);
          let best = nav[ty * map.W + tx], bx = 0, by = 0;
          for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const v = nav[(ty + ay) * map.W + tx + ax]; if (v >= 0 && v < best) { best = v; bx = ax; by = ay; } }
          dx = (tx + bx + 0.5) * TILE - player.x; dy = (ty + by + 0.5) * TILE - player.y;
        }
        const isEnemy = tgt.hp != null;
        if (!isEnemy || d > 60) {
          if (dx < -4) input.keys.add('KeyA'); if (dx > 4) input.keys.add('KeyD');
          if (dy < -4) input.keys.add('KeyW'); if (dy > 4) input.keys.add('KeyS');
        }
        if (isEnemy && d < 110) input.atkKey = true;
        if (isEnemy && d < 120 && i % 20 === 0) input.queue.push('whirl');
        if (isEnemy && d < 400 && i % 25 === 0) input.queue.push('bolt');
        if (i % 90 === 0) input.queue.push('dash');
        if (!isEnemy && onStairs) { descend(); log.floors.push(run.floor); }
      }
      readInput();
      try {
        update(1 / 30);
        if (i % 15 === 0) render(performance.now() + i * 33, 1 / 30);
        if (i % 30 === 0) { updateHud(); drawMini(1); }
      } catch (err) { log.error = String(err && err.stack || err); break; }
      if (bossRef && bossRef.hp <= 0) log.bossKilled = true;
      if (opts.untilFloor && run.floor >= opts.untilFloor) break;
    }
    log.floor = run.floor; log.kills = run.kills; log.lv = player.lv; log.state = state;
    return log;
  },
};`;

(async () => {
  const browser = await chromium.launch();
  const pageErrors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') pageErrors.push(m.text()); });
  await page.goto(pathToFileURL(PAGE).href);
  await page.waitForTimeout(600);
  await page.addScriptTag({ content: HELPERS });

  // 1. 起動
  check('起動して灯台（拠点）の画面が出る', await page.isVisible('#base') && await page.isVisible('#btnStart'));
  if (SHOTS) await page.screenshot({ path: path.join(TMP, 'base.png') });

  // 2. 区画と抽選表
  const zone = await page.evaluate(() => {
    const zones = [1, 10, 11, 20, 21, 30, 31, 41].map(f => zoneForFloor(f));
    const empty = []; const fallback = []; const missing = [];
    for (let f = 1; f <= 40; f++) {
      if (f % 5 === 0) continue;
      const pool = floorEnemyTypes(f);
      if (!pool.length) empty.push(f);
      const z = zoneForFloor(f);
      const hasOwn = Object.values(ETYPES).some(d => d.zone === z && f >= d.from);
      if (f <= 30 && hasOwn && pool.some(o => ETYPES[o.k].zone !== z)) fallback.push(f);
    }
    for (const [k, d] of Object.entries(ETYPES)) {
      const f = d.from % 5 === 0 ? d.from + 1 : d.from;
      if (!floorEnemyTypes(f).some(o => o.k === k)) missing.push(`${k}@${f}`);
    }
    return { zones, empty, fallback, missing, types: Object.keys(ETYPES).length };
  });
  check('区画: 1〜10=坑道・11〜20=聖堂・21〜30=奥底・31〜は繰り返し', JSON.stringify(zone.zones) === JSON.stringify([1, 1, 2, 2, 3, 3, 1, 2]), zone.zones.join(','));
  check('抽選表: 1〜40階で空の階がない', zone.empty.length === 0, zone.empty.length ? '空: ' + zone.empty.join(',') : `敵 ${zone.types} 種`);
  check('抽選表: 各敵が「出る階」から抽選に入る', zone.missing.length === 0, zone.missing.join(' '));
  check('抽選表: その区画の敵がいる階では、ほかの区画の敵で代用しない', zone.fallback.length === 0, zone.fallback.length ? '代用あり: ' + zone.fallback.join(',') : '');

  // 3. 被弾ありの通常プレイ
  await page.click('#btnStart');
  await page.waitForTimeout(200);
  const normal = await page.evaluate(() => __t.bot(150));
  check('通常プレイ: 150秒ぶん戦ってもエラーが出ない', !normal.error, normal.error || `地下${normal.floor}階・Lv${normal.lv}・${normal.kills}体${normal.died ? '・倒れた' : ''}`);
  if (normal.died) check('倒れたら結果画面が出る', await page.isVisible('#result'));
  // 倒れなかったときは「灯台へ戻る」で挑戦を終える
  if (!normal.died) await page.evaluate(() => { if (state !== 'result') { __t.skipLevelUps(); endRun('retreat'); } });
  check('挑戦を終えると結果画面が出る', await page.isVisible('#result'));
  await page.click('#btnResBack');

  // 4. 主 6体（テスト用の無敵）: 正しい順番で出て、倒すと階段が出る
  await page.click('#btnStart');
  await page.waitForTimeout(200);
  await page.evaluate(() => { __t.skipLevelUps(); __t.god(60); });
  for (let i = 0; i < 7; i++) {
    const f = 5 * (i + 1);
    const r = await page.evaluate(f => {
      __t.jumpTo(f);
      const name = bossRef && bossRef.name;
      const log = __t.bot(240, { untilFloor: f + 1 });
      return { name, killed: log.bossKilled, next: log.floor > f, error: log.error };
    }, f);
    check(`主（地下${f}階）: ${BOSS_ORDER[i % 6]} が出て、倒すと階段が出る`, r.name === BOSS_ORDER[i % 6] && r.killed && r.next && !r.error, r.error || `出た主: ${r.name}`);
    if (SHOTS && i === 0) await page.screenshot({ path: path.join(TMP, 'after-boss.png') });
  }

  // 5. 火薬虫: 自爆は報酬なし・膨らみ中に倒すと爆発しない
  if (await page.evaluate(() => !!ETYPES.beetle)) {
    const b = await page.evaluate(() => {
      __t.jumpTo(6); enemies = []; hazards = [];
      // 主戦の bot のダッシュ中に終わると dashT が残り、ダメージが入らない（この確認では updatePlayer を回さない）
      damagePlayer = __origDamage; player.iframes = 0; player.dashT = 0; player.hp = player.maxHp = 1e6;
      const e1 = makeEnemy('beetle', player.x + 60, player.y, 6, false); e1.aggro = true; enemies.push(e1);
      const k0 = run.kills, hp0 = player.hp;
      for (let i = 0; i < 60; i++) { updateFlow(); updateEnemies(1 / 30); updateHazards(1 / 30); enemies = enemies.filter(e => e.hp > 0); }
      const self = { gone: !enemies.includes(e1), kills: run.kills - k0, hurt: player.hp < hp0 };
      hazards = []; player.iframes = 0;
      const e2 = makeEnemy('beetle', player.x + 60, player.y, 6, false); e2.aggro = true; enemies = [e2];
      for (let i = 0; i < 5; i++) { updateFlow(); updateEnemies(1 / 30); updateHazards(1 / 30); }
      const fused = !!e2.fuse, k1 = run.kills, hp1 = player.hp;
      hitEnemy(e2, 1e6);
      for (let i = 0; i < 40; i++) { updateHazards(1 / 30); enemies = enemies.filter(e => e.hp > 0); }
      const killed = { fused, kills: run.kills - k1, hurt: player.hp < hp1 };
      __t.god();
      return { self, killed };
    });
    check('火薬虫: 近づくと自爆してダメージ、報酬なし', b.self.gone && b.self.kills === 0 && b.self.hurt, JSON.stringify(b.self));
    check('火薬虫: 膨らみ中に倒すと爆発せず、報酬あり', b.killed.fused && b.killed.kills === 1 && !b.killed.hurt, JSON.stringify(b.killed));
  }

  // 6. task-02・03 で入れた仕組みを1つずつ確かめる
  const mech = await page.evaluate(() => {
    const out = {};
    const tick = n => { for (let i = 0; i < n; i++) { input.keys.clear(); input.atkKey = false; input.queue.length = 0; readInput(); update(1 / 30); if (state === 'levelup') __t.skipLevelUps(); } };
    const tickUntil = (n, fn) => { for (let i = 0; i < n; i++) { if (fn()) return true; tick(1); } return fn(); };
    const free = (p, m = 30) => !isWallP(p.x - m, p.y - m) && !isWallP(p.x + m, p.y - m) && !isWallP(p.x - m, p.y + m) && !isWallP(p.x + m, p.y + m);
    // o から距離 d に近い、見通しが通って周りが床の位置（ずれは 25% まで）
    const spot = (o, d) => {
      let best = null, bd = d * 0.25;
      for (let ty = 0; ty < map.H; ty++) for (let tx = 0; tx < map.W; tx++) {
        const p = { x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE }, e = Math.abs(Math.sqrt(dist2(o, p)) - d);
        if (e <= bd && free(p) && los(o, p)) { bd = e; best = p; }
      }
      if (!best) throw new Error(`床が見つからない（距離 ${d}）`);
      return best;
    };
    // 周りが広い床にプレイヤーを置き直す
    const setup = f => {
      __t.jumpTo(f); enemies = []; hazards = []; eshots = []; pshots = [];
      const r = map.rooms.slice().sort((a, b) => b.w * b.h - a.w * a.h)[0];
      player.x = (r.x + r.w / 2) * TILE; player.y = (r.y + r.h / 2) * TILE;
      player.iframes = 0; player.dashT = 0; player.paralysis = 0; player.darkness = 0; player.chainPull = null;
      player.hp = player.maxHp = 1e7;
    };
    const spawn = (k, p, f) => { const e = makeEnemy(k, p.x, p.y, f, false); e.aggro = true; e.cd = 0; enemies.push(e); return e; };
    const real = () => { damagePlayer = __origDamage; };
    // 乱数を固定（ダメージの揺れ・会心をなくす）
    const fixed = fn => { const r = Math.random; Math.random = () => 0.5; try { return fn(); } finally { Math.random = r; } };
    // 迷宮の形は毎回変わるので、置き場所が無い形に当たったときだけ、別の形で最初からやり直す
    const run_ = (key, fn) => {
      for (let i = 0; ; i++) {
        try { out[key] = fn(); return; }
        catch (err) { if (i < 20 && /床が見つからない/.test(String(err))) continue; out[key] = { error: String(err && err.stack || err) }; return; }
      }
    };
    const hudShown = id => { updateHud(true); return !$(id).classList.contains('hidden'); };

    // --- task-02 ---
    run_('shield', () => { setup(12); __t.god(); return fixed(() => {
      const s = spawn('sentinel', spot(player, 80), 12); s.hp = s.maxHp = 1e9;
      s.ang = angTo(s, player); hitEnemy(s, 1); const front = 1e9 - s.hp;
      s.hp = 1e9; s.ang = angTo(s, player) + Math.PI; hitEnemy(s, 1); const back = 1e9 - s.hp;
      return { ratio: +(front / back).toFixed(3) };
    }); });
    run_('paralysis', () => { setup(13); real();
      spawn('jelly', spot(player, 60), 13);
      const hit = tickUntil(90, () => player.paralysis > 0);
      const hud = hudShown('paralysis');
      enemies = []; hazards = []; tick(75);
      return { hit, hud, cleared: player.paralysis === 0 && !hudShown('paralysis') };
    });
    run_('statue', () => { setup(16); __t.god();
      const st = spawn('statue', spot(player, 180), 16); const x0 = st.x, y0 = st.y;
      tick(60); const still = st.state === 'statue' && st.x === x0 && st.y === y0;
      const near = spot(st, 90); player.x = near.x; player.y = near.y;
      tick(5); const woke = st.state !== 'statue';
      return { still, woke };
    });
    run_('priest', () => { setup(14); __t.god();
      const pr = spawn('priest', spot(player, 250), 14); pr.cd = 3; pr.summonCd = 8;
      const ally = spawn('slime', spot(pr, 45), 14); ally.hp = ally.maxHp * 0.3; ally.spd = pr.spd = 0; // どちらかが歩いて、回復の範囲から出ないようにする
      tick(100); const healed = ally.hp >= ally.maxHp * 0.44;
      tick(180);
      const mins = enemies.filter(e => e.summoner === pr && e.hp > 0);
      return { healed, summoned: mins.length, minion: mins.every(m => m.minion && m.type === 'leech' && Math.abs(m.xp - ETYPES.leech.xp * xpMul(14) * 0.3) < 1e-6) };
    });

    // --- task-03 ---
    run_('hound', () => { setup(21);
      // 群れ（3〜5体）は部屋の中で近い床にまとめて置く → どの猟犬にも 4マス以内に仲間が2体以上いる
      let total = 0, lone = 0;
      for (let i = 0; i < 40; i++) {
        const hs = spawnFloorEnemies(21).filter(e => e.type === 'hound');
        total += hs.length;
        for (const h of hs) if (hs.filter(o => o !== h && dist2(o, h) <= (4 * TILE) ** 2).length < 2) lone++;
      }
      return { total, lone, ok: total > 0 && lone === 0 };
    });
    run_('houndLunge', () => { setup(21); __t.god();
      const h = spawn('hound', spot(player, 100), 21); h.cd = 0;
      const crouched = tickUntil(30, () => h.state === 'wind');
      const lunged = tickUntil(15, () => h.state === 'lunge');
      const h0 = __t.hits; tick(12);
      return { crouched, lunged, hit: __t.hits > h0 };
    });
    run_('wax', () => { setup(21); __t.god();
      const w = spawn('wax', spot(player, 60), 21); w.hp = 1; hitEnemy(w, 1);
      const pool = hazards.find(h => h.k === 'waxPool');
      if (!pool) return { pool: false };
      player.x = pool.x; player.y = pool.y; enemies = [];
      const h0 = __t.hits; tick(135);
      return { pool: true, r: pool.r, dmgRatio: +(pool.dmg / w.dmg).toFixed(3), hits: __t.hits - h0, gone: !hazards.some(h => h.k === 'waxPool') };
    });
    run_('shade', () => { setup(22); __t.god();
      const back = spot(player, 60); player.face = angTo(back, player);
      const sh = spawn('shade', spot(player, 200), 22);
      const faded = tickUntil(30, () => sh.state === 'fade');
      const hp0 = sh.hp; hitEnemy(sh, 100); const invuln = sh.hp === hp0;
      player.face = angTo(back, player);
      const appeared = tickUntil(30, () => sh.state === 'wind');
      const d = Math.sqrt(dist2(sh, player)), behind = Math.abs(angDiff(player.face + Math.PI, angTo(player, sh))) < 0.8;
      const h0 = __t.hits; tick(15);
      return { faded, invuln, appeared, near: d <= 80, behind, hit: __t.hits > h0 };
    });
    run_('prisoner', () => { setup(23); real();
      const pr = spawn('prisoner', spot(player, 220), 23);
      const d0 = Math.sqrt(dist2(pr, player));
      const caught = tickUntil(60, () => !!player.chainPull);
      tick(12);
      const d1 = Math.sqrt(dist2(pr, player));
      return { caught, pulled: Math.round(d0 - d1), free: !player.chainPull };
    });
    run_('moth', () => { setup(24); real();
      spawn('moth', spot(player, 60), 24);
      const hit = tickUntil(60, () => player.darkness > 0);
      const light = +(lightRadius() / player.stats.light).toFixed(3), hud = hudShown('darkness');
      enemies = []; hazards = []; tick(130);
      return { hit, light, hud, cleared: player.darkness === 0 && !hudShown('darkness') && lightRadius() === player.stats.light };
    });
    run_('obsidian', () => { setup(26); __t.god();
      const ratio = fixed(() => {
        const o = spawn('obsidian', spot(player, 150), 26), g = spawn('ghoul', spot(player, 150), 26);
        o.hp = o.maxHp = g.hp = g.maxHp = 1e9; hitEnemy(o, 1); hitEnemy(g, 1);
        return +((1e9 - o.hp) / (1e9 - g.hp)).toFixed(3);
      });
      enemies = [];
      const o = spawn('obsidian', spot(player, 60), 26);
      const h0 = __t.hits; tick(48);
      return { ratio, swings: __t.hits - h0, rested: o.state === 'idle' && o.cd > 2 };
    });
    run_('dark', () => { setup(30); __t.god();
      const b = bossRef; if (!b || b.type !== 'dark') return { error: '主6が出ていない' };
      enemies = [b]; b.state = 'walk';
      const order = []; b.pat = 0; for (let i = 0; i < 6; i++) { bossNextPattern(b); order.push(b.pattern); }
      const runPat = (i, phase) => { b.phase = phase; b.pat = i; hazards = []; eshots = []; bossNextPattern(b); for (const s of b.seq.slice()) s.fn(); };
      player.darkness = 0; runPat(0, 1); const darkness = player.darkness;
      runPat(1, 1); const arms1 = hazards.filter(h => h.k === 'circle').length;
      runPat(1, 2); const arms2 = hazards.filter(h => h.k === 'circle').length;
      runPat(2, 1); const ring1 = eshots.length;
      runPat(2, 2); const ring2 = eshots.length;
      runPat(3, 1); const shades = enemies.filter(e => e.summoner === b && e.type === 'shade' && e.minion).length;
      b.phase = 1;
      return { order: order.join(' → '), darkness, arms1, arms2, ring1, ring2, shades };
    });
    __t.god();
    return out;
  });
  const J = o => JSON.stringify(o);
  const okm = (key, fn) => !mech[key].error && fn(mech[key]);
  const dm = key => mech[key].error || J(mech[key]);
  check('鱗の番兵: 正面からの攻撃は半分になる', okm('shield', r => Math.abs(r.ratio - 0.5) < 0.01), dm('shield'));
  check('水母灯: 当たると痺れ、HP バーの下に表示、2秒で解ける', okm('paralysis', r => r.hit && r.hud && r.cleared), dm('paralysis'));
  check('錆びた騎士像: 離れていると動かず、近づくと起きる', okm('statue', r => r.still && r.woke), dm('statue'));
  check('溺れた司祭: 味方を回復し、沼蛭2体を呼ぶ（経験値3割）', okm('priest', r => r.healed && r.summoned === 2 && r.minion), dm('priest'));
  check('煤の猟犬: 3体以上の群れで置かれる', okm('hound', r => r.ok), dm('hound'));
  check('煤の猟犬: かがんでから飛びかかる', okm('houndLunge', r => r.crouched && r.lunged && r.hit), dm('houndLunge'));
  check('蝋人形: 倒すと蝋だまり（半径46・攻撃の0.4倍）が4秒、0.5秒ごとにダメージ', okm('wax', r => r.pool && r.r === 46 && r.dmgRatio === 0.4 && r.hits === 8 && r.gone), dm('wax'));
  check('影法師: 消えている間は無敵、背後に現れて斬る', okm('shade', r => r.faded && r.invuln && r.appeared && r.near && r.behind && r.hit), dm('shade'));
  check('鎖の囚人: 鎖が当たると囚人の方へ引き寄せられる', okm('prisoner', r => r.caught && r.pulled >= 80 && r.free), dm('prisoner'));
  check('灯消しの蛾: 鱗粉で暗闇（照らす範囲55%）、HP バーの下に表示、4秒で解ける', okm('moth', r => r.hit && r.light === 0.55 && r.hud && r.cleared), dm('moth'));
  check('黒曜の甲冑: 受けるダメージ70%、構えのあと3回振る', okm('obsidian', r => Math.abs(r.ratio - 0.7) < 0.01 && r.swings === 3 && r.rested), dm('obsidian'));
  check('主6 灯を呑むもの: 技の順番 闇 → 影の腕 → 全方位 → 呼ぶ → 影の腕', okm('dark', r => r.order === 'darkness → shadowArms → darkRing → summon → shadowArms → darkness'), dm('dark'));
  check('主6 灯を呑むもの: 闇6秒・影の腕5/7・弾の輪24/48・影法師2体', okm('dark', r => r.darkness === 6 && r.arms1 === 5 && r.arms2 === 7 && r.ring1 === 24 && r.ring2 === 48 && r.shades === 2), dm('dark'));

  // 7. 敵ごとに1体ずつ出して15秒戦わせる（エラーが出ないこと。攻撃が当たった回数も表示）
  const perType = await page.evaluate(() => {
    const out = [];
    for (const [k, d] of Object.entries(ETYPES)) {
      const f = d.from % 5 === 0 ? d.from + 1 : d.from;
      __t.jumpTo(f); enemies = []; hazards = []; eshots = [];
      player.mods.atk = 1; computeStats();
      const e = makeEnemy(k, player.x + 100, player.y, f, false); e.aggro = true; e.hp = e.maxHp = 1e9; enemies.push(e);
      __t.hits = 0; let error = null;
      try {
        for (let i = 0; i < 450; i++) {
          input.keys.clear(); input.atkKey = i % 60 < 20; readInput();
          update(1 / 30);
          if (i % 30 === 0) render(performance.now() + i * 33, 1 / 30);
          if (state === 'levelup') __t.skipLevelUps();
        }
      } catch (err) { error = String(err && err.stack || err); }
      out.push({ k, name: d.name, hits: __t.hits, error });
    }
    return out;
  });
  for (const r of perType) check(`敵 ${r.name}（${r.k}）: 15秒戦ってエラーなし`, !r.error, r.error || `攻撃が当たった回数 ${r.hits}`);
  if (SHOTS) {
    await page.evaluate(() => { __t.jumpTo(11); enemies = []; let i = 0; for (const k of Object.keys(ETYPES)) { enemies.push(makeEnemy(k, player.x - 260 + (i % 6) * 100, player.y - 120 + Math.floor(i / 6) * 90, 11, false)); i++; } player.stats.light = 900; });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(TMP, 'enemies.png') });
  }

  // 8. スマホ（タッチ操作・はみ出し）
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const mp = await m.newPage();
  mp.on('pageerror', e => pageErrors.push('スマホ: ' + e.message));
  await mp.goto(pathToFileURL(PAGE).href);
  await mp.waitForTimeout(600);
  const overflowBase = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth || [...document.querySelectorAll('.screen')].some(s => !s.classList.contains('hidden') && s.scrollWidth > s.clientWidth));
  check('スマホ: 灯台の画面が横にはみ出さない', !overflowBase);
  await mp.tap('#btnStart');
  await mp.waitForTimeout(300);
  await mp.evaluate(() => { while (run.pendingLv > 0) { state = 'levelup'; chooseCard(0); } });
  const cdp = await m.newCDPSession(mp);
  const x0 = await mp.evaluate(() => player.x);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 100, y: 600, id: 1 }] });
  for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 100 + i * 6, y: 600, id: 1 }] }); await mp.waitForTimeout(30); }
  await mp.waitForTimeout(500);
  const x1 = await mp.evaluate(() => player.x);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check('スマホ: 左側をなぞると移動する', x1 > x0 + 20, `${Math.round(x0)} → ${Math.round(x1)}`);
  const box = await mp.locator('#tbAtk').boundingBox();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 40, y: box.y + 40, id: 2 }] });
  await mp.waitForTimeout(120);
  const atk = await mp.evaluate(() => input.atk && player.atkCd > 0);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check('スマホ: 攻撃ボタンで攻撃する', atk);
  if (SHOTS) await mp.screenshot({ path: path.join(TMP, 'mobile.png') });

  // 9. 記録（灯火の欠片）: 途中で閉じても、2つのタブや2台で遊んでも消えず、二重にも増えない
  const openGame = async (c) => {
    const p = await c.newPage();
    p.on('pageerror', e => pageErrors.push('記録: ' + e.message));
    await p.goto(pathToFileURL(PAGE).href);
    await p.waitForTimeout(300);
    return p;
  };
  const rec = p => p.evaluate(() => ({ shards: meta.shards, best: meta.best, runs: meta.runs, hp: meta.up.hp || 0, atk: meta.up.atk || 0, note: !$('carried').classList.contains('hidden') }));
  const finish = (p, shards) => p.evaluate(n => { startRun(); run.shards = n; endRun('retreat'); $('btnResBack').click(); }, shards);
  const buy = (p, name) => p.evaluate(n => [...document.querySelectorAll('.up')].find(u => u.textContent.includes(n)).querySelector('button').click(), name);
  {
    const c = await browser.newContext(), p = await openGame(c);
    await p.evaluate(() => { startRun(); run.shards = 700; run.floor = 10; meta.best = 10; });
    await p.reload(); await p.waitForTimeout(300);
    const a = await rec(p);
    check('記録: 挑戦の途中で閉じても、欠片と最深記録が残り、知らせが出る', a.shards === 700 && a.best === 10 && a.runs === 1 && a.note, J(a));
    await p.reload(); await p.waitForTimeout(300);
    const b = await rec(p);
    check('記録: もう一度開いても二重に増えない', b.shards === 700 && b.runs === 1 && !b.note, J(b));
    await finish(p, 50);
    await p.reload(); await p.waitForTimeout(300);
    const d = await rec(p);
    check('記録: ふつうに終えた挑戦は1回だけ足される', d.shards === 750 && d.runs === 2 && !d.note, J(d));
    // 階を下りた時点でも保存する（閉じる知らせが来ないまま落ちたとき用）
    const saved = await p.evaluate(() => { startRun(); run.shards = 30; map.stairs = { x: player.x, y: player.y }; onStairs = true; descend(); return Object.values(JSON.parse(localStorage.getItem(SAVE_KEY)).open)[0]; });
    check('記録: 階を下りるたびに途中経過を保存する', saved && saved.floor === 2 && saved.shards >= 30, J(saved));
    await c.close();
  }
  {
    const c = await browser.newContext(), a = await openGame(c);
    await a.evaluate(() => { startRun(); run.shards = 300; writeLocal(); });
    const b = await openGame(c); // 途中のまま、同じ端末でもう1つ開く
    const b1 = await rec(b);
    await buy(b, '生命の灯');
    await a.evaluate(() => { run.shards = 500; endRun('retreat'); $('btnResBack').click(); });
    const a1 = await rec(a);
    check('記録: 2つのタブで開いても、二重に増えず買った強化も消えない', b1.shards === 300 && a1.shards === 490 && a1.runs === 1 && a1.hp === 0.5, `後のタブ ${J(b1)} → 先のタブ ${J(a1)}`);
    await c.close();
  }
  {
    let cloud = null, cloudRun = null; // 保存先は2つ: 記録（…/save）と、途中の挑戦（…/run）
    const device = async (legacy) => {
      const c = await browser.newContext();
      await c.exposeFunction('__cloudGet', k => (k.endsWith('/run') ? cloudRun : cloud));
      await c.exposeFunction('__cloudSet', (k, o) => { if (k.endsWith('/run')) cloudRun = o; else cloud = o; });
      await c.addInitScript(old => {
        if (old && !localStorage.getItem('lantern-labyrinth-save-v1')) localStorage.setItem('lantern-labyrinth-save-v1', JSON.stringify(old));
        window.claude = { use: async n => n === 'user' ? { id: async () => 'u1' } : { doc: k => ({
          get: async () => { const v = await window.__cloudGet(k); return { exists: !!v, data: () => v, metadata: { fromCache: !!window.__stale } }; },
          set: async o => { await window.__cloudSet(k, o); },
        }) } };
      }, legacy);
      return openGame(c);
    };
    const pc = await device(), phone = await device();
    await finish(phone, 500); await phone.waitForTimeout(150);
    await finish(pc, 100); await pc.waitForTimeout(150);
    check('記録: 2台で遊ぶと、両方の欠片が足される', cloud.shards === 600 && cloud.runs === 2, J(cloud));
    await buy(pc, '生命の灯'); await pc.waitForTimeout(150);
    await buy(phone, '鍛えた刃'); await phone.waitForTimeout(150);
    check('記録: 2台で別々に買った強化が、どちらも残る', cloud.shards === 580 && cloud.up.hp === 0.5 && cloud.up.atk === 0.5, J(cloud));
    await pc.reload(); await pc.waitForTimeout(300); await phone.reload(); await phone.waitForTimeout(300);
    const r1 = await rec(pc), r2 = await rec(phone);
    check('記録: 2台とも開き直すと同じ記録になり、増えも減りもしない', J(r1) === J(r2) && r1.shards === 580 && r1.runs === 2 && cloud.shards === 580, `${J(r1)} / ${J(r2)}`);
    // クラウドが古い控えしか返さないときは書き込まず、つながったら足す
    await pc.evaluate(() => { window.__stale = true; }); await finish(pc, 40); await pc.waitForTimeout(150);
    const held = cloud.shards, note = await pc.evaluate(() => $('syncNote').textContent);
    await pc.evaluate(() => { window.__stale = false; saveMeta(); }); await pc.waitForTimeout(150);
    check('記録: クラウドを確かめられない間は上書きせず、後で足す', held === 580 && note === 'この端末に保存' && cloud.shards === 620, `その間 ${held}・表示「${note}」→ 後 ${cloud.shards}`);
    // 直す前の版で保存した端末（合わせた記録なし）は、今までどおり新しい方を使う
    const old = await device({ v: 1, shards: 90, up: {}, best: 3, runs: 1, kills: 5, bosses: 0, updatedAt: 1000 });
    const r3 = await rec(old);
    check('記録: 前の版の古い保存が残る端末でも、クラウドの記録を使い二重に足さない', r3.shards === 620 && cloud.shards === 620, J(r3));
    // 残り1段の強化を両方で買ったら、余分に払った欠片を返す
    const refund = await pc.evaluate(() => { const cost = upCost(UPGRADES.find(u => u.key === 'revive'), 0), b = defaultMeta(); b.shards = 9000; const x = clone(b), y = clone(b); for (const o of [x, y]) { o.shards -= cost; o.up.revive = 1; } const m = mergeMeta(x, b, y); return { shards: m.shards + cost, revive: m.up.revive }; });
    check('記録: 両方で買って上限を超えた分は欠片で返す', refund.shards === 9000 && refund.revive === 1, J(refund));
    for (const p of [pc, phone, old]) await p.context().close();
  }
  {
    const c = await browser.newContext();
    await c.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('quota'); }; });
    const p = await openGame(c);
    await finish(p, 70); await finish(p, 30);
    const r = await rec(p);
    check('記録: 端末に保存できなくても、開いている間は欠片が正しく増える', r.shards === 100 && r.runs === 2, J(r));
    await c.close();
  }
  // 10. 灯守りの絵: 向きと動きに合うコマを選び、絵が無くても図形で動く
  {
    const c = await browser.newContext(), p = await openGame(c);
    const size = await p.evaluate(() => Object.fromEntries(Object.entries(ART).map(([k, im]) => [k, `${im.naturalWidth}x${im.naturalHeight}`])));
    check('絵: 灯守りの3枚を読み込む', size.player === '640x64' && size.player_front === '448x64' && size.player_back === '448x64', J(size));
    const got = await p.evaluate(() => {
      startRun(); input.mode = 'touch'; player.skills = { whirl: 1, dash: 1, bolt: 1 };
      const R = 0, L = Math.PI, D = Math.PI / 2, U = -Math.PI / 2;
      const at = (face, act) => { // その向きで動作を1つ始めた直後のコマ
        enemies = []; Object.assign(player, { face, tall: false, hp: 50, moving: false, walk: 0, dashT: 0, poseT: 0, swingT: 0, hurtT: 0 }); player.cds = { whirl: 0, dash: 0, bolt: 0 };
        if (act) act(); const f = playerFrame(player); return `${f.art}:${f.n}${f.flip ? '反転' : ''}`;
      };
      const walk = face => { const o = []; for (let i = 0; i < 4; i++) o.push(at(face, () => { player.moving = true; player.walk = i * 1.5 + 0.1; }).split(':')[1]); return o.join(''); };
      const o = {
        待機: [R, L, D, U].map(a => at(a)).join(' '), 歩き: walk(R) + ' ' + walk(D),
        構え: [R, D, U].map(a => at(a, swing)).join(' '), 攻撃: [R, D, U].map(a => at(a, () => { swing(); player.swingT = 0.1; })).join(' '),
        灯火弾: [R, D, U].map(a => at(a, () => useSkill('bolt'))).join(' '), 突進: [L, D, U].map(a => at(a, () => useSkill('dash'))).join(' '),
        旋風斬: at(U, () => useSkill('whirl')), 被弾: at(D, () => { player.iframes = 0; damagePlayer(1); }), やられ: at(U, () => { player.hp = 0; }),
      };
      const slant = tall => { player.tall = tall; player.face = Math.PI / 4; playerFrame(player); return player.tall; };
      player.hp = 50; o.斜め = `${slant(true)} ${slant(false)}`;
      return o;
    });
    const want = { 待機: 'player:0 player:0反転 player_front:0 player_back:0', 歩き: '1020 1020', 構え: 'player:3 player_front:3 player_back:3', 攻撃: 'player:4 player_front:4 player_back:4',
      灯火弾: 'player:8 player_front:6 player_back:6', 突進: 'player:5反転 player_front:5 player_back:5', 旋風斬: 'player:7', 被弾: 'player:6', やられ: 'player:9', 斜め: 'true false' };
    for (const k in want) check(`絵: 灯守りの${k}`, got[k] === want[k], got[k]);
    const drawn = await p.evaluate(() => {
      Object.assign(player, { hp: 50, face: 0, swingT: 0, hurtT: 0, poseT: 0, dashT: 0 }); state = 'pause';
      const arts = new Set(Object.values(ART)), hero = new Set(['player', 'player_front', 'player_back'].flatMap(k => [ART[k], ART[k + '_body'], ART[k + '_walk']])); // 灯守りの絵が1枚だけ描かれること。ほかの絵（階段・宝箱など）は迷宮の形で数が変わる
      let n = 0, all = 0; const org = ctx.drawImage; ctx.drawImage = function (im, ...a) { if (hero.has(im)) n++; if (arts.has(im)) all++; return org.call(this, im, ...a); };
      render(performance.now(), 0); const withArt = n; n = 0; { const keep = ART.player_body; delete ART.player_body; render(performance.now(), 0); ART.player_body = keep; } const old = n; all = 0; // 武器なしの体が読めなければ、剣を持った前の絵で描く
      const keep = { ...ART }; for (const k in ART) delete ART[k];
      let error = null; try { for (const a of [0, 1.6, 3.1, -1.6]) { player.face = a; render(performance.now(), 0); } } catch (e) { error = String(e); }
      const without = all; Object.assign(ART, keep); delete ctx.drawImage; return { withArt, old, without, error };
    });
    check('絵: 画面に絵で描き、絵が無いときは図形で描いてエラーなし', drawn.withArt === 1 && drawn.old === 1 && drawn.without === 0 && !drawn.error, J(drawn));
    await c.close();
  }
  // 11. 敵の絵: 実際の動きに合うコマを出し、当たると白く光り、倒れた姿を少し残す
  {
    const c = await browser.newContext(), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}; startRun(); input.mode = 'touch';
      __blank(map); carve(map, 18, 18, 24, 24); map.start = { x: 30.5 * TILE, y: 30.5 * TILE }; flowFrom = -1; // 部屋の広さに左右されないよう、広い床の真ん中で確かめる
      o.size = ART.z1_slime ? `${ART.z1_slime.naturalWidth}x${ART.z1_slime.naturalHeight}` : null;
      const put = (dx, dy = 0, elite = false) => { state = 'play'; hazards = []; fx = []; player.hp = player.maxHp = 1e6; player.iframes = 0; player.x = map.start.x; player.y = map.start.y; const e = makeEnemy('slime', player.x + dx, player.y + dy, 1, elite); e.hp = e.maxHp = 1e6; e.aggro = true; enemies = [e]; return e; };
      const seen = (e, sec) => { const s = new Set(); for (let i = 0; i < sec * 60; i++) { updateFlow(); updateEnemies(1 / 60); s.add(enemyFrame(e)); } return [...s].sort().join(''); };
      let e = put(110); o.walk = seen(e, 0.9); // 近づく間
      e = put(38); o.touch = seen(e, 1.2);     // 触れて体当たりする間
      e = put(110); hitEnemy(e, 1); o.hit = enemyFrame(e); updateEnemies(0.25); o.after = enemyFrame(e) !== 5;
      const flip = (dx, dy) => { const q = put(dx, dy); q.left = dx > 0; updateFlow(); updateEnemies(1 / 60); drawEnemy(q, 0); return q.left; };
      o.flip = [flip(80, 0), flip(-80, 0)].join(' ');
      e = put(80); e.left = true; e.ang = Math.PI / 2; drawEnemy(e, 0); o.keep = e.left; // 真下を向いても、向きは前のまま
      const used = fn => { const u = []; const org = ctx.drawImage; ctx.drawImage = function (im, ...a) { u.push(Object.values(ART).includes(im) ? '絵' : Object.values(ART_WHITE).includes(im) ? '白' : '他'); return org.call(this, im, ...a); }; try { fn(); } finally { delete ctx.drawImage; } return u.join(''); };
      e = put(80); o.normal = used(() => drawEnemy(e, 0)); e.flash = 0.05; o.flash = used(() => drawEnemy(e, 0));
      const s = [artScale(put(80)), artScale(put(80, 0, true))]; o.scale = s.map(v => v.toFixed(2)).join(' ');
      e = put(80); e.hp = 1; hitEnemy(e, 1); const body = fx.find(v => v.k === 'corpse'); o.corpse = !!body && used(drawCorpses); updateFx(0.8); o.gone = !fx.some(v => v.k === 'corpse');
      const keep = ART.z1_slime; delete ART.z1_slime; e = put(80); try { o.shape = used(() => drawEnemy(e, 0)) === ''; hitEnemy(Object.assign(e, { hp: 1 }), 1); o.shape = o.shape && !fx.some(v => v.k === 'corpse'); drawCorpses(); } catch (err) { o.shape = String(err); } ART.z1_slime = keep;
      const wind = put(110); wind.state = 'wind'; wind.hurtT = 0.2; o.wind = enemyFrame(wind); wind.state = 'lunge'; o.strike = enemyFrame(wind);
      { const near = put(60, 20), far = makeEnemy('slime', player.x + 60, player.y - 20, 1); enemies = [near, far]; const ys = [], org = drawEnemy; window.drawEnemy = q => { ys.push(q === near ? '手前' : '奥'); }; render(performance.now(), 0); window.drawEnemy = org; o.order = ys.join('→') + (enemies[0] === near ? '' : '（並びが変わった）'); }
      // 飛ぶ敵（骨蝙蝠）
      const bat = (dx, dy = 0, elite = false) => { put(dx, dy); const q = makeEnemy('bat', player.x + dx, player.y + dy, 1, elite); q.hp = q.maxHp = 1e6; q.aggro = true; enemies = [q]; return q; };
      const midY = fn => { let v = null; const org = ctx.drawImage, tr = ctx.translate; let ty = 0, sc = 1; const osc = ctx.scale; ctx.translate = function (x, y) { ty = y; return tr.call(this, x, y); }; ctx.scale = function (a, b) { sc = b; return osc.call(this, a, b); }; ctx.drawImage = function (im, ...a) { v = ty + (a[5] + a[7] / 2) * sc; return org.call(this, im, ...a); }; try { fn(); } finally { delete ctx.drawImage; delete ctx.translate; delete ctx.scale; } return v; };
      o.batSize = ART.z1_bat ? `${ART.z1_bat.naturalWidth}x${ART.z1_bat.naturalHeight}` : null;
      let b = bat(150); b.touchCd = 0.5; b.wob = 0; const fl = []; for (let i = 0; i < 4; i++) { b.wob = (i + 0.5) / 4; fl.push(enemyFrame(b)); } o.flap = fl.join('');
      b = bat(30); o.batTouch = seen(b, 1.2);
      b = bat(80); const y1 = midY(() => drawEnemy(b, 0)) - b.y; b = bat(80, 0, true); const y2 = midY(() => drawEnemy(b, 0)) - b.y; o.hover = `${y1.toFixed(2)} ${y2.toFixed(2)}`;
      b = bat(-60); const L = new Set(); for (let i = 0; i < 40; i++) { b.ang = Math.PI * i / 20; drawEnemy(b, 0); L.add(b.left); } o.face = [...L].join(' '); // 揺れても灯守り（右）を向いたまま
      b = bat(80); b.hp = 1; hitEnemy(b, 1); const c0 = midY(drawCorpses), at = b.y; updateFx(0.3); o.fall = `${(c0 - at).toFixed(1)} ${(midY(drawCorpses) - at).toFixed(1)}`;
      // 坑道の亡者（振りかぶってから引っかく）
      o.ghoulSize = ART.z1_ghoul ? `${ART.z1_ghoul.naturalWidth}x${ART.z1_ghoul.naturalHeight}` : null;
      const ghoul = (dx, dy = 0, elite = false) => { put(dx, dy); const q = makeEnemy('ghoul', player.x + dx, player.y + dy, 1, elite); q.hp = q.maxHp = 1e6; q.aggro = true; q.cd = 0; enemies = [q]; return q; };
      let g = ghoul(50); g.touchCd = 0.5; const run_ = []; let hitAt = null;
      for (let i = 0; i < 60; i++) { const h0 = player.hp; updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(g); if (run_[run_.length - 1] !== fr) run_.push(fr); if (hitAt === null && player.hp < h0 - 3) hitAt = fr; }
      o.ghoul = `${run_.join('')} 当たり${hitAt}`;
      g = ghoul(170); o.ghoulWalk = seen(g, 0.5);
      // 向きの印（fx_mark の 0 爪・1 盾）の、半径と向き
      const marksOf = q => { const a = [], org = stamp; stamp = (k, n, x, y, v = {}) => { if (k === 'fx_mark') a.push([...(n ? [n] : []), Math.round(v.s * SHEETS.fx_mark.r), +v.a.toFixed(2)]); return org(k, n, x, y, v); }; try { drawEnemy(q, 0); } finally { stamp = org; } return a; }, arcs = q => JSON.stringify(marksOf(q));
      g = ghoul(0, 50); g.state = 'wind'; g.ang = -1.57; const a1 = arcs(g); g.state = 'idle'; o.arc = `${a1} ${arcs(g)}`;
      const bars = q => { q.hp = q.maxHp / 2; const y = [], org = ctx.fillRect; ctx.fillRect = function (x, yy, w, h) { if (h === 4) y.push(yy); return org.call(this, x, yy, w, h); }; try { drawEnemy(q, 0); } finally { delete ctx.fillRect; } return +(y[0] - q.y).toFixed(1); };
      o.bar = [bars(put(80)), bars(ghoul(80)), bars(ghoul(80, 0, true))].join(' ');
      // 灯喰い（浮いて離れたまま弾を撃つ）
      o.casterSize = ART.z1_caster ? `${ART.z1_caster.naturalWidth}x${ART.z1_caster.naturalHeight}` : null;
      const caster = (dx, dy = 0) => { put(dx, dy); const q = makeEnemy('caster', player.x + dx, player.y + dy, 1); q.hp = q.maxHp = 1e6; q.aggro = true; eshots = []; enemies = [q]; return q; };
      let m = caster(250); m.cd = 0; const seq = []; let shotAt = null;
      for (let i = 0; i < 80; i++) { updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(m), k = fr === 1 || fr === 2 ? '移' : fr; if (seq[seq.length - 1] !== k) seq.push(k); if (shotAt === null && eshots.length) shotAt = fr; }
      o.caster = `${seq.join('')} 撃った時${shotAt}`;
      m = caster(400); m.cd = 9; o.casterMove = seen(m, 1.2);
      m = caster(200); m.wob = 0; o.casterY = [midY(() => drawEnemy(m, 0)) - m.y, barTop(m), barTop(bat(80))].map(v => v.toFixed(1)).join(' ');
      m = caster(300); const orb = enemyShot(m, Math.PI, 240, 1), y0 = orb.y, l0 = orb.lift; for (let i = 0; i < 24; i++) updateShots(1 / 60); o.orb = `${l0} ${orb.lift} ${Math.abs(orb.y - y0) < 0.01}`;
      m = caster(200); m.hp = 1; hitEnemy(m, 1); const r0 = midY(drawCorpses) - m.y; updateFx(0.3); o.robe = `${r0.toFixed(1)} ${(midY(drawCorpses) - m.y).toFixed(1)}`;
      // 岩殻（予告線のあと突進し、壁に当たると気絶する）
      o.bruteSize = ART.z1_brute ? `${ART.z1_brute.naturalWidth}x${ART.z1_brute.naturalHeight}` : null;
      const brute = (dx, dy = 0, elite = false) => { put(dx, dy); const q = makeEnemy('brute', player.x + dx, player.y + dy, 1, elite); q.hp = q.maxHp = 1e6; q.aggro = true; hazards = []; enemies = [q]; return q; };
      let w = brute(200); w.cd = 0; const bs = []; let line = false;
      for (let i = 0; i < 100; i++) { updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(w); if (bs[bs.length - 1] !== fr) bs.push(fr); if (fr === 3 && hazards.some(h => h.k === 'line')) line = true; if (w.state === 'idle' && bs.includes(4)) break; }
      o.brute = `${bs.join('').match(/34/)?.[0]} 予告線${line}`;
      w = brute(400); w.state = 'rush'; w.st = 0.6; w.ang = 0; let stun = null; for (let i = 0; i < 40; i++) { updateFlow(); updateEnemies(1 / 60); if (w.state === 'stun') { stun = enemyFrame(w); break; } } o.stun = stun;
      w = brute(260); w.cd = 9; o.bruteWalk = seen(w, 1.6);
      o.bruteScale = [artScale(w), artScale(brute(80, 0, true))].map(v => v.toFixed(3)).join(' ');
      // 火薬虫（近づくと膨らんで自爆する）
      o.beetleSize = ART.z1_beetle ? `${ART.z1_beetle.naturalWidth}x${ART.z1_beetle.naturalHeight}` : null;
      const beetle = dx => { put(dx); const q = makeEnemy('beetle', player.x + dx, player.y, 6); q.hp = q.maxHp = 1e6; q.aggro = true; hazards = []; fx = []; enemies = [q]; return q; };
      const left_ = () => { const v = fx.find(f => f.k === 'corpse'); return v ? `${v.n}コマ ${v.max}秒` : 'なし'; };
      let z = beetle(60); const zs = []; let blink = 0, early = 0;
      for (let i = 0; i < 90 && z.hp > 0; i++) { updateFlow(); updateEnemies(1 / 60); updateHazards(1 / 60); if (!z.fuse || z.hp <= 0) continue; const fr = enemyFrame(z); if (zs[zs.length - 1] !== fr) zs.push(fr); if (used(() => drawEnemy(z, 0)) === '白') { if (z.fuse.t > 0.58) blink++; else early++; } }
      o.beetle = `${zs.join('')} 点滅${blink > 3 && !early} 自爆${z.hp <= 0} ${left_()}`;
      z = beetle(60); for (let i = 0; i < 30; i++) { updateFlow(); updateEnemies(1 / 60); updateHazards(1 / 60); } z.hp = 1; hitEnemy(z, 1); o.beetleKilled = left_();
      z = beetle(250); o.beetleWalk = seen(z, 0.7);
      // 沼蛭（縮んでから飛びつく）
      const spawnAt = (type, dx, dy = 0) => { put(dx, dy); const q = makeEnemy(type, player.x + dx, player.y + dy, 11); q.hp = q.maxHp = 1e6; q.aggro = true; hazards = []; eshots = []; enemies = [q]; return q; };
      o.leechSize = ART.z2_leech ? `${ART.z2_leech.naturalWidth}x${ART.z2_leech.naturalHeight}` : null;
      let q = spawnAt('leech', 120); q.cd = 0; const ls = []; let bite = null, lArc = 0;
      for (let i = 0; i < 60; i++) { const h0 = player.hp; updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(q); if (ls[ls.length - 1] !== fr) ls.push(fr); if (bite === null && player.hp < h0) bite = fr; if (q.state === 'wind' && arcs(q) !== '[]') lArc++; }
      o.leech = `${ls.join('').match(/34/)?.[0]} 噛んだ時${bite} 弧${lArc > 5}`;
      q = spawnAt('leech', 300); q.cd = 9; o.leechWalk = seen(q, 1);
      // 鱗の番兵（盾で正面を守り、銛で突く）
      o.sentSize = ART.z2_sentinel ? `${ART.z2_sentinel.naturalWidth}x${ART.z2_sentinel.naturalHeight}` : null;
      q = spawnAt('sentinel', 80); q.cd = 0; const ss = []; let stab = null;
      for (let i = 0; i < 70; i++) { const h0 = player.hp; updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(q); if (ss[ss.length - 1] !== fr) ss.push(fr); if (stab === null && player.hp < h0) stab = fr; }
      o.sent = `${ss.join('').match(/34/)?.[0]} 当たり${stab}`;
      q = spawnAt('sentinel', 90); q.ang = -1.2; const sh = marksOf(q); o.shield = `${sh.length} ${sh[0]?.[0]} ${sh[0]?.[2]}`;
      const slap = side => { q = spawnAt('sentinel', 90); q.ang = side === '前' ? Math.PI : 0; hitEnemy(q, 1); return enemyFrame(q); }; o.guard = `前${slap('前')} 後ろ${slap('後ろ')}`;
      q = spawnAt('sentinel', 300); q.cd = 9; o.sentWalk = seen(q, 0.8);
      // 泡吹き（跳ねて動き、泡を3方向に吐く）
      o.toadSize = ART.z2_toad ? `${ART.z2_toad.naturalWidth}x${ART.z2_toad.naturalHeight}` : null;
      q = spawnAt('toad', 250); q.cd = 0; const ts = []; let spit = null, lifts = '';
      for (let i = 0; i < 60; i++) { updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(q); if (ts[ts.length - 1] !== fr) ts.push(fr); if (spit === null && eshots.length === 3) { spit = fr; lifts = [...new Set(eshots.map(v => v.lift))].join(); } }
      o.toad = `${ts.join('').match(/34/)?.[0]} 吐いた時${spit} 高さ${lifts}`;
      q = spawnAt('toad', 390); q.cd = 9; q.hopCd = 0.5; const hs = []; let top = 0;
      for (let i = 0; i < 75; i++) { updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(q); if (hs[hs.length - 1] !== fr) hs.push(fr); if (fr === 2) top = Math.max(top, artFootY(q) - (midY(() => drawEnemy(q, 0)) + 30)); }
      o.hop = `${hs.join('')} ${top.toFixed(0)}`;
      // 溺れた司祭（香炉を掲げて祈り、味方を回復するか沼蛭を呼ぶ）
      o.priestSize = ART.z2_priest ? `${ART.z2_priest.naturalWidth}x${ART.z2_priest.naturalHeight}` : null;
      const pray = summon => { q = spawnAt('priest', 260); q.summonCd = summon ? 0 : 99; q.cd = summon ? 99 : 0; const ally = makeEnemy('slime', q.x + 40, q.y, 11); ally.hp = ally.maxHp / 2; ally.spd = 0; if (!summon) enemies.push(ally); const seq = []; let at = null;
        for (let i = 0; i < 80; i++) { const h0 = ally.hp, n0 = enemies.length; updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(q), k = fr === 1 || fr === 2 ? '歩' : fr; if (seq[seq.length - 1] !== k) seq.push(k); if (at === null && (ally.hp > h0 || enemies.length > n0)) at = fr; } return `${seq.join('')} 発動${at}`; };
      o.priest = [pray(false), pray(true)].join(' / ');
      q = spawnAt('priest', 400); q.cd = 9; q.summonCd = 99; o.priestWalk = seen(q, 0.9);
      q = spawnAt('priest', 20); q.cd = 9; q.summonCd = 99; const hp0 = player.hp; const near_ = seen(q, 0.1); o.priestTouch = `${player.hp < hp0} ${near_.includes('4')}`;
      q = spawnAt('priest', 80); q.state = 'heal'; o.priestBar = +(artFootY(q) - 62 + 9 - (q.y + bars(q) + 4)).toFixed(1); // 香炉の上の端（④のコマの上から9ドット）と、棒（太さ4）の下の端のすき間
      q = spawnAt('priest', 80); q.hp = 1; hitEnemy(q, 1); o.priestDown = fx.find(v => v.k === 'corpse')?.n;
      // 騎士像（近づくまで像のふりをして、起きると大剣を薙ぐ）
      o.statueSize = ART.z2_statue ? `${ART.z2_statue.naturalWidth}x${ART.z2_statue.naturalHeight}` : null;
      q = spawnAt('statue', 200); o.statueStill = seen(q, 1); q.x = player.x + 100; q.cd = 0; const st = []; let cut = null;
      for (let i = 0; i < 95; i++) { const h0 = player.hp; updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(q); if (st[st.length - 1] !== fr) st.push(fr); if (cut === null && player.hp < h0) cut = fr; }
      o.statue = `${st.join('')} 当たり${cut}`;
      q = spawnAt('statue', 200); hitEnemy(q, 1); o.statueHit = [enemyFrame(q)]; q.state = 'idle'; q.cd = 9; q.hurtT = 0.2; q.touchCd = 0.8; o.statueHit.push(enemyFrame(q), used(() => drawEnemy(q, 0)));
      q = spawnAt('statue', 380); q.state = 'idle'; q.cd = 9; o.statueWalk = seen(q, 1.2);
      { q = spawnAt('statue', 0, 90); q.ang = -1.57; q.state = 'wind'; o.statueArc = arcs(q); q.state = 'idle'; o.statueArc += ' ' + arcs(q); }
      q = spawnAt('statue', 80); q.hp = 1; hitEnemy(q, 1); o.statueDown = fx.find(v => v.k === 'corpse')?.n;
      // 影法師（煙になって消え、背後に現れて斬る）
      o.shadeSize = ART.z3_shade ? `${ART.z3_shade.naturalWidth}x${ART.z3_shade.naturalHeight}` : null;
      q = spawnAt('shade', 200); q.cd = 0; const sd = []; let slit = null, low = 1;
      for (let i = 0; i < 65; i++) { const h0 = player.hp; updateFlow(); updateEnemies(1 / 60); const k = { fade: '消', wind: '現' }[q.state] ?? '', v = k + enemyFrame(q); if (sd[sd.length - 1] !== v) sd.push(v); if (slit === null && player.hp < h0) slit = enemyFrame(q);
        if (q.state === 'fade') { const org = ctx.drawImage; ctx.drawImage = function (...a) { low = Math.min(low, ctx.globalAlpha); return org.apply(this, a); }; try { drawEnemy(q, 0); } finally { delete ctx.drawImage; } } }
      o.shade = `${sd.join(' ')} 当たり${slit} 薄さ${low < 0.1}`;
      q = spawnAt('shade', 380); q.cd = 9; o.shadeWalk = seen(q, 0.8);
      q = spawnAt('shade', 0, 60); q.ang = -1.57; q.state = 'wind'; o.shadeArc = arcs(q); q.state = 'idle'; o.shadeArc += ' ' + arcs(q);
      { const rim = s2 => { q = spawnAt('shade', 80); q.state = s2; q.st = 0.3; return used(() => drawEnemy(q, 0)); }; o.shadeRim = [rim('idle'), rim('wind'), rim('fade'), used(() => drawEnemy(spawnAt('ghoul', 80), 0)), ctx.globalAlpha].join(' '); }
      q = spawnAt('shade', 80); q.hp = 1; hitEnemy(q, 1); o.shadeDown = fx.find(v => v.k === 'corpse')?.n;
      // 煤の猟犬（駆け寄り、かがんでから飛びかかる）
      o.houndSize = ART.z3_hound ? `${ART.z3_hound.naturalWidth}x${ART.z3_hound.naturalHeight}` : null;
      q = spawnAt('hound', 110); q.cd = 0; const hd = []; let fang = null, hArc = 0;
      for (let i = 0; i < 40; i++) { const h0 = player.hp; updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(q); if (hd[hd.length - 1] !== fr) hd.push(fr); if (fang === null && player.hp < h0) fang = fr; if (arcs(q) !== '[]') { if (q.state === 'wind') hArc++; else hArc = -99; } }
      o.hound = `${hd.join('')} 噛んだ時${fang} 弧${hArc > 5}`;
      q = spawnAt('hound', 380); q.cd = 9; o.houndRun = seen(q, 0.8); q = spawnAt('hound', 28); q.cd = 9; q.touchCd = 0.5; o.houndRun += ' ' + seen(q, 0.1);
      o.houndBar = bars(spawnAt('hound', 80));
      q = spawnAt('hound', 80); q.hp = 1; hitEnemy(q, 1); o.houndDown = fx.find(v => v.k === 'corpse')?.n;
      // 蝋人形（両腕を振り上げて叩きつけ、倒れると燃える蝋だまりになる）
      o.waxSize = ART.z3_wax ? `${ART.z3_wax.naturalWidth}x${ART.z3_wax.naturalHeight}` : null;
      q = spawnAt('wax', 60); q.cd = 0; const wx = []; let slam = null, wArc = 0;
      for (let i = 0; i < 60; i++) { const h0 = player.hp; updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(q); if (wx[wx.length - 1] !== fr) wx.push(fr); if (slam === null && player.hp < h0) slam = fr; if (arcs(q) !== '[]') { if (q.state === 'wind') wArc++; else wArc = -99; } }
      o.wax = `${wx.join('')} 当たり${slam} 弧${wArc > 20}`;
      q = spawnAt('wax', 380); q.cd = 9; o.waxWalk = seen(q, 1.2);
      q = spawnAt('wax', 80); q.state = 'wind'; o.waxBar = +(artFootY(q) - 62 + 12 - (q.y + bars(q) + 4)).toFixed(1); // 振り上げた手の上の端（④のコマの上から12ドット）と、棒の下の端のすき間
      { q = spawnAt('wax', 200); q.hp = 1; hitEnemy(q, 1); const body = () => fx.some(v => v.k === 'corpse' && v.n === 6), pool = () => hazards.some(h => h.k === 'waxPool'), log = []; for (let i = 0; i < 250; i++) { updateHazards(1 / 60); updateFx(1 / 60); if (i % 60 === 0 || i === 249) log.push(`${+body()}${+pool()}`); } o.waxDown = log.join(' '); }
      // 鎖の囚人（鎖を振り回してから投げ、当たると引き寄せる）
      o.prisSize = ART.z3_prisoner ? `${ART.z3_prisoner.naturalWidth}x${ART.z3_prisoner.naturalHeight}` : null;
      { const links = [], org = drawChain; window.drawChain = (x, y, x2, y2) => links.push([x, y, x2, y2]); const throwAt = (dx, elite) => { put(dx); q = makeEnemy('prisoner', player.x + dx, player.y, 11, elite); q.hp = q.maxHp = 1e6; q.aggro = true; q.cd = 0; hazards = []; eshots = []; player.chainPull = null; enemies = [q]; };
        throwAt(200); const out = new Set(), wait = new Set(), pull = new Set(); let far = 0, end = 0, n = 0;
        for (let i = 0; i < 100; i++) { updateFlow(); updateEnemies(1 / 60); updateShots(1 / 60); if (player.chainPull && (player.chainPull.t -= 1 / 60) <= 0) player.chainPull = null; const fr = enemyFrame(q), s2 = eshots.find(v => v.chain), pl = !!player.chainPull; if (q.state === 'wind') wait.add(fr); if (s2) out.add(fr); if (pl) pull.add(fr);
          drawEnemy(q, 0); links.length = 0; drawShots(); if (s2 || pl) { n++; const l = links[0]; far = Math.max(far, Math.hypot(l[0] - (q.x - 27), l[1] - (q.y - 18))); end = Math.max(end, s2 ? Math.hypot(l[2] - s2.x, l[3] - (s2.y - s2.lift)) : Math.hypot(l[2] - player.x, l[3] - player.y)); } }
        o.pris = `構え${[...wait].join()} 飛ぶ間${[...out].join()} 引く間${[...pull].join()} その後${enemyFrame(q)}`; o.prisChain = `${n > 15} ${far.toFixed(1)} ${end.toFixed(1)}`;
        throwAt(-200, true); for (let i = 0; i < 45; i++) { updateFlow(); updateEnemies(1 / 60); } drawEnemy(q, 0); links.length = 0; drawShots(); o.prisChain += ' ' + (links[0] ? `${(links[0][0] - q.x).toFixed(1)} ${(links[0][1] - q.y).toFixed(1)}` : 'なし'); window.drawChain = org; eshots = []; player.chainPull = null; }
      q = spawnAt('prisoner', 390); q.cd = 9; o.prisWalk = seen(q, 0.9);
      q = spawnAt('prisoner', 200); q.state = 'wind'; o.prisBar = +(artFootY(q) - 62 + 5 - (q.y + bars(q) + 4)).toFixed(1); // 掲げた鎖の上の端（④のコマの上から5ドット）と、棒の下の端のすき間
      q = spawnAt('prisoner', 80); q.hp = 1; hitEnemy(q, 1); o.prisDown = fx.find(v => v.k === 'corpse')?.n;
      // 黒曜の甲冑（斧を担いでから、3回続けて振り下ろす）
      o.obsSize = ART.z3_obsidian ? `${ART.z3_obsidian.naturalWidth}x${ART.z3_obsidian.naturalHeight}` : null;
      q = spawnAt('obsidian', 70); q.cd = 0; const ob = [], cuts = []; let oArc = 0, oOff = 0;
      for (let i = 0; i < 95; i++) { player.iframes = 0; const n0 = slashes.length; updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(q); if (ob[ob.length - 1] !== fr) ob.push(fr); if (slashes.length > n0) cuts.push(fr); if (arcs(q) !== '[]') { if (q.state === 'wind' || q.state === 'swing') oArc++; else oOff++; } }
      o.obs = `${ob.join('')} 斬る時${cuts.join('')} 弧${oArc > 50 && !oOff}`;
      q = spawnAt('obsidian', 200); q.cd = 9; hitEnemy(q, 1); q.hurtT = 0.2; q.touchCd = 0.8; o.obsHit = [enemyFrame(q), used(() => drawEnemy(q, 0))];
      q = spawnAt('obsidian', 390); q.cd = 9; o.obsWalk = seen(q, 2.2);
      q = spawnAt('obsidian', 200); q.state = 'wind'; o.obsBar = +(artFootY(q) - 94 + 9 - (q.y + bars(q) + 4)).toFixed(1); // 担いだ斧の上の端（④のコマの上から9ドット。足元は94）と、棒の下の端のすき間
      q = spawnAt('obsidian', 80); q.hp = 1; hitEnemy(q, 1); o.obsDown = fx.find(v => v.k === 'corpse')?.n;
      // 灯消しの蛾（羽ばたいて近づき、羽を広げてから鱗粉をまく）
      o.mothSize = ART.z3_moth ? `${ART.z3_moth.naturalWidth}x${ART.z3_moth.naturalHeight}` : null;
      q = spawnAt('moth', 90); q.cd = 0; q.touchCd = 0.5; player.darkness = 0; const mt = [], mwarn = new Set(); let dust = null;
      for (let i = 0; i < 70; i++) { updateFlow(); updateEnemies(1 / 60); if (q.telegraph && i === 10) hitEnemy(q, 1); updateHazards(1 / 60); const fr = enemyFrame(q), k = fr < 3 ? '羽' : fr; if (mt[mt.length - 1] !== k) mt.push(k); if (q.telegraph) mwarn.add(fr); if (dust === null && player.darkness > 0) dust = fr; }
      o.moth = `${mt.join('')} 予告中${[...mwarn].join()} 暗くなった時${dust}`; player.darkness = 0;
      q = spawnAt('moth', 300); q.cd = 9; o.mothFlap = [0, 1, 2, 3].map(i => { q.wob = (i + 0.5) / 2.5; return enemyFrame(q); }).join('');
      q = spawnAt('moth', 20); q.cd = 9; q.touchCd = 0.8; o.mothTouch = enemyFrame(q) < 3;
      q = spawnAt('moth', 200); q.wob = 0; o.mothY = [midY(() => drawEnemy(q, 0)) - q.y, barTop(q)].map(v => v.toFixed(1)).join(' ');
      q = spawnAt('moth', 200); q.hp = 1; hitEnemy(q, 1); { const f = fx.find(v => v.k === 'corpse'), g0 = q.y + q.r * 0.9, y0 = f ? midY(drawCorpses) + 30 - g0 : NaN; updateFx(0.3); o.mothDown = f ? `${f.n} ${y0.toFixed(1)} ${(midY(drawCorpses) + 30 - g0).toFixed(1)}` : 'なし'; }
      // 水母灯（漂って近づき、光ってから放電して痺れさせる）
      o.jellySize = ART.z2_jelly ? `${ART.z2_jelly.naturalWidth}x${ART.z2_jelly.naturalHeight}` : null;
      q = spawnAt('jelly', 60); q.cd = 0; player.paralysis = 0; const js = []; let shock = null, warn = new Set();
      for (let i = 0; i < 70; i++) { updateFlow(); updateEnemies(1 / 60); if (q.telegraph && i === 10) hitEnemy(q, 1); updateHazards(1 / 60); const fr = enemyFrame(q), k = fr < 3 ? '漂' : fr; if (js[js.length - 1] !== k) js.push(k); if (q.telegraph) warn.add(fr); if (shock === null && player.paralysis > 0) shock = fr; }
      o.jelly = `${js.join('')} 予告中${[...warn].join()} 痺れた時${shock}`; player.paralysis = 0;
      q = spawnAt('jelly', 300); q.cd = 9; q.wob = 0; const umb = []; for (let i = 0; i < 110; i++) { updateFlow(); updateEnemies(1 / 60); const fr = enemyFrame(q); if (umb[umb.length - 1] !== fr) umb.push(fr); } o.umbrella = umb.join('');
      q = spawnAt('jelly', 200); q.wob = 0; o.jellyY = [midY(() => drawEnemy(q, 0)) - q.y, barTop(q)].map(v => v.toFixed(1)).join(' ');
      q = spawnAt('jelly', 200); q.hp = 1; hitEnemy(q, 1); const jf = fx.find(v => v.k === 'corpse'), ground = q.y + q.r * 0.9, bottom = () => midY(drawCorpses) + 30; const f0 = jf ? bottom() - ground : NaN; updateFx(0.3); o.jellyDown = jf ? `${jf.n} ${f0.toFixed(1)} ${(bottom() - ground).toFixed(1)}` : 'なし';
      return o;
    });
    check('敵の絵: 黒曜の甲冑は、担いでから振り下ろすのを2回くり返し、3撃目は地面に叩きつける', r.obsSize === '672x96' && /^343435[012]/.test(r.obs) && / 斬る時445 弧true$/.test(r.obs), `${r.obsSize} ${r.obs}`);
    check('敵の絵: 黒曜の甲冑は、斬られても体は動じず白く光るだけ', J(r.obsHit) === '[0,"白"]', J(r.obsHit));
    check('敵の絵: 黒曜の甲冑は左右の足を入れ替えて歩く', r.obsWalk === '012', r.obsWalk);
    check('敵の絵: 黒曜の甲冑が担いだ斧は、HPの棒に隠れない', r.obsBar >= 0, `すき間 ${r.obsBar}`);
    check('敵の絵: 黒曜の甲冑は倒れると、ばらばらに崩れる', r.obsDown === 6, String(r.obsDown));
    check('敵の絵: 灯消しの蛾は、予告の間ずっと羽を広げて目玉模様を見せ、暗くした瞬間に打ち下ろす', r.mothSize === '448x64' && /^羽?34羽/.test(r.moth) && / 予告中3 暗くなった時4$/.test(r.moth), `${r.mothSize} ${r.moth}`);
    check('敵の絵: 灯消しの蛾は、羽を 上→水平→下→水平 と動かして飛ぶ', r.mothFlap === '0121', r.mothFlap);
    check('敵の絵: 灯消しの蛾は、触れただけでは鱗粉を出さない', r.mothTouch === true, String(r.mothTouch));
    check('敵の絵: 灯消しの蛾は浮いていて、HPの棒は羽の上に出る', r.mothY === '-16.0 -50.0', r.mothY);
    check('敵の絵: 灯消しの蛾は倒れると、羽が破れて地面に落ちる', r.mothDown === '6 -16.0 0.0', r.mothDown);
    check('敵の絵: 鎖の囚人は、鎖を振り回してから投げ、鎖が戻るまで腕を伸ばしている', r.prisSize === '448x64' && r.pris === '構え3 飛ぶ間4 引く間4 その後0', `${r.prisSize} ${r.pris}`);
    check('敵の絵: 鎖の囚人の鎖は、伸ばした腕の先から、鎖の先の重りか灯守りまでつながる', r.prisChain === 'true 0.0 0.0 33.8 -22.5', r.prisChain);
    check('敵の絵: 鎖の囚人は左右の足を入れ替えて歩く', r.prisWalk === '012', r.prisWalk);
    check('敵の絵: 鎖の囚人が掲げた鎖は、HPの棒に隠れない', r.prisBar >= 0, `すき間 ${r.prisBar}`);
    check('敵の絵: 鎖の囚人は倒れると、うつ伏せに倒れる', r.prisDown === 6, String(r.prisDown));
    check('敵の絵: 蝋人形は、両腕を振り上げてから叩きつけ、叩く向きを弧で示す', r.waxSize === '448x64' && /^34/.test(r.wax) && / 当たり4 弧true$/.test(r.wax), `${r.waxSize} ${r.wax}`);
    check('敵の絵: 蝋人形は左右の足を入れ替えて歩く', r.waxWalk === '012', r.waxWalk);
    check('敵の絵: 蝋人形が振り上げた手は、HPの棒に隠れない', r.waxBar >= 0, `すき間 ${r.waxBar}`);
    check('敵の絵: 蝋人形の溶けた姿は、蝋だまりが燃えている間だけ残る', r.waxDown === '11 11 11 11 00 00', r.waxDown);
    check('敵の絵: 煤の猟犬は、かがんでから飛びかかり、飛びかかる向きを弧で示す', r.houndSize === '448x64' && /^34/.test(r.hound) && / 噛んだ時4 弧true$/.test(r.hound), `${r.houndSize} ${r.hound}`);
    check('敵の絵: 煤の猟犬は、立ち姿をはさまずに駆け、止まると立つ', r.houndRun === '12 0', r.houndRun);
    check('敵の絵: 煤の猟犬のHPの棒は、低い背中のすぐ上に出る', r.houndBar === -27, String(r.houndBar));
    check('敵の絵: 煤の猟犬は倒れると、煤の山になる', r.houndDown === 6, String(r.houndDown));
    check('敵の絵: 影法師は、煙になって薄れて消え、煙から現れて、斬る瞬間に刃を突き出す', r.shadeSize === '448x64' && /^(0 )?消3 現3 4 [012]/.test(r.shade) && /当たり4 薄さtrue$/.test(r.shade), `${r.shadeSize} ${r.shade}`);
    check('敵の絵: 影法師は左右の足を入れ替えて歩く', r.shadeWalk === '012', r.shadeWalk);
    check('敵の絵: 影法師は、現れてから斬るまでの間だけ、斬る向きを弧で示す', r.shadeArc === '[[38,-1.57]] []', r.shadeArc);
    check('敵の絵: 影法師は、床に埋もれないように細くふちどり、消える間は外す', r.shadeRim === '他他他絵 他他他絵他 絵 絵 1', r.shadeRim);
    check('敵の絵: 影法師は倒れると、霧になって散る', r.shadeDown === 6, String(r.shadeDown));
    check('敵の絵: 騎士像は、離れている間は像のまま動かず、近づくと 起動→構え→攻撃 と変わる', r.statueSize === '672x96' && r.statueStill === '0' && /^12?45/.test(r.statue) && / 当たり5$/.test(r.statue), `${r.statueSize} 像${r.statueStill} ${r.statue}`);
    check('敵の絵: 騎士像は斬られると起き、斬られても体は動じず白く光るだけ', J(r.statueHit) === '[1,2,"白"]', J(r.statueHit));
    check('敵の絵: 騎士像は左右の足を入れ替えて歩く', r.statueWalk === '23', r.statueWalk);
    check('敵の絵: 騎士像は、構えの間だけ、薙ぎ払う範囲の向きを弧で示す', r.statueArc === '[[40,-1.98],[40,-1.16]] []', r.statueArc);
    check('敵の絵: 騎士像は倒れると、ばらばらに崩れる', r.statueDown === 6, String(r.statueDown));
    check('敵の絵: 水母灯は、予告の間ずっと光り、痺れさせた瞬間に放電する', r.jellySize === '448x64' && r.jelly === '34漂 予告中3 痺れた時4', `${r.jellySize} ${r.jelly}`);
    check('敵の絵: 水母灯は、傘を 開く→半分→閉じる→半分 と動かして漂う', r.umbrella === '021202', r.umbrella);
    check('敵の絵: 水母灯は浮いていて、HPの棒は傘の上に出る', r.jellyY === '-18.0 -47.0', r.jellyY);
    check('敵の絵: 水母灯は倒れると、しぼんで地面に落ちる', r.jellyDown === '6 -18.0 0.0', r.jellyDown);
    check('敵の絵: 溺れた司祭は、香炉を掲げて祈り、回復した時・沼蛭を呼んだ時に光る', r.priestSize === '448x64' && /34.* 発動4 \/ .*34.* 発動4$/.test(r.priest), `${r.priestSize} ${r.priest}`);
    check('敵の絵: 溺れた司祭は左右の足を入れ替えて歩く', r.priestWalk === '012', r.priestWalk);
    check('敵の絵: 溺れた司祭は、触れただけでは術の光を出さない', r.priestTouch === 'true false', r.priestTouch);
    check('敵の絵: 溺れた司祭が掲げた香炉は、HPの棒に隠れない', r.priestBar >= 0, `すき間 ${r.priestBar}`);
    check('敵の絵: 溺れた司祭は倒れると、水になって崩れる', r.priestDown === 6, String(r.priestDown));
    check('敵の絵: 泡吹きは、喉をふくらませてから吐き、泡は口の高さから出る', r.toadSize === '448x64' && r.toad === '34 吐いた時4 高さ13', `${r.toadSize} ${r.toad}`);
    check('敵の絵: 泡吹きは、身をかがめてから弧を描いて跳ぶ', r.hop === '0120 10', r.hop);
    check('敵の絵: 鱗の番兵は、銛を引く→突くとコマが変わり、当たるのは突いたコマ', r.sentSize === '448x64' && r.sent === '34 当たり4', `${r.sentSize} ${r.sent}`);
    check('敵の絵: 鱗の番兵は、盾の向きを弧で示す', r.shield === '1 1 -1.2', r.shield);
    check('敵の絵: 鱗の番兵は、盾で受けると動じず、後ろから斬るとのけぞる', r.guard === '前0 後ろ5', r.guard);
    check('敵の絵: 鱗の番兵は左右の足を入れ替えて歩く', r.sentWalk === '012', r.sentWalk);
    check('敵の絵: 沼蛭は、縮む→飛びつくとコマが変わり、飛びつく向きを弧で示す', r.leechSize === '336x48' && r.leech === '34 噛んだ時4 弧true', `${r.leechSize} ${r.leech}`);
    check('敵の絵: 沼蛭は伸び縮みして這う', r.leechWalk === '12', r.leechWalk);
    check('敵の絵: 火薬虫は、膨らみ始め→最大と変わり、直前に点滅して破裂する', r.beetleSize === '336x48' && r.beetle === '34 点滅true 自爆true 6コマ 0.3秒', `${r.beetleSize} ${r.beetle}`);
    check('敵の絵: 火薬虫は、爆発の前に倒すとひっくり返る（破裂の姿にならない）', r.beetleKilled === '5コマ 0.7秒', r.beetleKilled);
    check('敵の絵: 火薬虫は左右の足を入れ替えて歩く', r.beetleWalk === '012', r.beetleWalk);
    check('敵の絵: 岩殻は、予告線と一緒に構え、突進のコマに変わる', r.bruteSize === '672x96' && r.brute === '34 予告線true', `${r.bruteSize} ${r.brute}`);
    check('敵の絵: 岩殻は、壁に当たるとひっくり返る', r.stun === 5, String(r.stun));
    check('敵の絵: 岩殻は左右の足を入れ替えて歩く', r.bruteWalk === '012', r.bruteWalk);
    check('敵の絵: 岩殻は少し縮めて描き、精鋭は1.25倍', r.bruteScale === '0.780 0.975', r.bruteScale);
    check('敵の絵: 灯喰いは、構えてから、撃った瞬間に攻撃のコマになる', r.casterSize === '448x64' && /34/.test(r.caster) && /撃った時4$/.test(r.caster), `${r.casterSize} ${r.caster}`);
    check('敵の絵: 灯喰いは動く間、ローブをなびかせる', r.casterMove === '12', r.casterMove);
    check('敵の絵: 灯喰いは浮いていて、HPの棒は頭の上に出る', r.casterY === '-15.0 -44.0 -32.0', r.casterY);
    check('敵の絵: 灯喰いの弾は手の高さから出て、当たる位置は変わらない', r.orb === '24 0 true', r.orb);
    check('敵の絵: 灯喰いは倒れると、ローブが地面に落ちる', r.robe === '-32.4 -17.4', r.robe);
    check('敵の絵: 坑道の亡者は、構え→攻撃の順にコマが変わり、当たるのは攻撃のコマ', r.ghoulSize === '448x64' && /34.* 当たり4$/.test(r.ghoul), `${r.ghoulSize} ${r.ghoul}`);
    check('敵の絵: 坑道の亡者は左右の足を入れ替えて歩く', r.ghoulWalk === '012', r.ghoulWalk);
    check('敵の絵: 坑道の亡者は、構えの間だけ引っかく向きを弧で示す', r.arc === '[[38,-1.57]] []', r.arc);
    check('敵の絵: HPの棒は、背の高い絵では頭の上に出る', r.bar === '-27 -37.6 -45', r.bar);
    check('敵の絵: 下にいる敵ほど手前に描く', r.order === '奥→手前', r.order);
    check('敵の絵: 骨蝙蝠の絵を読み込み、上・中・下・中と羽ばたく', r.batSize === '336x48' && r.flap === '0121', `${r.batSize} ${r.flap}`);
    check('敵の絵: 骨蝙蝠も、触れると構えと攻撃のコマになる', /3/.test(r.batTouch) && /4/.test(r.batTouch), r.batTouch);
    check('敵の絵: 骨蝙蝠は体が浮いていて、精鋭は大きさに合わせて高くなる', r.hover === '-9.00 -11.25', r.hover);
    check('敵の絵: 骨蝙蝠は揺れて進んでも、灯守りの方を向いたまま', r.face === 'false', r.face);
    check('敵の絵: 骨蝙蝠は倒れると地面に落ちる', r.fall === '-9.0 0.0', r.fall);
    check('敵の絵: 灰泥の絵を読み込む', r.size === '336x48', r.size);
    check('敵の絵: 近づく間は移動、触れると攻撃と構えのコマになる', r.walk === '0123' || r.walk === '012' ? /4/.test(r.touch) && /3/.test(r.touch) : false, `移動 ${r.walk}・接触 ${r.touch}`);
    check('敵の絵: 当たると被弾のコマになり、すぐ戻る', r.hit === 5 && r.after, J([r.hit, r.after]));
    check('敵の絵: 構えと攻撃のコマは、被弾より優先する', r.wind === 3 && r.strike === 4, J([r.wind, r.strike]));
    check('敵の絵: 灯守りのいる方を向き、真下を向いても裏返らない', r.flip === 'true false' && r.keep === true, `${r.flip} ${r.keep}`);
    check('敵の絵: 当たった瞬間は白い絵、精鋭は1.25倍', r.normal === '絵' && r.flash === '白' && r.scale === '1.00 1.25', `${r.normal} ${r.flash} ${r.scale}`);
    check('敵の絵: 倒れた姿を残してから消える', r.corpse === '絵' && r.gone, J([r.corpse, r.gone]));
    check('敵の絵: 絵が無いときは図形で描く', r.shape === true, String(r.shape));
    await c.close();
  }
  // 12. 主の絵: 技ごとに決めたコマを出し、怒ると吠えて、体が光る
  {
    const c = await browser.newContext(), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}; startRun(); o.size = ART.boss1_golem ? `${ART.boss1_golem.naturalWidth}x${ART.boss1_golem.naturalHeight}` : null;
      const enter = f => { run.floor = f; state = 'play'; startFloor(); player.hp = player.maxHp = 1e9; const a = map.arena; player.x = (a.cx + 0.5) * TILE; player.y = (a.y + a.h - 4) * TILE; wakeBoss(); const b = bossRef; b.hp = b.maxHp = 1e9; b.phase = 1; return b; };
      const tick = n => { for (let i = 0; i < n; i++) { state = 'play'; run.pendingLv = 0; player.paralysis = 0; updateFlow(); updateEnemies(1 / 60); updateShots(1 / 60); updateHazards(1 / 60); updateFx(1 / 60); } };
      let b = enter(5); const seen = {};
      const watch = sec => { for (let i = 0; i < sec * 60; i++) { tick(1); const key = b.state === 'seq' ? b.pattern : b.state; (seen[key] = seen[key] || new Set()).add(b.roarT > 0 && !['aim', 'rush'].includes(b.state) ? 'R' + bossFrame(b) : bossFrame(b)); } };
      watch(35); o.moves = Object.keys(seen).sort().map(k => `${k}:${[...seen[k]].sort().join('')}`).join(' ');
      const used = fn => { const u = []; const org = ctx.drawImage; ctx.drawImage = function (im, ...a) { u.push(Object.values(ART).includes(im) ? '絵' : Object.values(ART_WHITE).includes(im) ? '白' : '他'); return org.call(this, im, ...a); }; try { fn(); } finally { delete ctx.drawImage; } return u.join(''); };
      const glow = () => { let n = 0; const org = ctx.createRadialGradient; ctx.createRadialGradient = function (...a) { n++; return org.apply(this, a); }; try { drawEnemy(b, 0); } finally { delete ctx.createRadialGradient; } return n; };
      b.flash = 0; o.plain = used(() => drawEnemy(b, 0)); const g1 = glow(); b.flash = 0.05; o.hit = used(() => drawEnemy(b, 0)); b.flash = 0;
      b.state = 'walk'; b.cd = 9; b.hp = b.maxHp * 0.4; tick(1); o.rage = `${b.phase} ${bossFrame(b)}`; tick(70); o.calm = b.roarT <= 0 && bossFrame(b) !== 6; o.glow = `${g1} ${glow()}`;
      const fallen = () => { fx = []; b.hp = 1; hitEnemy(b, 1); const v = fx.find(f => f.k === 'corpse'); return v ? `${v.art} ${v.n} ${v.max}` : 'なし'; }; o.dead = fallen(); { const keep = ART.boss1_golem_down; delete ART.boss1_golem_down; b = enter(5); tick(1); o.dead += ' ' + fallen(); ART.boss1_golem_down = keep; }
      const keep = ART.boss1_golem; delete ART.boss1_golem; b = enter(5); try { o.shape = used(() => drawEnemy(b, 0)) === ''; } catch (err) { o.shape = String(err); } ART.boss1_golem = keep;
      // 主2 灯喰いの母 ネルヴァ（浮いたまま弾を撃ち、瞬間移動する）
      o.size2 = ART.boss2_mother ? `${ART.boss2_mother.naturalWidth}x${ART.boss2_mother.naturalHeight}` : null;
      b = enter(10); for (const k in seen) delete seen[k]; let shot = new Set(), wrong = 0;
      for (let i = 0; i < 45 * 60; i++) { const n0 = eshots.length; tick(1); const key = b.state === 'seq' ? b.pattern : b.state; (seen[key] = seen[key] || new Set()).add(bossFrame(b)); if (eshots.length >= n0 + 3) shot.add(bossFrame(b)); drawEnemy(b, 0); if (Math.abs(player.x - b.x) > 8 && b.left !== player.x < b.x) wrong++; }
      o.moves2 = Object.keys(seen).sort().map(k => `${k}:${[...seen[k]].sort().join('')}`).join(' ') + ` 撃った時${[...shot].join('')}`; o.wrong = wrong;
      { const org = ctx.translate; let ty = null; ctx.translate = function (x, y) { if (ty === null) ty = y; return org.call(this, x, y); }; b.phase = 1; b.flash = 0; b.wob = 0; try { drawEnemy(b, 0); } finally { delete ctx.translate; } o.float = (ty + 2 - 96 - b.y).toFixed(0); }
      // 主3 沈鐘の巨蟹（鋏で薙ぎ払い、鐘を鳴らして弾の輪を広げる）
      o.size3 = ART.boss3_crab ? `${ART.boss3_crab.naturalWidth}x${ART.boss3_crab.naturalHeight}` : null;
      b = enter(15); for (const k in seen) delete seen[k]; shot = new Set(); const clawAt = new Set(), claws = [], bells = []; let was = '', early = 0, soon = 0;
      for (let i = 0; i < 50 * 60; i++) {
        const n0 = eshots.length, h0 = hazards.filter(h => h.k === 'circle').length; tick(1); const key = b.state === 'seq' ? b.pattern : b.state, fr = bossFrame(b); (seen[key] = seen[key] || new Set()).add(fr);
        if (key === 'bell' && eshots.length >= n0 + 20) shot.add(fr); if (key === 'claw') { if (was !== key) soon = 0; if (hazards.some(h => h.k === 'circle' && h.done)) clawAt.add(fr); else if (fr === 4 && hazards.some(h => h.k === 'circle')) early = Math.max(early, ++soon); } // early: 当たる前に、振り下ろした姿が何コマ出たか
        const log = key === 'claw' ? claws : key === 'bell' ? bells : null; if (log) { if (was !== key) log.push(''); if (!log[log.length - 1].endsWith(fr)) log[log.length - 1] += fr; } was = key;
      }
      if (was === 'claw') claws.pop(); if (was === 'bell') bells.pop(); // 測り終わりに途中だった技は数えない
      o.moves3 = Object.keys(seen).sort().map(k => `${k}:${[...seen[k]].sort().join('')}`).join(' '); o.clawEarly = early; o.crab = `鋏${[...new Set(claws)].join()} 当たる時${[...clawAt].join()} 鐘${[...new Set(bells)].join()} 弾の時${[...shot].join()}`;
      b.state = 'walk'; b.cd = 9; b.hp = b.maxHp * 0.4; tick(1); o.crabRage = `${bossFrame(b)} ${glow()}`;
      // 主4 溺れた大司教（浮いたまま水柱と渦の弾を放ち、司祭を呼び、瞬間移動する）
      o.size4 = ART.boss4_archbishop ? `${ART.boss4_archbishop.naturalWidth}x${ART.boss4_archbishop.naturalHeight}` : null;
      b = enter(20); for (const k in seen) delete seen[k]; shot = new Set(); wrong = 0; const pillar = new Set(), call = new Set(), thin = []; let faint = 1, alphaLeft = 0;
      for (let i = 0; i < 50 * 60; i++) {
        const n0 = eshots.length, m0 = enemies.length, h0 = hazards.filter(h => h.k === 'circle').length, x0 = b.x; if (enemies.length > 1) enemies = [b]; const m1 = enemies.length; tick(1); const key = b.state === 'seq' ? b.pattern : b.state, fr = bossFrame(b); (seen[key] = seen[key] || new Set()).add(fr);
        if (key === 'vortex' && eshots.length >= n0 + 3) shot.add(fr); if (key === 'waterPillar' && hazards.some(h => h.k === 'circle' && h.done)) pillar.add(fr); if (enemies.length > m1) call.add(fr);
        const org = ctx.drawImage; let al = null; ctx.drawImage = function (...a) { al ??= ctx.globalAlpha; return org.apply(this, a); }; try { b.flash = 0; drawEnemy(b, 0); } finally { delete ctx.drawImage; } if (ctx.globalAlpha !== 1) alphaLeft++;
        if (key === 'blink') { faint = Math.min(faint, al); if (Math.hypot(b.x - x0) > 60) thin.push(al); } else if (al !== 1) alphaLeft++;
        if (Math.abs(player.x - b.x) > 8 && b.left !== player.x < b.x) wrong++;
      }
      o.moves4 = Object.keys(seen).sort().map(k => `${k}:${[...seen[k]].sort().join('')}`).join(' '); o.bishop = `水柱${[...pillar].join()} 渦${[...shot].join()} 呼ぶ${[...call].join()}`; o.blink = [thin.length > 0 && Math.max(...thin) < 0.25, faint < 0.25, alphaLeft].join(' '); o.wrong4 = wrong;
      { const org = ctx.translate; let ty = null; ctx.translate = function (x, y) { if (ty === null) ty = y; return org.call(this, x, y); }; b.phase = 1; b.state = 'walk'; b.wob = 0; try { drawEnemy(b, 0); } finally { delete ctx.translate; } o.float4 = (ty + 2 - 96 - b.y).toFixed(0); }
      b.state = 'walk'; b.cd = 9; b.hp = b.maxHp * 0.4; tick(1); o.bishopRage = `${bossFrame(b)} ${glow()}`;
      // 主5 堕ちた灯守り（突進斬り・回転斬り・ランタンの炎から弾の渦）
      o.size5 = ART.boss5_fallen ? `${ART.boss5_fallen.naturalWidth}x${ART.boss5_fallen.naturalHeight}` : null;
      b = enter(25); for (const k in seen) delete seen[k]; shot = new Set(); const spinAt = new Set(), before = new Set(), org5 = drawArt; const runs = new Set(); let turns = 0, most = 0, prev = null, lamp = 0, off = 0, last5 = null; was = '';
      window.drawArt = (im, n, x, y, flip, s) => { last5 = { im, n, x, y, flip }; return org5(im, n, x, y, flip, s); };
      const orgG = ctx.createRadialGradient; ctx.createRadialGradient = function (x, y, ...a) { if (last5 && last5.im === ART.boss5_fallen) { const [lx, ly] = FALLEN_LAMP[last5.n]; lamp++; off = Math.max(off, Math.hypot(x - (last5.x + (last5.flip ? -lx : lx)), y - (last5.y + ly))); } return orgG.call(this, x, y, ...a); };
      let drawn = 0; for (let i = 0; i < 50 * 60; i++) {
        const n0 = eshots.length, h0 = hazards.filter(h => h.k === 'circle').length; tick(1); const key = b.state === 'seq' ? b.pattern : b.state, fr = bossFrame(b); (seen[key] = seen[key] || new Set()).add(fr);
        if (key === 'walk' && b.stepT > 0 && b.roarT <= 0) runs.add(fr); if (key === 'orbs' && eshots.length > n0) shot.add(`${fr}高さ${eshots[eshots.length - 1].lift > 28}`); if (key === 'spin' && hazards.filter(h => h.k === 'circle').length < h0) spinAt.add(fr);
        last5 = null; b.flash = 0; drawEnemy(b, 0); drawn++; if (key === 'spin') { if (was !== key) { turns = 0; prev = last5.flip; } if (last5.flip !== prev) { if (b.seqT < 0.65) before.add('早い'); turns++; prev = last5.flip; } most = Math.max(most, turns); } was = key;
      }
      window.drawArt = org5; delete ctx.createRadialGradient; o.moves5 = Object.keys(seen).sort().map(k => `${k}:${[...seen[k]].sort().join('')}`).join(' '); o.fallen = `回転${[...spinAt].join()} 向きの入れ替え${most}${[...before].join()} 弾${[...shot].join()}`; o.lamp = `${lamp === drawn} ${off.toFixed(1)}`; o.run5 = [...runs].sort().join('');
      b.state = 'walk'; b.cd = 9; b.hp = b.maxHp * 0.4; tick(1); o.fallenRage = `${bossFrame(b)} ${glow()}`;
      // 主6 灯を呑むもの（浮いたまま、暗闇・影の腕・全方位の弾・影法師）
      o.size6 = ART.boss6_dark ? `${ART.boss6_dark.naturalWidth}x${ART.boss6_dark.naturalHeight}` : null;
      b = enter(30); for (const k in seen) delete seen[k]; shot = new Set(); wrong = 0; const armAt = new Set(), shadeAt = new Set(), sway = []; let soon6 = 0, early6 = 0, eye = 0, maxSwell = 0, other = 0, blackout = null; const org6 = drawArt; let last6 = null; was = '';
      window.drawArt = (im, n, x, y, flip, s) => { last6 = { n, x, y, flip, s }; return org6(im, n, x, y, flip, s); };
      for (let i = 0; i < 60 * 60; i++) {
        const n0 = eshots.length, d0 = player.darkness; if (enemies.length > 1) enemies = [b]; tick(1); const key = b.state === 'seq' ? b.pattern : b.state, fr = bossFrame(b); (seen[key] = seen[key] || new Set()).add(fr);
        if (key === 'shadowArms') { if (was !== key) { armAt.first = true; soon6 = 0; } const hit = hazards.some(h => h.k === 'circle' && h.done); if (armAt.first && fr === 4 && !hit) early6 = Math.max(early6, ++soon6); if (hit && armAt.first) { armAt.add(fr); armAt.first = false; } }
        if (key === 'darkRing' && eshots.length >= n0 + 20) shot.add(fr); if (key === 'summon' && enemies.length > 1) shadeAt.add(fr); if (key === 'walk' && b.stepT > 0 && sway[sway.length - 1] !== fr) sway.push(fr);
        b.flash = 0; last6 = null; drawEnemy(b, 0); const bob6 = Math.sin(b.wob * 0.5) * 4; eye = Math.max(eye, Math.abs(last6.y - 94 * last6.s - (b.y - 60 + bob6))); if (key === 'darkness') { maxSwell = Math.max(maxSwell, last6.s); if (player.darkness > d0 && blackout === null) blackout = last6.s; } else other = Math.max(other, last6.s);
        if (Math.abs(player.x - b.x) > 8 && b.left !== player.x < b.x) wrong++; was = key;
      }
      o.moves6 = Object.keys(seen).sort().map(k => `${k}:${[...seen[k]].sort().join('')}`).join(' '); o.dark = `腕${[...armAt].join()} 早く出たコマ${early6} 弾${[...shot].join()} 呼ぶ${[...shadeAt].join()}`; o.swell = `${maxSwell.toFixed(2)} ${other} 広がる時${blackout > 1.1} 目のずれ${eye.toFixed(1)}`; o.sway = /1020|0201|2010/.test(sway.join('')); o.wrong6 = wrong;
      const lampsAt = () => { const at = [], org = ctx.createRadialGradient; last6 = null; ctx.createRadialGradient = function (x, y, ...a) { if (last6) at.push([x, y]); return org.call(this, x, y, ...a); }; try { drawEnemy(b, 0); } finally { delete ctx.createRadialGradient; } return at; };
      b.state = 'walk'; b.phase = 1; o.lamps = [lampsAt().length]; b.cd = 9; b.hp = b.maxHp * 0.4; tick(1); o.darkRage = bossFrame(b); for (const dx of [-200, 200]) { player.x = b.x + dx; const at = lampsAt(), cy = last6.y - 94 * last6.s; o.lamps.push(at.length, Math.max(...at.map(([x, y], i) => Math.hypot(x - (b.x + (last6.flip ? -1 : 1) * DARK_LAMPS[6][i][0]), y - (cy + DARK_LAMPS[6][i][1])))).toFixed(1), last6.flip); }
      window.drawArt = org6;
      return o;
    });
    check('主の絵: ネルヴァは技ごとにコマが変わり、撃つ瞬間だけ手を突き出す', r.size2 === '1344x192' && r.moves2 === 'aimed:34 blink:5 radial:34 summon:3 walk:012 撃った時4', `${r.size2} ${r.moves2}`);
    check('主の絵: ネルヴァは浮いたまま、灯守りの方を向き続ける', r.float === '-50' && r.wrong === 0, `${r.float} ${r.wrong}`);
    check('主の絵: 灯を呑むものの絵を読み込み、技ごとに決めたコマを出す', r.size6 === '1344x192' && r.moves6 === 'darkRing:5 darkness:0 shadowArms:34 summon:34 walk:012', `${r.size6} ${r.moves6}`);
    check('主の絵: 灯を呑むものは、腕を振り上げてから影の腕が届く時に叩きつけ、体を開いて弾を放つ', r.dark === '腕4 早く出たコマ0 弾5 呼ぶ4', r.dark);
    check('主の絵: 灯を呑むものは、ふくらんでから暗闇を広げ、目の高さは動かない', r.swell === '1.16 1 広がる時true 目のずれ0.0', r.swell);
    check('主の絵: 灯を呑むものは、ゆっくり左右に揺れながら灯守りの方を向き続ける', r.sway && r.wrong6 === 0, J([r.sway, r.wrong6]));
    check('主の絵: 灯を呑むものは、怒ると5つのランタンが赤く灯り、灯ったままになる', r.darkRage === 6 && J(r.lamps) === '[0,5,"0.0",true,5,"0.0",false]', J([r.darkRage, r.lamps]));
    check('主の絵: 堕ちた灯守りの絵を読み込み、技ごとに決めたコマを出す', r.size5 === '896x128' && r.moves5 === 'aim:3 orbs:6 rush:4 spin:5 walk:012' && r.run5 === '12', `${r.size5} ${r.moves5} 走る間${r.run5}`);
    check('主の絵: 堕ちた灯守りは、回転斬りが当たる瞬間から左右を入れ替えて回り、弾はランタンの高さから出る', r.fallen === '回転5 向きの入れ替え4 弾6高さtrue', r.fallen);
    check('主の絵: 堕ちた灯守りのランタンは、どのコマでも腰の位置で赤く光る', r.lamp === 'true 0.0', r.lamp);
    check('主の絵: 堕ちた灯守りは半分まで減らすと炎を燃え上がらせて怒り、体が光る', r.fallenRage === '6 2', r.fallenRage);
    check('主の絵: 大司教の絵を読み込み、技ごとに決めたコマを出す', r.size4 === '1344x192' && r.moves4 === 'blink:0 summon:34 vortex:5 walk:012 waterPillar:34', `${r.size4} ${r.moves4}`);
    check('主の絵: 大司教は、水柱が噴き出す時と司祭を呼ぶ時に錫杖を突き立て、両手を広げて渦を放つ', r.bishop === '水柱4 渦5 呼ぶ4', r.bishop);
    check('主の絵: 大司教は、薄れて消えて別の場所に現れる。ほかの間は薄くならない', r.blink === 'true true 0', r.blink);
    check('主の絵: 大司教は浮いたまま灯守りの方を向き続け、怒ると体が光る', r.float4 === '-50' && r.wrong4 === 0 && r.bishopRage === '6 1', J([r.float4, r.wrong4, r.bishopRage]));
    check('主の絵: 巨蟹の絵を読み込み、技ごとに決めたコマを出す', r.size3 === '1344x192' && r.moves3 === 'aim:3 bell:05 claw:34 rush:4 summon:5 walk:012', `${r.size3} ${r.moves3}`);
    check('主の絵: 巨蟹は、鋏を振り上げてから薙ぎ、鐘は傾けてから、弾の輪が出るたびに鳴らす', r.crab === '鋏34 当たる時4 鐘50505050 弾の時5' && r.clawEarly === 0, `${r.crab} 早く出たコマ${r.clawEarly}`);
    check('主の絵: 巨蟹は半分まで減らすと赤くなって怒り、体が光る', r.crabRage === '6 1', r.crabRage);
    check('主の絵: ドルグの絵を読み込み、技ごとに決めたコマを出す', r.size === '1344x192' && r.moves === 'aim:3 rush:4 slam:035 summon:6 walk:012', `${r.size} ${r.moves}`);
    check('主の絵: 半分まで減らすと吠えて、その後は体が光る', r.rage === '2 6' && r.calm && r.glow === '0 1', J([r.rage, r.calm, r.glow]));
    check('主の絵: 当たると半分だけ白く光る', r.plain === '絵' && r.hit === '絵白', `${r.plain} ${r.hit}`);
    check('主の絵: 倒すと崩れていく絵になり（その絵が無ければ立ち姿のまま消え）、絵が無いときは図形で描く', r.dead === 'boss1_golem_down 0 7 boss1_golem 0 1.4' && r.shape === true, J([r.dead, r.shape]));
    await c.close();
  }

  // 13. 遊びやすさ: 誤操作・欠片・偏り・保存の知らせ・薬・蝋だまり・壁ごし・バッグの差
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    await p.evaluate(() => { startRun(); window.__upd = update; update = () => {}; run.pendingLv = 2; openLevelUp(); });
    const pos = await p.evaluate(() => { const r = document.querySelectorAll('.card')[1].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    // PC が重いと、テストの操作そのものが0.4秒に間に合わないことがある。間に合った回で判定する（間に合わない回はやり直す）
    const left = () => p.evaluate(() => [run.pendingLv, performance.now(), cardsAt]); let took, picks;
    for (let i = 0; i < 10; i++) {
      const t0 = await p.evaluate(() => { run.pendingLv = 2; openLevelUp(); return cardsAt; }); await p.mouse.click(...pos); await p.keyboard.press('Digit1'); const early = await left();
      await p.waitForTimeout(450); await p.mouse.click(...pos); const one = await left(); await p.mouse.click(...pos); const twice = await left();
      await p.waitForTimeout(450); await p.keyboard.press('Digit1'); const done = await left();
      picks = J([early, one, twice, done].map(v => v[0])); took = [early[1] - t0, twice[1] - one[2]].map(Math.round); if (Math.max(...took) < 400) break;
    }
    check('遊びやすさ: カードが出た直後の0.4秒は選べず、続けて押しても1枚ずつ選ぶ', picks === '[2,1,1,0]' && Math.max(...took) < 400, `${picks} 操作にかかった時間 ${took.join('・')}ミリ秒`);
    const r = await p.evaluate(() => {
      const o = {}; state = 'play'; enemies = []; __blank(map); carve(map, 18, 18, 24, 24); map.start = { x: 30.5 * TILE, y: 30.5 * TILE }; flowFrom = -1;
      const home = () => { state = 'play'; hazards = []; drops = []; enemies = []; fx = []; Object.assign(player, { x: map.start.x, y: map.start.y, iframes: 0, dashT: 0, hp: player.maxHp }); };
      // 欠片: 雑魚1体（1個）に +10% と +40% が効く
      const kills = bonus => { player.stats.shard = bonus; run.shards = 0; for (let i = 0; i < 20000; i++) { const e = { x: 0, y: 0, r: 15, type: 'slime', xp: 0, elite: false, boss: false, minion: true, dmg: 0, maxHp: 1 }; fx = []; const before = run.shards; killEnemy(e); if (![1, 2].includes(run.shards - before)) return 'NG'; } return run.shards / 20000; };
      o.shard = [0, 0.1, 0.4].map(kills);
      // 追加効果の偏り
      const count = {}; let n = 0; for (let i = 0; i < 40000; i++) for (const k in makeItem(5, 0, 'weapon', 'rare').aff) { count[k] = (count[k] || 0) + 1; n++; } const share = Object.values(count).map(v => v / n * 100); o.affix = [Object.keys(count).length, Math.min(...share), Math.max(...share)];
      // 薬
      home(); dropPotion(player.x, player.y); for (let i = 0; i < 30; i++) updateDrops(1 / 30); const kept = drops.length; player.hp = player.maxHp * 0.5; updateDrops(1 / 30); o.potion = `${kept} ${drops.length} ${player.hp > player.maxHp * 0.75}`;
      // 蝋だまりの上でも大技が当たる
      let big = 0; for (let k = 0; k < 40; k++) { home(); player.maxHp = player.hp = 1e6; hazards.push({ k: 'waxPool', x: player.x, y: player.y, r: 46, t: 0, max: 4, next: 0.5, dmg: 1 }); circleHazard(player.x, player.y, 90, 0.8 + k * 0.03, 5000); const h0 = player.hp; for (let i = 0; i < 80; i++) { player.iframes -= 1 / 30; updateHazards(1 / 30); } if (h0 - player.hp > 1000) big++; } o.wax = big; computeStats();
      // 壁ごしの攻撃（1マスの壁をはさむ／壁の角から半身が見えている）
      const hitBy = (act, wall) => { home(); if (wall) for (let y = 18; y < 42; y++) map.t[y * map.W + 31] = 0; const e = makeEnemy('slime', player.x + 62, player.y, 1); e.hp = e.maxHp = 1e6; enemies = [e]; player.x += 12; input.mode = 'touch'; player.face = 0; player.skills.whirl = 1; act(e); if (wall) for (let y = 18; y < 42; y++) map.t[y * map.W + 31] = 1; return e.hp < 1e6; };
      const swing_ = () => { const org = aimAngle; window.aimAngle = () => 0; swing(); window.aimAngle = org; };
      o.wall = [hitBy(swing_, false), hitBy(swing_, true), hitBy(() => doWhirl(1), false), hitBy(() => doWhirl(1), true), hitBy(() => explodeAt(player.x, player.y, 90, 1), false), hitBy(() => explodeAt(player.x, player.y, 90, 1), true)].map(Number).join('');
      home(); map.t[30 * map.W + 31] = 0; const near = { x: 32.3 * TILE, y: 31.62 * TILE, r: 24 }; o.corner = `${isWallP(near.x, near.y)} ${los(player, near)} ${canHit(player, near)}`; map.t[30 * map.W + 31] = 1;
      // 火球が壁に当たったとき、横にいる敵に爆発が当たる（壁に当たる位置を少しずつずらす。1コマで進む幅が大きい、動きの重い端末の条件）
      o.fire = 0; for (let k = 0; k < 60; k++) { home(); const e = makeEnemy('slime', 42 * TILE - 16, 30.5 * TILE + 80, 1); e.hp = e.maxHp = 1e6; enemies = [e]; pshots = [{ x: 40.5 * TILE + k * 0.25, y: 30.5 * TILE, vx: 420, vy: 0, r: 7, life: 2, mult: 1 }]; for (let i = 0; i < 30 && pshots.length; i++) updateShots(1 / 30); if (e.hp < 1e6) o.fire++; }
      // バッグの差
      const it = makeItem(8, 0, 'weapon', 'normal'); it.base = { atk: player.eq.weapon.base.atk + 10 }; it.aff = { crit: 0.05 }; const before = JSON.stringify([player.stats, player.hp, player.maxHp]); o.diff = statChanges(it).map(v => `${v[0]}${v[3] ? '上' : '下'}`).join(' '); o.pure = JSON.stringify([player.stats, player.hp, player.maxHp]) === before;
      const atk0 = player.stats.atk; player.bag = [it]; openBag(); bagSel = { where: 'bag', i: 0 }; renderBag(); const shown = document.querySelector('.diff').textContent; [...document.querySelectorAll('#detail button')].find(b => b.textContent === '装備する').click(); o.real = shown.includes(`${fmt(atk0)} → ${fmt(player.stats.atk)}`); closeBag();
      return o;
    });
    check('遊びやすさ: 欠片 +10%・+40% が、欠片1個の敵にも効く', r.shard[0] === 1 && Math.abs(r.shard[1] - 1.1) < 0.02 && Math.abs(r.shard[2] - 1.4) < 0.02, J(r.shard));
    check('遊びやすさ: 装備の追加効果は、10種類が同じくらい出る', r.affix[0] === 10 && r.affix[1] > 9 && r.affix[2] < 11, J(r.affix.map(v => +v.toFixed(1))));
    check('遊びやすさ: HPが満タンのときは薬を残し、減ったら使う', r.potion === '1 0 true', r.potion);
    check('遊びやすさ: 蝋だまりの上に立っても、大技は必ず当たる', r.wax === 40, `${r.wax}/40`);
    check('遊びやすさ: 斬撃・旋風斬・爆発は、壁ごしには当たらない', r.wall === '101010', r.wall);
    check('遊びやすさ: 壁の角から半身が見えていれば当たる', r.corner === 'false false true', r.corner);
    check('遊びやすさ: 火球が壁で爆発しても、横の敵に当たる', r.fire === 60, `${r.fire}/60`);
    check('遊びやすさ: バッグに、付け替えたときの差が出て、実際の値と合う', r.diff === '攻撃力上 会心率上' && r.pure && r.real, J([r.diff, r.pure, r.real]));
    const words = await p.evaluate(() => { const f = m => { input.mode = m; applyInputMode(); return `${$('btnBagClose').textContent} ${$('cardKeys').classList.contains('hidden')}`; }; return [f('touch'), f('mouse')]; });
    check('遊びやすさ: スマホでは、キーの案内を出さない', J(words) === '["閉じる true","閉じる（I） false"]', J(words));
    const time = await p.evaluate(() => { run.time = 754; endRun('retreat'); return $('resList').textContent.includes('かかった時間12分34秒'); });
    check('遊びやすさ: 結果に、かかった時間が出る', time);
    await c.close();
    const reach = [], fits = [];
    for (const [width, height] of [[1280, 720], [844, 390], [390, 844]]) {
      const cb = await browser.newContext({ viewport: { width, height } }), b = await openGame(cb);
      await b.evaluate(() => { startRun(); update = () => {}; const it = makeItem(12, 0, 'weapon', 'legend'); it.aff = { crit: 0.06, aspd: 0.08, hp: 25, leech: 0.02 }; player.bag = [it]; openBag(); });
      await b.locator('#cells .cell').first().click();
      reach.push(await b.evaluate(() => { const e = [...document.querySelectorAll('#detail button')].find(v => v.textContent === '装備する'), q = e.getBoundingClientRect(); return q.top >= 0 && q.bottom <= innerHeight && document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2) === e; }));
      fits.push(await b.evaluate(() => { const bad = []; for (const kind of ['短剣', '片手剣', '戦斧', '大剣']) for (const k of Object.keys(SPECIALS).filter(k => !SPECIALS[k].kind || SPECIALS[k].kind === kind)) { let it; do it = makeItem(12, 0, 'weapon', 'legend'); while (it.kind !== kind); it.aff = { crit: 0.06, aspd: 0.08, hp: 25, leech: 0.02 }; it.special = k; player.bag = [it]; state = 'play'; openBag(); document.querySelector('#cells .cell').click(); const q = [...document.querySelectorAll('#detail button')].find(v => v.textContent === '装備する').getBoundingClientRect(); if (q.top < 0 || q.bottom > innerHeight) bad.push(kind + k); closeBag(); } return bad.join(); }));
      if (process.env.BAGSHOT) await b.screenshot({ path: `${process.env.BAGSHOT}/bag_${width}.png` });
      await cb.close();
    }
    check('遊びやすさ: 装備を選ぶと、「装備する」がすぐ押せる所に出る（PC・スマホ横・スマホ縦）', J(reach) === '[true,true,true]', J(reach));
    check('遊びやすさ: どの武器とどの能力でも、「装備する」が画面の中に収まる（PC・スマホ横・スマホ縦）', fits.join('|') === '||', fits.join('|').slice(0, 200));
    // 説明の札: いちばん長くなる中身（鍛えた枠・合わせ技・4つの性能・くわしい性能を開いた時）でも、どの大きさの画面にも収まり、選んだ物が隠れない。続きは指で送れる
    const sheet = [];
    for (const [width, height] of [[390, 844], [390, 664], [375, 553], [320, 568], [844, 390], [667, 331], [1280, 720], [1280, 560]]) {
      const cb = await browser.newContext({ viewport: { width, height }, hasTouch: width < 900, isMobile: width < 900 }), b = await openGame(cb);
      sheet.push(await b.evaluate(() => { const bad = new Set(), need = (ok, w) => { if (!ok) bad.add(w); }; startRun(); endFall(); update = () => {}; player.skills.bolt = 3; syncSlots(); player.pair = 'bolt'; player.forge = { weapon: 2, armor: 2, charm: 2 };
        const mk = (slot, kind, k) => { let it; do it = makeItem(40, 0, slot, 'legend'); while (kind && it.kind !== kind); it.aff = { crit: 0.06, aspd: 0.08, hp: 1250, leech: 0.02 }; it.special = k; it.name = SPECIALS[k].pre + it.kind; return it; };
        const L = [...['短剣', '片手剣', '戦斧', '大剣'].flatMap(w => Object.keys(SPECIALS).filter(k => !SPECIALS[k].kind || SPECIALS[k].kind === w).map(k => ['weapon', w, k])), ...Object.keys(SPECIALS).filter(k => !SPECIALS[k].kind).flatMap(k => [['armor', null, k], ['charm', null, k]])];
        player.eq = { weapon: mk('weapon', '大剣', 'reap'), armor: mk('armor', null, 'set_hunt'), charm: mk('charm', null, 'set_hunt') }; computeStats(); openBag(); const d = $('detail'), over = d.classList.contains('sheet'), W = innerWidth, H = innerHeight; need(!over || getComputedStyle(d).display === 'none', '選ぶ前から出ている');
        const fits = (w, at) => { for (const a of d.getAnimations()) a.finish(); const q = d.getBoundingClientRect(), c = document.querySelector('#bag .sel').getBoundingClientRect(), act = [...d.querySelectorAll('.acts .btn')]; need(q.left >= -7 && q.top >= -7 && q.right <= W + 1 && q.bottom <= H + 7, w + 'が画面からはみ出す'); for (const e of act) { const r = e.getBoundingClientRect(); need(r.top >= 0 && r.bottom <= H && r.left >= 0 && r.right <= W && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e, w + 'のボタンが押せない'); }
          const hit = c.left < q.right - 1 && c.right > q.left + 1 && c.top < q.bottom - 1 && c.bottom > q.top + 1; need(!hit && c.top >= -1 && c.bottom <= H + 1 || at === 'eq' && d.classList.contains('side'), w + 'で選んだ物が隠れる'); const y = d.querySelector('.dbody'); need(getComputedStyle(y).overflowY === 'auto', w + 'を指で送れない'); y.scrollTop = 1e6; const last = y.lastElementChild.getBoundingClientRect(), v = y.getBoundingClientRect(); need(last.bottom <= v.bottom + 1.5, w + 'の終わりまで送れない'); need(y.scrollWidth <= y.clientWidth, w + 'が横にはみ出す'); };
        for (const open of [false, true]) { moreOpen = open; for (let n = 0; n < L.length; n += 15) { player.bag = L.slice(n, n + 15).map(v => mk(...v)); bagSel = null; renderBag(); for (let i = 0; i < player.bag.length; i++) { document.querySelectorAll('#cells .cell')[i].click(); fits(open ? 'くわしい説明' : '説明'); } } for (let i = 0; i < 3; i++) { document.querySelectorAll('#eqs .slot')[i].click(); fits('装備中の説明', 'eq'); } }
        // 閉じ方: × でも、同じ物をもう一度押しても閉じる。装備しても閉じる。バッグを閉じると残らない
        const shown = () => !!bagSel && getComputedStyle(d).display !== 'none', cell = () => document.querySelectorAll('#cells .cell')[0]; selectItem(null); cell().click(); need(shown(), '開かない'); cell().click(); need(!bagSel, 'もう一度押しても閉じない'); cell().click(); if (over) { d.querySelector('.dx').click(); need(!bagSel && getComputedStyle(d).display === 'none', '×で閉じない'); cell().click(); } const it = player.bag[0]; d.querySelector('.acts .btn').click(); need(player.eq[it.slot] === it && !bagSel, '装備できない'); cell().click(); closeBag(); need(!over || getComputedStyle(d).display === 'none', 'バッグを閉じても残る'); return [...bad].join('・') || 'OK'; }));
      await cb.close();
    }
    check('遊びやすさ: 装備の説明は、どの大きさの画面にも収まり、選んだ物とボタンが隠れず、長い続きも送れる', sheet.every(v => v === 'OK'), sheet.join(' / ').slice(0, 300));
    const c2 = await browser.newContext(); await c2.addInitScript(() => { Storage.prototype.setItem = () => { if (window.__full !== false) throw new Error('quota'); }; }); const q = await openGame(c2);
    await finish(q, 10); const warn = await q.evaluate(() => [$('syncNote').textContent, $('syncNote').classList.contains('bad')]); await q.evaluate(() => { window.__full = false; writeLocal(); }); const back = await q.evaluate(() => $('syncNote').textContent);
    check('遊びやすさ: 保存に失敗したら知らせ、直ったら元に戻る', warn[0].includes('保存できていません') && warn[1] && back === 'この端末に保存', J([warn, back]));
    await c2.close();
  }

  // 14. 効果音
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    const loaded = x => x.waitForFunction(() => Object.keys(sound.buf).length === Object.keys(SOUNDS).length, null, { timeout: 15000 }).then(() => true, () => false), early = await loaded(p) && await p.evaluate(() => sound.ctx === null);
    const w = await p.evaluate(async () => {
      const bad = [], power = {}, quick = ['tap', 'hit', 'crit', 'guard', 'hurt', 'swing', 'fire', 'zap']; let clips = 0;
      for (const n in SOUNDS) {
        const set = sound.buf[n] || []; clips += set.length; if (!set.length || set.length !== SOUND_DATA[n].length) bad.push(n + ':数');
        for (const { b, head } of set) {
          const d = b.getChannelData(0), k = 1 - Math.exp(-TAU * 450 / b.sampleRate); let top = 0, lo = 0, sum = 0, on = 0;
          for (const x of d) { top = Math.max(top, Math.abs(x)); lo += (x - lo) * k; sum += (x - lo) ** 2; } while (Math.abs(d[on]) < top * 0.3) on++;
          power[n] = sum / b.duration; // 450Hz より低い音は、スマホのスピーカーでは聞こえにくい
          if (!(top > 0.02 && top <= 1.1 && b.duration <= 2.5) || quick.includes(n) && on / b.sampleRate - head > 0.05) bad.push(n);
        }
      }
      const code = [...document.scripts].filter(s => !s.src).map(s => s.textContent).join('\n'), used = new Set();
      for (const m of code.matchAll(/\bsfx\(((?:[^()']|'[^']*')*?)[,)]/g)) for (const q of m[1].matchAll(/'(\w+)'/g)) used.add(q[1]);
      const o = new OfflineAudioContext(2, 48000 * 3, 48000), ch = soundChain(o); ch.out.gain.value = SOUND_LEVELS[2][1]; // いちばん混み合ったとき
      for (const n of Object.keys(SOUNDS).slice(0, MAX_VOICES)) playClip(o, ch, sound.buf[n][0], { r: SOUNDS[n].r, at: 0.05 });
      const mix = (await o.startRendering()).getChannelData(0); let top = 0; for (const x of mix) top = Math.max(top, Math.abs(x));
      const o2 = new OfflineAudioContext(2, 48000, 48000), ch2 = soundChain(o2); for (let i = 0; i < 20; i++) playClip(o2, ch2, sound.buf.hit[0], { vol: 4 }); let hard = 0; for (const x of (await o2.startRendering()).getChannelData(0)) hard = Math.max(hard, Math.abs(x)); // 実際には無いほど大きくしても、1 を越えない
      return { n: Object.keys(SOUNDS).length, clips, bad, missing: [...used].filter(n => !SOUNDS[n]), unused: Object.keys(SOUNDS).filter(n => !used.has(n)), top, hard, hit: power.hit > power.swing * 1.5,
        voices: Object.keys(ETYPES).filter(k => !sound.buf.kill[KILL_VOICE[k]]) };
    });
    check('音: 録音が全部読め、2.5秒以内で、当たる音などは押した瞬間に鳴る。画面に触る前に用意できる', early && w.n >= 30 && w.clips >= 60 && !w.bad.length, `${w.n}種類 ${w.clips}本 ${early} ${w.bad.join(' ')}`);
    check('音: 呼び出す名前は全部表にあり、使っていない音もない。倒れる声は全部の敵にある', !w.missing.length && !w.unused.length && !w.voices.length, J([w.missing, w.unused, w.voices]));
    check('音: 20個が同時に鳴っても割れない。当たる音は振る音より大きい', w.top > 0.3 && w.top <= 1 && w.hard <= 1 && w.hit, `山 ${w.top.toFixed(2)} 無理に大きくした山 ${w.hard.toFixed(2)} ${w.hit}`);

    // 場面ごとに鳴る音の名前
    const wrong = await p.evaluate(() => {
      startRun(); window.__upd = update; update = () => {}; __blank(map); carve(map, 18, 18, 24, 24); map.arena = { cx: 30, cy: 30 }; flowFrom = -1;
      const org = sfx, log = [], res = []; window.sfx = n => { log.push(n); };
      const X = 30.5 * TILE, foe = (type, dx, o = {}) => { const e = Object.assign(makeEnemy(type, X + dx, X, 3), { hp: 1e6, maxHp: 1e6, minion: true }, o); enemies.push(e); return e; };
      const scene = (want, fn, crit = 0) => {
        state = 'play'; enemies = []; hazards = []; drops = []; eshots = []; pshots = []; fx = []; player.bag = []; computeStats(); player.stats.crit = crit; player.xp = 0; player.xpNext = 1e9;
        Object.assign(player, { x: X, y: X, iframes: 0, dashT: 0, hp: player.maxHp, face: 0, cds: { whirl: 0, dash: 0, bolt: 0 } }); log.length = 0; fn();
        const got = [...new Set(log)].filter(n => n !== 'legend' || want === 'legend').join(' '); if (got !== want) res.push(`${want}→${got || 'なし'}`); // レジェンドは運で落ちるので、専用の場面だけで見る
      };
      const press = t => [...document.querySelectorAll('#detail button')].find(b => b.textContent.startsWith(t)).click(), it = r => makeItem(5, 0, 'weapon', r);
      scene('swing', () => swing()); scene('hit', () => hitEnemy(foe('slime', 40), 1)); scene('crit', () => hitEnemy(foe('slime', 40), 1), 1);
      scene('guard', () => hitEnemy(foe('sentinel', 40, { ang: Math.PI }), 1)); scene('hit', () => hitEnemy(foe('sentinel', 40, { ang: 0 }), 1));
      scene('hit kill', () => hitEnemy(foe('slime', 40, { hp: 1 }), 1)); scene('hit bossDie', () => hitEnemy(foe('slime', 40, { hp: 1, boss: true }), 1));
      scene('levelup', () => { player.xpNext = 5; gainXp(5); }); scene('hurt', () => damagePlayer(1)); scene('hurt die', () => { run.revived = true; damagePlayer(1e9); });
      scene('hurt revive boom', () => { run.revived = false; player.stats.specials.phoenix = true; damagePlayer(1e9); });
      scene('whirl', () => doWhirl(1)); player.skills.dash = player.skills.bolt = 1; scene('dash', () => useSkill('dash')); scene('fire', () => useSkill('bolt'));
      scene('boom', () => explodeAt(X, X, 80, 1)); scene('zap hit', () => lightning(foe('slime', 40)));
      scene('chest', () => openChest({ x: X, y: X, open: false })); scene('potion', () => { player.hp = 1; drops = [{ x: X, y: X, potion: true, t: 1 }]; updateDrops(0.01); });
      scene('get', () => { drops = [{ x: X, y: X, item: it('normal'), t: 1 }]; updateDrops(0.01); }); scene('deny', () => { player.bag = Array.from({ length: 15 }, () => it('normal')); bagFullToastT = 0; drops = [{ x: X, y: X, item: it('normal'), t: 1 }]; updateDrops(0.01); });
      scene('legend', () => dropItem(X, X, it('legend'))); scene('shot', () => enemyShot(foe('caster', 100), Math.PI, 100, 1));
      scene('slam', () => { circleHazard(X + 300, X, 40, 0.1, 1); updateHazards(0.2); }); scene('fuse', () => { foe('beetle', 60, { aggro: true }); updateFlow(); updateEnemies(1 / 60); });
      scene('roar', () => { bossRef = foe('slime', 200); bossAwake = false; wakeBoss(); bossRef = null; bossAwake = false; });
      scene('card', () => { run.pendingLv = 1; openLevelUp(); chooseCard(0); });
      scene('equip tap', () => { player.bag = [it('normal')]; openBag(); selectItem({ where: 'bag', i: 0 }); press('装備する'); closeBag(); }); scene('scrap tap', () => { player.bag = [it('normal')]; openBag(); selectItem({ where: 'bag', i: 0 }); press('分解する'); closeBag(); });
      scene('upgrade tap', () => { meta.shards = 1e5; renderBase(); document.querySelector('#ups button').click(); });
      scene('stairs', () => { map.stairs = { x: X, y: X }; onStairs = true; descend(); });
      window.sfx = org; return res;
    });
    check('音: 斬る・当たる・盾・撃破・被弾・拾う・主など、30の場面で決めた音が鳴る', !wrong.length, wrong.join(' / '));
    await c.close();

    // 本物の操作で鳴らす
    const c2 = await browser.newContext({ viewport: { width: 1280, height: 720 } }), q = await openGame(c2), labels = () => q.evaluate(() => [...document.querySelectorAll('.snd')].map(b => b.textContent).join()), is = s => q.waitForFunction(v => sound.ctx.state === v, s, { timeout: 3000 }).then(() => true, () => false);
    await loaded(q); const before = await q.evaluate(() => { sfx('hit'); return sound.ctx === null; }); await q.click('#btnStart'); const on = await is('running'), first = await q.evaluate(() => Object.keys(sound.last).join());
    check('音: 画面に触るまでは鳴らさず、最初に押したボタンから鳴る', before && on && first.includes('stairs'), J([before, on, first]));
    const lim = await q.evaluate(async () => {
      update = () => {}; const rest = async () => { for (let i = 0; i < 100 && sound.live; i++) await new Promise(r => setTimeout(r, 30)); }, add = (...a) => { const n = sound.live; sfx(...a); return sound.live - n; }, at = d => ({ x: player.x + d, y: player.y });
      await rest(); sound.last = {}; const same = add('hit') + add('hit') + add('hit'); await rest();
      sound.last = {}; const near = add('hit', at(100)); sound.last = {}; const far = add('hit', at(900)); await rest();
      for (let i = 0; i < 40; i++) { sound.last = {}; sfx('hit'); } const full = sound.live, must = add('hurt'); await rest(); return [same, near, far, full, must, sound.live];
    });
    check('音: 同じ音は重ねすぎず、遠い音は鳴らさず、混み合うと20個まで（大事な音は別）', J(lim) === '[1,1,0,20,1,0]', J(lim));
    const vary = await q.evaluate(async () => {
      const seq = []; for (let i = 0; i < 12; i++) { sound.last = {}; sfx('hit'); seq.push(sound.pick.hit); }
      while (sound.live) await new Promise(r => setTimeout(r, 30));
      const e = Object.assign(makeEnemy('brute', player.x + 40, player.y, 1), { hp: 1, minion: true }), v = []; for (const type of ['slime', 'bat', 'ghoul', 'brute']) { sound.last = {}; killEnemy({ ...e, type }); v.push(sound.pick.kill); }
      return [seq.every((x, i) => !i || x !== seq[i - 1]), new Set(seq).size, v.join('')];
    });
    check('音: 同じ録音は続けて鳴らさず、倒した敵の声は種類で変わる', J(vary) === '[true,3,"0123"]', J(vary));
    await q.evaluate(() => { window.__hide = true; Object.defineProperty(document, 'hidden', { get: () => window.__hide }); document.dispatchEvent(new Event('visibilitychange')); }); const hid = await is('suspended');
    await q.evaluate(() => { window.__hide = false; document.dispatchEvent(new Event('visibilitychange')); }); const back = await is('running');
    check('音: 別の画面へ移ると止まり、戻ると鳴る', hid && back, J([hid, back]));
    const a = await labels(); await q.click('#pause .snd'); const b = await labels(); await q.keyboard.press('KeyM'); const d = await labels(), quiet = await is('suspended'), none = await q.evaluate(() => { sound.last = {}; const n = sound.live; sfx('hit'); return sound.live - n; });
    await q.reload(); await q.waitForFunction(() => typeof boot === 'function'); const kept = await labels(); await q.keyboard.press('KeyM'); const again = await labels();
    check('音: ボタンと M キーで 大→小→切→大 と変わり、切なら鳴らず、開き直しても残る', J([a, b, d, quiet, none, kept, again]) === J(['音：大,音：大', '音：小,音：小', '音：切,音：切', true, 0, '音：切,音：切', '音：大,音：大']), J([a, b, d, quiet, none, kept, again]));
    await c2.close();
    const alive = [];
    for (const kill of ['delete window.AudioContext; delete window.webkitAudioContext;', 'window.AudioContext = window.webkitAudioContext = class { constructor() { throw new Error("no audio"); } };', 'AudioContext.prototype.createBufferSource = () => { throw new Error("broken"); };', 'delete window.OfflineAudioContext; delete window.webkitOfflineAudioContext;', '音のファイルが無い']) {
      const cx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); if (kill === '音のファイルが無い') await cx.route('**/sounds.js', r => r.fulfill({ body: '', contentType: 'text/javascript' })); else await cx.addInitScript(kill); const x = await openGame(cx); await x.click('#btnStart'); await x.waitForTimeout(150);
      alive.push(await x.evaluate(() => { swing(); damagePlayer(1); return state === 'play' && player.hp < player.maxHp; })); await cx.close();
    }
    check('音: 音を鳴らせない環境でも、ゲームは動く', J(alive) === '[true,true,true,true,true]', J(alive));
  }

  // 15. 難しさ: 敵の強さの伸び・主の強さ・吸血の上限・灯台の強化の値段（数字はユーザーに確認して決めたもの）
  {
    const c = await browser.newContext(), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, near = (a, b) => Math.abs(a / b - 1) < 0.005; startRun(); update = () => {};
      // 敵の伸び（地下 5・10・20・30・40階）
      o.hp = [5, 10, 20, 30, 40].map(hpMul); o.dmg = [5, 10, 20, 30, 40].map(dmgMul);
      o.curve = [2.973, 6.719, 21.16, 52.67, 118.2].every((v, i) => near(o.hp[i], v)) && [2.188, 4.344, 12.13, 27.99, 59.0].every((v, i) => near(o.dmg[i], v)) && hpMul(1) === 1 && dmgMul(1) === 1;
      const n = makeEnemy('ghoul', 0, 0, 10), el = makeEnemy('ghoul', 0, 0, 10, true), d = ETYPES.ghoul;
      o.enemy = [n.hp / d.hp, n.dmg / d.dmg, el.hp / n.hp, el.dmg / n.dmg].map(v => +v.toFixed(2)).join(' ');
      o.xp = [1, 5, 10, 16, 17, 20, 30, 40].map(xpNeed).join();
      // 主の強さ。2周目は1.3倍
      o.boss = [5, 10, 15, 20, 25, 30, 35].map(f => { const b = makeBoss(f, 0, 0); return `${Math.round(b.hp / hpMul(f))}/${(b.dmg / dmgMul(f)).toFixed(1)}`; }).join(' ');
      // 吸血: 10秒間、毎秒4回当てる。回復は1秒に最大HPの3%まで（はじめに1秒ぶんだけ貯まっている）
      const dummy = () => { const e = makeEnemy('slime', player.x + 40, player.y, 1); e.hp = e.maxHp = 1e12; return e; };
      const heal = (leech, maxHp) => { newRun(); player.maxHp = maxHp; player.hp = 1; player.stats.crit = 0; player.stats.leech = leech; const e = dummy(); let dealt = 0; for (let i = 0; i < 40; i++) { run.time = 50 + i * 0.25; const h = e.hp; hitEnemy(e, 1); dealt += h - e.hp; } return [player.hp - 1, dealt * leech]; };
      const big = heal(1, 100000), many = heal(100, 1000), small = heal(0.02, 100000);
      o.leech = [near(many[0] / 1000, 0.03 * (1 + 9.75)), near(big[0], big[1]), near(small[0], small[1]), many[1] > 10000];
      newRun(); player.maxHp = 1000; player.hp = 990; player.stats.leech = 100; run.time = 1; hitEnemy(dummy(), 1); const full = player.hp; player.hp = 500; hitEnemy(dummy(), 1); hitEnemy(dummy(), 1); o.full = [full, Math.round(player.hp)].join(' '); // 満タンで余った分は減らず、続けて当てても上限で止まる
      // 吸血の説明
      newRun(); state = 'play'; o.card = STAT_CARDS.find(c => c.key === 'leech').desc;
      const note = v => { player.mods.leech = v; computeStats(); openBag(); const t = $('statList').textContent; closeBag(); return t.includes('1秒に最大HPの3%まで'); }; o.note = [note(0), note(0.02)].join(' ');
      // 灯台の強化の値段: 1段目・最後の段・全部
      o.cost = UPGRADES.map(u => `${u.key} ${upCost(u, 0)}〜${upCost(u, u.max - 1)}`).join('、'); o.total = UPGRADES.reduce((a, u) => { for (let i = 0; i < u.max; i++) a += upCost(u, i); return a; }, 0);
      endRun('retreat'); meta = defaultMeta(); meta.shards = 80; meta.up = { hp: 2, start: 1 }; $('btnResBack').click(); renderBase();
      const at = n => [...document.querySelectorAll('.up')].find(u => u.textContent.includes(n)).querySelector('button'); o.shop = [at('生命の灯').textContent, at('熟練の記憶').disabled]; at('生命の灯').click(); o.shop.push(meta.shards, meta.up.hp, at('生命の灯').disabled);
      return o;
    });
    check('難しさ: 敵のHPと攻撃は、決めた形で階ごとに伸びる', r.curve, J([r.hp, r.dmg].map(a => a.map(v => +v.toFixed(1)))));
    check('難しさ: レベルに要る経験値は、Lv16 までは1.22倍ずつ、その先は1.14倍ずつ増える', r.xp === '12,26,71,236,270,400,1483,5499', r.xp);
    check('難しさ: ふつうの敵の攻撃は1.3倍、精鋭はHP3倍・攻撃1.4倍', r.enemy === '6.72 5.65 3 1.4', r.enemy);
    check('難しさ: 主6体のHPと攻撃は決めた数字で、2周目は1.3倍', r.boss === '855/18.0 1120/20.0 1200/22.0 1350/26.0 1144/20.0 1560/28.0 1112/23.4', r.boss);
    check('難しさ: 吸血の回復は1秒に最大HPの3%まで。上限より少ない回復は減らない', r.leech.every(Boolean) && r.full === '1000 520', J([r.leech, r.full]));
    check('難しさ: 吸血の上限を、カードとバッグに書く（吸血が無いときはバッグに出さない）', r.card === '与えたダメージの2%を回復（1秒に最大HPの3%まで）' && r.note === 'false true', J([r.card, r.note]));
    check('難しさ: 灯台の強化の値段（全部で約8万）', r.cost === 'hp 10〜6842、atk 10〜6842、def 8〜6260、light 10〜283、luck 18〜930、start 80〜1280、shard 22〜1136、revive 3500〜3500' && r.total === 79979, J([r.cost, r.total]));
    check('難しさ: 灯台では値段どおりに欠片が減り、足りなければ押せない', J(r.shop) === '["強化する　欠片 40",true,40,2.5,true]', J(r.shop));
    // 段を細かく分ける前の記録（1段＝今の2段）が、そのままの強さで使える
    const cut = await p.evaluate(() => {
      const o = {}, old = { hp: 10, atk: 7, def: 6, light: 5, luck: 5, start: 3, shard: 5, revive: 1 }, lv = m => UPGRADES.map(u => upLv(u, m.up[u.key])).join(), keep = meta; o.same = JSON.stringify(sanitizeMeta({ up: old }).up) === JSON.stringify(old); o.lv = lv(sanitizeMeta({ up: old }));
      const odd = { hp: 7.5, atk: 7.3, def: 99, light: -2, luck: 'x', start: 2.5, shard: null, revive: 0.5 }; o.odd = UPGRADES.map(u => sanitizeMeta({ up: odd }).up[u.key]).join();
      // 強さ: 前の10段＝今の20段で、HP +80%・攻撃 +60%・防御 +30。1段は、その20分の1
      const st = up => { meta = Object.assign(defaultMeta(), { up }); newRun(); return [player.maxHp, player.stats.atk, player.stats.def]; }, z = st({}), a = st({ hp: 10, atk: 10, def: 10 }), b = st({ hp: 0.5, atk: 0.5, def: 0.5 }); o.power = [a[0] / z[0], a[1] / z[1], a[2] - z[2], b[0] / z[0], b[1] / z[1], b[2] - z[2]].map(v => v.toFixed(2)).join();
      // 2台で1段ずつ買うと、2段になる。上限を超えた分は、最後の段の値段で返す
      const B = Object.assign(defaultMeta(), { shards: 100, up: { hp: 3, atk: 9.5 } }), X = clone(B), Y = clone(B); X.up.hp = 3.5; Y.up.hp = 3.5; X.up.atk = Y.up.atk = 10; const M = mergeMeta(X, B, Y); o.merge = [M.up.hp, M.up.atk, M.shards - 100].join();
      // 画面: ろうそくは10本までで、段が多い物は2段で1本。数字と説明も、今の段で出る
      meta = Object.assign(defaultMeta(), { shards: 9, up: { hp: 3.5, light: 1.5, start: 3 } }); renderBase(); const at = n => [...document.querySelectorAll('.up')].find(u => u.textContent.includes(n)), pip = n => [...at(n).querySelectorAll('.pips i')].map(v => ({ on: 2, half: 1 })[v.className] ?? 0).join(''); o.show = [at('生命の灯').querySelector('small').textContent, pip('生命の灯'), at('生命の灯').querySelector('.d').textContent, pip('灯の広がり'), pip('熟練の記憶'), at('熟練の記憶').querySelector('button').textContent].join('｜'); meta = keep; renderBase(); return o;
    });
    check('灯台の強化: 段を細かく分ける前の記録が、そのままの強さで使える。半端な数や、こわれた数は直す', cut.same && cut.lv === '20,14,12,10,10,3,10,1' && cut.odd === '7.5,7,10,0,0,2,0,0', J([cut.same, cut.lv, cut.odd]));
    check('灯台の強化: 上げ切った時の強さは前と同じで、1段の伸びは半分', cut.power === '1.80,1.60,30.00,1.04,1.03,1.50', cut.power);
    check('灯台の強化: 2台で1段ずつ買うと2段になり、上限を超えた分は返る', cut.merge === '4,10,6842', cut.merge);
    check('灯台の強化: ろうそくは10本までで、半分の段は小さい火。数字と説明も今の段で出る', cut.show === '7 / 20｜2221000000｜今：最大HP +28% → 次：最大HP +32%｜2220000000｜222｜強化済み', cut.show);
    await c.close();
  }

  // 16. アイコンと置物の絵
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, names = Object.entries(ITEM_ICON); startRun(); update = () => {};
      o.size = names.length + ' ' + [...new Set(names.map(([, n]) => ART['icon_' + n] ? `${ART['icon_' + n].naturalWidth}x${ART['icon_' + n].naturalHeight}` : 'なし'))].join();
      // 作られる装備は、どれも名前と同じ種類の絵になる
      const kinds = new Set(); o.kind = true; for (let i = 0; i < 3000; i++) { const it = makeItem(5); kinds.add(it.kind); if (!ITEM_ICON[it.kind] || !it.name.endsWith(it.kind)) o.kind = it.name; }
      o.kinds = kinds.size; o.start = [player.eq.weapon.kind, player.eq.armor.kind].join();
      // バッグ: 12種類を1つずつ入れて、絵・枠の色・レベルを見る
      const src = im => im ? decodeURI(im.src).split('/').pop() : null;
      player.bag = names.map(([kind], i) => { const it = makeItem(5, 0, WEAPON_BASES.some(b => b.name === kind) ? 'weapon' : CHARM_BASES.includes(kind) ? 'charm' : 'armor', RARITY[i % 4].key); it.kind = kind; return it; }); openBag();
      const cells = [...document.querySelectorAll('#cells .cell:not(.empty)')], rgb = h => { const d = document.createElement('div'); d.style.color = h; return d.style.color; };
      o.cells = cells.every((v, i) => src(v.querySelector('img')) === `icon_${names[i][1]}.png` && !v.querySelector('.gl') && v.style.borderColor === rgb(RARITY[i % 4].color) && v.textContent.includes('Lv5') && v.getAttribute('aria-label') === player.bag[i].name);
      o.eqs = [...document.querySelectorAll('#eqs .slot')].map(v => src(v.querySelector('img'))).join(); cells[2].click(); o.detail = src(document.querySelector('#detail img')) + ' ' + document.querySelector('#detail .nm').textContent.endsWith(player.bag[2].name);
      // 絵が読めないときは、これまでの文字と図形
      const keep = ART.icon_sword; delete ART.icon_sword; renderBag(); const sw = document.querySelectorAll('#cells .cell')[1]; o.plain = `${sw.querySelector('.gl')?.textContent} ${!!sw.querySelector('img')} ${document.querySelector('#eqs .gl')?.textContent}`;
      const used = fn => { const u = []; const org = ctx.drawImage; ctx.drawImage = function (im, ...a) { u.push(im.src ? src(im) : '光'); return org.call(this, im, ...a); }; try { fn(); } finally { delete ctx.drawImage; } return u.join(); };
      drops = [{ x: player.x, y: player.y, t: 1, item: player.bag[1] }, { x: player.x, y: player.y, t: 1, item: player.bag[2] }]; o.drop = used(() => drawDrops(0)); ART.icon_sword = keep; o.drop += ' ' + used(() => drawDrops(0)); drops = []; closeBag();
      // 薬・宝箱・階段・灯台の欠片
      o.things = ['item_potion', 'item_chest', 'obj_stairs'].map(k => ART[k] ? `${ART[k].naturalWidth}x${ART[k].naturalHeight}` : 'なし').join(); const purse = document.querySelector('.purse img'); o.purse = `${src(purse)} ${purse?.naturalWidth}`;
      const frames = fn => { const u = []; const org = ctx.drawImage; ctx.drawImage = function (im, ...a) { u.push(`${src(im)}:${a.length > 4 ? a[0] / im.height : ''}`); return org.call(this, im, ...a); }; try { fn(); } finally { delete ctx.drawImage; } return u.join(); };
      const glows = fn => { let n = 0; const org = ctx.createRadialGradient; ctx.createRadialGradient = function (...a) { n++; return org.apply(this, a); }; try { fn(); } finally { delete ctx.createRadialGradient; } return n; };
      map.stairs = { x: player.x, y: player.y + 90 }; const box = { x: player.x + 90, y: player.y, open: false }; map.chests = [box]; drops = [{ x: player.x, y: player.y, t: 1, potion: true }];
      const all = () => frames(() => { drawStairs(0); drawChests(); drawDrops(0); }); o.drawn = all(); const g1 = glows(drawChests); openChest(box); drops = [{ x: player.x, y: player.y, t: 1, potion: true }]; o.opened = `${all()} ${g1}${glows(drawChests)}`;
      const hold = {}; for (const k of ['obj_stairs2', 'item_potion', 'item_chest', 'obj_stairs']) { hold[k] = ART[k]; delete ART[k]; if (k === 'obj_stairs2') o.oldStairs = all(); } o.noArt = all(); Object.assign(ART, hold); drops = [];
      return o;
    });
    check('置物: 薬・宝箱・階段・灯台の欠片の絵を読み込む', r.things === '32x32,96x48,48x48' && r.purse === 'item_shard.png 32', J([r.things, r.purse]));
    check('置物: 階段・宝箱・薬を絵で描き、箱は開けると中身が見えて、光が消える', r.drawn === 'obj_stairs2.png:0,item_chest.png:0,item_potion.png:' && r.opened === 'obj_stairs2.png:0,item_chest.png:1,item_potion.png: 10', J([r.drawn, r.opened]));
    check('置物: 新しい階段の絵が読めないときは前の絵で、どれも読めないときは図形で描く', r.noArt === '' && r.oldStairs.startsWith('obj_stairs.png:,'), J([r.noArt, r.oldStairs]));
    check('アイコン: 装備の絵12個を読み込む', r.size === '12 32x32', r.size);
    check('アイコン: どの装備にも種類の絵があり、最初の装備は片手剣と外套', r.kind === true && r.kinds === 11 && r.start === '片手剣,灯守りの外套', J([r.kind, r.kinds, r.start]));
    check('アイコン: バッグは種類ごとの絵で、珍しさは枠の色で出す', r.cells === true && r.eqs === 'icon_sword.png,icon_cloak.png,' && r.detail === 'icon_axe.png true', J([r.cells, r.eqs, r.detail]));
    check('アイコン: 絵が読めないときは、文字と図形で出す', r.plain === '剣 false 剣' && r.drop === '光,icon_axe.png icon_sword.png,光,icon_axe.png', J([r.plain, r.drop]));
    await c.close();
    const fit = [];
    for (const [width, height] of [[1280, 720], [844, 390], [390, 844], [700, 900], [360, 640]]) {
      const cb = await browser.newContext({ viewport: { width, height } }), b = await openGame(cb);
      fit.push(await b.evaluate(() => { startRun(); update = () => {}; player.bag = Array.from({ length: 15 }, () => makeItem(40, 0, 'weapon', 'legend')); openBag(); document.querySelector('#cells .cell').click();
        const inside = (a, b2) => { const p2 = a.getBoundingClientRect(), q = b2.getBoundingClientRect(); return p2.left >= q.left - 0.5 && p2.right <= q.right + 0.5 && p2.top >= q.top - 0.5 && p2.bottom <= q.bottom + 0.5; };
        return [...document.querySelectorAll('#cells .cell')].every(v => [...v.children].every(k => inside(k, v))) && [...document.querySelectorAll('#eqs .slot')].every(v => [...v.children].every(k => inside(k, v))) && document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#cells .cell')].every(v => { const q = v.getBoundingClientRect(), i = v.querySelector('img').getBoundingClientRect(), a = v.querySelector('.arw').getBoundingClientRect(); return Math.abs(q.width - q.height) < 1.5 && (a.top >= i.bottom - 1 || a.left >= i.right - 1); }); }));
      await cb.close();
    }
    // 17. 床と壁・スキル・カード・強化・背景の絵。番号を描いた見本を読み込ませて、出る場所と選び方を確かめる
    {
      const FAKE = "window.dummy = (w, h, n) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'), s = w / n; for (let i = 0; i < n; i++) { g.fillStyle = 'hsl(' + i * 40 + ',30%,' + (i > 5 ? 35 : 15) + '%)'; g.fillRect(i * s, 0, s, h); g.fillStyle = '#ffffff66'; g.font = '700 ' + Math.floor(Math.min(h, s) * .6) + 'px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i), i * s + s / 2, h / 2); } return c.toDataURL(); };\nwindow.fakeArt = async list => { for (const [k, w, h, n] of list) { delete ART[k]; loadArt(k, dummy(w, h, n)); } while (list.some(([k]) => !ART[k])) await new Promise(r => setTimeout(r, 10)); };";
      const cf = await browser.newContext({ viewport: { width: 1280, height: 720 } }), f = await openGame(cf); await f.addScriptTag({ content: FAKE });
      const r = await f.evaluate(async () => {
        const o = {}, ups = UPGRADES.map(u => 'icon_up_' + u.key), stats = STAT_CARDS.map(s => 'icon_stat_' + s.key), skills = [...Object.keys(SKILLS), 'attack'].map(s => 'icon_skill_' + s);
        const hold3 = () => { Object.assign(player.skills, { whirl: 1, dash: 1, bolt: 1 }); updateHud(true); }; // 3つの枠に、スキルを入れる
        o.realBg = `${ART.bg_lighthouse?.naturalWidth}x${ART.bg_lighthouse?.naturalHeight} ${$('base').classList.contains('lit')} ${getComputedStyle($('base')).backgroundImage.includes('art/bg_lighthouse.png')} ${$('base').classList.contains('sea') && getComputedStyle($('sky')).display === 'block'}`; { const keep = ART.bg_sky; delete ART.bg_sky; $('base').classList.remove('sea'); skyAt = -1e9; drawSky(1e9); o.realBg += ` ${$('base').classList.contains('sea')} ${getComputedStyle($('sky')).display} ${getComputedStyle($('base')).backgroundImage.includes('art/bg_lighthouse.png')}`; }
        o.real = [1, 2, 3].map(z => ART['tiles_z' + z] ? `${ART['tiles_z' + z].naturalWidth}x${ART['tiles_z' + z].naturalHeight}` : 'なし').join();
        // 本物の絵: 26個がそろっていて、名前どおりの場所に出る
        const all20 = [...ups, ...stats, ...skills], file = v => { const i = v.querySelector('img.ic'); return i ? i.src.split('/').pop().replace('.png', '') : 'なし'; }, shown = q => [...document.querySelectorAll(q)].map(file).join();
        o.icons = all20.length + ' ' + all20.filter(k => ART[k]?.naturalWidth !== 32 || ART[k]?.naturalHeight !== 32 || !ART[k].src.endsWith(`art/${k}.png`)).join(); o.iconUp = shown('.up') === ups.join(); const four = ['attack', 'whirl', 'dash', 'bolt'].map(s => 'icon_skill_' + s).join(); startRun(); updateHud(true); const empty = [...document.querySelectorAll('.sk,.tb')].every(v => !!v.querySelector('.ic') === (v.dataset.sk === 'atk')); hold3(); o.iconSk = empty && shown('.sk') === four && shown('.tb') === four; state = 'base'; show('base', true);
        const imgs = q => [...document.querySelectorAll(q)].map(v => v.querySelector('img.ic')?.src ?? null), is = (a, names) => a.length === names.length && a.every((v, i) => v !== null && v === ART[names[i]].src);
        for (const k of [...ups, ...stats, ...skills, 'bg_lighthouse', 'tiles_z1', 'tiles_z2', 'tiles_z3']) delete ART[k]; $('base').classList.remove('lit'); renderBase(); document.querySelectorAll('[data-sk] .ic').forEach(v => v.remove());
        o.before = imgs('.up').every(v => v === null) && document.querySelectorAll('.up .nm').length === 8;
        await fakeArt([...ups, ...stats, ...skills].map((k, i) => [k, 32, 32, 1]).concat([['bg_lighthouse', 480, 270, 1]]));
        // 見本は全部同じ絵になるので、絵ごとに印を付けて見分ける
        for (const k of [...ups, ...stats, ...skills]) ART[k] = { src: ART[k].src + '#' + k }; renderBase(); document.querySelectorAll('[data-sk] .ic').forEach(v => v.remove()); for (const k of skills) artReady(k); updateHud(true);
        o.up = is(imgs('.up'), ups); const bg = getComputedStyle($('base')).backgroundImage; o.bg = $('base').classList.contains('lit') && bg.includes('data:image/png') && bg.includes('linear-gradient');
        o.skill = is(imgs('.sk'), ['attack', 'whirl', 'dash', 'bolt'].map(s => 'icon_skill_' + s)) && is(imgs('.tb'), ['attack', 'whirl', 'dash', 'bolt'].map(s => 'icon_skill_' + s)); artReady('icon_skill_attack'); updateHud(true); o.once = document.querySelectorAll('.sk[data-sk=whirl] .ic').length * document.querySelectorAll('.sk[data-sk=atk] .ic').length;
        startRun(); window.update = () => {}; const seen = new Set(); let good = true; for (let i = 0; i < 160; i++) { player.skills = perSkill(); if (i % 2) hold3(); run.pendingLv = 1; openLevelUp(); cardOpts.forEach((c, j) => { const want = c.type === 'skill' ? 'icon_skill_' + c.k : 'icon_stat_' + c.c.key; seen.add(want); const el = document.querySelectorAll('.card')[j]; if (el.querySelector('img.ic')?.src !== ART[want].src || !el.textContent.includes(c.type === 'skill' ? SKILLS[c.k].name : c.c.name)) good = false; }); }
        o.card = `${good} ${seen.size}`; for (const k of [...stats, ...skills]) delete ART[k]; openLevelUp(); o.cardPlain = imgs('.card').every(v => v === null) && [...document.querySelectorAll('.card .n')].every(v => v.textContent); show('levelup', false); state = 'pause';
        // 前からの床と壁（新しい絵 floor_z・wall_z が読めないときの控え。新しい絵のほうは 21 で確かめる）
        for (const z of [1, 2, 3]) { delete ART['floor_z' + z]; delete ART['wall_z' + z]; } await fakeArt([1, 2, 3].map(z => ['tiles_z' + z, 320, 40, 8])); const draw = fn => { const u = []; const org = ctx.drawImage, orf = ctx.fillRect; let fill = 0; ctx.drawImage = function (im, sx, sy, sw, sh, x, y, w, h2) { u.push([im, sx / 40, x / TILE, y / TILE, w, sw]); return org.call(this, im, sx, sy, sw, sh, x, y, w, h2); }; ctx.fillRect = function (...a) { fill++; return orf.apply(this, a); }; try { fn(); } finally { delete ctx.drawImage; delete ctx.fillRect; } return [u, fill]; };
        o.zone = []; o.tile = true; for (const f2 of [3, 13, 23, 33]) { run.floor = f2; startFloor(); camX = player.x; camY = player.y; const [u, fill] = draw(drawTiles); o.zone.push([1, 2, 3].find(z => u.every(v => v[0] === ART['tiles_z' + z])) + ':' + fill);
          const kinds = new Set(); for (const [, n, x, y, w, sw] of u) { kinds.add(n); const open = map.t[y * map.W + x], below = y + 1 < map.H && map.t[(y + 1) * map.W + x], h = thash(x, y), want = open ? (h % 13 === 0 ? 4 : h % 17 === 0 ? 5 : h & 3) : below ? 7 : 6; if (n !== want || w <= TILE || sw !== 40) o.tile = `${x},${y} ${n} ${want}`; } if (kinds.size !== 8) o.tile = '種類が' + kinds.size; }
        for (const z of [1, 2, 3]) delete ART['tiles_z' + z]; const [u0, fill0] = draw(drawTiles); o.tilePlain = u0.length === 0 && fill0 > 50;
        return o;
      });
      check('灯台の背景: 重ねる景色を出し、その絵が読めないときは1枚の絵を灯台の画面の後ろに敷く', r.realBg === '480x270 true false true false none true', r.realBg);
      check('アイコン: スキル・能力・灯台の強化の絵26個を読み込む', r.icons === '26 ', r.icons);
      check('アイコン: 灯台の強化8つとスキルのボタン4つに、本物の絵が名前どおりに出る。空いている枠には出ない', r.iconUp === true && r.iconSk === true, J([r.iconUp, r.iconSk]));
      check('床と壁: 3区画の絵を読み込む', r.real === '320x40,320x40,320x40', r.real);
      check('受け入れ口: 灯台の強化・スキルのボタン・背景に、読めた絵が入る', r.before && r.up && r.skill && r.once === 1 && r.bg, J([r.before, r.up, r.skill, r.once, r.bg]));
      check('受け入れ口: レベルアップのカードに、スキルと能力の絵が入る。無ければ文字だけ', r.card === 'true 17' && r.cardPlain, J([r.card, r.cardPlain]));
      check('受け入れ口: 床と壁は、区画ごとの絵から8種類を使い分ける', J(r.zone) === '["1:0","2:0","3:0","1:0"]' && r.tile === true, J([r.zone, r.tile]));
      check('受け入れ口: 床と壁の絵が無いときは、これまでどおり色で塗る', r.tilePlain === true, String(r.tilePlain));
      await cf.close();
      const wide = await Promise.all([[1280, 720, false], [844, 390, true], [390, 844, true], [360, 640, true]].map(async ([width, height, touch]) => {
        const cw = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch }), w = await openGame(cw); await w.addScriptTag({ content: FAKE });
        const ok = await w.evaluate(async () => { await fakeArt([...UPGRADES.map(u => 'icon_up_' + u.key), ...STAT_CARDS.map(s => 'icon_stat_' + s.key), ...['whirl', 'dash', 'bolt', 'attack'].map(s => 'icon_skill_' + s)].map(k => [k, 32, 32, 1])); await new Promise(r2 => setTimeout(r2, 50));
          const inside = q => [...document.querySelectorAll(q)].filter(v => v.offsetParent !== null).every(v => { const a = v.getBoundingClientRect(); return [...v.querySelectorAll('.ic,.nm,.n,.d')].every(c => { const b = c.getBoundingClientRect(); return b.left >= a.left - 0.5 && b.right <= a.right + 0.5 && b.top >= a.top - 0.5 && b.bottom <= a.bottom + 0.5; }); });
          const bad = []; if (!inside('.up') || document.documentElement.scrollWidth > innerWidth) bad.push('強化'); startRun(); window.update = () => {}; run.pendingLv = 1; if (!inside('.sk') || !inside('.tb')) bad.push('ボタン'); openLevelUp(); if (!inside('.card')) bad.push('カード'); return bad.join() || 'OK'; });
        await cw.close(); return ok;
      }));
      check('受け入れ口: 絵を入れても、PC・スマホ横・スマホ縦で枠からはみ出さない', J(wide) === '["OK","OK","OK","OK"]', J(wide));
    }
    check('アイコン: PC・スマホ横・スマホ縦・タブレットで、枠からはみ出さず、▲が絵に重ならない', J(fit) === '[true,true,true,true,true]', J(fit));
  }

  // 17. 階段から帰る: 2回押すと帰れて、欠片が25%増える。倒れたとき・一時停止からやめたときは増えない
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    const enter = n => p.evaluate(n => { if (state === 'result') $('btnResBack').click(); startRun(); window.__up ??= update; window.update = () => {}; run.shards = n; enemies = []; map.stairs = { x: player.x, y: player.y }; onStairs = true; updateHud(true); }, n), at = () => p.evaluate(() => { updateHud(); return [state, $('homeBtn').textContent, $('homeBtn').classList.contains('armed')]; });
    await enter(400); const first = await at(); await p.click('#homeBtn'); const once = await at(); await p.evaluate(() => { homeUntil = 0; }); const wait = await at();
    await p.click('#homeBtn'); await p.click('#homeBtn'); const end = await p.evaluate(() => [state, $('resTitle').textContent, $('resList').textContent.includes('階段から帰った+100'), run.shards, meta.shards, meta.runs]);
    check('帰還: 1回押しただけでは帰らず、3秒たつと元に戻る', J([first, once, wait]) === J([['play', '灯台へ帰る（R）　欠片 +100', false], ['play', 'もう一度押すと帰る　欠片 +100', true], ['play', '灯台へ帰る（R）　欠片 +100', false]]), J([first, once, wait]));
    check('帰還: 続けて2回押すと帰り、欠片が25%増えて記録される', J(end) === '["result","灯台へ帰り着いた",true,500,500,1]', J(end));
    await p.reload(); await p.waitForTimeout(300); const kept = await rec(p); check('帰還: 開き直しても、増えた分が二重に足されない', kept.shards === 500 && kept.runs === 1, J(kept));
    await enter(400); await p.keyboard.press('KeyR'); await p.keyboard.press('KeyR'); const key = await p.evaluate(() => [state, run.shards]);
    const none = []; for (const kind of ['retreat', 'dead']) { await enter(400); none.push(await p.evaluate(k => { endRun(k); return [run.shards, $('resTitle').textContent, $('resList').textContent.includes('階段から帰った'), $('result').classList.contains('win')]; }, kind)); }
    await enter(400); await p.evaluate(() => { onStairs = false; updateHud(); }); const hidden = await p.isHidden('#stairsBox'); await p.keyboard.press('KeyR'); await p.keyboard.press('KeyR'); const off = await p.evaluate(() => state);
    check('帰還: Rキーでも帰れる。階段の上にいないときは、ボタンが出ず、キーも効かない', J(key) === '["result",500]' && hidden && off === 'play', J([key, hidden, off]));
    check('帰還: 倒れたときと、一時停止からやめたときは増えない', J(none) === '[[400,"灯台へ戻った",false,true],[400,"灯が消えた",false,false]]', J(none));
    await c.close();
    const gap = await Promise.all([[1280, 720, false], [844, 390, true], [390, 844, true], [360, 640, true]].map(async ([width, height, touch]) => {
      const cw = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch }), w = await openGame(cw);
      const ok = await w.evaluate(touch => { startRun(); window.update = () => {}; input.mode = touch ? 'touch' : 'mouse'; applyInputMode(); run.shards = 123456; map.stairs = { x: player.x, y: player.y }; onStairs = true; updateHud(true); homeUntil = performance.now() + 3000; updateHud();
        const box = q => document.querySelector(q).getBoundingClientRect(), a = box('#homeBtn'), b = box('#stairsBtn'), hit = (p2, q) => p2.left < q.right && p2.right > q.left && p2.top < q.bottom && p2.bottom > q.top; const others = [...document.querySelectorAll(touch ? '.tb' : '.sk')].map(v => v.getBoundingClientRect());
        return a.left >= 0 && a.right <= innerWidth && b.top - a.bottom >= 10 && others.every(v => !hit(a, v) && !hit(b, v)); }, touch);
      await cw.close(); return ok;
    }));
    check('帰還: 2つのボタンは離れていて、攻撃やスキルのボタンに重ならない（PC・スマホ横・スマホ縦）', J(gap) === '[true,true,true,true]', J(gap));
  }

  // 18. スキルの変化: Lv3 で出るカードと、3つの効き目
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}; startRun(); const up = update; window.update = () => {}; input.mode = 'touch';
      __blank(map); carve(map, 12, 12, 36, 36); map.start = { x: 30.5 * TILE, y: 30.5 * TILE }; map.stairs = null; map.chests = []; map.boss = false; flowFrom = -1;
      const home = (evo, lv = 3) => { state = 'play'; run.pendingLv = 0; hazards = []; fx = []; pshots = []; eshots = []; drops = []; enemies = []; Object.assign(player, { x: map.start.x, y: map.start.y, hp: 1e6, maxHp: 1e6, dashT: 0, whirlT: 0, twinT: 0, trailAt: null, iframes: 0, face: 0, skills: { whirl: lv, dash: lv, bolt: lv }, cds: { whirl: 0, dash: 0, bolt: 0 }, evo: { whirl: false, dash: false, bolt: false, ...evo } }); };
      const put = (type, dx, dy, set = {}) => { const e = makeEnemy(type, player.x + dx, player.y + dy, 1); Object.assign(e, { hp: 1e9, maxHp: 1e9, spd: 0, cd: 99, touchCd: 99, aggro: true }, set); enemies.push(e); return e; };
      const tick = (sec, each) => { for (let i = 0; i < sec * 60; i++) { input.keys.clear(); input.atkKey = input.atkTouch = input.atkMouse = false; readInput(); state = 'play'; up(1 / 60); each?.(i); } };
      // カード: Lv2 では出ず、Lv3 で必ず2枚（2つの変化）。選ぶと効いて、もう出ない
      const evoCards = () => { let n = 0; for (let i = 0; i < 40; i++) { run.pendingLv = 1; openLevelUp(); n += cardOpts.filter(v => v.type === 'evo').length; } return n; };
      home({}); player.skills = { whirl: 2, dash: 2, bolt: 2 }; const n2 = evoCards(); player.skills.whirl = 3; const n3 = evoCards(); const el = document.querySelector('.card.evo'); o.text = [...el.querySelectorAll('.k,.n,.d')].map(v => v.textContent).join('|');
      run.pendingLv = 1; chooseCard(cardOpts.findIndex(v => v.type === 'evo')); o.card = [n2, n3, player.evo.whirl, evoCards()].join(' '); show('levelup', false); state = 'play'; updateHud(true); o.hud = document.querySelector('.sk[data-sk=whirl] .rk').textContent + ' ' + document.querySelector('.sk[data-sk=dash] .rk').textContent; openBag(); o.bag = $('statList').textContent.includes('旋風斬 Lv3◆引き寄せの渦、疾風 Lv2、灯火弾 Lv2'); closeBag();
      // 引き寄せの渦: 届かない所の敵も当たる。主・構えの途中・壁の向こうは引き寄せない
      const spin = evo => { home({ whirl: evo }); const a = put('ghoul', 185, 0), b = put('ghoul', 0, -170), boss = put('ghoul', -190, 0, { boss: true, ai: 'none' }), aim = put('ghoul', 0, 185, { telegraph: {} }); const x0 = [boss.x, aim.y]; useSkill('whirl'); let at = null; tick(0.5, i => { if (at === null && (a.hp < 1e9 || fx.some(f => f.k === 'whirl'))) at = i; }); return [[a, b, boss, aim].map(e => +(e.hp < 1e9)).join(''), Math.abs(boss.x - x0[0]) < 1 && Math.abs(aim.y - x0[1]) < 1, at]; };
      const on = spin(true), off = spin(false); o.pull = J2([on[0], on[1], on[2] >= 8 && on[2] <= 11, off[0]]);
      home({ whirl: true }); for (let y = 12; y < 48; y++) map.t[y * map.W + 32] = 0; const far = put('ghoul', 150, 0), farX = far.x; useSkill('whirl'); tick(0.4); o.wall = far.hp === 1e9 && Math.abs(far.x - farX) < 1; for (let y = 12; y < 48; y++) map.t[y * map.W + 32] = 1;
      // 火の足跡: 走った跡に残り、敵だけを0.4秒ごとに焼いて、2.2秒で消える
      const run_ = evo => { home({ dash: evo }); const aim = aimAngle, x0 = player.x; window.aimAngle = () => 0; useSkill('dash'); window.aimAngle = aim; const hp0 = player.hp; let e = null, hits = 0, hp = 1e9, most = 0; tick(3, i => { if (i === 20) { e = put('ghoul', 0, 0); e.x = x0 + 120; e.y = player.y; } if (e && e.hp < hp) { hits++; hp = e.hp; } /* 走り終わってから、跡の真ん中に敵を立たせる */ most = Math.max(most, hazards.filter(h => h.k === 'trail').length); }); return [most, hits, player.hp === hp0, hazards.length]; };
      const t1 = run_(true), t0 = run_(false); o.trail = J2([t1[0] >= 7 && t1[0] <= 12, t1[1] >= 5 && t1[1] <= 6, t1[2], t1[3], t0[0], t0[1]]); o.trailRaw = J2([t1, t0]);
      // はぜる灯: 1回だけ3つに分かれて、少し離れた敵にも当たる
      const shoot = evo => { home({ bolt: evo }); put('ghoul', 160, 0); const ring = [0, 1, 2, 3, 5, 6, 7].map(i => put('ghoul', 160 + Math.cos(i * TAU / 8) * 135, Math.sin(i * TAU / 8) * 135)); player.x -= 0; input.mode = 'touch'; const org = explodeAt; let booms = [], most = 0; window.explodeAt = (x, y, rad, m) => { booms.push(rad); org(x, y, rad, m); }; const aim = aimAngle; window.aimAngle = () => 0; useSkill('bolt'); window.aimAngle = aim; tick(1.5, () => { most = Math.max(most, pshots.length); }); window.explodeAt = org; return [booms.join(), most, ring.filter(e => e.hp < 1e9).length]; };
      const rnd0 = Math.random; Math.random = () => 0.25; const s1 = shoot(true), s0 = shoot(false); Math.random = rnd0; /* 飛び散る向きを決めておく */ o.split = J2([s1[0], s1[1], s1[2] >= 2, s0[0], s0[2]]); o.splitRaw = J2([s1, s0]);
      startRun(); o.reset = Object.values(player.evo).every(v => v === 0);
      function J2(v) { return JSON.stringify(v); }
      return o;
    });
    check('スキルの変化: Lv3 になると、選ぶまで毎回2枚（2つの変化）が出て、選んだ後は出ない', r.card === '0 80 1 0' && r.text === '旋風斬が変化　どちらか1つ|引き寄せの渦|旋風斬で回る直前に、周りの敵を引き寄せる', J([r.card, r.text]));
    check('スキルの変化: スキルの欄に◆が付き、バッグに名前が出る', r.hud === '◆Lv3 Lv2' && r.bag, J([r.hud, r.bag]));
    check('スキルの変化: 引き寄せの渦は、離れた敵を引き寄せてから回る。主と、構えの途中の敵は動かさない', r.pull === '["1100",true,true,"0000"]', r.pull);
    check('スキルの変化: 引き寄せの渦は、壁の向こうの敵を引き寄せない', r.wall === true, String(r.wall));
    check('スキルの変化: 火の足跡は、敵だけを0.4秒ごとに焼いて、時間で消える', r.trail === '[true,true,true,0,0,0]', r.trailRaw);
    check('スキルの変化: はぜる灯は、1回だけ3つに分かれて、離れた敵にも当たる', r.split === '["72,46,46,46",3,true,"72",0]', r.splitRaw);
    check('スキルの変化: 次の挑戦では、元に戻る', r.reset === true, String(r.reset));
    await c.close();
  }

  // 19. 画面の部品の絵: 読み込み・切り分け・重なり・文字の読みやすさ・絵が無いとき
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    const loaded = await p.evaluate(() => [UI_IMG.length, UI_ART.filter((k, i) => !UI_IMG[i].complete || !UI_IMG[i].naturalWidth).join(), document.documentElement.classList.contains('ui'), $('base').querySelector('h1 img').naturalWidth, $('base').querySelector('h1 img').alt, document.body.innerText.includes('LANTERN KEEPER'), document.body.textContent.includes('LEVEL UP —')]);
    check('画面の部品: 絵を全部読み込み、題字は看板の絵で出す', J(loaded) === J([loaded[0], '', true, 168, '灯守りの迷宮', false, false]) && loaded[0] >= 35, J(loaded));
    // CSS が使う絵は、どれも読み込みの一覧に入っていて、ファイルもある（一覧に無いと、読めなくても気づけない）
    const css = fs.readFileSync(GAME, 'utf8'), used = [...new Set([...css.matchAll(/url\(art\/([\w/]+)\.png\)/g)].map(m => m[1]))], list = await p.evaluate(() => UI_ART);
    const lost = used.filter(k => !list.includes(k) || !fs.existsSync(path.join(__dirname, '..', 'art', k + '.png'))), idle = list.filter(k => k !== 'ui_logo' && !used.includes(k));
    check('画面の部品: 見た目の指定に出てくる絵は、全部読み込みの一覧にあり、使わない絵は入れていない', used.length > 30 && !lost.length && !idle.length, `${used.length}個 足りない: ${lost} 使わない: ${idle}`);
    // 切り分けた絵（art/ui/）は、元の部品を4倍にした物とぴったり同じ
    const PART = { ui_wood: ['wood', 48, 48], ui_paper: ['paper', 48, 48], ui_card: ['card', 64, 64], ui_button: ['btn', 48, 24], ui_slot: ['slot', 24, 24], ui_bar: ['bar', 48, 12], ui_fill: ['fill', 16, 8], ui_bossbar: ['boss', 96, 24], ui_plate: ['plate', 64, 20], ui_ground: ['ground', 64, 64], ui_book: ['book', 72, 72], ui_spine: ['spine', 24, 32], ui_bag: ['bag', 72, 72], ui_skill: ['skill', 36, 40] };
    const data = f => 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, '..', 'art', f + '.png')).toString('base64'), jobs = [];
    for (const [src, [name, w, h]] of Object.entries(PART)) { const files = fs.readdirSync(path.join(__dirname, '..', 'art', 'ui')).filter(f => new RegExp(`^${name}\\d*\\.png$`).test(f)); jobs.push({ src, name, w, h, sheet: data(src), cut: Object.fromEntries(files.map(f => [f.slice(0, -4), data('ui/' + f.slice(0, -4))])) }); }
    const cut = await p.evaluate(async jobs => {
      const px = async (u, w, h, sx, sy, sw, sh) => { const im = new Image(); im.src = u; await im.decode(); const v = document.createElement('canvas'), g = v.getContext('2d'); v.width = w ?? im.width; v.height = h ?? im.height; g.imageSmoothingEnabled = false; if (w) g.drawImage(im, sx, sy, sw, sh, 0, 0, w, h); else g.drawImage(im, 0, 0); return [v.width, v.height, g.getImageData(0, 0, v.width, v.height).data]; };
      const bad = []; let n = 0;
      for (const j of jobs) { const im = new Image(); im.src = j.sheet; await im.decode(); const cols = im.width / j.w, all = cols * im.height / j.h; if (Object.keys(j.cut).length !== all) bad.push(`${j.name} の数 ${Object.keys(j.cut).length}/${all}`);
        for (let i = 0; i < all; i++) { const k = j.name + (all > 1 ? i + 1 : ''); if (!j.cut[k]) { bad.push(k + ' なし'); continue; } const a = await px(j.sheet, j.w * 4, j.h * 4, (i % cols) * j.w, Math.floor(i / cols) * j.h, j.w, j.h), b = await px(j.cut[k]); n++; if (a[0] !== b[0] || a[1] !== b[1] || a[2].some((v, q) => v !== b[2][q])) bad.push(k); } }
      return [n, bad.join()];
    }, jobs);
    check('画面の部品: 切り分けた絵は、元の部品と同じ（違えば game/test/slice_ui.py を回す）', cut[0] === 31 && !cut[1], J(cut));
    await c.close();
    // どの画面の大きさでも、戦闘中の表示が重ならず、文字がボタンや紙からはみ出さない
    const sizes = [[1920, 1080, false], [1280, 720, false], [1000, 700, false], [844, 390, true], [768, 1024, true], [390, 844, true], [360, 640, true]];
    const fit = await Promise.all(sizes.map(async ([width, height, touch]) => {
      const cw = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch }), w = await openGame(cw);
      const r = await w.evaluate(async touch => {
        const bad = [], box = e => { const q = e.getBoundingClientRect(); return { l: q.left, t: q.top, r: q.right, b: q.bottom, w: q.width }; }, on = e => e.offsetParent !== null || getComputedStyle(e).position === 'fixed', hit = (a, b) => a.l < b.r - 1 && a.r > b.l + 1 && a.t < b.b - 1 && a.b > b.t + 1;
        // 文字が枠に収まっているか（文字そのものの場所を測る）
        const text = (root, q, where) => { for (const e of root.querySelectorAll(q)) { if (!on(e) || !e.textContent.trim()) continue; const f = box(e), m = getComputedStyle(e).borderImageSource === 'none' ? -1 : 3, rects = [], tw = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); while (tw.nextNode()) { const s = tw.currentNode.data, g = document.createRange(); if (!s.trim()) continue; g.setStart(tw.currentNode, s.length - s.trimStart().length); g.setEnd(tw.currentNode, s.trimEnd().length); rects.push(...g.getClientRects()); } for (const v of rects) if (v.width > 1 && (v.left < f.l + m || v.right > f.r - m || v.top < f.t - (m < 0 ? 8 : 1) || v.bottom > f.b + (m < 0 ? 8 : 1))) { bad.push(`${where} はみ出し「${e.textContent.trim().slice(0, 10)}」${[v.left - f.l, f.r - v.right, v.top - f.t, f.b - v.bottom].map(Math.round)}`); break; } } };
        input.mode = touch ? 'touch' : 'mouse'; meta.shards = 5000; meta.up = { hp: 10, atk: 9, def: 4, light: 5, luck: 3, start: 1, shard: 2, revive: 1 }; meta.best = 128; meta.runs = 1234; meta.kills = 123456; meta.bosses = 321; carried = { floor: 27, shards: 1234 }; renderBase();
        const start = box($('btnStart')); if (start.b > innerHeight) bad.push(`開いた時に「迷宮に潜る」が見えない ${start.b | 0}/${innerHeight}`);
        text($('base'), '.btn,.plate,.purse .amt,.up .nm', '灯台'); if (document.documentElement.scrollWidth > innerWidth || $('base').scrollWidth > $('base').clientWidth) bad.push('灯台が横にはみ出す');
        for (const u of document.querySelectorAll('.up')) { const b = box(u.querySelector('.btn')); for (const e of u.querySelectorAll('.pips i,.nm,small,.d')) if (hit(box(e), b)) { bad.push('強化のボタンに重なる ' + e.tagName + e.className); break; } }
        for (const e of $('base').querySelectorAll('.desk .prop')) if (on(e) && hit(box(e), box($('base').querySelector('.book')))) bad.push('小物が日誌に重なる');
        startRun(); window.update = () => {}; run.floor = 125; startFloor(); player.maxHp = 12345; player.hp = 12340; player.lv = 128; run.shards = 123456; map.stairs = { x: player.x, y: player.y }; bossRef = { hp: 5, maxHp: 10, x: 0, y: 0 }; bossAwake = true; $('bossName').textContent = '灯を呑むもの'; show('bossWrap', true); map.boss = false; run.candle.left = 10; player.chainN = 128; player.chainT = 3; /* ろうそくと連鎖も出しておく（灯狩りと戦っている時と同じ並び） */ $('toasts').textContent = ''; for (let i = 0; i < 3; i++) toast('拾った：', '#fff', '灼けつく灯守りの外套 ▲'); updateHud(true);
        for (const stairs of [false, true]) { // 主と戦っている間と、階段の上（主の棒と階段のボタンは、同時には出ない）
        if (stairs) { bossRef = null; show('bossWrap', false); onStairs = true; updateHud(true); }
        const wrap = $('bossWrap'), bar = box($('bossBar')), hud = { 体力など: box($('hudTL')), 地図: box(document.querySelector('.mapbox')), バッグ: box($('btnBag')), 停止: box($('btnPause')), 灯の明るさ: box($('btnWick')), 主の名前と棒: { l: Math.min(box(wrap).l, bar.l - 54), r: Math.max(box(wrap).r, bar.r + 54), t: box(wrap).t, b: bar.b + 16 }, 拾った知らせ: box($('toasts')), 連鎖: box($('chain')), 帰る: box($('homeBtn')), 下りる: box($('stairsBtn')) }; for (const k of stairs ? ['主の名前と棒'] : ['帰る', '下りる']) delete hud[k];
        document.querySelectorAll(touch ? '.tb' : '.sk').forEach((e, i) => { hud['スキル' + i] = box(e); if (on(e) === false) bad.push('スキルが出ていない'); }); if (!on($('chain')) || !on($('candle'))) bad.push('連鎖かろうそくが出ていない'); if (hit(box($('candle')), box($('runShards').lastElementChild))) bad.push('ろうそくが欠片の数に重なる'); const K = Object.keys(hud);
        for (let i = 0; i < K.length; i++) { const a = hud[K[i]]; if (a.l < 0 || a.r > innerWidth || a.t < 0 || a.b > innerHeight) bad.push(K[i] + 'が画面の外'); for (let j = i + 1; j < K.length; j++) if (hit(a, hud[K[j]]) && !(K[i].startsWith('スキル') && touch)) bad.push(`${K[i]}と${K[j]}が重なる`); }
        if (stairs && hit(hud.帰る, { l: innerWidth / 2 - 14, r: innerWidth / 2 + 14, t: innerHeight / 2 - 40, b: innerHeight / 2 })) bad.push('帰るボタンが灯守りを隠す'); }
        for (const id of ['btnBag', 'btnPause']) { const s = $(id).querySelector('span'); if (!$(id).textContent.trim() || box(s).w > 1.5 || !getComputedStyle($(id).querySelector('.mk')).backgroundImage.includes('ui_marks')) bad.push(id + 'の印'); } if (box($('btnWick')).w < 44 || box($('btnWick')).h < 44 || !getComputedStyle($('btnWick').querySelector('.mk')).backgroundImage.includes('ui_lamp')) bad.push('灯の明るさの印'); text(document, '#homeBtn,#stairsBtn', '戦闘');
        player.skills = { whirl: 3, dash: 3, bolt: 3 }; run.pendingLv = 2; for (let i = 0; i < 25; i++) { openLevelUp(); text($('levelup'), '.card .n,.card .d,.plate', '札'); for (const v of document.querySelectorAll('.card')) { const f = box(v); for (const e of v.querySelectorAll('.ic,.k,.n,.d,.hot')) { const b = box(e); if (b.l < f.l + 14 || b.r > f.r - 14 || b.t < f.t + 10 || b.b > f.b - 12) bad.push('札の縁に当たる ' + e.className); } } } show('levelup', false);
        state = 'play'; player.bag = Array.from({ length: 15 }, (_, i) => makeItem(120, 0, ['weapon', 'armor', 'charm'][i % 3], 'legend')); openBag(); moreOpen = true; for (let i = 0; i < 15; i += 4) { document.querySelectorAll('#cells .cell')[i].click(); text($('bag'), '.btn,.plate,.detail .nm,.detail .d', 'バッグ'); const f = box($('detail')); for (const e of $('detail').querySelectorAll('li,.btn,.nm,.diff span')) if (box(e).w && (box(e).r > f.r - 10 || box(e).l < f.l + 8)) bad.push('性能の紙からはみ出す'); } if ($('bag').scrollWidth > $('bag').clientWidth) bad.push('バッグが横にはみ出す'); closeBag();
        openPause(); show('giveUpConfirm', true); text($('pause'), '.btn,.plate', '一時停止'); resume(); run.shardLog.home = 25000; endRun('home'); text($('result'), '.btn,.plate', '結果');
        return [...new Set(bad)].join(' / ') || 'OK';
      }, touch);
      await cw.close(); return r;
    }));
    check('画面の部品: 7つの画面の大きさで、表示が重ならず、文字が枠からはみ出さない', fit.every(v => v === 'OK'), J(fit));
    // 紙・真鍮・木の上の文字が読める濃さか（明るさの比 4.5 以上。大きい字と、押せないボタンは 3 以上）
    const cr = await browser.newContext({ viewport: { width: 1280, height: 720 } }), q = await openGame(cr);
    const pale = await q.evaluate(() => {
      const lum = s => { const v = s.match(/[\d.]+/g).slice(0, 3).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; }, bad = []; let n = 0;
      const look = (sel, back, min = 4.5) => { const L = [...document.querySelectorAll(sel)]; if (!L.length) bad.push('見つからない ' + sel); for (const e of L) { const a = lum(getComputedStyle(e).color), b = lum(back), k = (Math.max(a, b) + .05) / (Math.min(a, b) + .05); n++; if (k < min) bad.push(`${sel} ${k.toFixed(1)}`); } };
      const PAPER = 'rgb(208,175,142)', BRASS = 'rgb(183,126,68)', WOOD = 'rgb(74,56,53)', LEATHER = 'rgb(56,41,42)';
      meta.shards = 100; meta.up = { hp: 10, atk: 2 }; carried = { floor: 3, shards: 5 }; renderBase();
      look('.purse .lbl,.purse .amt,.sync,.carried,.up .nm,.up small,.up .d,.howto summary,.howto p,.howto b,.howto kbd', PAPER); look('.up .btn:not(:disabled),.up .btn:not(:disabled) .c,#btnStart', BRASS); look('.up .btn:disabled', 'rgb(140,123,104)', 3); look('#base .snd', WOOD);
      startRun(); window.update = () => {}; player.skills = { whirl: 3, dash: 1, bolt: 1 }; do openLevelUp(); while (!cardOpts.some(o => o.type === 'evo') || !cardOpts.some(o => o.type === 'stat')); look('.card .k,.card .n,.card .d', PAPER); look('#luTitle', BRASS); show('levelup', false); state = 'play';
      player.bag = RARITY.map(r => makeItem(20, 0, 'weapon', r.key)); openBag(); for (let i = 0; i < 4; i++) { document.querySelectorAll('#cells .cell')[i].click(); look('#detail .nm', PAPER); look('#detail .meta,#detail li,#detail .diff span,#detail .cmp', PAPER); } look('#detail .sp', PAPER); look('#detail .btn', BRASS); look('.stats div,.stats b,#bag .sect h3,.slot .nm,.cell .arw', LEATHER); look('.slot .sl', LEATHER); closeBag();
      endRun('home'); look('.reslist span', PAPER); return [n, [...new Set(bad)].join(' / ')];
    });
    check('画面の部品: 紙・真鍮・木・革の上の文字が、読める濃さになっている', pale[0] > 80 && !pale[1], J(pale));
    await cr.close();
    // 絵が1つでも読めなければ、線と色だけの見た目に戻り、文字のボタンで遊べる
    const bare = path.join(TMP, 'bare'); fs.mkdirSync(bare); fs.copyFileSync(PAGE, path.join(bare, 'page.html')); fs.cpSync(path.join(TMP, 'art'), path.join(bare, 'art'), { recursive: true }); fs.rmSync(path.join(bare, 'art', 'ui', 'btn6.png'));
    const cb = await browser.newContext({ viewport: { width: 390, height: 844 } }), b = await cb.newPage(); await b.goto(pathToFileURL(path.join(bare, 'page.html')).href); await b.waitForTimeout(400);
    const plain = await b.evaluate(() => { const w = e => Math.round(e.getBoundingClientRect().width), o = [document.documentElement.classList.contains('ui'), getComputedStyle($('btnStart')).borderImageSource, w(document.querySelector('.logo')), w(document.querySelector('h1 span')) > 100]; $('btnStart').click(); o.push(state, $('btnBag').querySelector('span').getBoundingClientRect().width > 20, getComputedStyle($('btnBag').querySelector('.mk')).display); return o; });
    check('画面の部品: 絵が1つでも読めないときは、線と色だけの見た目に戻る', J(plain) === '[false,"none",0,true,"play",true,"none"]', J(plain));
    await cb.close();
  }

  // 20. BGM: 場面ごとの曲・重ねての入れ替え・くり返しのつなぎ目・大きさ・ファイルが無いとき
  {
    const NAMES = ['base', 'z1', 'z2', 'z3', 'boss'], snd = path.join(__dirname, '..', 'snd'), files = NAMES.filter(n => fs.existsSync(path.join(snd, `bgm_${n}.js`))), size = files.reduce((a, n) => a + fs.statSync(path.join(snd, `bgm_${n}.js`)).size, 0) / 1e6;
    check('BGM: 5場面の曲がそろっていて、合わせて10MB以内', files.length === 5 && size < 10, `${files.join()} ${size.toFixed(1)}MB`);
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), asked = [], p = await c.newPage(); p.on('pageerror', e => pageErrors.push('BGM: ' + e.message)); p.on('request', r => { const m = r.url().match(/bgm_(\w+)\.js/); if (m) asked.push(m[1]); });
    await p.goto(pathToFileURL(PAGE).href); await p.evaluate(HELPERS); await p.waitForTimeout(300); const cold = [asked.join(), await p.evaluate(() => bgm.now === null)];
    const until = n => p.waitForFunction(v => (bgm.now?.name ?? null) === v, n, { timeout: 8000 }).then(() => true, () => false);
    await p.mouse.click(5, 5); const base = await until('base'), only = asked.join(); await p.click('#btnStart'); await p.evaluate(() => { __t.skipLevelUps(); damagePlayer = () => {}; enemies = []; }); const z1 = await until('z1');
    check('BGM: 画面に触るまで読まず鳴らさず、触ると灯台の曲、潜ると坑道の曲。読むのは要る曲だけ', cold[0] === '' && cold[1] && base && only === 'base' && z1 && asked.join() === 'base,z1', J([cold, base, only, z1, asked.join()]));
    // 入れ替わりの途中は、前の曲が消えながら次の曲が大きくなる。本当に音が出ているかは、出口で波を測る
    const sw = await p.evaluate(async () => {
      const an = sound.ctx.createAnalyser(), w = new Float32Array(an.fftSize = 8192), rest = s => new Promise(r => setTimeout(r, s * 1000)), level = () => { an.getFloatTimeDomainData(w); return Math.sqrt(w.reduce((a, v) => a + v * v, 0) / w.length); }; sound.music.connect(an);
      await rest(2.2); const a = Math.max(level(), (await rest(0.4), level()), (await rest(0.4), level())), old = bgm.now; run.floor = 11; startFloor(); enemies = []; for (let i = 0; i < 80 && bgm.now?.name !== 'z2'; i++) await rest(0.1);
      await rest(0.35); const mid = [old.g.gain.value, bgm.now.g.gain.value]; await rest(2.2); return { a, mid, end: [old.g.gain.value, bgm.now.g.gain.value], name: bgm.now.name, kept: Object.keys(bgm.buf).join(), want: BGM_VOL.z2, from: BGM_VOL.z1, loop: [bgm.now.src.loop, bgm.now.src.loopStart === BGM_PAD, Math.abs(bgm.now.src.loopEnd - BGM_PAD - bgm.buf.z2.len) < 1e-3].join() };
    });
    check('BGM: 本当に音が出ていて、区域が変わると重なりながら入れ替わり、前の曲は捨てる', sw.a > 0.002 && sw.mid[0] < sw.from * 0.8 && sw.mid[0] > sw.from * 0.02 && sw.mid[1] > 0.02 && sw.mid[1] < sw.want && sw.end[0] < 0.01 && Math.abs(sw.end[1] - sw.want) < 0.01 && sw.name === 'z2' && sw.kept === 'z2' && sw.loop === 'true,true,true', J(sw));
    // 場面と曲の組み合わせ
    const map1 = await p.evaluate(() => {
      const o = [], at = (f, fn) => { run.floor = f; startFloor(); enemies = map.boss ? enemies : []; state = 'play'; if (fn) fn(); o.push(bgmScene()); }; update = () => {}; tickBgm = () => {};
      at(1); at(10); at(11); at(21); at(31); at(5); at(5, wakeBoss); at(5, () => { wakeBoss(); state = 'pause'; }); at(5, () => { wakeBoss(); bossRef.hp = 0; }); at(5, () => { state = 'dead'; }); state = 'play'; endRun('dead'); o.push(bgmScene()); $('btnResBack').click(); o.push(bgmScene()); return o.map(v => v ?? 'なし').join(' ');
    });
    check('BGM: 区域ごとの曲、主が目を覚ますと主の曲、倒すと区域の曲、力尽きたときと結果は曲なし', map1 === 'z1 z1 z2 z3 z1 z1 boss boss z1 なし なし base', map1);
    await c.close();
    // 大きさ: 手を止める画面では半分、小・切にも従う。主の階では主の曲を先に読む
    const c2 = await browser.newContext({ viewport: { width: 1280, height: 720 } }), q = await c2.newPage(), ask2 = []; q.on('pageerror', e => pageErrors.push('BGM: ' + e.message)); q.on('request', r => { const m = r.url().match(/bgm_(\w+)\.js/); if (m) ask2.push(m[1]); }); await q.goto(pathToFileURL(PAGE).href); await q.evaluate(HELPERS); await q.waitForTimeout(200); await q.click('#btnStart');
    const vol = await q.evaluate(async () => {
      __t.skipLevelUps(); damagePlayer = () => {}; enemies = []; const rest = s => new Promise(r => setTimeout(r, s * 1000)), v = async () => { await rest(0.9); return +sound.music.gain.value.toFixed(2); }, o = [await v()]; state = 'road'; o.push(await v()); state = 'play'; await v();
      openPause(); o.push(await v()); nextSound(); o.push(await v()); resume(); o.push(await v()); nextSound(); await rest(0.2); o.push(sound.ctx.state); nextSound(); await rest(0.3); o.push(await v()); run.floor = 5; startFloor(); await rest(2); const keep = [!!bgm.buf.boss]; wakeBoss(); damagePlayer = () => {}; await rest(0.4); keep.push(bgm.now?.name); bossRef.hp = 0; await rest(0.5); keep.push(bgm.on, !!bgm.buf.boss); run.floor = 6; startFloor(); enemies = []; await rest(0.4); keep.push(!!bgm.buf.boss, bgm.now?.name); run.candle.left = 2; await rest(3.2); const b1 = bgm.buf.boss; await rest(0.4); keep.push(bgm.now?.name, !!b1 && b1 === bgm.buf.boss); return [o, keep.join()]; // 灯狩りが来ても、主の曲に替わり、読み直しをくり返さない
    });
    check('BGM: 道を選ぶ間と一時停止では半分の大きさ、音の小・切に従う。主の階に着くと主の曲を先に読み、起きたらすぐ鳴らし、階を離れたら捨てる。灯狩りが来た時も、主の曲に替わる', J(vol[0]) === '[0.8,0.4,0.4,0.15,0.3,"suspended",0.8]' && ask2.includes('boss') && vol[1] === 'true,boss,z1,true,false,z1,boss,true', J([vol, ask2.join()]));
    // くり返しのつなぎ目: ほどいた長さが足り、つなぎ目の段差がその前後の揺れより大きくなく、前後で大きさが急に変わらない
    const seam = await q.evaluate(async names => {
      const o = {}; for (const n of names) {
        delete bgm.wait[n]; delete bgm.buf[n]; await loadBgm(n); const { b, len } = bgm.buf[n], sr = b.sampleRate, x = new OfflineAudioContext(2, sr * 4, sr), s = x.createBufferSource(); s.buffer = b; s.loop = true; s.loopStart = BGM_PAD; s.loopEnd = BGM_PAD + len; s.connect(x.destination); s.start(0, BGM_PAD + len - 2);
        const d = (await x.startRendering()).getChannelData(0), k = 2 * sr, step = i => Math.abs(d[i] - d[i - 1]), rms = (a, z) => Math.sqrt(d.slice(a, z).reduce((p, v) => p + v * v, 0) / (z - a)); let big = 0, at = 0; for (let i = k - sr; i < k + sr; i++) { if (Math.abs(i - k) <= 40) at = Math.max(at, step(i)); else big = Math.max(big, step(i)); }
        // その曲の中で、となり合う0.25秒どうしの大きさがふだんどれだけ変わるか（下から9割の値）
        const m = b.getChannelData(0), q = sr >> 2, st = []; for (let i = Math.round(BGM_PAD * sr) + q; i + q < m.length; i += q >> 1) { let a = 0, z = 0; for (let k = 0; k < q; k++) { a += m[i - q + k] ** 2; z += m[i + k] ** 2; } st.push(Math.abs(10 * Math.log10((z + 1e-12) / (a + 1e-12)))); } st.sort((a, b) => a - b); const usual = st[Math.floor(st.length * 0.9)];
        let peak = 0; for (let c = 0; c < 2; c++) for (const v of b.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
        o[n] = [+(b.duration - len).toFixed(2), +(at / big).toFixed(2), +(20 * Math.log10(rms(k, k + sr / 4) / rms(k - sr / 4, k))).toFixed(1), +peak.toFixed(2), Math.round(len), +(20 * Math.log10(Math.sqrt([0, 1].reduce((t, c) => t + b.getChannelData(c).reduce((a, v) => a + v * v, 0), 0) / b.length / 2) * BGM_VOL[n])).toFixed(1), +usual.toFixed(1)]; delete bgm.buf[n]; delete bgm.wait[n];
      } return o;
    }, files);
    check('BGM: どの曲も50秒以上あり、くり返す所で音が途切れず、段差も、その曲のふだんより急な大きさの変化もない', files.length === 5 && Object.values(seam).every(([extra, jump, db, peak, len, , usual]) => extra > 0.45 && extra < 0.7 && jump <= 1 && Math.abs(db) <= usual && usual > 1 && peak < 1.02 && len >= 50), J(seam));
    const LEVEL = { base: -26, z1: -23, z2: -24, z3: -21, boss: -20 }; check('BGM: 曲ごとの大きさが、効果音に合わせて測った値のまま（曲を替えたら測り直す）', files.length === 5 && Object.entries(seam).every(([n, v]) => Math.abs(v[5] - LEVEL[n]) < 1), J(Object.fromEntries(Object.entries(seam).map(([n, v]) => [n, v[5]]))));
    await c2.close();
    // 曲が無い・こわれているとき
    const alive = [];
    for (const kill of ['無い', 'こわれた曲', 'つなげない']) {
      const cx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); if (kill === 'つなげない') await cx.addInitScript('AudioContext.prototype.createBufferSource = () => { throw new Error("broken"); };'); else await cx.route('**/bgm_*.js', r => kill === '無い' ? r.abort() : r.fulfill({ body: 'window.BGM_DATA = new Proxy({}, { get: () => ({ len: 9, mp3: "AAAA" }) });', contentType: 'text/javascript' }));
      const x = await openGame(cx); await x.click('#btnStart'); await x.waitForTimeout(700); alive.push(await x.evaluate(() => { const t = run.time; return new Promise(r => setTimeout(() => r(bgm.now === null && (state === 'play' || state === 'levelup') && player.hp > 0), 200)); })); await cx.close();
    }
    check('BGM: 曲のファイルが無くても、こわれていても、ゲームは動く', J(alive) === '[true,true,true]', J(alive));
  }

  // 21. 新しいマップの絵: 大きさ・継ぎ目・壁の組み合わせ・飾りと置物の場所・絵が無いとき
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c), art = path.join(__dirname, '..', 'art'), zones = [1, 2, 3].filter(z => fs.existsSync(path.join(art, `floor_z${z}.png`)));
    const real = await p.evaluate(zones => Object.fromEntries(zones.map(z => [z, { size: ['floor', 'wall', 'deco', 'prop'].map(k => { const i = ART[`${k}_z${z}`]; return i ? `${i.naturalWidth}x${i.naturalHeight}` : 'なし'; }).join() }])), zones);
    // 絵の中身は、ファイルを直接ほどいて調べる
    const png = f => { const b = fs.readFileSync(path.join(art, f)), w = b.readUInt32BE(16), h = b.readUInt32BE(20), type = b[25], ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type]; let o = 8, dat = [], pal, trn; while (o < b.length) { const n = b.readUInt32BE(o), t = b.toString('latin1', o + 4, o + 8), d = b.subarray(o + 8, o + 8 + n); if (t === 'IDAT') dat.push(d); if (t === 'PLTE') pal = d; if (t === 'tRNS') trn = d; o += n + 12; }
      const raw = require('zlib').inflateSync(Buffer.concat(dat)), st = w * ch, out = Buffer.alloc(st * h); if (b[24] !== 8 || b[28]) throw new Error(f + ' は8ビットの PNG ではない'); for (let y = 0; y < h; y++) { const ft = raw[y * (st + 1)]; for (let x = 0; x < st; x++) { const a = x >= ch ? out[y * st + x - ch] : 0, u = y ? out[(y - 1) * st + x] : 0, q = x >= ch && y ? out[(y - 1) * st + x - ch] : 0, pa = Math.abs(u - q), pb = Math.abs(a - q), pc = Math.abs(a + u - 2 * q); out[y * st + x] = raw[y * (st + 1) + 1 + x] + [0, a, u, (a + u) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? u : q][ft]; } }
      return { w, h, at: (x, y) => { const i = (y * w + x) * ch; return type === 3 ? [pal[out[i] * 3], pal[out[i] * 3 + 1], pal[out[i] * 3 + 2], trn?.[out[i]] ?? 255] : type === 6 ? [...out.subarray(i, i + 4)] : type === 2 ? [...out.subarray(i, i + 3), 255] : [out[i], out[i], out[i], ch === 2 ? out[i + 1] : 255]; } }; };
    const lum = q => q[0] * 0.3 + q[1] * 0.59 + q[2] * 0.11, bad = [];
    for (const z of zones) {
      if (real[z].size !== '320x320,320x180,288x48,256x80') { bad.push(`区画${z} 大きさ ${real[z].size}`); continue; }
      const F = png(`floor_z${z}.png`), W = png(`wall_z${z}.png`), D = png(`deco_z${z}.png`), P = png(`prop_z${z}.png`), dif = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]), avg = (n, f) => { let s = 0; for (let i = 0; i < n; i++) s += f(i); return s / n; };
      const seamX = (I, h, x0, w, y0 = 0) => avg(h, y => dif(I.at(x0 + w - 1, y0 + y), I.at(x0, y0 + y))) / Math.max(1, avg(h, y => avg(w - 1, x => dif(I.at(x0 + x, y0 + y), I.at(x0 + x + 1, y0 + y))))), seamY = (I, w, x0, h, y0 = 0) => avg(w, x => dif(I.at(x0 + x, y0 + h - 1), I.at(x0 + x, y0))) / Math.max(1, avg(w, x => avg(h - 1, y => dif(I.at(x0 + x, y0 + y), I.at(x0 + x, y0 + y + 1)))));
      const s = [seamX(F, 320, 0, 320), seamY(F, 320, 0, 320), seamX(W, 60, 0, 320)]; if (s.some(v => v > 2)) bad.push(`区画${z} 継ぎ目 ${s.map(v => v.toFixed(1))}`);
      let clear = 0; for (const I of [F, W]) for (let y = 0; y < I.h; y++) for (let x = 0; x < I.w; x++) if (I.at(x, y)[3] !== 255) clear++; if (clear) bad.push(`区画${z} 床か壁に透明 ${clear}`);
      let half = 0; for (const I of [D, P]) for (let y = 0; y < I.h; y++) for (let x = 0; x < I.w; x++) { const a = I.at(x, y)[3]; if (a && a !== 255) half++; } if (half) bad.push(`区画${z} 飾りか置物に半透明 ${half}`);
      for (const [I, w, n, k] of [[D, 48, 6, '飾り'], [P, 64, 4, '置物']]) for (let i = 0; i < n; i++) { let on = 0, edge = 0; for (let y = 0; y < I.h; y++) for (let x = 0; x < w; x++) if (I.at(i * w + x, y)[3]) { on++; if (!x || x === w - 1) edge++; } if (on < 40 || edge) bad.push(`区画${z} ${k}${i + 1} 点${on} 端${edge}`); }
      const L = (I, x0, y0, w, h) => avg(h, y => avg(w, x => lum(I.at(x0 + x, y0 + y)))), face = L(W, 0, 6, 320, 50), floor = L(F, 0, 0, 320, 320), top = L(W, 240, 60, 80, 120); if (!(face > floor * 1.25 && floor > top * 1.1 && floor < 60)) bad.push(`区画${z} 明るさ 壁面${face.toFixed(0)} 床${floor.toFixed(0)} 壁の上${top.toFixed(0)}`);
    }
    check('マップ: 床・壁・飾り・置物の大きさ、継ぎ目、透明、枠のはみ出し、明るさの順（壁面＞床＞壁の上）', zones.length > 0 && !bad.length, bad.join(' / ') || `区画 ${zones.join()}`);
    // 壁の組み合わせ: 部品ごとに色を変えた見本を読ませ、形の分かっている地図で、出た色を場所ごとに見る
    const r = await p.evaluate(async () => {
      const mk = (w, h, f) => { const v = document.createElement('canvas'); v.width = w; v.height = h; f(v.getContext('2d')); return v; }, box = (g, c, ...a) => { g.fillStyle = c; g.fillRect(...a); }, o = {};
      const wallArt = mk(320, 180, g => { box(g, '#808080', 0, 0, 320, 60); box(g, '#c0c0c0', 0, 0, 320, 6); box(g, '#101010', 0, 60, 320, 120); box(g, '#ff0000', 0, 60, 120, 10); box(g, '#00ff00', 0, 170, 120, 10); box(g, '#0000ff', 0, 60, 10, 120); box(g, '#ffff00', 110, 60, 10, 120); for (const [x, y] of [[0, 60], [110, 60], [0, 170], [110, 170]]) box(g, '#ffffff', x, y, 10, 10);
        for (const [x, y] of [[150, 90], [200, 90], [150, 140], [200, 140]]) box(g, '#ff00ff', x, y, 10, 10); });
      for (const z of [1, 2, 3]) { ART['floor_z' + z] = mk(320, 320, g => box(g, '#203040', 0, 0, 320, 320)); ART['wall_z' + z] = wallArt; ART['deco_z' + z] = mk(288, 48, g => { for (let i = 0; i < 6; i++) box(g, `rgb(1,2,${100 + i})`, i * 48, 0, 48, 48); }); ART['prop_z' + z] = mk(256, 80, g => { for (let i = 0; i < 4; i++) box(g, `rgb(3,4,${100 + i})`, i * 64, 0, 64, 80); }); }
      startRun(); window.update = () => {}; startFloor(); const m = map; m.t.fill(0); carve(m, 8, 8, 8, 6); carve(m, 11, 4, 2, 4); carve(m, 16, 10, 6, 2); m.rooms = []; m.chests = []; m.stairs = null; delete m.open; delete m.face; delete m.dress; delete m.chunks; delete m.chunkKey;
      const cache = new Map(), at = (x, y) => { const cx = Math.floor(x / 320), cy = Math.floor(y / 320), k = cy * 100 + cx; if (!cache.has(k)) { const v = paintChunk(cx, cy, 1); cache.set(k, v.getContext('2d').getImageData(0, 0, 320, 320).data); } const d = cache.get(k), i = ((y - cy * 320) * 320 + x - cx * 320) * 4; return [d[i], d[i + 1], d[i + 2]]; };
      const near = (q, hex) => { const w = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)), s = Math.max(...q) / Math.max(...w); return Math.max(...q) > Math.max(...w) * 0.3 && w.every((v, i) => Math.abs(q[i] - v * s) < 24); }, T = TILE, want = [];
      const t = (name, x, y, hex) => { const q = at(x, y); if (!near(q, hex)) want.push(`${name} ${q}`); };
      // 部屋は (8,8)〜(15,13)、上の通路は x=11〜12、右の通路は y=10〜11
      t('部屋の床', 10 * T, 11 * T, '#203040'); t('奥の壁面', 9 * T, 8 * T - 20, '#808080'); t('奥の壁面の上のふち', 9 * T, 8 * T - 57, '#c0c0c0'); t('奥の壁面は1.5マス', 9 * T, 8 * T - 50, '#808080');
      t('左の壁のふち', 8 * T - 3, 11 * T, '#ffff00'); t('左の壁のふちは壁面の横にも付く', 8 * T - 3, 8 * T - 30, '#ffff00'); t('右の壁のふち', 16 * T + 3, 13 * T, '#0000ff'); t('下の壁のふち', 10 * T, 14 * T + 3, '#ff0000');
      t('部屋の左下の内の角', 8 * T - 5, 14 * T + 5, '#ff00ff'); t('部屋の右下の内の角', 16 * T + 5, 14 * T + 5, '#ff00ff'); t('壁面の左上の内の角', 8 * T - 5, 8 * T - 65, '#ff00ff');
      t('右の通路の下の外の角', 16 * T + 4, 12 * T + 4, '#ffffff'); t('上の通路の左の外の角', 11 * T - 4, 8 * T - 65, '#ffffff'); t('奥の壁の上のふち', 9 * T, 8 * T - 65, '#00ff00'); t('通路の奥の壁面', 18 * T, 10 * T - 20, '#808080');
      const far = at(3 * T, 11 * T); o.far = Math.max(...far); o.want = want;
      // 支えの途切れ: 壁の両端が、どの長さでも石だけの所（130〜190）に来る
      const cut = []; for (let n = 1; n <= 26; n++) for (const x of [4, 5]) { m.t.fill(0); carve(m, x, 20, n, 3); const f = faceSources(m), a = f[19 * m.W + x] % 160, b = (f[19 * m.W + x + n - 1] + T) % 160, ok = v => v >= 130 || v <= 30; if (!ok(a) || !ok(b)) cut.push(`${n}:${a},${b}`); } o.cut = cut;
      return o;
    });
    check('マップ: 壁の外の角・内の角・辺・手前の壁面を、部屋の形に合わせて選ぶ。遠くは黒へ消える', !r.want.length && r.far === 0, r.want.join(' / ') || String(r.far));
    check('マップ: 手前の壁面は、どの長さでも木の支えの途中で切れない', !r.cut.length, r.cut.slice(0, 4).join(' / '));
    const d = await p.evaluate(() => {
      const o = { bad: [], lamps: 0, props: 0, decos: 0, big: [] }; let n = 0;
      for (let k = 0; k < 60; k++) {
        const m = genFloor(k % 6 === 5 ? 5 : 1 + k % 30), before = [m.t.join(''), JSON.stringify(m.stairs), JSON.stringify(m.chests)], a = decorate(m), b = decorate(m); if (JSON.stringify(a.props.map(q => [q.i, q.x, q.y])) !== JSON.stringify(b.props.map(q => [q.i, q.x, q.y])) || JSON.stringify(a.decos) !== JSON.stringify(b.decos)) o.bad.push('同じ階で違う'); if (JSON.stringify(before) !== JSON.stringify([m.t.join(''), JSON.stringify(m.stairs), JSON.stringify(m.chests)])) o.bad.push('地図が変わった');
        for (const q of a.props) { const x = q.x / TILE, y = Math.round((q.y - 8) / TILE); for (const u of [x - 1, x]) if (!isWallT(u, y - 1, m) || isWallT(u, y, m)) o.bad.push(`壁の前でない ${u},${y}`); if (!q.i) o.lamps++; o.props++; }
        for (const r2 of m.rooms) { const l = a.props.filter(q => q.room === r2 && !q.i).length; if (l > (r2 === m.arena ? 2 : 1)) o.bad.push('灯が多い ' + l); if (r2 === m.arena) continue; const same = (a2, v) => new Set(a2.map(v)).size < a2.length, inR = q => q.x > r2.x * TILE && q.x < (r2.x + r2.w) * TILE && q.y > r2.y * TILE && q.y < (r2.y + r2.h) * TILE; if (same(a.props.filter(q => q.room === r2), q => q.i) || same(a.decos.filter(inR), q => q.i)) o.bad.push('同じ部屋に同じ物'); }
        for (const q of a.decos) { o.decos++; if (isWallT(Math.floor(q.x / TILE), Math.floor(q.y / TILE), m)) o.bad.push('壁の中'); if ([m.stairs, ...m.chests].some(s => s && Math.hypot(s.x - q.x, s.y - q.y) < 63)) o.bad.push('階段か宝箱に重なる'); } if (m.arena) o.big.push(a.props.length + '/' + a.decos.length); n += m.rooms.length;
      } o.bad = [...new Set(o.bad)].slice(0, 5); o.per = [o.props / n, o.decos / n].map(v => +v.toFixed(1)); return o;
    });
    check('マップ: 置物は奥の壁の前だけ（通路の口をふさがない）、灯は1部屋に1つ、飾りは階段と宝箱を避け、同じ階なら同じ場所', !d.bad.length && d.per[0] >= 1 && d.per[1] >= 2 && d.lamps > 100, J([d.bad, d.per, d.lamps, d.big.slice(0, 3)]));
    const f = await p.evaluate(() => {
      const o = {}; run.floor = 1; startFloor(); camX = player.x; camY = player.y; let made = 0; const org = paintChunk; window.paintChunk = (...a) => { made++; return org(...a); };
      drawTiles(); o.first = made; o.step = 0; for (let i = 0; i < 60; i++) { const m2 = made; drawTiles(); o.step = Math.max(o.step, made - m2); } const all = made; drawTiles(); o.again = made - all; o.ahead = all - o.first; const near = map.chunks.size; camX += 320; const cnt = window.paintChunk; o.walk = 0; window.paintChunk = (cx, cy, ...a) => { const px = CHUNK * TILE, hw = VW / 2 / ZOOM, hh = VH / 2 / ZOOM; if (cx * px < camX + hw && (cx + 1) * px > camX - hw && cy * px < camY + hh && (cy + 1) * px > camY - hh) o.walk++; return cnt(cx, cy, ...a); }; /* 画面に見えている所だけを数える（見える前に作る分は数えない） */ drawTiles(); window.paintChunk = cnt; camX -= 320; o.key = map.chunkKey; const before = map.chunks; startFloor(); drawTiles(); o.fresh = map.chunks !== before && made > o.first; delete ART.prop_z1; drawTiles(); o.remake = map.chunkKey !== o.key;
      let used = 0; const di = ctx.drawImage; ctx.drawImage = function (im, ...a) { if (im === ART.tiles_z1) used++; return di.call(this, im, ...a); }; ART.tiles_z1 = document.createElement('canvas'); ART.tiles_z1.width = 320; ART.tiles_z1.height = 40; delete ART.floor_z1; camX = map.start.x; camY = map.start.y; drawTiles(); { const hw = VW / 2 / ZOOM, hh = VH / 2 / ZOOM; let floor = 0; for (let y = Math.ceil((camY - hh) / TILE); y < Math.floor((camY + hh) / TILE); y++) for (let x = Math.ceil((camX - hw) / TILE); x < Math.floor((camX + hw) / TILE); x++) if (!isWallT(x, y)) floor++; o.old = floor > 0 && used > floor; o.tiles = `${used}/${floor}`; } delete ctx.drawImage; window.paintChunk = org; __blank(map); carve(map, 4, 4, 3, 3); o.empty = [emptyChunk(0, 0), emptyChunk(4, 4), emptyChunk(1, 0), emptyChunk(0, 1)].join(); return o;
    });
    check('マップ: 一度組み立てた絵は使い回し、まわりの分は1フレームに1枚ずつ先に作り、歩いて見えた時には作らない。階が変わるか絵が増えたら作り直す。床の絵が無ければ前の描き方に戻る', f.first > 0 && f.first <= 24 && f.again === 0 && f.step === 1 && f.ahead > 0 && f.walk === 0 && f.empty === 'false,true,false,false' && f.fresh && f.remake && f.old, J(f));
    await c.close();
  }

  // 22. 武器ごとの戦い方: 灯台での選択・短剣の背中・片手剣のはじき返し・戦斧のため・大剣の薙ぎ払い・落ちる武器の偏り
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    const pick = await p.evaluate(() => [...document.querySelectorAll('.arm')].map(b => `${b.querySelector('.nm').firstChild.textContent}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`).join());
    const starts = [];
    for (let i = 0; i < 4; i++) { await p.locator('.arm').nth(i).click(); starts.push(await p.evaluate(() => { const on = [...document.querySelectorAll('.arm')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.querySelector('.nm').firstChild.textContent).join(); startRun(); const w = player.eq.weapon, b = WEAPON_BASES.find(v => v.name === w.kind); const r = `${on} ${w.name} ${Math.abs(w.base.atk - 6 * b.atk) < 1e-9 && (w.base.aspd ?? 0) === b.aspd && (w.base.range ?? 0) === b.range}`; endRun('retreat'); $('btnResBack').click(); return r; })); }
    await p.reload(); await p.waitForTimeout(300); const kept = await p.evaluate(() => { startRun(); return player.eq.weapon.kind; });
    await p.evaluate(() => localStorage.setItem(WEAPON_KEY, 'toString')); await p.reload(); await p.waitForTimeout(300); const odd = await p.evaluate(() => { startRun(); return player.eq.weapon.kind; });
    check('武器: 灯台で4種類から選べて、選んだ武器で始まり、開き直しても覚えている。おかしな記録なら片手剣', pick === '短剣,片手剣*,戦斧,大剣' && J(starts) === J(['短剣', '片手剣', '戦斧', '大剣'].map(k => `${k} 古びた${k} true`)) && kept === '大剣' && odd === '片手剣', J([pick, starts, kept, odd]));
    const r = await p.evaluate(() => {
      const o = {}, rand = Math.random, U = update; window.update = () => {};
      // 部屋の真ん中に立たせ、右を向いて攻撃する。敵は動かさない。乱数は真ん中の値に止める（会心なし・ぶれなし）
      const scene = (w, foes) => {
        Math.random = rand; startWeapon = w; startRun(); __blank(map); carve(map, 18, 18, 24, 24); map.rooms = []; map.chests = []; map.stairs = null; delete map.open; delete map.chunks; delete map.dress; delete map.face; flowFrom = -1;
        player.x = player.y = 30 * TILE; Object.assign(player, { hp: 1000, maxHp: 1000 }); input.mode = 'touch'; input.atk = false; input.vx = input.vy = 0; Math.random = () => 0.5; window.aimAngle = () => 0;
        enemies = foes.map(([d, a, ang = Math.PI, aggro = true]) => Object.assign(makeEnemy('slime', player.x + Math.cos(a) * d, player.y + Math.sin(a) * d, 1), { ang, aggro, spd: 0, hp: 1e6, maxHp: 1e6, touchCd: 1e9 }));
        return enemies;
      };
      const lost = e => +((1e6 - e.hp) / player.stats.atk).toFixed(2), run_ = (n, f) => { for (let i = 0; i < n; i++) { f?.(i); U(1 / 60); } }, org = aimAngle;
      const hits = (w, sec, foes) => { const es = scene(w, foes); player.braceT = 99; let n = 0; const h = hitEnemy; window.hitEnemy = (...a) => { n++; return h(...a); }; run_(sec * 60, () => { input.atk = true; for (const e of es) { e.kx = e.ky = 0; e.x = player.x + 45; } }); window.hitEnemy = h; input.atk = false; return n; };
      // 短剣: 正面・背後・気づいていない・疾風で駆け抜けた直後・まっすぐ前だけ
      { const f = (...a) => { const [e] = scene('短剣', [a]); swing(); return lost(e); }; o.dagger = [f(50, 0), f(50, 0, 0), f(50, 0, Math.PI, false), f(50, 0.9)];
        const [e] = scene('短剣', [[60, 0]]); player.skills.dash = 1; input.vx = 1; useSkill('dash'); run_(20); input.vx = 0; e.hp = 1e6; player.x = e.x - 50; player.y = e.y; e.ang = Math.PI; swing(); const soon = lost(e); run_(70); e.hp = 1e6; e.ang = Math.PI; player.x = e.x - 50; swing(); o.dashed = [soon, lost(e)]; }
      // 片手剣: 攻撃ボタンを押し直した瞬間だけはじく。連打中・遅れた時・地面の爆発は、はじけない。背後からは、マウスなら向きが要り、指ならはじける
      { const press = () => { input.atk = false; player.pressed = false; brace(); }, at = (rest, wait, sx, solid, mode = 'mouse') => { const [e] = scene('片手剣', [[45, 0]]), im = input.mode; input.mode = mode; player.restT = rest; player.braceT = 0; press(); swing(); const own = lost(e); run_(wait); const hp = player.hp, got = damagePlayer(100, player.x + sx, player.y, 0.35, solid); input.mode = im; run_(2); return [got < 0, hp - player.hp > 1, +(lost(e) - own).toFixed(2)].join(); };
        o.parry = [at(1, 0, 45), at(1, 6, 45), at(0.5, 0, 45), at(1, 12, 45), at(1, 0, -45), at(1, 0, 45, false), at(1, 0, -45, true, 'touch')];
        scene('片手剣', []); player.restT = 1; player.braceT = 0; press(); swing(); circleHazard(player.x + 10, player.y, 60, 0.01, 100); { const hp = player.hp; run_(3); o.blast = hp - player.hp > 1; }
        const [e] = scene('片手剣', [[200, 0]]); player.restT = 1; player.braceT = 0; press(); swing(); eshots.push({ x: player.x + 12, y: player.y, vx: -200, vy: 0, r: 8, dmg: 50, life: 2, color: '#fff', lift: 0 }); const hp = player.hp; run_(40); o.shot = [player.hp === hp, eshots.length, lost(e)].join();
        scene('片手剣', [[45, 0]]); input.atk = true; run_(60); let bad = 0; for (let i = 0; i < 90; i++) { if (player.parryT > 0) bad++; U(1 / 60); } o.mash = bad; for (let i = 0; i < 240; i++) { input.atk = i % 20 < 10; U(1 / 60); if (i > 30 && player.parryT > 0) bad++; } o.mash2 = bad; input.atk = true; run_(70); while (player.atkCd < 0.2) U(1 / 60); input.atk = false; U(1 / 60); const r0 = player.parryT; input.atk = true; U(1 / 60); o.again = [r0 > 0, player.parryT > 0, player.atkCd > 0.1].join(); let up = 0; while (player.parryT > 0) { U(1 / 60); up++; } o.again += ',' + (up >= 7 && up <= 9); const re = n => { input.atk = true; run_(n); input.atk = false; U(1 / 60); input.atk = true; U(1 / 60); const v = player.parryT > 0; player.parryT = 0; return v; }; enemies = []; run_(90); re(1); run_(90); o.again += ' ' + [re(1), re(45), re(70)].join(); run_(90); input.atk = false; U(1 / 60); input.atk = true; U(1 / 60); const hq = player.hp; damagePlayer(100, player.x + 45, player.y); run_(14); input.atk = false; U(1 / 60); input.atk = true; U(1 / 60); o.again += ' ' + [player.hp === hq, player.parryT > 0].join(); input.atk = false;
        scene('大剣', [[45, 0]]); player.restT = 1; player.braceT = 0; press(); swing(); o.others = damagePlayer(100, player.x + 45, player.y) > 0; }
      // 戦斧: 押しているあいだは攻撃せず、離すと叩きつける。ためるほど広く・強く・遠くへ
      { const slamAfter = n => { const es = scene('戦斧', [[60, 0], [115, 0], [60, Math.PI / 2], [60, Math.PI]]); player.atkCd = 0; input.atk = true; run_(n); const before = es.map(lost).join(), frame = playerFrame(player).n; input.atk = false; run_(1); const dmg = es.map(lost), x0 = es[0].x; run_(20); return { before, dmg, push: Math.round(es[0].x - x0), frame, cd: player.atkCd > 0 }; };
        const full = slamAfter(60), tap = slamAfter(3); o.axe = [full.before, full.dmg.join(), full.frame === POSE.windup, full.cd].join(' '); o.tap = [tap.dmg.map(v => v > 0 && v < 1 ? '弱' : v).join(), full.push > tap.push * 1.8].join(' ');
        scene('戦斧', [[60, 0]]); input.atk = true; run_(200); o.hold = [lost(enemies[0]), player.chargeT === chargeTime()].join(); player.eq.weapon = { ...player.eq.weapon, kind: '大剣' }; input.atk = false; run_(1); o.swap = [player.chargeT, lost(enemies[0])].join();
        scene('戦斧', []); const box = { x: player.x + 60, y: player.y, open: false }; map.chests = [box]; slam(1); o.box = box.open; }
      // 大剣: 前の広い範囲を1回で斬る。片手剣は前だけ
      { const f = w => { const es = scene(w, [[60, 0], [60, 1.2], [60, -1.2], [60, Math.PI]]); swing(); return es.map(lost).join(); }; o.sweep = [f('大剣'), f('片手剣')]; }
      o.speed = ['短剣', '片手剣', '大剣'].map(w => hits(w, 6, [[45, 0]])).join();
      { const es = scene('大剣', []); input.vx = 1; swing(); const x = player.x; run_(6); const slow = player.x - x; player.swingT = 0; const y = player.x; run_(6); o.slow = +(slow / (player.x - y)).toFixed(2); input.vx = 0; }
      // 壁ごしには、どの武器も当たらない
      o.wall = ['短剣', '片手剣', '戦斧', '大剣'].map(w => { const [e] = scene(w, [[58, 0]]); const tx = Math.floor((player.x + 30) / TILE); for (let y = 0; y < map.H; y++) map.t[y * map.W + tx] = 0; player.x = tx * TILE - 15; e.x = (tx + 1) * TILE + 15; swing(); return lost(e); }).join();
      Math.random = rand; window.aimAngle = org;
      // 拾う武器は、今の種類が出やすい。種類が変わったら、使い方を知らせる
      startWeapon = '戦斧'; startRun(); let n = 0, own = 0; const kinds = new Set(); for (let i = 0; i < 4000; i++) { const it = makeItem(5, 0, 'weapon'); n++; kinds.add(it.kind); if (it.kind === '戦斧') own++; } o.drop = [+(own / n).toFixed(2), kinds.size];
      const tips = () => [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent.slice(0, 3).trim()).join(); $('toasts').textContent = ''; U(1 / 60); U(1 / 60); o.tip = [tips()]; const gs = makeItem(5, 0, 'weapon', 'normal'); gs.kind = '大剣'; player.bag = [gs]; openBag(); document.querySelector('#cells .cell').click();
      o.bag = [document.querySelector('#detail .way').textContent === `${STYLES.大剣.name}：${STYLES.大剣.text}`, document.querySelector('#detail .cmp').textContent.endsWith('戦い方が変わる')]; gs.kind = '戦斧'; renderBag(); o.bag.push(document.querySelector('#detail .cmp').textContent.includes('戦い方')); gs.kind = '大剣'; renderBag();
      document.querySelector('#detail .acts .btn').click(); closeBag(); $('toasts').textContent = ''; U(1 / 60); o.tip.push(tips());
      o.table = Object.entries(STYLES).map(([k, v]) => `${k} ${v.mul}/${v.rate}/${v.range}/${v.arc}`).join() + ` 背${STYLES.短剣.back} 弾${STYLES.片手剣.parry}/${STYLES.片手剣.rest}/${STYLES.片手剣.miss}/${STYLES.片手剣.counter} 溜${STYLES.戦斧.charge}`;
      // 4種類とも、描いても止まらない
      o.draw = ['短剣', '片手剣', '戦斧', '大剣'].map(w => { scene(w, [[45, 0], [45, 1, 0]]); Math.random = rand; try { input.atk = true; for (let i = 0; i < 90; i++) { U(1 / 60); render(i * 16, 1 / 60); if (i === 60) input.atk = false; } return 'ok'; } catch (e) { return String(e); } }).join(); Math.random = rand; window.aimAngle = org;
      return o;
    });
    check('武器: 強さの表は、自動プレイでそろえた値のまま（変えるときは測り直す）', r.table === '短剣 0.7/1.45/70/0.6,片手剣 1/1/70/1.15,戦斧 2.4/0.9/88/0,大剣 1.5/0.6/80/2.7 背2 弾0.14/0.6/1.1/1.4 溜0.7', r.table);
    check('武器: 短剣は、背後と、気づいていない敵に2倍。まっすぐ前にだけ届く', J(r.dagger) === '[0.7,1.4,1.4,0]', J(r.dagger));
    check('武器: 短剣は、疾風で駆け抜けた敵にも1秒だけ2倍', J(r.dashed) === '[1.4,0.7]', J(r.dashed));
    check('武器: 片手剣は、攻撃ボタンを押し直した瞬間に攻撃を受けると、無傷で反撃する。遅れた時・地面の爆発は、はじけない。背後からは、指で遊ぶ時だけはじける', J(r.parry) === J(['true,false,1.4', 'true,false,1.4', 'false,true,0', 'false,true,0', 'false,true,0', 'false,true,0', 'true,false,0']) && r.blast && r.others, J([r.parry, r.blast, r.others]));
    check('武器: 片手剣は、押し続けている途中や振った直後でも、押し直せばはじく構えになる。押しっぱなしと連打では、構えにならない。空振りすると1.1秒あき、はじけたらすぐ次も構えられる', r.mash === 0 && r.mash2 === 0 && r.again === 'false,true,true,true true,false,true true,true', J([r.mash, r.mash2, r.again]));
    check('武器: 片手剣は、弾を撃った敵の方へはじき返す', /^true,0,1\.4$/.test(r.shot), r.shot);
    check('武器: 戦斧は、押しているあいだはためて、離すと周りの敵をまとめて叩く', r.axe === '0,0,0,0 2.4,2.4,2.4,2.4 true true' && r.hold === '0,true' && r.box, J([r.axe, r.hold, r.box]));
    check('武器: 戦斧は、すぐ離すと弱く狭い。途中で武器を替えると、ためた分は消える', r.tap === '弱,0,弱,0 true' && r.swap === '0,0', J([r.tap, r.swap]));
    check('武器: 大剣は、前の広い範囲を1回で斬る。振っているあいだは足が遅い', J(r.sweep) === '["1.5,1.5,1.5,0","1,0,0,0"]' && r.slow === 0.6, J([r.sweep, r.slow]));
    check('武器: 振る速さは、短剣＞片手剣＞大剣（6秒に当たる回数）', r.speed === '23,13,8', r.speed);
    check('武器: どの武器も、壁ごしには当たらない', r.wall === '0,0,0,0', r.wall);
    check('武器: 拾う武器の約6割は今の種類で、ほかの3種類も出る', Math.abs(r.drop[0] - 0.625) < 0.04 && r.drop[1] === 4, J(r.drop));
    check('武器: 種類が変わったら使い方を知らせ、バッグに戦い方を書く', J(r.tip) === '["戦斧","大剣"]' && J(r.bag) === '[true,true,false]', J([r.tip, r.bag]));
    check('武器: 4種類とも、描いても止まらない', r.draw === 'ok,ok,ok,ok', r.draw);
    await c.close();
    const fit = [];
    for (const [width, height] of [[1280, 720], [844, 390], [390, 844], [360, 640]]) {
      const cb = await browser.newContext({ viewport: { width, height } }), b = await openGame(cb);
      fit.push(await b.evaluate(() => { const bad = []; for (const v of document.querySelectorAll('.arm')) { v.click(); }
        for (const v of document.querySelectorAll('.arm')) { const q = v.getBoundingClientRect(); if (q.height < 44 || q.right > innerWidth || v.scrollWidth > v.clientWidth + 4 || v.scrollHeight > v.clientHeight + 4) bad.push(v.textContent.slice(0, 5)); if (!v.querySelector('.d').offsetHeight && !document.querySelector('.armnote').offsetHeight) bad.push('説明が無い'); }
        if (document.documentElement.scrollWidth > innerWidth) bad.push('横にはみ出す'); return bad.join() || 'ok'; }));
      await cb.close();
    }
    check('武器: 灯台の選ぶ欄は、PC・スマホ横・スマホ縦のどれでも、はみ出さず、説明が読める', fit.every(v => v === 'ok'), J(fit));
  }

  // 23. スキル9種: 3つまで持てる枠・カードの出方・変化の2択・新しい6種と、足した変化の効き目
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    const k = await p.evaluate(() => {
      const o = {}; window.__up = update; window.update = () => {}; startRun(); const none = () => { player.skills = perSkill(); player.evo = perSkill(); player.slots = [null, null, null]; };
      // 空いている枠の数だけ、新しいスキルが出る。埋まったら、もう出ない
      const seen = new Set(); o.fresh = [[], ['bolt'], ['bolt', 'vow'], ['bolt', 'vow', 'orbit']].map(have => { const n = new Set(); for (let i = 0; i < 150; i++) { none(); for (const v of have) player.skills[v] = 1; run.pendingLv = 1; openLevelUp(); const f = cardOpts.filter(v => v.type === 'skill' && !player.skills[v.k]).map(v => v.k); f.forEach(v => seen.add(v)); n.add(f.length + (new Set(f).size === f.length && cardOpts.length === 3 ? '' : '×')); } return [...n].join(); }).join(' '); o.seen = seen.size;
      // 変化は2つが隣に並び、選んだ方だけになって、もう出ない
      none(); player.skills.orbit = 3; run.pendingLv = 1; openLevelUp(); o.pair = cardOpts.slice(0, 2).map(v => `${v.type}${v.k}${v.n}`).join(); o.names = [...document.querySelectorAll('.card.evo .n')].map(v => v.textContent).join() === EVOLVE.orbit.map(v => v.name).join(); chooseCard(1); o.chose = player.evo.orbit; let again = 0; for (let i = 0; i < 100; i++) { run.pendingLv = 1; openLevelUp(); if (cardOpts.some(v => v.type === 'evo')) again++; } o.again = again;
      // 枠: 決まった枠が空いていればそこへ、ふさがっていれば空きへ。札に書いたキーと同じ枠に入る
      show('levelup', false); state = 'play'; none(); for (const v of ['bind', 'whirl', 'orbit']) { player.skills[v] = 1; syncSlots(); } o.slots = player.slots.join(); let bad = 0;
      for (let i = 0; i < 60; i++) { none(); for (let j = 0; j < 3; j++) { run.pendingLv = 1; openLevelUp(); const n = cardOpts.findIndex(v => v.type === 'skill' && !player.skills[v.k]), key = document.querySelectorAll('.card')[n].querySelector('.hot').textContent, name = cardOpts[n].k; chooseCard(n); if (key !== `${SLOT_KEYS[player.slots.indexOf(name)]} キーで使う` && input.mode !== 'touch') bad++; } if (new Set(player.slots).size !== 3 || player.slots.includes(null)) bad++; } o.bad = bad;
      // 使えないスキル専用の特殊効果は、枠が埋まったら出ない
      const sp = have => { none(); for (const v of have) player.skills[v] = 1; const s = new Set(); for (let i = 0; i < 400; i++) s.add(makeItem(5, 0, null, 'legend').special); return s; }; o.special = [sp([]).size, sp(['bolt', 'vow', 'orbit']).size, sp(['bolt', 'vow', 'orbit']).has('volley')].join();
      show('levelup', false); state = 'play'; none(); Object.assign(player.skills, { bind: 1, shield: 2, thunder: 1 }); updateHud(true); o.hud = [...document.querySelectorAll('#skillbar .sk')].map(v => `${v.querySelector('.nm').textContent}${v.querySelector('.rk')?.textContent ?? ''}`).join(); o.tb = [...document.querySelectorAll('#tbtns .tb')].map(v => v.textContent.trim()).join();
      openBag(); o.bag = document.querySelector('#statList .sks').textContent; closeBag(); window.__used = []; const u = useSkill; window.useSkill = q => { __used.push(q); }; window.update = () => { while (input.queue.length) { const q = input.queue.shift(); window.useSkill(typeof q === 'number' ? syncSlots()[q] : q); } }; window.__u0 = u; return o;
    });
    for (const key of ['KeyQ', 'Space', 'KeyE', 'ShiftLeft']) await p.keyboard.press(key); await p.mouse.click(640, 300, { button: 'right' }); await p.waitForTimeout(80); const used = await p.evaluate(() => { const v = __used.join(); window.useSkill = __u0; window.update = __up; return v; });
    check('スキル: 空いている枠の数だけ新しいスキルの札が出て、3つ持ったら出ない。9種とも出る', k.fresh === '3 2 1 0' && k.seen === 9, J([k.fresh, k.seen]));
    check('スキル: 変化は2つが隣に並び、選べるのは1つだけ', k.pair === 'evoorbit1,evoorbit2' && k.names && k.chose === 2 && k.again === 0, J([k.pair, k.names, k.chose, k.again]));
    check('スキル: 覚えたスキルは空いている枠に入り、札に書いたキーで使える', k.slots === 'bind,whirl,orbit' && k.bad === 0 && used === 'bind,shield,thunder,shield,thunder', J([k.slots, k.bad, used]));
    check('スキル: ボタンとバッグに、持っているスキルが出る', k.hud === '攻撃,影縫いLv1,灯の盾Lv2,落雷Lv1' && k.tb === '攻撃,影縫,灯盾,落雷' && k.bag === 'スキル：影縫い Lv1、灯の盾 Lv2、落雷 Lv1', J([k.hud, k.tb, k.bag]));
    check('スキル: 持っていないスキル専用の特殊効果は、枠が埋まったら落ちない', k.special === '6,4,true', k.special);
    const r = await p.evaluate(() => {
      const o = {}, U = update, rand = Math.random; window.update = () => {}; window.aimAngle = () => 0;
      // 部屋の真ん中で右を向く。敵は動かさず、会心もぶれもなし。倍率は「攻撃力の何倍か」で返す
      const scene = (skill, lv, evo, foes) => {
        Math.random = rand; startWeapon = '片手剣'; startRun(); __blank(map); carve(map, 14, 14, 32, 32); map.rooms = []; map.chests = []; map.stairs = null; for (const q of ['open', 'chunkKey', 'dress', 'face']) delete map[q]; flowFrom = -1;
        Object.assign(player, { x: 30 * TILE, y: 30 * TILE, hp: 1000, maxHp: 1000, face: 0 }); player.skills[skill] = lv; player.evo[skill] = evo; input.mode = 'touch'; input.atk = false; input.vx = input.vy = 0; Math.random = () => 0.5;
        enemies = foes.map(([d, a, more]) => Object.assign(makeEnemy('slime', player.x + Math.cos(a) * d, player.y + Math.sin(a) * d, 1), { ang: Math.PI, aggro: true, spd: 0, hp: 1e6, maxHp: 1e6, touchCd: 1e9 }, more)); return enemies;
      };
      const lost = e => +((1e6 - e.hp) / player.stats.atk).toFixed(2), tick = (sec, f) => { for (let i = 0; i < Math.round(sec * 60); i++) { for (const e of enemies) e.kx = e.ky = 0; f?.(i); U(1 / 60); } }, M = (k, lv) => +SKILLS[k].mult(lv).toFixed(2), eq = (a, b) => Math.abs(a - b) < 0.03;
      const hits = es => { const n = es.map(() => 0), h = hitEnemy; window.hitEnemy = (e, ...a) => { const i = es.indexOf(e); if (i >= 0) n[i]++; return h(e, ...a); }; return { n, end: () => { window.hitEnemy = h; return n.join(); } }; };
      const wallAt = x => { const tx = Math.floor((player.x + x) / TILE); for (let y = 0; y < map.H; y++) map.t[y * map.W + tx] = 0; };
      // 落雷
      { const m = M('thunder', 1), f = (evo, foes, sec) => { const es = scene('thunder', 1, evo, foes), h = hits(es); useSkill('thunder'); tick(sec); return h.end(); };
        const one = f(0, [[80, 0]], 1), three = f(0, [[80, 0], [120, 1], [160, 2], [200, 3]], 1), cloud = f(1, [[80, 0]], 4), far = f(0, [[340, 0]], 1); const [e] = scene('thunder', 1, 0, [[80, 0]]); useSkill('thunder'); tick(1); const dmg = eq(lost(e), m * 3);
        scene('thunder', 1, 0, []); useSkill('thunder'); const free = player.cds.thunder; const [w] = scene('thunder', 1, 0, [[100, 0]]); wallAt(50); useSkill('thunder'); tick(0.6); const [s] = scene('thunder', 1, 2, [[80, 0]]); useSkill('thunder'); tick(0.05); o.thunder = [one, three, cloud, far, dmg, free, lost(w), s.stunT > 0.8].join(' '); }
      // 火の輪: 6秒・1体に0.5秒に1回・離れた敵には届かない・はぜる輪・二重の輪
      { const f = (evo, d) => { const [e] = scene('orbit', 1, evo, [[d, 0]]), h = hits([e]); useSkill('orbit'); tick(6.5); const n = +h.end(); return [n, player.orb === null]; }; const near = f(0, 50), out = f(0, 100), two = f(2, 100), ring = evo => { const es = scene('orbit', 1, evo, [0, 1, 2, 3, 4, 5, 6, 7].map(i => [130, i * TAU / 8])); useSkill('orbit'); tick(6.6); return es.filter(e => lost(e) > 0).length; }; o.orbit = [near[0] >= 9 && near[0] <= 12, near[1], out[0], two[0] >= 6, ring(0) === 0 && ring(1) >= 3].join(); }
      // 置き灯籠: 離れても撃ち続ける・8秒で消える・1つだけ・ついてくる・癒やす
      { const [e] = scene('lantern', 1, 0, [[120, 0]]), h = hits([e]); useSkill('lantern'); const L = hazards.find(v => v.k === 'lantern'), x0 = L.x; player.x -= 300; tick(7.9); const n = +h.end(), stay = L.x === x0, dmg = eq(lost(e), n * M('lantern', 1)); tick(0.3); const gone = !hazards.some(v => v.k === 'lantern'); player.cds.lantern = 0; useSkill('lantern'); player.cds.lantern = 0; useSkill('lantern'); tick(0.02); const single = hazards.filter(v => v.k === 'lantern').length;
        scene('lantern', 1, 1, []); useSkill('lantern'); player.x -= 200; tick(2); const follow = Math.abs(hazards[0].x - player.x) < 50; const heal = d => { scene('lantern', 1, 2, []); useSkill('lantern'); player.x -= d; player.hp = 500; tick(4.1); return Math.round(player.hp - 500); }; const [w] = scene('lantern', 1, 0, [[120, 0]]); wallAt(60); useSkill('lantern'); let waste = 0; tick(2, () => { waste += pshots.length; });
        o.lantern = [n >= 10 && n <= 12, stay, dmg, gone, single, follow, heal(0), heal(200), lost(w), waste].join(); }
      // 影縫い: 前だけ・動かない・構えが消える・主は止まらず2.5倍・裂ける影・広がる影
      { const m = M('bind', 1), es = scene('bind', 1, 0, [[100, 0, { spd: 80 }], [100, Math.PI, { spd: 80 }], [90, 0.4, { boss: true, state: 'none' }]]), tel = { cancelled: false }; es[0].telegraph = tel; es[0].state = 'wind'; useSkill('bind'); const d0 = es.map(lost); tick(1.9); const moved = es.map(e => Math.round(Math.hypot(e.x - player.x, e.y - player.y))), held = es[0].stunT > 0; tick(0.4); const free = es[0].stunT <= 0;
        const t = scene('bind', 1, 1, [[60, 0]]); useSkill('bind'); const b0 = lost(t[0]); hitEnemy(t[0], 1); const torn = lost(t[0]) - b0; tick(4.1); const b1 = lost(t[0]); hitEnemy(t[0], 1); const later = lost(t[0]) - b1; const w = scene('bind', 1, 2, [[100, Math.PI]]); useSkill('bind');
        const g = scene('bind', 1, 0, [[60, 0]]); player.eq.weapon.kind = '短剣'; const back0 = backOpen(g[0]); useSkill('bind'); const back1 = backOpen(g[0]);
        o.bind = [eq(d0[0], m), d0[1], eq(d0[2], m * 2.5), es[2].stunT, tel.cancelled, moved[0] === 100, moved[1] < 60, held, free, torn.toFixed(2), later.toFixed(2), lost(w[0]) > 0 && w[0].stunT > 0, back0, back1].join(); }
      // 灯の盾: 決まった量まで代わりに受ける・5秒・はぜる盾・軽い盾・受けきれば痺れない
      { const g = SKILLS.shield.guard(1) * 1000, hurt = v => { player.iframes = 0; const h = player.hp; const r2 = damagePlayer(v * (100 + player.stats.def * 1.6) / 100, player.x + 30, player.y); return [Math.round(h - player.hp), r2 > 0]; };
        scene('shield', 1, 0, []); useSkill('shield'); const a = hurt(g * 0.6), b = hurt(g * 0.6); tick(0.05); const broke = player.shieldT; scene('shield', 1, 0, []); useSkill('shield'); tick(4.9); const on = player.shieldT > 0; tick(0.2); const off = player.shieldT;
        const e = scene('shield', 1, 1, [[90, 0]]); useSkill('shield'); tick(4.8); const before = lost(e[0]); tick(0.4); const s2 = scene('shield', 1, 2, []); const v0 = aspdNow(); useSkill('shield'); const fast = +(aspdNow() / v0).toFixed(2);
        o.shield = [a.join(), Math.abs(b[0] - g * 0.2) <= 2, b[1], broke, on, off, before, eq(lost(e[0]), 1.8), fast].join(' '); }
      // 血の誓い: HPを捧げる・6秒・渇き・背水・倒れない
      { const pw = 1 + SKILLS.vow.power(1), hit = () => { const e = enemies[0], b = lost(e); hitEnemy(e, 1); return +(lost(e) - b).toFixed(2); }; scene('vow', 1, 0, [[60, 0]]); const base = hit(); useSkill('vow'); const hp = Math.round(player.hp), on = hit(); tick(5.9); const still = hit(); tick(0.2); const off = hit();
        scene('vow', 1, 1, [[60, 0]]); useSkill('vow'); tick(3); const t0 = player.vowT; killEnemy(makeEnemy('slime', player.x, player.y, 1)); const add = +(player.vowT - t0).toFixed(2); for (let i = 0; i < 9; i++) killEnemy(makeEnemy('slime', player.x, player.y, 1)); const cap = player.vowT; scene('vow', 1, 2, [[60, 0]]); useSkill('vow'); const hi = hit(); player.hp = 400; const low = hit(); player.hp = 0.5; player.cds.vow = 0; useSkill('vow');
        o.vow = [base, hp, eq(on, pw), eq(still, pw), off, add, cap, eq(hi, pw), eq(low, 2 * pw - 1), player.hp > 0].join(); }
      // 足した変化: 舞い続ける刃・二段駆け・貫く灯
      { const f = evo => { const es = scene('whirl', 1, evo, [[60, 0]]), h = hits(es); useSkill('whirl'); tick(2.5); return h.end(); }; o.blade = [f(0), f(2)].join(); }
      { const f = evo => { scene('dash', 1, evo, []); useSkill('dash'); tick(0.3); const x = player.x; useSkill('dash'); tick(0.3); const second = player.x - x > 100; const cd = player.cds.dash; useSkill('dash'); const x2 = player.x; tick(0.3); return [second, cd > 3, player.x - x2 > 100].join(); }; const a = f(0), b = f(2); scene('dash', 1, 2, []); useSkill('dash'); tick(1.9); const wait = player.cds.dash; tick(0.3); o.dash = [a, b, wait, player.cds.dash > 2 && player.cds.dash < 2.5].join(' '); }
      { const f = evo => { const es = scene('bolt', 1, evo, [[80, 0], [250, 0], [420, 0]]); useSkill('bolt'); tick(1.4); return es.map(e => lost(e) > 0).join(); }; o.bolt = [f(0), f(2)].join(' '); }
      // 階を移ると、置いた物や落ちかけの雷は残らない。9種×変化を使いながら描いても止まらない
      scene('thunder', 1, 1, [[80, 0]]); useSkill('thunder'); Math.random = rand; run.floor = 2; startFloor(); o.floor = player.strikes.length + hazards.length;
      o.draw = Object.keys(SKILLS).flatMap(k => [0, 1, 2].map(ev => { try { scene(k, 3, ev, [[60, 0], [70, 2], [90, 4, { boss: true, state: 'none', r: 40 }]]); Math.random = rand; useSkill(k); tick(9, i => { if (i % 6 === 0) render(i * 16, 1 / 60); if (i % 200 === 199) { player.cds[k] = 0; useSkill(k); } }); return ''; } catch (e) { return k + ev + e; } })).join('');
      Math.random = rand; o.table = Object.entries(SKILLS).map(([k, s]) => `${k} ${s.cd(1)}-${+s.cd(5).toFixed(1)} ${['mult', 'guard', 'power'].filter(q => s[q]).map(q => `${+s[q](1).toFixed(2)}-${+s[q](5).toFixed(2)}`)}`).join();
      return o;
    });
    check('スキル: 強さの表は、自動プレイでそろえた値のまま（変えるときは測り直す）', r.table === 'whirl 7-5 1.5-2.7,dash 4.5-2.9 1.3-2.7,bolt 2.8-2 1.3-2.5,thunder 8-6 1.35-2.43,orbit 11-8.6 0.56-1.04,lantern 12-9.2 0.56-1.04,bind 9-7 1-1.8,shield 12-9.2 0.22-0.38,vow 14-11.2 0.5-0.82', r.table);
    check('スキル: 落雷は近い敵へ3本。1体なら3本とも当たり、いなければ使わない。壁ごしには落ちない。雷雲で+3本、痺れる雷で止まる', r.thunder === '3 1,1,1,0 6 0 true 0 0 true', r.thunder);
    check('スキル: 火の輪は6秒回り、1体に0.5秒に1回まで。はぜる輪は外へ飛び、二重の輪は外側にも当たる', r.orbit === 'true,true,0,true,true', r.orbit);
    check('スキル: 置き灯籠は、離れても8秒撃つ。1つだけ。壁ごしには撃たない。連れ灯籠はついてきて、癒やしの灯籠はそばで回復する', r.lantern === 'true,true,true,true,1,true,48,0,0,0', r.lantern);
    check('スキル: 影縫いは前の敵を止めて構えを消す。主は止まらず2.5倍。裂ける影・広がる影・短剣の背中', r.bind === 'true,0,true,0,true,true,true,true,true,1.35,1.00,true,false,true', r.bind);
    check('スキル: 灯の盾は、決まった量まで代わりに受けて5秒で消える。はぜる盾は爆発し、軽い盾は25%速い', r.shield === '0,false true true 0 true 0 0 true 1.25', r.shield);
    check('スキル: 血の誓いは、HPを捧げて6秒間強くなる。渇きは倒すと延び（上限あり）、背水はHP半分以下で2倍。自分では倒れない', r.vow === '1,920,true,true,1,1,8,true,true,true', r.vow);
    check('スキル: 舞い続ける刃は5回多く斬り、二段駆けは続けて2回、貫く灯は後ろの敵にも当たる', r.blade === '1,6' && r.dash === 'false,true,false true,true,false 0 true' && r.bolt === 'true,false,false true,true,true', J([r.blade, r.dash, r.bolt]));
    check('スキル: 階を移ると残らない。9種と変化のどれを使って描いても止まらない', r.floor === 0 && r.draw === '', J([r.floor, r.draw]));
    await c.close();
    // 9種×（習得・Lv5・2つの変化）の札と、ボタンの字が、どの画面の大きさでもはみ出さない
    const fit23 = [];
    for (const [width, height] of [[1280, 720], [844, 390], [390, 844], [360, 640]]) {
      const cb = await browser.newContext({ viewport: { width, height } }), b = await openGame(cb);
      fit23.push(await b.evaluate(() => { startRun(); window.update = () => {}; input.mode = innerWidth < 900 ? 'touch' : 'mouse'; applyInputMode(); const bad = new Set(), over = (v, f) => { const a = v.getBoundingClientRect(), q = f.getBoundingClientRect(); return a.left < q.left - 0.5 || a.right > q.right + 0.5 || a.top < q.top - 0.5 || a.bottom > q.bottom + 0.5; };
        const cards = (skills, want) => { player.skills = { ...perSkill(), ...skills }; player.evo = perSkill(); player.slots = [null, null, null]; for (let i = 0; i < 400; i++) { run.pendingLv = 1; openLevelUp(); if (cardOpts.some(want)) break; } if (!cardOpts.some(want)) bad.add('札が出ない'); for (const v of document.querySelectorAll('.card')) for (const e of v.querySelectorAll('.ic,.k,.n,.d,.hot')) if (over(e, v) || e.scrollWidth > e.clientWidth + 1) bad.add(e.textContent.slice(0, 12)); if (document.documentElement.scrollWidth > innerWidth) bad.add('横にはみ出す'); };
        for (const k of Object.keys(SKILLS)) { cards({}, o => o.k === k); cards({ [k]: 4, ...Object.fromEntries(Object.keys(SKILLS).filter(v => v !== k).slice(0, 2).map(v => [v, 1])) }, o => o.type === 'evo' && o.k === k); player.evo[k] = 1; for (let i = 0; i < 400; i++) { openLevelUp(); if (cardOpts.some(o => o.k === k)) break; } for (const v of document.querySelectorAll('.card')) for (const e of v.children) if (over(e, v)) bad.add(k + 'Lv5');
          show('levelup', false); state = 'play'; player.skills = { ...perSkill(), [k]: 5 }; player.evo[k] = 1; player.slots = [k, null, null]; updateHud(true); for (const v of document.querySelectorAll(input.mode === 'touch' ? '.tb[data-slot="0"]' : '.sk[data-slot="0"]')) for (const e of v.querySelectorAll('.nm,.rk,.ic')) if (over(e, v) || !v.offsetWidth) bad.add('ボタン ' + k + e.className); }
        return [...bad].join() || 'ok'; }));
      await cb.close();
    }
    check('スキル: 9種の札とボタンの字が、PC・スマホ横・スマホ縦のどれでも、はみ出さない', fit23.every(v => v === 'ok'), J(fit23));
  }

  // 24. 次の階への道: 3本の出方・主の階は一本道・道ごとの敵と宝箱・泉と鍛冶台と祭壇・画面に収まるか
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, rand = Math.random, U = update, J_ = v => JSON.stringify(v); window.update = () => {}; startRun(); input.mode = 'mouse'; applyInputMode();
      const go = (f, road) => { run.floor = f; startFloor(road); run.pendingLv = 0; }, avg = a => a.reduce((x, y) => x + y, 0) / a.length;
      o.table = Object.entries(ROADS).map(([k, v]) => [k, v.foes ?? 1, v.elite ?? 0, v.none ? '無' : v.chests ?? 0, v.shard ?? 1, v.dim ?? 1, v.dry ? '薬無' : '', v.spot ?? '', v.rare ? '稀' : ''].join('/')).join() + ` ${SPRING_HEAL} ${ALTAR_COST} ${FORGE_STEP} ${FORGE_GUARDS} ${FORGE_SKILL} ${FORGE_SKILL_MAX}`;
      // 3本の出方。1本目は落ち着いた道、あとの2本は危ない道。今の道と同じ危ない道・続けての泉は出ない。同じ階段では、開き直しても変わらない
      const seen = new Set(); let bad = 0; for (const last of Object.keys(ROADS)) for (let i = 0; i < 150; i++) { map.road = last; const a = rollRoads(); a.forEach(k => seen.add(k)); if (a.length !== 3 || new Set(a).size !== 3 || !ROADS[a[0]].calm || ROADS[a[1]].calm || ROADS[a[2]].calm || last !== 'plain' && a.includes(last)) bad++; } o.roll = `${bad} ${seen.size}`;
      { map.road = 'plain'; const n = {}; for (let i = 0; i < 6000; i++) for (const k of rollRoads().slice(1)) n[k] = (n[k] || 0) + 1 / 6000; o.rare = Object.entries(n).every(([k, v]) => Math.abs(v - (k === 'forge' ? 0.2 : 0.45)) < 0.03) && Object.keys(n).length === 5; }
      go(6, 'plain'); player.x = map.stairs.x; player.y = map.stairs.y; onStairs = true; const three = []; for (let i = 0; i < 12; i++) { takeStairs(); three.push(map.roads.join()); closeRoads(); } o.same = new Set(three).size; go(7, 'plain'); o.fresh = map.roads === undefined;
      // 主の階へは選ばずに下りる。主の階からは、また選べる
      const at = f => { go(f, 'plain'); if (map.boss) map.stairs = { x: player.x, y: player.y }; player.x = map.stairs.x; player.y = map.stairs.y; onStairs = true; updateHud(true); const t = $('stairsBtn').textContent; takeStairs(); const v = `${t} ${state} ${run.floor} ${map.road} ${$('rdSub').textContent}`; closeRoads(); return v; }; o.boss = [at(4), at(5), at(8)];
      // 道ごとの、敵の数・精鋭の割合・宝箱の数（地下12階を40回ずつ）と、置いてある物の場所
      o.mix = {}; let far = 0; for (const k of Object.keys(ROADS)) { const n = [], el = [], ch = [], guard = []; for (let i = 0; i < 40; i++) { go(12, k); n.push(enemies.length); el.push(enemies.filter(e => e.elite).length / enemies.length); ch.push(map.chests.length); const s = map.spot;
          if (!!s !== !!ROADS[k].spot || s && s.k !== ROADS[k].spot) far++; if (s) { guard.push(enemies.filter(e => e.elite && dist2(e, s) < 90 ** 2).length); const T = v => Math.floor(v / TILE); if (map.dist[T(s.y) * map.W + T(s.x)] < 10 || isWallP(s.x - 24, s.y - 24) || isWallP(s.x + 24, s.y + 24) || dist2(s, map.stairs) < 160 ** 2 || dist2(s, map.start) < 160 ** 2 || map.chests.some(c => dist2(c, s) < 80 ** 2)) far++; } if (enemies.some(e => isWallP(e.x, e.y))) far++; }
        o.mix[k] = `${avg(n)} ${avg(el) > 0.27 ? '多' : avg(el) > 0.22 ? '中' : '普'} ${Math.min(...ch)}-${Math.max(...ch)}${k === 'forge' ? ' ' + Math.min(...guard) : ''}`; } o.far = far;
      go(10, 'vault'); o.vaultBoss = map.chests.length + enemies.length;
      // 宝物庫では回復薬が出ない。灯の届かない道では、欠片が2倍・灯が短い・気づかれにくい
      const potion = k => { go(12, k); drops = []; for (let i = 0; i < 20; i++) dropPotion(0, 0); return drops.length; }; o.dry = [potion('plain'), potion('vault')].join();
      const dark = k => { go(12, k); Math.random = () => 0.5; const e = makeEnemy('leech', 0, 0, 12, true); e.hp = 0; const s0 = run.shards; killEnemy(e); const got = run.shards - s0; run.pendingLv = 0; Math.random = rand;
        __blank(map); carve(map, 18, 18, 24, 24); flowFrom = -1; player.x = player.y = 30 * TILE; player.darkness = 0; const l0 = lightRadius() / player.stats.light; player.darkness = 1; const l1 = lightRadius() / player.stats.light; player.darkness = 0; const see = d => { const q = makeEnemy('leech', player.x + d, player.y, 12); q.spd = 0; q.cd = 99; enemies = [q]; updateFlow(); updateEnemies(1 / 60); return q.aggro; }; return [got, l0.toFixed(2), l1.toFixed(2), see(150), see(250)].join(); }; o.dark = [dark('plain'), dark('dark')];
      // 置いてある物は、そばにいるときだけ使える
      const by = (k, far = 0) => { go(7, k); const s = map.spot; player.x = s.x + far; player.y = s.y + 40; enemies = []; onStairs = false; $('toasts').textContent = ''; return s; }, M = player.maxHp, near = v => Math.abs(v) < 0.51;
      const gone = () => map.spot === null && fx.filter(f => f.k === 'gone').length === 1 && !nearSpot(); // 使い終わったら消える
      { let s = by('rest', 80); player.hp = 10; useSpot(); o.spring = [near(player.hp - 10)]; s = by('rest'); player.hp = M; useSpot(); o.spring.push(map.spot === s); player.hp = 10; useSpot(); o.spring.push(near(player.hp - 10 - M * 0.5), gone()); useSpot(); o.spring.push(near(player.hp - 10 - M * 0.5)); s = by('rest'); player.hp = M * 0.8; useSpot(); o.spring.push(player.hp === M); o.spring = o.spring.join(); }
      { let s = by('altar'); player.hp = altarCost(); useSpot(); o.altar = [map.spot === s, run.pendingLv, player.hp === altarCost()]; player.hp = M; updateHud(true); const t = $('spotBtn').textContent; useSpot(); o.altar.push(t === `祭壇に捧げる　HP −${fmt(altarCost())}（F）`, near(M - player.hp - M * 0.5), gone(), run.pendingLv); useSpot(); o.altar.push(run.pendingLv);
        const lv = player.lv; U(1 / 60); o.altar.push(state, $('luTitle').textContent, cardOpts.length); chooseCard(0); o.altar.push(state, player.lv === lv, run.gift);
        s = by('altar'); player.hp = M; player.lv++; run.pendingLv = 1; useSpot(); U(1 / 60); const a = $('luTitle').textContent; chooseCard(0); o.altar.push(a, $('luTitle').textContent === `レベル ${player.lv}`); chooseCard(0); o.altar = o.altar.join(); }
      // 鍛冶台: 鍛えた分は枠に付く。武器を替えても残り、下がる性能は変わらない。やめれば台は残る
      { const wpn = (name, atk, aspd) => Object.assign(makeItem(5, 0, 'weapon', 'normal'), { name, kind: name, base: { atk, aspd }, aff: { crit: 0.04 } }), look = () => { computeStats(); const s = player.stats, u = 14 + 1.5 * (player.lv - 1); return [(s.atk / player.mods.atk - u).toFixed(0), (s.aspd / player.mods.aspd - 1).toFixed(3), (s.crit - player.mods.crit - 0.05).toFixed(3)].join('/'); };
        by('forge'); Object.assign(player.mods, { atk: 1, hp: 1, aspd: 1, mspd: 1, crit: 0, leech: 0, def: 0, range: 1 }); player.skills = perSkill(); player.slots = [null, null, null]; player.eq.armor = Object.assign(makeItem(5, 0, 'armor', 'normal'), { base: { hp: 100, def: 40 }, aff: {} }); player.eq.charm = null; player.eq.weapon = wpn('戦斧', 100, -0.12); o.forge = [look()]; const s0 = map.spot, hit = i => { useSpot(); cardsAt = -1e9; chooseRoad(i); };
        useSpot(); const cs = [...document.querySelectorAll('#roads .card')].map(v => v.textContent); o.cards = [cs.length, /^武器　\+0 → \+1戦斧得攻撃力 \d+ → \d+会心率 9% → 10%/.test(cs[0]), /^防具　\+0 → \+1.*最大HP .*防御力 /.test(cs[1]), cs[2].startsWith('装飾　+0 → +1（なし）次に身に着けた装飾から効く')].join(); const said = +cs[0].match(/攻撃力 \d+ → (\d+)/)[1]; closeRoads(); o.forge.push(map.spot === s0);
        hit(0); { const now = said === Math.round(player.stats.atk); o.forge.push(state, gone(), look(), now); } useSpot(); o.forge.push(state); player.eq.weapon = wpn('短剣', 200, 0.2); o.forge.push(look()); by('forge'); hit(0); o.forge.push(look(), J_(player.forge));
        const hp = player.stats.hp, def = player.stats.def; by('forge'); hit(1); const m = player.mods; o.forge.push(Math.round((player.stats.hp - hp) / m.hp), Math.round(player.stats.def - def)); by('forge'); hit(2); const c0 = player.stats.critDmg; player.eq.charm = Object.assign(makeItem(5, 0, 'charm', 'normal'), { base: { critDmg: 0.2 }, aff: {} }); computeStats(); o.forge.push((player.stats.critDmg - c0).toFixed(2));
        // バッグ: 鍛えた数を枠に出し、付け替えたときの差にも入れる
        const w2 = wpn('大剣', 300, 0); player.bag = [w2]; openBag(); document.querySelector('#cells .cell').click(); const row = statChanges(w2).find(v => v[0] === '攻撃力'); player.eq.weapon = w2; computeStats(); o.bagf = [[...document.querySelectorAll('#eqs .slot')].map(v => v.querySelector('.fg')?.textContent ?? '-').join(), document.querySelector('#detail').textContent.includes('鍛冶 +2：武器の性能 +50%（どの武器にも効く）'), row[2] === fmt(player.stats.atk)].join(); closeBag(); o.forge = o.forge.join(' '); }
      // 鍛冶台でスキル: 持っているスキルだけが出て、2段上がる。Lv5 を超えて Lv8 まで。上がった分は、威力にも待ち時間にも効く
      { by('forge'); const none = () => { player.skills = perSkill(); player.evo = perSkill(); player.slots = [null, null, null]; }, names = () => roadOpts.slice(3).map(v => `${v.n}${v.k.slice(3)}`).join(), hit = i => { cardsAt = -1e9; chooseRoad(i); }; none(); useSpot(); o.fskill = [roadOpts.length]; closeRoads(); Object.assign(player.skills, { whirl: 5, shield: 7, bind: 8 }); syncSlots(); useSpot(); o.fskill.push(names());
        const say = [...document.querySelectorAll('#roads .card')].map(v => v.querySelector('.gain,.d').textContent); o.fsay = [say[3], say[4]].join(' '); hit(3); o.fskill.push(player.skills.whirl, state, gone(), J_(player.forge) === J_({ weapon: 2, armor: 1, charm: 1 })); updateHud(true); o.fskill.push(document.querySelector('.sk[data-slot="0"] .rk').textContent);
        enemies = [Object.assign(makeEnemy('slime', player.x + 40, player.y, 1), { hp: 1e6, maxHp: 1e6 })]; player.cds.whirl = 0; Math.random = () => 0.5; useSkill('whirl'); Math.random = rand; o.fskill.push(((1e6 - enemies[0].hp) / player.stats.atk).toFixed(2), (player.cds.whirl / (1 - player.stats.cdr)).toFixed(1)); enemies = [];
        by('forge'); useSpot(); hit(4); o.fskill.push(player.skills.shield); none(); player.skills.vow = 2; syncSlots(); by('forge'); useSpot(); hit(3); run.pendingLv = 1; openLevelUp(); o.fskill.push(player.skills.vow, cardOpts.slice(0, 2).every(v => v.type === 'evo' && v.k === 'vow')); show('levelup', false); state = 'play'; run.pendingLv = 0;
        none(); Object.assign(player.skills, { whirl: 7, vow: 6, bolt: 5 }); for (const k of ['whirl', 'vow', 'bolt']) player.evo[k] = 1; player.duo = 'bolt+vow'; let over = 0; for (let i = 0; i < 80; i++) { run.pendingLv = 1; openLevelUp(); if (cardOpts.length !== 3 || cardOpts.some(v => v.type !== 'stat')) over++; } show('levelup', false); state = 'play'; run.pendingLv = 0; o.fskill.push(over); none(); player.duo = null; o.fskill = o.fskill.join(' '); }
      // そばにいる物に合わせて、ボタンが入れ替わる
      const btn = () => { updateHud(true); return ['homeBtn', 'stairsBtn', 'spotBtn'].map(id => $(id).offsetParent ? $(id).textContent.trim().slice(0, 6) : '-').join(); }; o.btn = []; for (const k of ['rest', 'forge', 'altar']) { by(k); o.btn.push(btn()); } by('rest', 80); o.btn.push(btn()); player.x = map.stairs.x; player.y = map.stairs.y; onStairs = true; o.btn.push(btn()); onStairs = false;
      // どの道も、使う前と後を描いて止まらない。絵が無くても止まらない
      o.draw = []; for (const k of Object.keys(ROADS)) for (const art of [1, 0]) { const keep = {}; if (!art) for (const v of ['obj_spring', 'obj_forge', 'obj_altar']) { keep[v] = ART[v]; delete ART[v]; } try { go(7, k); if (map.spot) { player.x = map.spot.x; player.y = map.spot.y + 40; map.explored.fill(1); } for (const u of [false, true]) { if (map.spot && u) spendSpot(); miniT = 0; drawMini(1); render(100, 1 / 60); } map.roads = [k, 'vault', 'horde']; onStairs = true; openRoads(); closeRoads(); } catch (e) { o.draw.push(k + e); } Object.assign(ART, keep); } o.draw = o.draw.join();
      // 使う前は1コマ目。使うと2コマ目がだんだん薄くなり、1秒たつと何も描かれない
      const px = k => { go(7, k); const im = ART['obj_' + map.spot.k], got = [], org = ctx.drawImage, see = () => { let v = 'なし'; ctx.drawImage = function (i, sx) { if (i === im) v = sx + '@' + ctx.globalAlpha.toFixed(1); return org.apply(this, arguments); }; drawSpot(0); delete ctx.drawImage; got.push(v); }; see(); spendSpot(); see(); updateFx(0.55); see(); updateFx(0.45); see(); return got.join(); }; o.frames = ['rest', 'forge', 'altar'].map(px).join(' '); o.size = ['spring', 'forge', 'altar'].map(k => `${ART['obj_' + k]?.width}x${ART['obj_' + k]?.height}`).join();
      startRun(); o.start = map.road + J_(player.forge); window.update = U; return o;
    });
    check('道: 中身の表は、自動プレイでそろえた値のまま（変えるときは測り直す）', r.table === 'plain/1/0/0/1/1///,rest/0.5/0/無/1/1//spring/,vault/1/0.22/2/1/1/薬無//,horde/1.6/0/無/1/1///,dark/1/0/0/2/0.6///,forge/1/0/無/1/1//forge/稀,altar/1/0/無/1/1//altar/ 0.5 0.5 0.25 3 2 8', r.table);
    check('道: 落ち着いた道が1本と危ない道が2本。同じ道は続かず、7種とも出る。鍛冶場だけは半分くらいの回数', r.roll === '0 7' && r.rare, J([r.roll, r.rare]));
    check('道: 同じ階段では、開き直しても3本は変わらない。階が変われば選び直す', r.same === 1 && r.fresh, J([r.same, r.fresh]));
    check('道: 主の階へは選ばずに下り、主の階の次からはまた選べる', J(r.boss.map(v => v.replace(/ 地下.*/, ''))) === '["主の間へ（F） play 5 plain","下の階へ（F） road 5 plain","下の階へ（F） road 8 plain"]' && r.boss[1].endsWith('地下 6階へ。主の間まで、あと4階') && r.boss[2].endsWith('地下 9階へ。その次は主の間'), J(r.boss));
    check('道: 敵の数・精鋭・宝箱が、札に書いたとおりに変わる', J(r.mix) === J({ plain: '34 普 1-2', rest: '17 普 0-0', vault: '34 多 3-4', horde: '54 普 0-0', dark: '34 普 1-2', forge: r.mix.forge, altar: '34 普 0-0' }) && /^34 [普中] 0-0 3$/.test(r.mix.forge), J(r.mix));
    check('道: 泉・鍛冶台・祭壇は、その道にだけあり、入口と階段から離れた床の上にある', r.far === 0 && r.start === 'plain{"weapon":0,"armor":0,"charm":0}', J([r.far, r.start]));
    check('道: 宝物庫では回復薬が出ない', r.dry === '20,0', r.dry);
    check('道: 灯の届かない道は、欠片が2倍・灯が短い・遠い敵に気づかれない', J(r.dark) === '["5,1.00,0.55,true,true","10,0.60,0.45,true,false"]', J(r.dark));
    check('道: 泉は、そばにいるときに1回だけHPを半分回復して、消える。減っていなければ使わず、残る', r.spring === 'true,true,true,true,true,true', r.spring);
    check('道: 祭壇は、HPを半分捧げるとカードが1枚で、消える。HPが足りなければ使えず、レベルは変わらない', r.altar === 'true,0,true,true,true,true,1,1,levelup,祭壇の恵み,3,play,true,0,祭壇の恵み,true', r.altar);
    check('道: 鍛冶台は、選んだ枠の良い性能を25%ずつ上げる。装備を替えても残り、重ねられる。やめれば台は残り、使えば消える', r.forge === '100/-0.120/0.040 true play true 125/-0.120/0.050 true play 250/0.250/0.050 300/0.300/0.060 {"weapon":2,"armor":0,"charm":0} 25 10 0.25', r.forge);
    check('道: 鍛冶台の札に、変わる能力と今の段が出る。装飾が無くても選べる。バッグにも、鍛えた数と付け替えた後の値が出る', r.cards === '3,true,true,true' && r.bagf === '+2,+1,+1,true,true', J([r.cards, r.bagf]));
    check('道: 鍛冶台では、持っているスキルも2段鍛えられる。Lv5 を超えて Lv8 まで上がり、威力も待ち時間も変わる。Lv8 は出ない', r.fskill === '3 旋風斬　Lv5 → Lv7,灯の盾　Lv7 → Lv8 7 play true true Lv7 3.30 4.0 8 4 true 0' && r.fsay === '得威力 270% → 330%待ち時間 5.0秒 → 4.0秒 得受ける量 46% → 50%待ち時間 7.8秒 → 7.1秒', J([r.fskill, r.fsay]));
    check('道: そばにある物に合わせて、ボタンが入れ替わる', J(r.btn) === '["-,-,泉の水を飲む","-,-,鍛冶台で鍛え","-,-,祭壇に捧げる","-,-,-","灯台へ帰る（,下の階へ（F,-"]', J(r.btn));
    check('道: 使い終わった物は、薄れて消える。どの道を描いても、絵が無くても止まらない', r.draw === '' && r.frames === Array(3).fill('0@1.0,64@1.0,64@0.5,なし').join(' ') && r.size === '128x64,128x64,128x64', J([r.draw, r.frames, r.size]));
    // 本物のキーで: F で開き、出てすぐは選べず、Esc で戻り、番号で進む。選んでいる間は止まっている
    const ready = () => p.evaluate(() => { startRun(); run.floor = 6; startFloor(); enemies = []; player.x = map.stairs.x; player.y = map.stairs.y; map.roads = ['plain', 'dark', 'forge']; run.shards = 0; player.hp = player.maxHp * 0.5; }), now = () => p.evaluate(() => `${state} ${run.floor} ${map.road} ${(player.hp / player.maxHp).toFixed(1)} ${run.shards}`), log = [], at = () => p.waitForFunction(() => state === 'play' && onStairs), by = () => p.waitForFunction(() => state === 'play' && !onStairs && nearSpot()), can = () => p.waitForFunction(() => state === 'road' && cardsReady()); // PCが重くても、そうなるまで待つ
    await ready(); await at(); await p.keyboard.press('KeyF'); const t0 = await p.evaluate(() => { const fresh = performance.now() - cardsAt < 5000; cardsAt = performance.now(); const n = cardsReady() || !fresh; chooseRoad(1); return [n, run.time]; }); log.push(await now()); await p.waitForTimeout(500); const still = await p.evaluate(t => run.time === t, t0[1]); await p.keyboard.press('Escape'); log.push(await now()); await at();
    await p.keyboard.press('KeyF'); await can(); await p.keyboard.press('Digit2'); log.push(await now()); await ready(); await at(); await p.click('#stairsBtn'); await can(); await p.locator('#roads .card').nth(2).click(); log.push(await now());
    await p.evaluate(() => { enemies = []; player.x = map.spot.x; player.y = map.spot.y + 40; }); await by(); await p.keyboard.press('KeyF'); log.push(await p.evaluate(() => `${state} ${$('rdTitle').textContent}`)); await p.click('#btnRoadBack'); log.push(await p.evaluate(() => { Object.assign(player.skills, { whirl: 1, dash: 1, bolt: 1 }); syncSlots(); return state; })); await by(); await p.keyboard.press('KeyF'); await can(); await p.keyboard.press('Digit6'); log.push(await p.evaluate(() => `${state} ${player.skills.bolt}`));
    check('道: F で開いて番号かクリックで進む。出てすぐは選べず、Esc で戻る。選ぶ間は止まり、下りると今まで通り回復と欠片がある', t0[0] === false && still && J(log) === '["road 6 plain 0.5 0","play 6 plain 0.5 0","play 7 dark 0.7 21","play 7 forge 0.7 21","road 鍛冶台","play","play 3"]', J([t0[0], still, log]));
    await c.close();
    // 7種の道と鍛冶台の札、押すボタンが、どの画面の大きさでも収まる
    const fit24 = [];
    for (const [width, height] of [[1280, 720], [844, 390], [390, 844], [360, 640]]) {
      const cb = await browser.newContext({ viewport: { width, height } }), b = await openGame(cb);
      fit24.push(await b.evaluate(() => { startRun(); window.update = () => {}; input.mode = innerWidth < 900 ? 'touch' : 'mouse'; applyInputMode(); run.floor = 6; startFloor(); const bad = new Set(), box = e => e.getBoundingClientRect(), over = (v, f) => { const a = box(v), q = box(f); return a.left < q.left - 0.5 || a.right > q.right + 0.5 || a.top < q.top - 0.5 || a.bottom > q.bottom + 0.5; };
        const look = tag => { const s = $('road'), cs = [...document.querySelectorAll('#roads .card')]; if (s.scrollWidth > innerWidth) bad.add(tag + ' 横にはみ出す'); for (const v of cs) { if (v.scrollHeight > v.clientHeight + 1 || v.scrollWidth > v.clientWidth + 1) bad.add(tag + ' 札からはみ出す'); for (const e of v.querySelectorAll('.k,.n,.d,.gain,.risk,.hot,.ic')) if (over(e, v)) bad.add(tag + ' ' + e.className); if (!v.querySelector('.ic')) bad.add(tag + ' 絵が無い'); if (parseFloat(getComputedStyle(v.querySelector('.gain,.d')).fontSize) < 12) bad.add('字が小さい'); }
          const last = box($('btnRoadBack')); if (last.bottom + s.scrollTop > s.scrollHeight + 0.5) bad.add(tag + ' 戻るボタン'); if (innerHeight > 700 && !/鍛冶台 /.test(tag) && last.bottom > innerHeight) bad.add(tag + ' 画面の下に隠れる'); };
        for (const three of [['plain', 'vault', 'horde'], ['rest', 'dark', 'forge'], ['plain', 'altar', 'vault']]) { map.roads = three; openRoads(); look(three.join('・')); closeRoads(); }
        player.eq.charm = makeItem(20, 0, 'charm', 'legend'); player.eq.weapon = Object.assign(makeItem(20, 0, 'weapon', 'legend'), { name: '生命の灯の欠片石' }); Object.assign(player.forge, { weapon: 11, armor: 11, charm: 11 }); openForge(); look('鍛冶台'); closeRoads(); for (const three of [['whirl', 'dash', 'bolt'], ['thunder', 'orbit', 'lantern'], ['bind', 'shield', 'vow']]) { player.skills = perSkill(); player.slots = [null, null, null]; three.forEach((k, i) => { player.skills[k] = 5 + i; }); openForge(); look('鍛冶台 ' + three.join('・')); if (roadOpts.length !== 6) bad.add('6枚出ない'); if (innerWidth > 1000 && box($('btnRoadBack')).bottom > innerHeight) bad.add('PCで1画面に入らない'); closeRoads(); } openBag(); for (const v of document.querySelectorAll('#eqs .slot')) { const g = v.querySelector('.fg'), n = v.querySelector('.nm'); if (!g || over(g, v) || box(n).right > box(g).left + 0.5 && box(n).top < box(g).bottom - 0.5) bad.add('バッグの鍛えた数'); } closeBag();
        for (const k of ['rest', 'forge', 'altar']) { startFloor(k); player.x = map.spot.x; player.y = map.spot.y + 40; onStairs = false; updateHud(true); const a = box($('spotBtn')); if (a.width < 60 || a.left < 0 || a.right > innerWidth || a.bottom > innerHeight) bad.add(k + ' ボタンが画面の外'); for (const t of document.querySelectorAll('.tb,.sk')) { const q = box(t); if (q.width && a.left < q.right && a.right > q.left && a.top < q.bottom && a.bottom > q.top) bad.add(k + ' ボタンが重なる'); } }
        return [...bad].join() || 'ok'; }));
      await cb.close();
    }
    check('道: 札とボタンが、PC・スマホ横・スマホ縦のどれでも収まり、ほかのボタンと重ならない', fit24.every(v => v === 'ok'), J(fit24));
  }

  // 25. 灯の明るさ: 3段の切り替え・敵が気づいた瞬間に決まる強さと落とす物・照らす範囲と気づかれる距離・見た目
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, rand = Math.random, U = update, rnd3 = v => +v.toFixed(3); window.update = () => {}; startRun(); input.mode = 'mouse'; applyInputMode();
      o.table = WICKS.map(w => [w.light, w.dmg, w.drop, w.luck, w.shard, w.boss, w.legend].join('/')).join();
      const field = (road = 'plain') => { run.floor = 7; startFloor(road); run.pendingLv = 0; __blank(map); carve(map, 5, 5, 50, 50); map.rooms = []; map.chests = []; flowFrom = -1; player.x = player.y = 30 * TILE; player.darkness = 0; player.iframes = 1e9; enemies = []; state = 'play'; };
      const put = (type, d, a = 0) => { const e = makeEnemy(type, player.x + Math.cos(a) * d, player.y + Math.sin(a) * d, 7); e.spd = 0; e.cd = 99; enemies.push(e); return e; }, look = () => { updateFlow(); updateEnemies(1 / 60); };
      // 切り替え: ふつう → 絞る → 明るい → ふつう。端より先へは行かず、遊んでいる間だけ変えられる。階が変わっても残り、次の挑戦では戻る
      field(); const seq = [player.wick]; for (let i = 0; i < 3; i++) { nextWick(); seq.push(player.wick); } setWick(5); seq.push(player.wick); setWick(-3); seq.push(player.wick); state = 'bag'; nextWick(); seq.push(player.wick); state = 'play'; run.floor = 8; startFloor(); seq.push(player.wick); startRun(); seq.push(player.wick); o.seq = seq.join('');
      // 気づいた瞬間に決まる。後から灯を変えても、見失ってまた気づいても、変わらない
      o.see = [0, 1, 2].map(w => { field(); player.wick = w; const e = put('ghoul', 100), d0 = e.dmg; look(); const k = e.dmg / d0; player.wick = 2 - w; look(); e.aggro = false; look(); return `${e.aggro} ${e.wick} ${rnd3(k)} ${rnd3(e.dmg / d0)}`; });
      // 気づき方はいろいろ: 遠くから斬られる・像が起きる・引き寄せ・縫い止め。呼ばれた手下と、まだ気づいていない敵には付かない
      field(); player.wick = 0; { const e = put('ghoul', 600), d0 = e.dmg; look(); const before = e.wick; hitEnemy(e, 0.01); const st = put('statue', 600), s0 = st.dmg; wakeStatue(st); const q = put('slime', 150); pullEnemies(200); const b = put('slime', 700); stun(b, 1); updateEnemies(1 / 60); const boss = makeBoss(5, player.x + 300, player.y), b0 = boss.dmg; enemies.push(boss); bossRef = boss; bossAwake = false; wakeBoss(); const b1 = boss.dmg; hitEnemy(boss, 0.01); const mi = put('slime', 90); mi.minion = true; const m0 = mi.dmg; look();
        o.ways = [before ?? 'なし', e.wick, rnd3(e.dmg / d0), st.wick, rnd3(st.dmg / s0), q.wick, b.wick, boss.wick, rnd3(b1 / b0), rnd3(boss.dmg / b0), mi.aggro, mi.wick ?? 'なし', rnd3(mi.dmg / m0)].join(); $('bossWrap').classList.add('hidden'); bossRef = null; bossAwake = false; }
      // 照らす範囲（ふつうの道・目つぶし・灯の届かない道）と、気づかれる距離
      const ratio = () => +(lightRadius() / player.stats.light + 1e-9).toFixed(2); o.light = ['plain', 'dark'].map(k => [0, 1, 2].map(w => { field(k); player.wick = w; const a = ratio(); player.darkness = 1; const b = ratio(); player.darkness = 0; return `${a}/${b}`; }).join()).join(' ');
      o.far = [0, 1, 2].map(w => [180, 250, 350].map(d => { field(); player.wick = w; const e = put('ghoul', d); look(); return +e.aggro; }).join('')).join();
      field(); player.wick = 2; lastRevealT = -1; map.explored.fill(0); revealAround(); const n2 = map.explored.reduce((a, b) => a + b); map.explored.fill(0); player.wick = 0; revealAround(); o.reveal = [map.explored.reduce((a, b) => a + b) > 0, map.explored.reduce((a, b) => a + b) < n2 * 0.4].join();
      // 落とす物: 装備の率・欠片・珍しさ。主は、数と、1つ目がレジェンドになる率
      const mk = makeItem; o.loot = [0, 1, 2, null].map(w => { field(); let items = 0, bonus = new Set(); window.makeItem = (f, b, ...a) => { items++; bonus.add(b); return mk(f, b, ...a); }; const s0 = run.shards, N = 5000; for (let i = 0; i < N; i++) { const e = put('slime', 100); if (w !== null) e.wick = w; e.xp = 0; e.hp = 0; enemies.length = 0; drops.length = 0; fx.length = 0; killEnemy(e); } window.makeItem = mk; return [items / N, (run.shards - s0) / N, [...bonus].join()]; });
      o.boss = [0, 1, 2].map(w => { let n = 0, leg = 0; const N = 1200; for (let i = 0; i < N; i++) { if (i % 50 === 0) { run.floor = 5; startFloor(); state = 'play'; } const e = makeBoss(5, player.x, player.y); e.wick = w; e.xp = 0; e.hp = 0; drops.length = 0; fx.length = 0; let first = null; window.makeItem = (...a) => { const it = mk(...a); first ??= it.rarity; return it; }; killEnemy(e); n += drops.filter(d => d.item).length; if (first === 'legend') leg++; } window.makeItem = mk; run.pendingLv = 0; return [n / N, leg / N]; });
      // 画面: 印と読み上げ・知らせは1つだけ・使っていなければ2階で知らせる
      startRun(); $('toasts').textContent = ''; const btn = () => { updateHud(true); return $('btnWick').firstElementChild.style.getPropertyValue('--m') + $('btnWick').getAttribute('aria-label'); }; o.btn = [btn()]; $('btnWick').click(); o.btn.push(btn()); nextWick(); o.btn.push(btn()); o.toast = [...document.querySelectorAll('.toast.wk')].map(v => v.textContent).join('｜');
      const tip = used => { startRun(); player.wickUsed = used; $('toasts').textContent = ''; const at = f => { $('toasts').textContent = ''; run.floor = f; startFloor(); return $('toasts').textContent.includes('灯の明るさ'); }; return [at(2), at(3)].join(); }; o.tip = [tip(false), tip(true)].join(' ');
      // 見た目: 紫の影と淡い光は、その灯で気づいた敵にだけ出る。明るさはなめらかに変わる
      field(); const dt0 = drawTint; let tints = 0; window.drawTint = (...a) => { tints++; return dt0(...a); }; o.tint = [undefined, 0, 1, 2].map(w => { const e = put('ghoul', 60); e.wick = w; tints = 0; drawEnemy(e, 500); enemies.length = 0; return tints; }).join(''); window.drawTint = dt0;
      player.wick = 1; for (let i = 0; i < 60; i++) drawLight(0); const v0 = lightView; player.wick = 0; const vs = []; for (let i = 0; i < 80; i++) { drawLight(0); vs.push(lightView); } o.smooth = [vs[0] < v0 && vs[0] > lightRadius() + 20, vs.every((v, i) => !i || v <= vs[i - 1]), Math.abs(vs.at(-1) - lightRadius()) < 1].join();
      window.update = U; return o;
    });
    check('灯: 3段の表は、自動プレイでそろえた値のまま（変えるときは測り直す）', r.table === '0.65/1.35/2/1/1.5/4/0.75,1/1/1/0/1/3/0.5,1.35/0.8/0.2/0/0.5/2/0.25', r.table);
    check('灯: ふつう→絞る→明るい→ふつう と変わり、遊んでいる間だけ変えられる。階が変わっても残り、次の挑戦では戻る', r.seq === '102120001', r.seq);
    check('灯: 敵の強さは、最初に気づいた瞬間の明るさで決まる。後から灯を変えても、見失っても変わらない', J(r.see) === '["true 0 1.35 1.35","true 1 1 1","true 2 0.8 0.8"]', J(r.see));
    check('灯: 斬られて気づく・像が起きる・引き寄せ・縫い止め・主の目覚めでも決まる。呼ばれた手下には付かない', r.ways === 'なし,0,1.35,0,1.35,0,0,0,1.35,1.35,true,なし,1', r.ways);
    check('灯: 照らす範囲が変わり、目つぶしや暗い道と重なっても、見えなくはならない', r.light === '0.65/0.49,1/0.55,1.35/0.55 0.45/0.4,0.6/0.45,0.81/0.55' && r.reveal === 'true,true', J([r.light, r.reveal]));
    check('灯: 絞ると近くまで気づかれず、明るいと遠くから気づかれる', r.far === '100,110,111', r.far);
    { const near = (a, b, d) => Math.abs(a - b) < d, w = [[0.16, 1.5, '1'], [0.08, 1, '0'], [0.016, 0.5, '0'], [0.08, 1, '0']]; check('灯: 落とす装備の率・珍しさ・欠片が、気づいた時の明るさで変わる', r.loot.every((v, i) => near(v[0], w[i][0], 0.017) && near(v[1], w[i][1], 0.04) && v[2] === w[i][2]), J(r.loot));
      check('灯: 主が落とす装備の数と、レジェンドの出やすさも変わる', r.boss.every((v, i) => v[0] === [4, 3, 2][i] && near(v[1], [0.75, 0.5, 0.25][i], 0.1)), J(r.boss)); }
    check('灯: ボタンの印と知らせが、今の明るさに合う。知らせは1つだけ', J(r.btn) === '["1灯の明るさ：ふつうの灯","0灯の明るさ：絞った灯","2灯の明るさ：明るい灯"]' && r.toast === '明るい灯　気づいた敵は弱いが、あまり落とさない', J([r.btn, r.toast]));
    check('灯: 一度も変えていなければ、2階で変え方を知らせる', r.tip === 'true,false false,false', r.tip);
    check('灯: 印は、絞った灯と明るい灯で気づいた敵にだけ出る。明るさはなめらかに変わる', r.tint === '0101' && r.smooth === 'true,true,true', J([r.tint, r.smooth]));
    // 本物の操作: C キー・ホイール・ボタン。バッグを開いている間は変わらない
    const w = () => p.evaluate(() => player.wick), log = []; await p.evaluate(() => { startRun(); enemies = []; }); await p.mouse.move(640, 400);
    await p.keyboard.press('KeyC'); log.push(await w()); for (const d of [-100, -100, -100]) { await p.waitForTimeout(220); await p.mouse.wheel(0, d); await p.waitForTimeout(60); log.push(await w()); } await p.waitForTimeout(220); await p.evaluate(() => { for (let i = 0; i < 2; i++) cv.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 })); }); log.push(await w());
    await p.click('#btnWick'); log.push(await w()); await p.keyboard.press('KeyI'); await p.keyboard.press('KeyC'); await p.waitForTimeout(220); await p.mouse.wheel(0, 100); await p.waitForTimeout(60); log.push(await w()); await p.keyboard.press('KeyI');
    check('灯: C キー・ホイール・右上のボタンで変えられる。ホイールは1回で1段。バッグを開いている間は変わらない', log.join('') === '0122100', log.join(''));
    await c.close();
  }

  // 26. 合わせ技: 武器の決め手・選んだスキルの効き目（9種）・合わせるスキルの選び方・36通りの名前と見た目
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, rand = Math.random, U = update, KINDS = ['短剣', '片手剣', '戦斧', '大剣'], KEYS = Object.keys(SKILLS), n3 = v => +v.toFixed(3); window.update = () => {}; const aim = aimAngle;
      o.table = Object.entries(WAYS).map(([k, v]) => `${k} ${v.each}/${v.all}/${v.rest}`).join(); const all = KINDS.flatMap(w => KEYS.map(k => comboName(w, k))); o.names = [new Set(all).size, all.every(v => v && v.length <= 5), KEYS.every(k => COMBOS[k].names.length === 4 && COMBOS[k].text)].join();
      // 部屋の真ん中で右を向く。敵は [距離, 角度, 向き, 気づいているか]。会心なし・ぶれなし
      const scene = (w, k, foes, lv = 1, type = 'slime') => {
        Math.random = rand; startWeapon = w; startRun(); __blank(map); carve(map, 14, 14, 32, 32); map.rooms = []; map.chests = []; map.stairs = null; delete map.open; delete map.chunks; delete map.dress; delete map.face; flowFrom = -1; hazards = []; pshots = []; fx = []; texts = [];
        player.x = player.y = 30 * TILE; Object.assign(player, { hp: 500, maxHp: 1000, iframes: 0 }); input.mode = 'touch'; input.atk = false; input.vx = input.vy = 0; if (k) { player.skills[k] = lv; syncSlots(); } Math.random = () => 0.5; window.aimAngle = () => 0;
        enemies = foes.map(([d, a, ang = Math.PI, aggro = true]) => Object.assign(makeEnemy(type, player.x + Math.cos(a) * d, player.y + Math.sin(a) * d, 1), { ang, aggro, wick: 1, spd: 0, hp: 1e6, maxHp: 1e6, touchCd: 1e9, cd: 1e9 })); return enemies;
      };
      const lost = e => n3((1e6 - e.hp) / player.stats.atk), wait = s => { for (let i = 0; i < Math.round(s * 60); i++) { for (const e of enemies) e.kx = e.ky = 0; U(1 / 60); } };
      // 決め手: どの武器も、決め手が決まったときだけ出る。合わせていないスキルは出ない
      const org = { ...COMBO_DO }; let got = []; for (const k of KEYS) COMBO_DO[k] = (hits, c, w, up) => got.push(`${k}${hits.length}`); const did = fn => { got = []; fn(); return got.join('+') || 'なし'; };
      o.when = [
        did(() => { scene('短剣', 'bolt', [[50, 0]]); swing(); }), did(() => { scene('短剣', 'bolt', [[50, 0, 0]]); swing(); }), did(() => { scene('短剣', 'bolt', [[50, 0, Math.PI, false]]); swing(); }), did(() => { const [e] = scene('短剣', 'bolt', [[50, 0]]); e.stunT = 1; swing(); }),
        did(() => { scene('片手剣', 'bolt', [[45, 0]]); player.restT = 1; player.braceT = 0; brace(); swing(); wait(0.05); }), did(() => { scene('片手剣', 'bolt', [[45, 0]]); player.restT = 1; player.braceT = 0; brace(); swing(); damagePlayer(10, player.x + 45, player.y); wait(0.05); }), did(() => { scene('片手剣', 'bolt', []); player.restT = 1; player.braceT = 0; brace(); swing(); damagePlayer(10, player.x + 45, player.y); wait(0.05); }),
        did(() => { scene('戦斧', 'bolt', [[60, 0]]); slam(0.9); }), did(() => { scene('戦斧', 'bolt', [[60, 0], [60, 1]]); slam(1); }), did(() => { scene('戦斧', 'bolt', []); slam(1); }),
        did(() => { scene('大剣', 'bolt', [[60, 0]]); swing(); }), did(() => { scene('大剣', 'bolt', [[60, 0], [60, 1], [60, -1]]); swing(); }), did(() => { const [e] = scene('大剣', 'bolt', [[60, 0]]); e.boss = true; swing(); }),
        did(() => { scene('大剣', null, [[60, 0], [60, 1]]); swing(); })].join(' ');
      // 続けては出ない（片手剣だけ0.5秒、ほかは1秒）
      o.rest = KINDS.map(w => { scene(w, 'vow', [[50, 0], [50, 0.6]]); const at = t => { run.time = 100 + t; return did(() => combo(enemies, enemies[0])) === 'なし' ? 0 : 1; }; return [at(0), at(0.4), at(0.6), at(0.95), at(1.1)].join(''); }).join();
      o.only = did(() => { scene('大剣', 'vow', [[60, 0], [60, 1]]); Object.assign(player.skills, { bolt: 5, orbit: 5 }); syncSlots(); swing(); }); Object.assign(COMBO_DO, org);
      // 効き目。武器の強さと、スキルの段（1段12%）がかかる
      const fire = (w, k, foes, lv, n = foes.length, type) => { const es = scene(w, k, foes, lv, type); run.time = 50; combo(es.slice(0, n), { x: es[0]?.x ?? player.x + 40, y: es[0]?.y ?? player.y }); return es; };
      { const es = fire('短剣', 'whirl', [[60, 0], [60, 0.9], [60, Math.PI]], 1, 1); o.whirl = [es.map(lost).join()]; const e2 = fire('大剣', 'whirl', [[60, 0]], 5); o.whirl.push(lost(e2[0])); const e3 = fire('短剣', 'whirl', [[24, 0], [70, 0]], 1, 1); o.whirl.push(lost(e3[1])); { const e4 = scene('短剣', 'whirl', [[24, 0], [70, 0]]), tx = Math.floor((player.x + 45) / TILE); for (let y = 0; y < map.H; y++) map.t[y * map.W + tx] = 0; e4[1].x = (tx + 1) * TILE + 16; combo([e4[0]], e4[0]); o.whirl.push(lost(e4[1])); } o.whirl = o.whirl.join(' '); }
      { const es = fire('片手剣', 'dash', [[60, 0], [60, 1]], 1, 1); o.dash = [es.map(lost).join()]; player.cds.dash = 3; player.pairAt = 0; combo([], player); o.dash.push(player.cds.dash); player.cds.dash = 0.4; player.pairAt = 0; combo([], player); o.dash.push(player.cds.dash); o.dash = o.dash.join(' '); }
      { const es = fire('戦斧', 'bolt', [[60, 0], [160, 0.5], [250, -0.5]], 1, 1), s = pshots[0]; o.bolt = [pshots.length, n3(s.mult), Math.abs(angDiff(Math.atan2(s.vy, s.vx), angTo(player, es[1]))) < 0.01, s.boom]; wait(0.6); o.bolt.push(lost(es[1]) > 0, lost(es[2])); const e2 = fire('短剣', 'bolt', [[60, 0]], 1); o.bolt.push(pshots.length, lost(e2[0])); o.bolt = o.bolt.join(); }
      { const es = fire('大剣', 'thunder', Array.from({ length: 7 }, (_, i) => [60, i * 0.3 - 0.9]), 1); o.thunder = es.map(lost).join() + ' ' + lost(fire('短剣', 'thunder', [[60, 0]], 5)[0]); }
      { const es = fire('短剣', 'orbit', [[60, 0]], 1), v = []; wait(0.1); for (let i = 0; i < 8; i++) { wait(0.5); v.push(Math.round(lost(es[0]) / 0.24)); } o.orbit = v.join('') + (es[0].fire === null); const e2 = fire('短剣', 'orbit', [[60, 0]], 1); wait(1.6); player.pairAt = 0; combo(e2, e2[0]); wait(4); o.orbit += ' ' + Math.round(lost(e2[0]) / 0.24); }
      { const es = fire('戦斧', 'lantern', [[60, 0]], 1); const h = hazards[0]; o.lantern = [h.mini, h.max, n3(h.mult)]; const x0 = h.x; player.evo.lantern = 1; wait(1); o.lantern.push(h.x === x0, lost(es[0]) > 0); player.evo.lantern = 0; player.cds.lantern = 0; useSkill('lantern'); wait(0.02); o.lantern.push(hazards.length); player.pairAt = 0; combo(es, es[0]); wait(0.02); o.lantern.push(hazards.filter(v => v.mini).length, hazards.filter(v => !v.mini).length); wait(3.1); o.lantern.push(hazards.filter(v => v.mini).length, hazards.length); o.lantern = o.lantern.join(); }
      { const es = fire('片手剣', 'bind', [[60, 0]], 1); o.bind = [n3(es[0].stunT), lost(es[0])]; o.bind.push(n3(fire('短剣', 'bind', [[60, 0]], 5)[0].stunT)); const [b] = scene('短剣', 'bind', [[60, 0]]); b.boss = true; combo([b], b); o.bind.push(b.stunT, lost(b)); o.bind = o.bind.join(); }
      { fire('短剣', 'shield', [[60, 0]], 1); o.shield = [n3(player.shieldHp), player.shieldT, player.shieldLite]; player.evo.shield = 2; o.shield.push(aspdNow() / player.stats.aspd); player.evo.shield = 1; const [e] = enemies; player.shieldT = 0.01; wait(0.03); o.shield.push(lost(e), player.shieldHp); for (let i = 0; i < 40; i++) { player.pairAt = 0; combo([], player); } o.shield.push(n3(player.shieldHp / player.maxHp)); // 上限まで
        player.evo.shield = 2; player.cds.shield = 0; useSkill('shield'); o.shield.push(player.shieldLite, aspdNow() / player.stats.aspd, n3(player.shieldHp)); player.shieldT = 1; player.shieldHp = 50; player.pairAt = 0; combo([], player); o.shield.push(player.shieldT, n3(player.shieldHp)); o.shield = o.shield.join(); }
      { fire('大剣', 'vow', [[60, 0]], 1); o.vow = [n3(player.hp)]; player.hp = 998; player.pairAt = 0; combo([], player); o.vow.push(player.hp); o.vow = o.vow.join(); }
      Math.random = rand; window.aimAngle = aim;
      // 合わせるスキル: 最初に覚えた物が自動で入り、ほかを覚えても変わらない。バッグで替えられ、次の挑戦では戻る
      startWeapon = '短剣'; startRun(); enemies = []; input.mode = 'mouse'; applyInputMode(); const learn = k => { run.pendingLv = 1; openLevelUp(); cardOpts[0] = { type: 'skill', k }; chooseCard(0); }; o.pair = [player.pair]; learn('thunder'); o.pair.push(player.pair); learn('bind'); learn('vow'); o.pair.push(player.pair); updateHud(true);
      const mark = () => [...document.querySelectorAll('#skillbar .sk')].map(v => +v.classList.contains('paired')).join('') + [...document.querySelectorAll('#tbtns .tb')].map(v => +v.classList.contains('paired')).join(''); o.pair.push(mark()); player.bag = [Object.assign(makeItem(5, 0, 'weapon', 'normal'), { kind: '大剣' })]; openBag(); const list = () => [...document.querySelectorAll('#pairs .pair')].map(v => v.querySelector('.nm').textContent + (v.getAttribute('aria-pressed') === 'true' ? '*' : '')).join(); o.bag = [$('pairHead').textContent, list()];
      const order = syncSlots(), at = order.indexOf('bind'); document.querySelectorAll('#pairs .pair')[at].click(); o.bag.push(list()); document.querySelector('#cells .cell').click(); o.bag.push([...document.querySelectorAll('#detail .way')].map(v => v.textContent).at(-1)); document.querySelector('#detail .acts .btn').click(); o.bag.push($('pairHead').textContent, list()); closeBag(); updateHud(true); o.pair.push(player.pair, mark());
      $('toasts').textContent = ''; U(1 / 60); o.toast = [...document.querySelectorAll('.toast')].map(v => v.textContent).join('｜'); startRun(); o.pair.push(player.pair); openBag(); o.none = $('pairs').textContent; closeBag();
      // 札: 新しいスキルには、今の武器との合わせ技が出る。覚えた後の強化の札には出ない
      startWeapon = '戦斧'; startRun(); run.pendingLv = 1; openLevelUp(); o.card = [...document.querySelectorAll('#cards .card')].every((v, i) => v.querySelector('.cm').textContent === `合わせ技「${comboName('戦斧', cardOpts[i].k)}」${comboText('戦斧', cardOpts[i].k)}`); player.skills.vow = 1; player.skills.bolt = 1; player.skills.dash = 1; syncSlots(); let more = 0; for (let i = 0; i < 40; i++) { openLevelUp(); more += document.querySelectorAll('#cards .cm').length; } o.card = [o.card, more].join(); show('levelup', false); state = 'play'; run.pendingLv = 0;
      // 36通りとも、出した直後から1秒描いて止まらない
      o.draw = []; for (const w of KINDS) for (const k of KEYS) { scene(w, k, [[55, 0, 0], [50, 0.8, 0], [160, 0.4]], 3, 'ghoul'); Math.random = rand; try { if (w === '戦斧') slam(1); else if (w === '片手剣') riposte(0); else swing(); if (player.pairAt <= run.time) o.draw.push(`${w}${k}が出ない`); for (let i = 0; i < 60; i++) { U(1 / 60); if (i % 6 === 0) render(i * 16, 1 / 60); } } catch (e) { o.draw.push(w + k + e); } } o.draw = o.draw.join(); window.aimAngle = aim; Math.random = rand;
      scene('短剣', 'thunder', [[50, 0, 0]]); swing(); o.say = texts.some(t => t.txt === '雷刺し'); texts = []; run.time += 1.2; swing(); const often = texts.some(t => t.txt === '雷刺し'); run.time += 2; swing(); o.say = [o.say, often, texts.some(t => t.txt === '雷刺し')].join(); Math.random = rand; window.aimAngle = aim; window.update = U; return o;
    });
    check('合わせ技: 武器の表は、自動プレイでそろえた値のまま（変えるときは測り直す）。36通りの名前が全部違う', r.table === '短剣 1.5/1.5/1,片手剣 2.2/2.2/0.5,戦斧 0.6/1.1/1,大剣 0.8/1.6/1' && r.names === '36,true,true', J([r.table, r.names]));
    check('合わせ技: 短剣は背中・気づいていない敵・縫い止めた敵、片手剣ははじいた時（弾でも）、戦斧はためきって当てた時、大剣は2体以上か主で出る', r.when === 'なし bolt1 bolt1 bolt1 なし bolt1 bolt0 なし bolt2 なし なし bolt3 bolt1 なし', r.when);
    check('合わせ技: 続けては出ず、合わせたスキルだけが出る', r.rest === '10001,10101,10001,10001' && r.only === 'vow2', J([r.rest, r.only]));
    check('合わせ技: 旋風斬は当てた所の周りも斬り、壁の向こうと遠くには届かない', r.whirl === '0.825,0.825,0 0.651 0.825 0', r.whirl);
    check('合わせ技: 疾風は同じ敵をもう一度斬り、待ち時間が1秒縮む', r.dash === '1.32,0 2 0', r.dash);
    check('合わせ技: 灯火弾は一番近い別の敵へ飛び、いなければその場ではぜる', r.bolt === '1,0.99,true,60,true,0,0,0.9', r.bolt);
    check('合わせ技: 落雷は当てた敵に落ちる（5体まで）。段が上がると強くなる', r.thunder === '0.48,0.48,0.48,0.48,0.48,0,0 1.332', r.thunder);
    check('合わせ技: 火の輪は3秒燃やす。重ねても2倍にはならず、燃え直すだけ', r.orbit === '12345666true 9', r.orbit);
    check('合わせ技: 置き灯籠は小さな灯籠が3秒撃つ。1つだけで、本物の灯籠とは別に立ち、変化は乗らない', r.lantern === 'true,3,0.22,true,true,2,1,1,0,1', r.lantern);
    check('合わせ技: 影縫いは当てた敵を止め、主には追い打ち', r.bind === '1.1,0,1.11,0,0.75', r.bind);
    check('合わせ技: 灯の盾は小さく3秒張る（上限あり）。変化は乗らず、本物の盾には量だけ足して時間は延ばさない', r.shield === '15,3,true,1,0,0,0.22,false,1.25,220,1,65', r.shield);
    check('合わせ技: 血の誓いはHPを少し回復し、満タンは越えない', r.vow === '516,1000', r.vow);
    check('合わせ技: 最初に覚えたスキルが入り、バッグで替えられ、ボタンに印が付く。次の挑戦では戻る', J(r.pair) === J([null, 'thunder', 'thunder', r.pair[3], 'bind', r.pair[5], null]) && r.pair[3] !== r.pair[5] && [r.pair[3], r.pair[5]].every(v => /^0(100|010|001)$/.test(v.slice(0, 4)) && v.slice(0, 4) === v.slice(4)), J(r.pair));
    check('合わせ技: バッグに3つの技が出て、選ぶと替わる。武器の説明にも、その武器で出る技が出る', r.bag[0] === '合わせ技　短剣：背中を突くと出る' && r.bag[1].split(',').sort().join() === ['影刺し＋影縫い', '血吸い＋血の誓い', '雷刺し＋落雷*'].sort().join() && r.bag[2].includes('影刺し＋影縫い*') && r.bag[3] === '合わせ技「影薙ぎ」：2体以上か主を薙ぐと、当てた敵が動けなくなる（主には追い打ち）' && r.bag[4] === '合わせ技　大剣：2体以上か主を薙ぐと出る' && r.bag[5].includes('影薙ぎ＋影縫い*') && r.none === 'スキルを覚えると、武器と合わせた技が出せる', J([r.bag, r.none]));
    check('合わせ技: 武器の種類が変わると、出る技も知らせる。技の名前は、続けて出るときは時々だけ', r.toast === '大剣　遅いが広い。敵を集めてから薙ぐ｜合わせ技　影薙ぎ' && r.say === 'true,false,true', J([r.toast, r.say]));
    check('合わせ技: 新しいスキルの札に、今の武器との技が出る。強化の札には出ない', r.card === 'true,0', r.card);
    check('合わせ技: 36通りとも出て、描いても止まらない', r.draw === '', r.draw);
    await c.close();
    // 武器4種 × スキル9種の札と、バッグの一覧が、どの画面の大きさでも収まる
    const fit26 = [];
    for (const [width, height] of [[1280, 720], [844, 390], [390, 844], [360, 640]]) {
      const cb = await browser.newContext({ viewport: { width, height } }), b = await openGame(cb);
      fit26.push(await b.evaluate(() => { const bad = new Set(), box = e => e.getBoundingClientRect(); for (const w of ['短剣', '片手剣', '戦斧', '大剣']) { startWeapon = w; startRun(); window.update = () => {}; input.mode = innerWidth < 900 ? 'touch' : 'mouse'; applyInputMode(); const ks = Object.keys(SKILLS);
          for (let i = 0; i < 9; i += 3) { run.pendingLv = 1; const bc = shuffle; window.shuffle = a => a; openLevelUp(); window.shuffle = bc; cardOpts = ks.slice(i, i + 3).map(k => ({ type: 'skill', k })); const sh = shuffle; window.shuffle = a => a.length === 9 || a.every(v => ks.includes(v)) ? [...ks.filter(k => !ks.slice(i, i + 3).includes(k)), ...ks.slice(i, i + 3)] : a; buildCards(); window.shuffle = sh;
            for (const v of document.querySelectorAll('#cards .card')) { const f = box(v), t = v.querySelector('.cm'); if (!t) { bad.add('技が無い'); continue; } if (v.scrollHeight > v.clientHeight + 1 || v.scrollWidth > v.clientWidth + 1) bad.add(w + ' 札からはみ出す'); for (const e of v.querySelectorAll('.k,.n,.d,.cm,.hot')) { const a = box(e); if (a.left < f.left + 8 || a.right > f.right - 8 || a.bottom > f.bottom - 8) bad.add(w + ' 縁に当たる ' + e.className); } } if ($('levelup').scrollWidth > innerWidth) bad.add('横にはみ出す'); if (innerWidth > 1000 && box($('cardKeys')).bottom > innerHeight) bad.add('PCで1画面に入らない'); show('levelup', false); state = 'play'; run.pendingLv = 0; }
          player.skills = perSkill(); for (const k of ['dash', 'bind', 'lantern']) player.skills[k] = 5; player.slots = [null, null, null]; syncSlots(); openBag(); for (const v of document.querySelectorAll('#pairs .pair')) if (v.scrollWidth > v.clientWidth + 1 || v.scrollHeight > v.clientHeight + 1 || box(v).right > innerWidth || box(v).height < 44) bad.add('一覧からはみ出す'); if (document.querySelectorAll('#pairs .pair').length !== 3) bad.add('3つ出ない'); closeBag(); }
        return [...bad].join() || 'ok'; }));
      await cb.close();
    }
    check('合わせ技: 札とバッグの一覧が、PC・スマホ横・スマホ縦のどれでも、はみ出さない', fit26.every(v => v === 'ok'), J(fit26));
  }

  // 27. 中断と続き: 丸ごと保存して同じ所から続く・欠片は二重に増えない・2台での受け渡し・ページの更新・こわれた保存
  {
    // 同じかどうかを比べる中身。敵の構えと向きは、続きでは仕切り直しになるので比べない
    const SIG = `window.sig = () => JSON.stringify({ run: [run.id, run.floor, run.kills, run.shards, +run.time.toFixed(2), run.found, run.revived, run.pendingLv, run.gift, run.shardLog, run.up], map: [map.f, map.road, map.roads ?? null, map.seed, packBits(map.t), packBits(map.explored), map.chests, map.stairs && [map.stairs.x, map.stairs.y], map.spot && [map.spot.k, map.spot.x, map.spot.y], map.start],
      foes: enemies.map(e => [e.type, e.name, +e.x.toFixed(3), +e.y.toFixed(3), +e.hp.toFixed(3), +e.maxHp.toFixed(3), +e.dmg.toFixed(4), +e.r.toFixed(2), +e.xp.toFixed(3), e.elite, e.boss, e.aggro, e.wick ?? null, !!e.minion, enemies.indexOf(e.summoner), e.fire || null, e.state === 'statue']), drops: drops.map(d => [+d.x.toFixed(2), +d.y.toFixed(2), !!d.potion, d.item || null]), awake: bossAwake,
      p: [+player.x.toFixed(3), +player.y.toFixed(3), player.lv, player.xp, player.xpNext, +player.hp.toFixed(3), player.maxHp, player.skills, player.slots, player.cds, player.evo, player.mods, player.eq, player.bag, player.forge, player.wick, player.pair, +player.shieldHp.toFixed(3), +player.shieldT.toFixed(3), +player.vowT.toFixed(3), player.stats] });`;
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }); await c.addInitScript(SIG); let p = await openGame(c); const reopen = async (q = p) => { await q.reload(); await q.waitForTimeout(250); };
    // いろいろ持たせた状態で閉じて、開き直し、続きから
    await p.click('#btnStart'); const before = await p.evaluate(() => { __upd = update; window.update = () => {}; Object.assign(meta.up, { atk: 3, hp: 2 }); run.up = clone(meta.up); run.floor = 13; startFloor('vault'); Object.assign(player.skills, { bind: 3, thunder: 5, dash: 1 }); syncSlots(); player.evo.thunder = 2; player.pair = 'thunder'; player.forge.weapon = 2; player.wick = 0; player.mods.atk = 1.3; player.lv = 17; player.xpNext = xpNeed(17); player.xp = 33; player.cds.bind = 4.2; player.shieldHp = 20; player.shieldT = 2; player.eq.charm = makeItem(12, 1, 'charm', 'legend'); player.bag = [makeItem(12, 0, 'weapon', 'rare'), makeItem(12, 0, 'armor', 'magic')]; computeStats(); player.hp = 77.5;
      map.chests[0].open = true; dropPotion(player.x + 90, player.y); dropItem(player.x - 90, player.y, makeItem(12)); enemies[0].hp *= 0.4; hitEnemy(enemies[1], 0.01); enemies[1].fire = { t: 2, next: 0.3, mult: 0.2 }; summonMinions(enemies[2], 'leech', 2); enemies.push(makeEnemy('statue', player.x + 300, player.y, 13)); enemies[3].state = 'wind'; enemies[3].telegraph = circleHazard(player.x, player.y, 50, 1, 5); map.explored.fill(1, 500, 900); run.shards = 340; run.shardLog.kill = 340; run.time = 1234.5; run.kills = 99; map.roads = ['plain', 'dark', 'forge']; player.x += 37; return sig(); });
    const purse0 = await p.evaluate(() => meta.shards); await reopen(); const base = await p.evaluate(() => [state, $('againText').textContent, $('btnAgain').offsetParent !== null, $('btnStart').textContent, meta.shards, meta.runs, meta.best, !$('carried').classList.contains('hidden')]); await p.click('#btnAgain'); const after = await p.evaluate(() => { __upd = update; window.update = () => {}; return [sig(), state, hazards.length, enemies.every(e => !e.telegraph && ['idle', 'statue'].includes(e.state)), $('pause').classList.contains('hidden')]; });
    const same = (a, b) => { const x = JSON.parse(a), y = JSON.parse(b), bad = []; for (const k in x) x[k].forEach ? x[k].forEach((v, i) => { if (J(v) !== J(y[k][i])) bad.push(`${k}${i} ${J(v)?.slice(0, 60)}→${J(y[k][i])?.slice(0, 60)}`); }) : J(x[k]) !== J(y[k]) && bad.push(k); return bad.join(' ') || 'ok'; };
    check('中断: 閉じて開き直しても、階・地図・敵・落ちた物・装備・スキル・HP が全部同じ所から続く', same(before, after[0]) === 'ok' && J(before.length) === J(after[0].length), same(before, after[0]));
    check('中断: 続きは一時停止で始まり、敵は構え直す', after[1] === 'pause' && after[2] === 0 && after[3] && !after[4], J(after.slice(1)));
    check('中断: 灯台に、途中の挑戦の中身と「続きから」が出る。欠片と最深記録は、もう入っている', base[0] === 'base' && /^途中の挑戦　地下 13階・Lv 17・片手剣「雷返し」・20分$/.test(base[1]) && base[2] && base[3] === '新しく潜る' && base[4] - purse0 === 340 && base[5] === 1 && base[6] === 13 && base[7], J(base));
    // 欠片: 何度閉じても、続きを遊んで終えても、1回ぶんだけ
    const money = []; const m = () => p.evaluate(() => [meta.shards, meta.runs]); for (let i = 0; i < 2; i++) { await reopen(); money.push(await m()); } await p.click('#btnAgain'); await p.evaluate(() => { run.shards += 100; }); await reopen(); money.push(await m()); const quiet = await p.evaluate(() => $('carried').textContent); await p.click('#btnAgain'); await p.evaluate(() => { run.shards += 25; endRun('retreat'); $('btnResBack').click(); }); money.push(await m()); await reopen(); money.push(await m(), await p.evaluate(() => $('again').classList.contains('hidden')));
    check('中断: 何度閉じても、続きを終えても、欠片と挑戦の数は二重に増えない。終えたら「続きから」は消える', J(money) === '[[340,1],[340,1],[440,1],[465,1],[465,1],true]' && quiet.includes('欠片 100個'), J([money, quiet]));
    // 知らせが来ないまま落ちたとき（10秒ごとの保存だけ）
    await p.click('#btnStart'); const crash = await p.evaluate(() => { damagePlayer = () => 0; enemies = []; run.shards = 60; const n0 = localStorage.getItem(RUN_KEY); for (let i = 0; i < 9 * 60; i++) { update(1 / 60); if (run.pendingLv) run.pendingLv = 0; } const n1 = JSON.parse(localStorage.getItem(RUN_KEY)).run.rev; for (let i = 0; i < 3 * 60; i++) update(1 / 60); return [n1, JSON.parse(localStorage.getItem(RUN_KEY)).run.rev, JSON.stringify([localStorage.getItem(SAVE_KEY), localStorage.getItem(RUN_KEY)])]; });
    await p.evaluate(() => { endRun('retreat'); }); await p.evaluate(s => { window.suspend = () => {}; run = null; const [a, b] = JSON.parse(s); localStorage.setItem(SAVE_KEY, a); localStorage.setItem(RUN_KEY, b); }, crash[2]); await reopen(); const cr = [await m()]; await p.click('#btnAgain'); await p.evaluate(() => { run.shards += 5; endRun('retreat'); $('btnResBack').click(); }); cr.push(await m());
    check('中断: 知らせなしで落ちても、10秒ごとの保存から続き、欠片は二重に増えない', crash[1] > crash[0] && J(cr) === '[[525,2],[530,2]]', J([crash[0], crash[1], cr]));
    // カード・強化・主・力尽きたとき
    await p.click('#btnStart'); const cards0 = await p.evaluate(() => { enemies = []; run.pendingLv = 1; openLevelUp(); return [...document.querySelectorAll('#cards .n')].map(v => v.textContent).join(); }); await reopen(); await p.click('#btnAgain'); await reopen(); await p.click('#btnAgain'); await p.click('#btnResume'); await p.waitForFunction(() => state === 'levelup'); const cards1 = await p.evaluate(() => [...document.querySelectorAll('#cards .n')].map(v => v.textContent).join()); await p.evaluate(() => { chooseCard(0); });
    check('中断: 閉じて開き直しても、カードは引き直せない', cards0 === cards1 && cards0.split(',').length === 3, J([cards0, cards1]));
    const up = await p.evaluate(() => { const hp = player.maxHp; openPause(); $('btnLeave').click(); const at = [state, $('btnAgain').offsetParent !== null, !!map]; meta.shards = 5000; renderBase(); [...document.querySelectorAll('.up')].find(u => u.textContent.includes('生命の灯')).querySelector('button').click(); $('btnAgain').click(); computeStats(); const kept = player.maxHp === hp; endRun('retreat'); $('btnResBack').click(); $('btnStart').click(); const next = player.maxHp > hp; endRun('retreat'); $('btnResBack').click(); return [at, kept, next]; });
    check('中断: 一時停止から灯台へ戻って続けられる。その間に買った強化は、次の挑戦から効く', J(up) === '[["base",true,false],true,true]', J(up));
    const boss = []; for (const [k, fn] of [['眠っている', () => {}], ['戦っている', () => { wakeBoss(); bossRef.hp *= 0.5; }], ['倒した', () => { wakeBoss(); hitEnemy(bossRef, 1e6); enemies = enemies.filter(e => e.hp > 0); }]]) { await p.click('#btnStart'); const a = await p.evaluate(f => { run.floor = 5; startFloor(); run.pendingLv = 0; (0, eval)('(' + f + ')')(); run.pendingLv = 0; window.update = () => {}; return [bossAwake, bossRef.hp > 0 ? +(bossRef.hp / bossRef.maxHp).toFixed(2) : 0, !!map.stairs]; }, String(fn)); await reopen(); await p.click('#btnAgain'); const b = await p.evaluate(() => [bossAwake, bossRef ? +(bossRef.hp / bossRef.maxHp).toFixed(2) : 0, !!map.stairs, !$('bossWrap').classList.contains('hidden'), bossRef?.state ?? 'なし', bgmScene()]); boss.push(J(a) === J(b.slice(0, 3)) ? b.slice(3).join('/') : J([k, a, b])); await p.evaluate(() => { endRun('retreat'); $('btnResBack').click(); }); }
    check('中断: 主の階でも、眠っている・戦っている・倒した後のどれも、そのまま続く', J(boss) === '["false/sleep/z1","true/walk/boss","false/なし/z1"]', J(boss));
    await p.click('#btnStart'); await p.evaluate(() => { damagePlayer = window.damagePlayer; player.hp = 0; die(); }); const d0 = await m(); await reopen(); const dead = await p.evaluate(() => [$('again').classList.contains('hidden'), localStorage.getItem(RUN_KEY)]); check('中断: 力尽きた直後に閉じても、続きにはならない（倒れたことを無かったことにできない）', J(dead) === '[true,null]' && (await m())[1] === d0[1] + 1, J([dead, d0, await m()]));
    // 新しく潜るのは2回押し
    await p.click('#btnStart'); await p.evaluate(() => { run.shards = 10; }); await reopen(); const m0 = await m(), id0 = await p.evaluate(() => again.run.id); await p.click('#btnStart'); const one = await p.evaluate(() => [state, $('btnStart').textContent, !!again]); await p.click('#btnStart'); const two = await p.evaluate(id => [state, run.id !== id, JSON.parse(localStorage.getItem(RUN_KEY)).run.id === run.id], id0); check('中断: 途中の挑戦があるとき、新しく潜るには2回押す。欠片は残る', J(one) === '["base","途中をやめて潜る？",true]' && J(two) === '["play",true,true]' && (await m())[0] === m0[0], J([one, two, m0, await m()])); await p.evaluate(() => { endRun('retreat'); $('btnResBack').click(); });
    // どの画面から閉じても続く
    const from = []; for (const s of ['bag', 'road', 'pause', 'play']) { await p.click('#btnStart'); await p.evaluate(s => { enemies = []; if (s === 'bag') openBag(); if (s === 'pause') openPause(); if (s === 'road') { onStairs = true; openRoads(); } }, s); await reopen(); await p.click('#btnAgain'); await p.click('#btnResume'); from.push(await p.evaluate(() => `${state}${['bag', 'road', 'levelup', 'base', 'result'].some(k => !$(k).classList.contains('hidden')) ? '×' : ''}`)); await p.evaluate(() => { endRun('retreat'); $('btnResBack').click(); }); }
    check('中断: バッグや道を開いたまま閉じても、続きはふつうに始まる', from.join() === 'play,play,play,play', from.join());
    // こわれた保存・知らない敵や装備
    const broken = []; for (const f of [s => '{こわれた', s => J_(Object.assign(s, { v: 9 })), s => J_(Object.assign(s, { map: { ...s.map, t: 'AAAA' } })), s => J_(Object.assign(s, { map: { ...s.map, road: 'なぞの道' } })), s => { s.player.hp = 0; return J_(s); }, s => { delete s.player.eq; s.enemies = null; return J_(s); }]) {
      await p.click('#btnStart'); await reopen(); await p.evaluate(src => { const J_ = JSON.stringify, f = (0, eval)('(' + src.replace(/J_/g, 'JSON.stringify') + ')'); localStorage.setItem(RUN_KEY, f(JSON.parse(localStorage.getItem(RUN_KEY)))); }, String(f)); await reopen(); const has = await p.evaluate(() => $('btnAgain').offsetParent !== null); if (has) await p.click('#btnAgain'); const r = await p.evaluate(() => [state, $('btnStart').textContent, $('base').classList.contains('hidden')]); await p.click('#btnStart'); broken.push(J(r) === '["base","迷宮に潜る",false]' && (await p.evaluate(() => { endFall(); const t = run.time; return new Promise(ok => setTimeout(() => ok(state !== 'base' && run.time > t), 150)); })) ? 'ok' : J(r)); await p.evaluate(() => { endRun('retreat'); $('btnResBack').click(); }); }
    check('中断: 保存がこわれていても、止まらずに新しく潜れる', broken.every(v => v === 'ok'), J(broken));
    await p.click('#btnStart'); const odd = await p.evaluate(() => { enemies[2].hp = 0; const dead = packRun().enemies.length === enemies.length - 1; enemies.splice(2, 1); const s = packRun(), n = s.enemies.length; s.enemies[0].type = 'むかしの敵'; s.player.eq.weapon.special = 'むかしの効果'; s.player.skills.old = 3; s.player.pair = 'old'; delete s.player.forge; resumeRun(s); const o = [dead && enemies.length === n - 1, player.eq.weapon.special, player.pair, player.forge.weapon, state]; resume(); update(1 / 60); render(0, 1 / 60); endRun('retreat'); $('btnResBack').click(); return o; });
    check('中断: 前の版の保存に、今は無い敵や効果があっても続けられる', J(odd) === '[true,null,null,0,"pause"]', J(odd)); await c.close();
    // ページが新しくなったとき（claude.hot）: 灯台をはさまず、一時停止で続きへ。端末に保存できなくても、渡された中身から続く
    const hot = []; for (const noStore of [false, true]) { const ch = await browser.newContext(); let kept = null; await ch.exposeFunction('__keep', s => { kept = s; }); await ch.exposeFunction('__give', () => kept); await ch.addInitScript(SIG); await ch.addInitScript(no => { if (no) for (const k of ['getItem', 'setItem', 'removeItem']) Storage.prototype[k] = () => { throw new Error('no'); }; let fn = null; window.claude = { hot: { snapshot: f => { fn = f; }, ready: async f => { const d = await window.__give(); f(d ? JSON.parse(d) : undefined); } } }; window.__snap = () => window.__keep(JSON.stringify(fn())); }, noStore);
      const q = await openGame(ch); await q.click('#btnStart'); const s0 = await q.evaluate(async () => { window.update = () => {}; run.floor = 9; startFloor('dark'); run.shards = 50; player.hp = 61; await __snap(); return sig(); }); await reopen(q); await q.waitForTimeout(150); const s1 = await q.evaluate(() => [sig(), state, $('base').classList.contains('hidden')]); hot.push(same(s0, s1[0]), s1[1], s1[2]); await q.evaluate(async () => { endRun('retreat'); await __snap(); }); await reopen(q); hot.push(await q.evaluate(() => state + ($('again').classList.contains('hidden') ? '' : '×'))); await ch.close(); }
    check('中断: ページが新しくなっても、灯台をはさまずに同じ所から続く。端末に保存できないときも続く', J(hot) === '["ok","pause",true,"base","ok","pause",true,"base"]', J(hot));
    // 2台: スマホの続きをPCで。戻ってきたスマホはPCの続きに追いつき、PCで終えたらスマホからも消える。欠片は1回ぶん
    {
      let save = null, runDoc = null, big = 0; const device = async () => { const x = await browser.newContext(); await x.exposeFunction('__get', k => (k.endsWith('/run') ? runDoc : save)); await x.exposeFunction('__set', (k, o) => { if (k.endsWith('/run')) { runDoc = o; big = Math.max(big, J(o).length); } else save = o; }); await x.addInitScript(SIG); await x.addInitScript(() => { window.claude = { use: async n => (n === 'user' ? { id: async () => 'u1' } : { doc: k => ({ get: async () => { const v = await __get(k); return { exists: !!v, data: () => v, metadata: { fromCache: false } }; }, set: async o => { for (const v of Object.values(o)) if (k.endsWith('/run') && typeof v === 'object') throw new Error('入れ子'); await __set(k, o); } }) }) }; let hid = false; Object.defineProperty(document, 'hidden', { get: () => hid }); window.__hide = v => { hid = v; document.dispatchEvent(new Event('visibilitychange')); }; }); return openGame(x); };
      const phone = await device(), pc = await device(), w = (q, ms = 250) => q.waitForTimeout(ms), quietly = q => q.evaluate(() => { window.update = () => {}; }); await phone.click('#btnStart'); await quietly(phone); const a = await phone.evaluate(() => { run.floor = 6; startFloor('altar'); run.shards = 200; player.hp = 70; openPause(); __hide(true); return sig(); }); await w(phone);
      await pc.reload(); await w(pc, 400); const see = await pc.evaluate(() => [$('btnAgain').offsetParent !== null, $('againText').textContent.includes('地下 6階'), meta.shards]); await pc.click('#btnAgain'); await quietly(pc); const b = await pc.evaluate(() => sig()); await pc.evaluate(() => { resume(); run.shards += 30; player.x = map.stairs.x; player.y = map.stairs.y; onStairs = true; descend('dark'); __hide(true); }); await w(pc);
      const pcAt = await pc.evaluate(() => sig()); await phone.evaluate(() => __hide(false)); await w(phone, 400); const caught = await phone.evaluate(() => [sig(), state, meta.shards]); await phone.evaluate(() => __hide(true)); await w(phone);
      await pc.evaluate(() => __hide(false)); await w(pc, 400); await pc.evaluate(() => { run.shards += 7; endRun('retreat'); $('btnResBack').click(); }); await w(pc); await phone.evaluate(() => __hide(false)); await w(phone, 400); const end = await phone.evaluate(() => [state, $('again').classList.contains('hidden')]); await phone.reload(); await w(phone, 400); const total = await phone.evaluate(() => [meta.shards, meta.runs, $('again').classList.contains('hidden')]), bonus = await pc.evaluate(() => meta.shards);
      check('中断: スマホの続きが、PCの灯台にも出て、同じ所から遊べる', see[0] && see[1] && see[2] === 200 && same(a, b) === 'ok', J([see, same(a, b)]));
      check('中断: スマホに戻ると、PCで進んだ所に追いつく。PCで終えると、スマホの続きも消える', same(pcAt, caught[0]) === 'ok' && caught[1] === 'pause' && J(end) === '["base",true]' && total[2], J([same(pcAt, caught[0]), caught.slice(1), end, total]));
      const steps = 3 * 7; check('中断: 2台で続けても、欠片と挑戦の数は1回ぶん', total[0] === 200 + 30 + steps + 7 && total[1] === 1 && bonus === total[0] && save.shards === total[0] && save.runs === 1, J([total, bonus, save.shards, save.runs]));
      check('中断: アカウントに送る中身は、入れ子のない1つの文書で、100KB以内', big > 3000 && big < 100000, `${(big / 1024).toFixed(0)}KB`); await phone.context().close(); await pc.context().close();
    }
    // 灯台の「続きから」と、一時停止の4つのボタンが、どの画面でも開いてすぐ見える
    const fit27 = []; for (const [width, height] of [[1280, 720], [844, 390], [390, 844], [360, 640]]) { const cb = await browser.newContext({ viewport: { width, height } }), b = await openGame(cb); fit27.push(await b.evaluate(() => { const bad = []; startRun(); input.mode = innerWidth < 900 ? 'touch' : 'mouse'; applyInputMode(); run.floor = 128; player.lv = 128; Object.assign(player.skills, { bolt: 3 }); player.eq.weapon.kind = '大剣'; syncSlots(); run.time = 60 * 128; openPause(); const see = (e, n) => { const a = e.getBoundingClientRect(); if (!a.width || a.top < 0 || a.bottom > innerHeight || a.left < 0 || a.right > innerWidth || e.scrollWidth > e.clientWidth + 1) bad.push(n); }; for (const id of ['btnResume', 'btnLeave', 'btnGiveUp']) see($(id), id); $('btnLeave').click(); see($('btnAgain'), '続きから'); if ($('againText').scrollWidth > $('againText').clientWidth + 1 || document.documentElement.scrollWidth > innerWidth) bad.push('横にはみ出す'); $('btnStart').click(); const s = $('btnStart').getBoundingClientRect(), q = document.querySelector('.purse').getBoundingClientRect(); if (s.left < q.left || s.right > q.right + 1 || document.querySelector('.startrow .snd').getBoundingClientRect().left < q.left) bad.push('2回目の字がはみ出す'); return bad.join() || 'ok'; })); await cb.close(); }
    check('中断: 「続きから」と一時停止のボタンが、PC・スマホ横・スマホ縦のどれでも、開いてすぐ見える', fit27.every(v => v === 'ok'), J(fit27));
  }

  // 28. 効果の絵: 届いた絵の大きさ・技ごとに出る絵・当たる範囲との一致・手に持つ武器・主の登場と最期・階を下りる場面・札・灯台の景色・遊びの結果が変わらないこと
  {
    const c = await browser.newContext({ viewport: { width: 900, height: 700 } }), p = await openGame(c); await p.waitForTimeout(500);
    // 絵の大きさと中身。画面の外で PNG をほどいて、点を直接見る
    const png28 = f => {
      const b = fs.readFileSync(path.join(__dirname, '..', 'art', f)), w = b.readUInt32BE(16), h = b.readUInt32BE(20), type = b[25], dat = []; let pal = null, trns = null;
      for (let i = 8; i < b.length;) { const n = b.readUInt32BE(i), k = b.toString('latin1', i + 4, i + 8), d = b.subarray(i + 8, i + 8 + n); if (k === 'IDAT') dat.push(d); if (k === 'PLTE') pal = d; if (k === 'tRNS') trns = d; i += 12 + n; }
      const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type], raw = require('zlib').inflateSync(Buffer.concat(dat)), st = w * ch, out = Buffer.alloc(st * h); if (b[24] !== 8 || b[28]) throw new Error(f + ' は8ビットの PNG ではない');
      for (let y = 0; y < h; y++) { const t = raw[y * (st + 1)]; for (let x = 0; x < st; x++) { const v = raw[y * (st + 1) + 1 + x], A = x >= ch ? out[y * st + x - ch] : 0, B = y ? out[(y - 1) * st + x] : 0, C = x >= ch && y ? out[(y - 1) * st + x - ch] : 0, q = A + B - C, pa = Math.abs(q - A), pb = Math.abs(q - B), pc = Math.abs(q - C); out[y * st + x] = v + (t === 1 ? A : t === 2 ? B : t === 3 ? (A + B) >> 1 : t === 4 ? (pa <= pb && pa <= pc ? A : pb <= pc ? B : C) : 0); } }
      const at = (x, y) => { const i = (y * w + x) * ch; if (type === 3) { const k = out[i]; return [pal[k * 3], pal[k * 3 + 1], pal[k * 3 + 2], trns && k < trns.length ? trns[k] : 255]; } return ch === 4 ? [...out.subarray(i, i + 4)] : ch === 3 ? [...out.subarray(i, i + 3), 255] : [out[i], out[i], out[i], ch === 2 ? out[i + 1] : 255]; };
      return { w, h, at };
    };
    const SH = await p.evaluate(() => SHEETS), size = [], soft = [], empty = [], bleed = [], grey = [], GREY = ['fx_slash', 'fx_sweep', 'fx_stab', 'fx_ring', 'fx_whirl', 'fx_pull', 'fx_warn', 'fx_warn_line', 'fx_beam', 'fx_mark', 'fx_powder'], far = {};
    const more = { ...Object.fromEntries(['boss1_golem', 'boss2_mother', 'boss3_crab', 'boss4_archbishop', 'boss6_dark'].map(k => [k + '_down', { n: 4, w: 192, h: 192 }])), boss5_fallen_down: { n: 4, w: 128, h: 128 }, player_body: { n: 10, w: 64, h: 64 }, player_front_body: { n: 7, w: 64, h: 64 }, player_back_body: { n: 7, w: 64, h: 64 }, player_walk: { n: 8, w: 64, h: 64 }, player_front_walk: { n: 8, w: 64, h: 64 }, player_back_walk: { n: 8, w: 64, h: 64 }, obj_stairs2: { n: 4, w: 96, h: 96 }, ui_mapmarks: { n: 7, w: 12, h: 12 }, bg_tower: { n: 1, w: 208, h: 176 }, bg_beam: { n: 1, w: 320, h: 80 }, bg_waves: { n: 1, w: 640, h: 160 }, ui_banner: { n: 1, w: 320, h: 128 }, icon_status_paralysis: { n: 1, w: 32, h: 32 }, icon_status_darkness: { n: 1, w: 32, h: 32 } };
    for (const [k, d] of Object.entries({ ...SH, ...more })) {
      const im = png28(k + '.png'), rows = k === 'fx_shots' ? 4 : 1; if (im.w !== d.w * d.n || im.h !== d.h * rows) { size.push(`${k} ${im.w}×${im.h}`); continue; }
      let semi = 0, colored = 0; for (let r = 0; r < rows; r++) for (let n = 0; n < d.n; n++) { let count = 0, R = 0; for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) { const [cr, cg, cb, a] = im.at(n * d.w + x, r * d.h + y); if (a && a < 255) semi++; if (!a) continue; count++; if (Math.max(cr, cg, cb) - Math.min(cr, cg, cb) > 6) colored++; R = Math.max(R, Math.hypot(x + 0.5 - d.w / 2, y + 0.5 - d.h / 2)); } if (!count) empty.push(`${k}の${n + 1}コマ目`); far[k] = Math.max(far[k] || 0, R); }
      if (semi) soft.push(k + ' ' + semi); if (GREY.includes(k) && colored) grey.push(k + ' ' + colored);
    }
    check('効果の絵: 大きさとコマの数が一覧どおりで、空のコマが無い', size.length === 0 && empty.length === 0, [...size, ...empty].join(' / ') || Object.keys({ ...SH, ...more }).length + '枚');
    check('効果の絵: 粒がはっきりしていて（半透明の点が無い）、色をかけて使う絵は白と灰だけ', soft.length === 0 && grey.length === 0, [...soft, ...grey].join(' / '));
    const off = Object.entries({ fx_slash: 70, fx_sweep: 84, fx_slam: 84, fx_blast: 60, fx_ring: 76, fx_whirl: 88, fx_warn: 88, fx_powder: 76, fx_shock: 76 }).filter(([k, r]) => SH[k].r !== r || far[k] < r * 0.85 || far[k] > r * 1.2).map(([k]) => `${k} ${far[k].toFixed(0)}`);
    check('効果の絵: 描いてある広さが、当たる範囲に合わせる基準（r）と合っている', off.length === 0, off.join(' / '));

    // 技ごとに、どの絵が出るか。描いた絵の名前を集める
    await p.evaluate(() => {
      window.__upd = update; window.update = () => {}; input.mode = 'touch';
      window.seen = []; const org = stamp; stamp = (k, n, x, y, o = {}) => { const r = org(k, n, x, y, o); if (r) seen.push({ k, n, x, y, ...o }); return r; };
      window.home = (w = '片手剣', f = 7) => { startWeapon = w; startRun(); endFall(); run.floor = f; startFloor(); run.pendingLv = 0; gainXp = () => {}; const r = map.rooms.slice(1).sort((a, b) => b.w * b.h - a.w * a.h)[0]; player.x = (r.cx + 0.5) * TILE; player.y = (r.cy + 0.5) * TILE; camX = player.x; camY = player.y; enemies = []; player.face = 0; player.iframes = 1e9; computeStats(); input.atk = false; input.vx = input.vy = 0; for (const k in player.cds) player.cds[k] = 0; };
      window.put = (k, dx, dy, o = {}) => { const e = Object.assign(makeEnemy(k, player.x + dx, player.y + dy, run.floor), { aggro: true, cd: 99, ai: 'none', maxHp: 1e6, hp: 1e6 }, o); enemies.push(e); return e; };
      window.step = (n, dt = 1 / 60) => { const s = new Set(); for (let i = 0; i < n; i++) { __upd(dt); seen.length = 0; render(run.time * 1000, dt); for (const v of seen) s.add(v.k); } return s; };
    });
    const show = await p.evaluate(() => {
      const o = {}, has = (name, s, ...want) => { const no = want.filter(k => !s.has(k)); if (no.length) o[name] = no.join(','); };
      for (const [w, k] of [['短剣', 'fx_stab'], ['片手剣', 'fx_slash'], ['大剣', 'fx_sweep']]) { home(w); player.stats.crit = 0; put('ghoul', 44, 0); swing(); const s = step(14); has(w, s, k, 'fx_hit', 'held'); if (!s.has('fx_hit')) o[w + 'の様子'] = [fx.length, 1e6 - enemies[0]?.hp, player.stats.crit, state, [...s].join()].join(' '); if (['fx_stab', 'fx_slash', 'fx_sweep'].some(q => q !== k && s.has(q))) o[w + 'の余分'] = [...s].join(','); }
      home('戦斧'); put('ghoul', 44, 0); input.atk = true; has('戦斧のため', step(30), 'fx_warn'); step(30); input.atk = false; has('戦斧', step(20), 'fx_slam', 'fx_crack');
      home(); player.stats.crit = 1; put('ghoul', 44, 0); swing(); has('会心', step(8), 'fx_crit');
      home(); put('ghoul', 44, 0, { hp: 1 }); swing(); has('撃破', step(20), 'fx_ash');
      for (const [k, ...want] of [['whirl', 'fx_whirl'], ['dash', 'fx_dust'], ['bolt', 'fx_bolt', 'fx_blast'], ['thunder', 'fx_thunder'], ['orbit', 'fx_orb'], ['bind', 'fx_shade', 'fx_pin'], ['shield', 'fx_shield'], ['vow', 'fx_vow']]) { home(); put('ghoul', 70, 0); player.skills[k] = 3; syncSlots(); useSkill(k); has(k, step(60), ...want); }
      home(); player.hp = 10; drops.push({ x: player.x, y: player.y, potion: true, t: 1 }); has('回復薬', step(10), 'fx_heal');
      home(); fx.push({ k: 'lvup', x: player.x, y: player.y, t: 0, max: 0.8 }); has('レベルアップ', step(10), 'fx_levelup');
      home(); player.skills.dash = 1; player.evo.dash = 1; hazards.push({ k: 'trail', x: player.x, y: player.y, r: 24, t: 0, max: 2, mult: 0 }); hazards.push({ k: 'waxPool', x: player.x + 40, y: player.y, r: 46, t: 0, max: 4, next: 9, dmg: 0 }); const q = put('ghoul', 60, 30); q.fire = { t: 3, next: 9, mult: 0 }; has('火', step(4), 'fx_flame_teal', 'fx_wax', 'fx_flame');
      home(); pullEnemies(120); has('引き寄せ', step(6), 'fx_pull'); home(); riposte(0); has('はじき返し', step(6), 'fx_parry', 'fx_sweep');
      home(); drops.push({ x: player.x + 50, y: player.y, item: Object.assign(makeItem(9), { rarity: 'legend' }), t: 1 }); has('珍しい装備', step(3), 'fx_beam');
      home('短剣'); put('sentinel', 60, 0, { ai: 'sentinel', elite: true }); const e = put('ghoul', -60, 0); e.ai = 'windup'; e.state = 'wind'; e.st = 9; seen.length = 0; render(0, 0); const marks = new Set(seen.filter(v => v.k === 'fx_mark').map(v => v.n)); if (marks.size !== 3) o.向きの印 = [...marks].join(); has('精鋭', new Set(seen.map(v => v.k)), 'fx_elite');
      home(); map.stairs = { x: player.x + 60, y: player.y }; const org = ctx.drawImage, used = new Set(); ctx.drawImage = function (im, ...a) { used.add(im); return org.call(this, im, ...a); }; enemyShot(put('caster', 90, 0), Math.PI, 1, 0); eshots.push({ ...eshots[0], chain: enemies[0], x: player.x + 20, lift: 0 }); render(0, 0); delete ctx.drawImage; for (const k of ['obj_stairs2', 'fx_shots', 'fx_chain']) if (!used.has(ART[k])) o[k] = '出ない';
      return o;
    });
    check('効果の絵: 武器・スキル・敵の技・落とし物のどれも、それぞれの絵で描く', Object.keys(show).length === 0, J(show));
    const look = await p.evaluate(() => {
      const o = {}; for (const [k, want, set] of [['beetle', 'fx_blast', e => { e.ai = 'beetle'; }], ['jelly', 'fx_shock', e => { e.ai = 'jelly'; e.cd = 0; }], ['moth', 'fx_powder', e => { e.ai = 'moth'; e.cd = 0; }]]) { home(); const e = put(k, 55, 0); set(e); const s = step(70); if (!s.has('fx_warn') || !s.has(want)) o[k] = [...s].join(); }
      for (const [f, pat, want] of [[5, 'slam', 'fx_slam'], [20, 'waterPillar', 'fx_pillar'], [30, 'shadowArms', 'fx_arm'], [25, 'spin', 'fx_whirl']]) { home('片手剣', f); const b = bossRef; enemies = [b]; player.x = b.x - 150; player.y = b.y + 60; wakeBoss(); const real = bossNextPattern; for (let i = 0; i < 6; i++) { b.state = 'walk'; b.cd = 99; real(b); if (b.pattern === pat) break; hazards = []; } const s = step(100); if (b.pattern !== pat || !s.has('fx_warn') || !s.has(want)) o[pat] = [b.pattern, ...s].join(); }
      // 予告の輪と、決まった時の絵の大きさは、当たる範囲と同じ
      home(); const h = circleHazard(player.x + 90, player.y, 66, 0.2, 0); seen.length = 0; render(0, 0); const ring = seen.find(v => v.k === 'fx_warn'); o.ring = +(ring.s * SHEETS.fx_warn.r).toFixed(1); step(14); const sl = seen.find(v => v.k === 'fx_slam'); o.slam = sl && +(sl.s * SHEETS.fx_slam.r).toFixed(1);
      { home(); explodeAt(player.x, player.y, 60, 0); __upd(0.1); const order = [], org = ctx.drawImage, st = stamp; stamp = (k, ...a) => { order.push(k); return st(k, ...a); }; ctx.drawImage = function (im, ...a) { if (im === ART.player_body) order.push('灯守り'); return org.call(this, im, ...a); }; render(0, 0); delete ctx.drawImage; stamp = st; o.hide = order.indexOf('fx_blast') >= 0 && order.indexOf('fx_blast') < order.indexOf('灯守り'); }
      home('片手剣'); swing(); render(0, 0); const cut = seen.filter(v => v.k === 'fx_slash').pop(); o.cut = cut && +(cut.s * SHEETS.fx_slash.r - STYLES.片手剣.range * player.stats.range).toFixed(1); return o;
    });
    check('効果の絵: 敵と主の技は、予告の輪の後に、技に合った絵が出る', !Object.keys(look).some(k => !['ring', 'slam', 'cut', 'hide'].includes(k)), J(look));
    check('効果の絵: 予告・衝撃・斬撃の大きさは、当たる範囲と同じ', look.ring === 66 && look.slam === 66 && look.cut === 0, J([look.ring, look.slam, look.cut]));

    check('効果の絵: 大きな炎は灯守りより奥に描き、灯守りを隠さない', look.hide === true, J(look.hide));

    // 手に持つ武器
    const arm = await p.evaluate(() => {
      const o = {}, held = () => { seen.length = 0; render(0, 0); return seen.find(v => v.k === 'held'); };
      o.kinds = ['短剣', '片手剣', '戦斧', '大剣'].map(w => { home(w); return held()?.n; }).join('');
      home('大剣'); const deg = v => Math.round((v?.a ?? NaN) * 180 / Math.PI), a0 = deg(held()); swing(); const arc = []; for (let i = 0; i < 16; i++) { __upd(1 / 60); arc.push(deg(held())); } o.rest = a0; o.up = arc[2]; o.top = Math.min(...arc.slice(6, 12)); o.end = arc[14]; // かつぐ → 振りかぶる → 上から下へ
      home('片手剣'); player.face = 0; const r = held(); player.face = Math.PI; const l = held(); o.flip = r.x - player.x + (l.x - player.x) === 0 && r.a === -l.a && !r.fx && l.fx === true;
      home(); player.eq.weapon = null; o.none = held() === undefined;
      home(); player.moving = true; const frames = new Set(); const org = ctx.drawImage; ctx.drawImage = function (im, sx, ...a) { if (im === ART.player_walk) frames.add(sx / 64); return org.call(this, im, sx, ...a); }; for (let i = 0; i < 24; i++) { player.walk = i * 0.25 + 0.01; drawPlayer(0); } delete ctx.drawImage; o.walk = [...frames].join('');
      // 武器を振り始めた時のコマは、どの向きでも、手の位置が枠の中にある
      o.hands = Object.entries(HAND).every(([k, v]) => v.length === ART[k].width / 64 && v.every(([x, y]) => x > 0 && x < 64 && y > 0 && y < 64)) && Object.entries(WALK_HAND).every(([, v]) => v.length === 8);
      return o;
    });
    check('手に持つ武器: 4種とも違う絵を持ち、素手なら何も持たない', arm.kinds === '0123' && arm.none, J([arm.kinds, arm.none]));
    check('手に持つ武器: 大剣は肩にかつぎ、振ると上から下へ回る。左を向けば裏返る', arm.rest === -118 && arm.up === -30 && arm.top < -40 && arm.end > 20 && arm.flip, J(arm));
    check('手に持つ武器: 歩きは8コマで、手の位置がコマの数だけある', arm.walk === '01234567' && arm.hands, J([arm.walk, arm.hands]));

    // 主の登場と最期
    const boss = await p.evaluate(() => {
      const o = {}; home('片手剣', 10); const b = bossRef; enemies = [b]; player.x = b.x; player.y = b.y + 260; camX = player.x; camY = player.y; wakeBoss(); b.ai = 'none'; b.cd = 99; b.spd = 0; o.red = $('banner').classList.contains('boss'); const y0 = camY; for (let i = 0; i < 60; i++) render(i * 16, 1 / 60); o.near = y0 - camY > 60; for (let i = 0; i < 90; i++) render(i * 16, 1 / 60); o.back = Math.abs(camY - player.y) < 3;
      run.pendingLv = 1; b.hp = 1; player.x = b.x; player.y = b.y + b.r + 40; camX = player.x; camY = player.y; player.stats.atk = 100; hitEnemy(b, 1); const at = [], org = ctx.drawImage; let now = 0; ctx.drawImage = function (im, sx, ...a) { if (im === ART.boss2_mother_down) at.push([Math.round(sx / 192), +now.toFixed(2)]); return org.call(this, im, sx, ...a); };
      let opened = null; for (let i = 0; i < 200; i++) { __upd(1 / 60); now += 1 / 60; render(now * 1000, 1 / 60); if (state === 'levelup' && opened === null) { opened = now; break; } } delete ctx.drawImage; o.frames = [...new Set(at.map(v => v[0]))].join(''); o.opened = +opened?.toFixed(1); o.light = seen.length > 0; show('levelup', false); state = 'play'; run.pendingLv = 0;
      home(); run.pendingLv = 1; put('ghoul', 44, 0, { hp: 1 }); player.stats.atk = 100; swing(); __upd(1 / 60); o.soon = state === 'levelup'; show('levelup', false); state = 'play'; run.pendingLv = 0;
      const keep = ART.boss2_mother_down; delete ART.boss2_mother_down; home('片手剣', 10); bossRef.hp = 1; enemies = [bossRef]; wakeBoss(); run.pendingLv = 1; player.stats.atk = 100; hitEnemy(bossRef, 1); for (let i = 0; i < 3; i++) __upd(1 / 60); o.plain = state === 'levelup'; ART.boss2_mother_down = keep; show('levelup', false); state = 'play'; run.pendingLv = 0;
      return o;
    });
    check('主の登場: 画面が主の方へ寄ってから戻り、名前は赤黒い札で出る', boss.red && boss.near && boss.back, J([boss.red, boss.near, boss.back]));
    check('主の最期: 4コマで崩れてから、能力カードを出す（ふつうの敵と、絵が無いときは、すぐに出す）', boss.frames === '0123' && boss.opened > 1.5 && boss.opened < 2.2 && boss.soon && boss.plain, J(boss));

    // 階を下りる場面
    const fall = await p.evaluate(async () => {
      const o = {}, sleep = ms => new Promise(r => setTimeout(r, ms)), pick = () => getComputedStyle($('fall')).getPropertyValue('--m').trim(), shown = () => !$('fall').classList.contains('hidden'); window.update = __upd; home();
      const go = f => { run.floor = f - 1; map.stairs = { x: player.x, y: player.y }; onStairs = true; descend('plain'); }; go(8); o.on = shown() && pick() === '0'; const t0 = run.time, hp = player.hp; await sleep(300); o.stop = run.time === t0; await sleep(1300); o.off = !shown() && run.time > t0;
      go(13); o.two = pick(); endFall(); go(24); o.three = pick(); endFall(); go(15); o.boss = pick(); input.queue.push(0); $('fall').dispatchEvent(new PointerEvent('pointerdown')); o.skip = !shown() && !input.queue.length; const t1 = run.time; await sleep(200); o.run = run.time > t1;
      go(9); window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', repeat: true })); o.hold = shown(); window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' })); o.key = !shown(); window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' })); window.update = () => {}; return o;
    });
    check('階を下りる場面: 区域と主の間で絵が変わり、見せている間は迷宮が止まる', fall.on && fall.stop && fall.off && fall.two === '1' && fall.three === '2' && fall.boss === '3', J(fall));
    check('階を下りる場面: 押せば飛ばせる（押しっぱなしの移動キーでは消えない）', fall.skip && fall.run && fall.hold && fall.key, J(fall));
    { const q = await c.newPage(); await q.emulateMedia({ reducedMotion: 'reduce' }); await q.goto(pathToFileURL(PAGE).href); await q.waitForTimeout(500); const calm = await q.evaluate(() => { startRun(); return $('fall').classList.contains('hidden') && !fallUntil; }); check('階を下りる場面: 動きを減らす設定なら出さない', calm); await q.close(); }

    // 札・ボタン・小地図・灯台
    const hud = await p.evaluate(() => {
      const o = {}; home(); showBanner('地下 7階', ''); const r = $('banner').querySelector('.sign').getBoundingClientRect(); o.plate = r.width >= 320 && r.bottom < innerHeight * 0.45 && getComputedStyle($('banner').querySelector('.sign')).backgroundImage.includes('ui_banner'); $('bossWrap').classList.remove('hidden'); showBanner('主', '主', true); { const a = $('banner').querySelector('.sign').getBoundingClientRect(), b = $('bossWrap').getBoundingClientRect(); o.low = a.top >= b.bottom && a.bottom < innerHeight * 0.42; o.at = [a.top, a.bottom, b.top, b.bottom, innerHeight].map(Math.round).join(); } $('bossWrap').classList.add('hidden');
      map.stairs = { x: player.x, y: player.y }; onStairs = true; updateHud(true); o.free = !$('stairsBox').classList.contains('busy'); put('ghoul', 120, 0); updateHud(true); o.busy = $('stairsBox').classList.contains('busy') && !$('stairsBox').classList.contains('hidden') && !$('stairsBtn').disabled; enemies = []; updateHud(true); o.again = !$('stairsBox').classList.contains('busy');
      const used = [], org = mctx.drawImage; mctx.drawImage = function (im, sx, ...a) { if (im === ART.ui_mapmarks) used.push(sx / 12); return org.call(this, im, sx, ...a); }; map.explored.fill(1); map.spot = { k: 'forge', x: player.x, y: player.y }; map.chests = [{ x: player.x, y: player.y, open: false }]; miniT = 0; drawMini(1); delete mctx.drawImage; o.marks = used.join('');
      return o;
    });
    check('階の札: 上のほうに札の絵で出し、主の名前は、主のHPの棒のすぐ下に出す（どちらも画面の真ん中には重ねない）', hud.plate && hud.low, J(hud));
    check('階段のボタン: 気づいた敵が近い間だけ薄くなり、押せるまま', hud.free && hud.busy && hud.again, J(hud));
    check('小地図: 宝箱・鍛冶台・階段・自分を、印の絵で描く', hud.marks === '2410', hud.marks);
    const sea = await p.evaluate(async () => {
      endRun('retreat'); $('btnResBack').click(); const o = {}, parts = () => { const u = [], org = skx.drawImage; skx.drawImage = function (im, ...a) { u.push(Object.keys(ART).find(k => ART[k] === im)); return org.call(this, im, ...a); }; skyAt = -1e9; drawSky(2600); delete skx.drawImage; return u; }; o.parts = [...new Set(parts())].sort().join(); o.cover = sky.getBoundingClientRect().width >= $('base').clientWidth && Math.abs(sky.getBoundingClientRect().bottom - $('base').querySelector('.desk').getBoundingClientRect().top) < 6;
      const alpha = up => { meta.up = up; let a = 0; const org = skx.drawImage; skx.drawImage = function (im, ...v) { if (im === ART.bg_beam) a = this.globalAlpha; return org.call(this, im, ...v); }; skyAt = -1e9; drawSky(200); delete skx.drawImage; return a; }; o.dim = +alpha({}).toFixed(3); o.bright = +alpha({ hp: 10, atk: 10, light: 10 }).toFixed(3); meta.up = {}; return o;
    });
    check('灯台の景色: 空・波・塔・光を重ねて机の上まで描き、強化が進むと光が明るくなる', sea.parts === 'bg_beam,bg_sky,bg_tower,bg_waves' && sea.cover && sea.bright > sea.dim * 1.3, J(sea));

    // 見た目を変えても、遊びの結果は変わらない（同じ乱数で、絵がある時と無い時をくらべる）
    const same = await p.evaluate(() => {
      const org = Math.random, snd = sfx; sfx = () => {}; /* 音の鳴らし方は、本当の時刻で乱数の使い方が変わる */ const play_ = bare => { Math.random = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(4242); const keep = { ...ART }; if (bare) for (const k in ART) if (k.startsWith('fx_') || /_(body|walk|down)$|^held$/.test(k)) delete ART[k]; home('大剣', 9); const r = map.rooms.slice(1).sort((a, b) => b.w * b.h - a.w * a.h)[0]; for (let i = 0; i < 6; i++) enemies.push(makeEnemy(['ghoul', 'bat', 'beetle', 'caster', 'slime', 'brute'][i], player.x + 90 * Math.cos(i), player.y + 70 * Math.sin(i), 9)); player.iframes = 0; player.mods.atk = 4; computeStats(); player.hp = player.maxHp = 500; Object.assign(player.skills, { whirl: 2, bolt: 2, dash: 1 }); syncSlots(); input.atk = true;
        for (let i = 0; i < 420; i++) { input.vx = Math.cos(i * 0.03); input.vy = Math.sin(i * 0.03); if (i % 90 === 40) input.queue.push(i % 3); __upd(1 / 60); if (state !== 'play') break; } /* 描く時の揺れや稲妻は別の乱数を使うので、ここでは描かない */ input.atk = false; input.vx = input.vy = 0; const sig = JSON.stringify([player.x, player.y, player.hp, run.kills, run.shards, run.time, enemies.map(e => [e.type, e.x, e.y, e.hp]), drops.length]); Object.assign(ART, keep); Math.random = org; return [sig, run.kills]; };
      const a = play_(false), b = play_(true); state = 'play'; sfx = snd; let used = 0; Math.random = () => { used++; return 0.5; }; play('fx_hit', 0, 0); impact('slam', 0, 0, 60); drawSheets(true); drawSheets('mid'); drawSheets(); drawBody(player, playerFrame(player), 0, 0); drawHazards(); Math.random = org;
      return { used, same: a[0] === b[0], kills: a[1], a: a[0].slice(0, 120), b: b[0].slice(0, 120) };
    });
    check('効果の絵: 絵があっても無くても、戦いの結果は同じ', same.same && same.kills > 0 && same.used === 0, J(same));
    await c.close();
  }

  // 29. 重ね技: 2つのスキルを続けて使うと出る（どちらが先でも）・カードで1つだけ覚える・光るボタン・36通りの効き目と見た目
  {
    // 重ね技だけで増えるダメージ（攻撃力の何倍か）。「先のスキル→後のスキル」と、その逆の順。0 は、ダメージでなく回復・守り・待ち時間の技
    const DUO29 = {
      'bolt+lantern': '3.74/0/0 3.4/0/0', 'lantern+orbit': '13.5/15/0 15/15/0', 'lantern+thunder': '11.2/11.2/11.2 11.2/11.2/11.2', 'lantern+whirl': '5.25/5.25/5.25 5.25/5.25/5.25',
      'dash+lantern': '9.36/0/9.36 9.36/0/0', 'bind+lantern': '2.77/0.9/0.9 2.6/0.9/0.9', 'lantern+shield': '0/0/0 0/0/0', 'lantern+vow': '16.923/0/0 18.08/0/0',
      'bolt+orbit': '2.9/2.9/1.45 4.35/2.9/1.45', 'orbit+thunder': '0/5.5/0 0/6/0', 'orbit+whirl': '3.06/8.16/0 4.08/8.16/0', 'dash+orbit': '0/0/4.32 0/1.8/4.32',
      'bind+orbit': '0.7/0/0 0.7/0/0', 'orbit+shield': '8/8/0 8/8/0', 'orbit+vow': '0/0/0 0/0/0', 'bolt+thunder': '3/3/1.5 3/3/1.5',
      'bolt+whirl': '2.3/2.3/0 2.3/2.3/0', 'bolt+dash': '2.16/0/0 2.16/0/0', 'bind+bolt': '3.6/3.6/3.6 3.6/3.6/3.6', 'bolt+shield': '2.6/0/0 2.6/0/0',
      'bolt+vow': '0/0/0 0/0/0', 'thunder+whirl': '1.35/1.35/1.35 1.35/1.35/1.35', 'dash+thunder': '2/1/1 2/1/1', 'bind+thunder': '2.1/2.1/1.05 2.1/2.1/1.05',
      'shield+thunder': '6.8/0/0 7.65/0/0', 'thunder+vow': '1.959/1.959/0.98 1.959/1.959/0.979', 'dash+whirl': '0/0/1 1/0/1', 'bind+whirl': '1.95/1.95/0 1.95/1.95/0',
      'shield+whirl': '3.6/3.6/0 3.6/3.6/0', 'vow+whirl': '2.133/2.133/0 2.133/2.133/0', 'bind+dash': '1.5/1.5/0 0/0/1.5', 'dash+shield': '0/0/1.9 0/0/1.9',
      'dash+vow': '0/0/0.6 0/0/0.6', 'bind+shield': '4.05/4.05/4.05 4.05/4.05/4.05', 'bind+vow': '0/0.664/0.664 0/0.664/0.664', 'shield+vow': '0/0/0 0/0/0',
    };
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, rand = Math.random, U = update, KEYS = Object.keys(DUOS), SK = Object.keys(SKILLS), n3 = v => +v.toFixed(3), aim = aimAngle; window.update = () => {};
      const want = SK.flatMap((a, i) => SK.slice(i + 1).map(b => duoKey(a, b))), other = new Set([...Object.values(COMBOS).flatMap(v => v.names), ...Object.values(EVOLVE).flat().map(v => v.name), ...Object.values(SKILLS).map(v => v.name)]);
      o.names = [want.length, want.every(k => DUOS[k] && DUO_DO[k] && /^#[0-9a-f]{6}$/.test(DUOS[k].color) && DUOS[k].text), KEYS.length, new Set(KEYS.map(k => DUOS[k].name)).size, KEYS.every(k => DUOS[k].name.length <= 5 && !other.has(DUOS[k].name))].join();
      // 何も無い広い部屋の真ん中で、右を向く。敵は [距離, 角度]。会心なし・ぶれなし・動かない
      const scene = (key, foes = [], lv = 2, learned = true) => {
        Math.random = rand; startWeapon = '片手剣'; startRun(); endFall(); __blank(map); carve(map, 10, 10, 40, 40); map.rooms = []; map.chests = []; map.stairs = null; map.spot = null; delete map.open; delete map.chunks; delete map.dress; delete map.face; flowFrom = -1; hazards = []; pshots = []; eshots = []; fx = []; texts = []; drops = [];
        player.x = player.y = 30 * TILE; input.mode = 'touch'; input.atk = input.atkMouse = input.atkTouch = input.atkKey = false; input.vx = input.vy = 0; input.queue.length = 0; gainXp = () => {}; combo = () => {}; Object.assign(player, { hp: 500, maxHp: 1000, iframes: 0, face: 0, dashFrom: { x: player.x, y: player.y }, dashTo: { x: player.x, y: player.y } });
        for (const k of key.split('+')) player.skills[k] = lv; syncSlots(); if (learned) player.duo = key; Math.random = () => 0.5; window.aimAngle = () => 0;
        enemies = foes.map(([d, a]) => { const e = Object.assign(makeEnemy('slime', player.x + Math.cos(a) * d, player.y + Math.sin(a) * d, 1), { ang: Math.PI, aggro: true, wick: 1, spd: 0, dmg: 0, hp: 1e6, maxHp: 1e6, touchCd: 1e9, cd: 1e9 }); e.at = [e.x, e.y]; return e; }); return enemies;
      };
      const hold = () => { for (const e of enemies) { e.kx = e.ky = 0; if (e.at) [e.x, e.y] = e.at; } }, wait = s => { for (let i = 0; i < Math.round(s * 60); i++) { hold(); U(1 / 60); } hold(); }, lost = e => n3((1e6 - e.hp) / player.stats.atk), ready = () => { for (const k in player.cds) player.cds[k] = 0; };
      const use = k => { player.cds[k] = 0; useSkill(k); };
      // 出る決まり: どちらが先でも、相方のボタンが光り、光っている間に使うと1回だけ出る
      const org = { ...DUO_DO }; let got = []; for (const k of KEYS) DUO_DO[k] = (up, first) => got.push(`${k}/${n3(up)}/${first}`); const bad = [];
      for (const key of KEYS) for (const [a, b] of [key.split('+'), key.split('+').reverse()]) {
        got = []; scene(key, [[70, 0]]); use(a); if (duoLit() !== b) bad.push(`${a}の後に${b}が光らない`); wait(0.5); use(b); if (got.join() !== `${key}/1/${a}`) bad.push(`${a}→${b} ${got}`); if (duoLit() !== null) bad.push(`${a}→${b}の後も光る`);
        got = []; scene(key, [[70, 0]], 2, false); use(a); if (duoLit() !== null) bad.push('覚えていないのに光る'); use(b); if (got.length) bad.push('覚えていないのに出る');
      }
      o.rule = bad.join(' ');
      const seq = (key, L, foes = [[70, 0]], lv = 2) => { scene(key, foes, lv); got = []; for (const v of L) typeof v === 'number' ? wait(v) : use(v); return got.length; };
      o.once = [seq('bolt+whirl', ['bolt', 'bolt', 'whirl']), seq('bolt+whirl', ['bolt', 'whirl', 'whirl']), seq('bolt+whirl', ['bolt', 'whirl', 'whirl', 'bolt']), seq('bolt+whirl', ['bolt', 3.9, 'whirl']), seq('bolt+whirl', ['bolt', 4.1, 'whirl']), seq('bolt+vow', ['vow', 5.9, 'bolt']), seq('bolt+vow', ['vow', 6.1, 'bolt']), seq('bolt+lantern', ['lantern', 7.9, 'bolt']), seq('bolt+lantern', ['lantern', 8.1, 'bolt']), seq('bolt+orbit', ['orbit', 6.1, 'bolt']), seq('bolt+shield', ['shield', 4.9, 'bolt']), seq('bolt+shield', ['shield', 5.1, 'bolt'])].join('');
      { scene('bolt+whirl', [[70, 0]]); Object.assign(player.skills, { whirl: 5, bolt: 4 }); got = []; use('bolt'); use('whirl'); o.once += ' ' + got[0]; scene('bolt+whirl', [[70, 0]]); got = []; use('bolt'); player.skills.vow = 2; syncSlots(); use('vow'); o.once += ' ' + got.length + duoLit(); scene('thunder+whirl', []); got = []; use('whirl'); use('thunder'); o.once += ' ' + got.length + duoLit(); } // 相手がいなくて使えなかった落雷では、出ない
      Object.assign(DUO_DO, org);
      // 効き目: 36通りを使って、重ね技の分だけ増えたダメージ（攻撃力の何倍か）。敵は3体（疾風の組は、駆けた先にも1体）
      const extra = (key, flip, sec = 9, lv = 2, foes = [[70, 0], [90, 0.9], /dash/.test(key) ? [SKILLS.dash.dist(lv) + 50, 0] : [150, -0.5]]) => { const q = flip ? key.split('+').reverse() : key.split('+'), run1 = on => { const es = scene(key, foes, lv, on); if (/lantern/.test(key)) player.face = 0; use(q[0]); wait(0.35); use(q[1]); for (let i = 0; i < sec * 2; i++) { wait(0.5); if (player.shieldT > 0 && i < 8) { player.iframes = 0; damagePlayer(5, player.x + 40, player.y, 0); } if (i === 1 && /vow/.test(key) && /bind|dash/.test(key)) { player.atkCd = 0; swing(); } } return es.map(lost); }, A = run1(true), B = run1(false); return A.map((v, i) => n3(v - B[i])); };
      o.table = Object.fromEntries(KEYS.map(k => [k, extra(k, false).join('/') + ' ' + extra(k, true).join('/')]));
      o.grow = KEYS.filter(k => !/^(lantern\+shield|orbit\+vow|bolt\+vow|shield\+vow)$/.test(k)).filter(k => { const a = extra(k, false, 9, 2).reduce((x, y) => x + y, 0), b = extra(k, false, 9, 5).reduce((x, y) => x + y, 0); return !(a > 0 && b > a * 1.1); }).join(); // 両方の段が上がると強くなる
      // 灯籠
      const lamp = () => lampOf(), lampScene = (k, foes, age = 0) => { const key = duoKey('lantern', k), es = scene(key, foes); use('lantern'); if (age) { const keep = duoLit; lamp().t = age; lamp().next = age + 0.1; } use(k); return es; };
      { lampScene('bolt', [[120, 0]], 7); const h = lamp(); o.lamp = [n3(h.max - h.t)]; pshots = []; wait(0.9); o.lamp.push(pshots.concat(fx.filter(f => f.art === 'fx_blast')).length > 0, h.shot.soft, h.shot.boom);
        const es = lampScene('orbit', [[90, 0], [64 + 26, Math.PI]]); es[0].at = [lamp().x + 64, lamp().y]; es[1].at = [player.x - 200, player.y]; hold(); wait(3); o.lamp.push(lost(es[0]) > 0, h.ring === undefined);
        const z = lampScene('thunder', [[126, 0], [300, 0]]); const z0 = []; let last = lost(z[0]), n = 0; lamp().next = 1e9; player.strikes = []; for (let i = 0; i < 240; i++) { wait(1 / 60); const v = lost(z[0]); if (v > last + 1e-6) { n++; last = v; } } o.lamp.push(n, lost(z[1]));
        const g = lampScene('bind', [[80, 0], [150, 0.2]]); g[1].stunT = 0; g[1].boss = false; lamp().next = 0; wait(0.6); o.lamp.push(g[0].stunT > 0.7); g[0].stunT = g[1].stunT = 0; player.cds.bind = 9; let held = 0; for (let i = 0; i < 60; i++) { wait(1 / 60); held = Math.max(held, g[0].stunT); } o.lamp.push(held > 0.3 && held <= 0.5);
        lampScene('vow', [[120, 0]]); player.hp = 100; const before = player.hp; let shots = 0; const push = pshots.length; const N = lamp(); wait(2.1); shots = Math.round((N.next - 0.35) / N.every); o.lamp.push(n3(N.every), player.hp > before, shots); N.max = 1e9; player.hp = 100; wait(20); o.lamp.push(n3((player.hp - 100) / player.maxHp) <= 0.08, N.shot.bank.left); o.lamp = o.lamp.join(); }
      { lampScene('shield'); player.shieldT = player.shieldHp = 0; const h = lamp(), shot = (dx, v = 0) => ({ x: h.x + dx, y: h.y, vx: v, vy: 0, r: 8, dmg: 5, life: 9, color: '#c58bff', lift: 0 }); eshots = [shot(100), shot(-100), shot(130)]; wait(0.05); o.ward = [eshots.length]; const hurt = () => { player.iframes = 0; player.hp = 900; damagePlayer(100, undefined, undefined, 0); return n3(900 - player.hp); }; const a = hurt(); player.x += 200; const b = hurt(); player.x -= 200; o.ward.push(n3(a / b)); wait(5.1); const d = hurt(); o.ward.push(n3(d / b)); o.ward = o.ward.join(); }
      { const es = scene('dash+lantern', [[120, 0], [120, 1.5]]); use('lantern'); use('dash'); for (let i = 0; i < 40; i++) { hold(); U(1 / 60); } const T = hazards.filter(h => h.k === 'trail'); o.path = [T.length > 4, T.every(h => Math.abs(h.y - player.y) < 2), lost(es[0]) > 0, lost(es[1])]; scene('dash+lantern', []); use('dash'); wait(0.4); const x1 = player.x; use('lantern'); wait(0.05); const Q = hazards.filter(h => h.k === 'trail'); o.path.push(Q.length > 4, Math.min(...Q.map(h => h.x)) < x1 - 100); const hp = player.hp; player.iframes = 0; wait(1); o.path.push(player.hp === hp); o.path = o.path.join(); }
      // 火の輪
      const ring = (k, foes) => { const es = scene(duoKey('orbit', k), foes); use('orbit'); use(k); return es; };
      { const es = ring('thunder', [[56, 0], [120, 0], [290, 0]]); player.strikes = []; for (const e of es) e.hp = 1e6; wait(3); o.ring = [lost(es[0]) > 0, lost(es[1]) > 0, lost(es[2])]; const far = ring('thunder', [[56, 0], [290, 0]]); player.strikes = []; far[1].hp = 1e6; wait(3); o.ring.push(lost(far[1])); ring('whirl', []); wait(1); o.ring.push(n3(player.orb.grow)); wait(2.6); o.ring.push(Math.round(player.orb.grow * 10) / 10);
        const f = ring('dash', [[56, 0]]); wait(0.6); f[0].at = [player.x + 56, player.y]; hold(); input.vx = 0; wait(1); o.ring.push(!!f[0].fire); player.dashT = 0; const go = on => { player.fastT = on ? 1 : 0; const x = player.x; input.vx = 1; hold(); U(1 / 60); input.vx = 0; return player.x - x; }; o.ring.push(n3(go(true) / go(false)));
        const q = ring('bind', [[56, 0]]); q[0].stunT = 0; player.orb.a = 0; wait(0.05); const s1 = q[0].stunT; q[0].stunT = 0; wait(3); o.ring.push(s1 > 1, q[0].stunT); const v = ring('vow', [[56, 0], [56, 1], [56, 2], [56, 3], [56, 4], [56, 5]]); player.hp = 100; player.orb.max = 60; wait(30); o.ring.push(n3((player.hp - 100) / player.maxHp)); o.ring = o.ring.join(); }
      // 盾が攻撃を受けるたびに出る物と、盾のあいだ続く物。盾が消えると終わる
      const hitMe = () => { player.iframes = 0; damagePlayer(3, player.x + 30, player.y, 0); wait(0.02); }, guard = (k, foes) => { const es = scene(duoKey('shield', k), foes); use(k); use('shield'); wait(0.1); player.orb = null; player.strikes = []; for (const e of es) { e.hp = 1e6; e.stunT = 0; } return es; };
      { const a = guard('orbit', [[90, 0], [180, 0]]); o.guard = [lost(a[0])]; hitMe(); const d1 = lost(a[0]); hitMe(); o.guard.push(d1, lost(a[0]) === d1, lost(a[1])); wait(0.5); hitMe(); o.guard.push(n3(lost(a[0]) / d1)); player.shieldT = 0.01; wait(0.05); hitMe(); wait(0.6); hitMe(); o.guard.push(n3(lost(a[0]) / d1));
        const b = guard('bind', [[140, 0], [200, 0]]); hitMe(); o.guard.push(b[0].stunT > 1, b[1].stunT, lost(b[0])); const d = guard('whirl', [[80, 0]]); wait(2); const w1 = lost(d[0]); wait(4); const w2 = lost(d[0]); wait(2); o.guard.push(w1 > 0, lost(d[0]) === w2, player.shieldDuo === null); const t = guard('thunder', [[120, 0], [250, 0]]); wait(2); o.guard.push(lost(t[0]) > 0, lost(t[1])); player.cds.shield = 0; use('shield'); o.guard.push(player.shieldDuo); o.guard = o.guard.join(); }
      // 血の誓いのあいだ続く物
      { const e = scene('dash+vow', [[50, 0]]); use('vow'); use('dash'); player.dashT = 0; player.vowPower = 0; wait(0.1); player.x = player.y = 30 * TILE; e[0].hp = 1e6; player.atkCd = 0; const f = player.restT; swing(); const one = lost(e[0]); wait(0.3); o.vow = [one, n3(lost(e[0]) / one)]; e[0].hp = 1e6; player.cds.whirl = 0; hitEnemy(e[0], 1); wait(0.3); o.vow.push(lost(e[0])); player.vowT = 0.01; wait(0.1); e[0].hp = 1e6; player.atkCd = 0; swing(); wait(0.3); o.vow.push(lost(e[0]) === one);
        scene('bolt+vow', [[200, 0]]); use('vow'); use('bolt'); o.vow.push(n3(player.cds.bolt)); player.cds.bolt = 0; useSkill('bolt'); o.vow.push(n3(player.cds.bolt / SKILLS.bolt.cd(2))); player.vowT = 0.01; wait(0.05); player.cds.bolt = 0; useSkill('bolt'); o.vow.push(n3(player.cds.bolt / SKILLS.bolt.cd(2)));
        scene('shield+vow'); player.hp = 500; use('shield'); use('vow'); o.vow.push(n3(player.hp), n3(player.shieldHp / player.maxHp)); scene('shield+vow'); use('vow'); player.hp = 990; use('shield'); o.vow.push(player.hp); o.vow = o.vow.join(); }
      // 影縫い: つないだ敵へ伝わる（往復しない）・燃えて倒れると爆発・分身
      { const e = scene('bind+vow', [[70, 0], [90, 0.3], [90, 2.5]]); use('bind'); use('vow'); wait(0.05); player.vowPower = 0; for (const v of e) v.hp = 1e6; hitEnemy(e[0], 1); o.bind = [e.map(lost).join('/')]; wait(5.1); for (const v of e) v.hp = 1e6; hitEnemy(e[0], 1); o.bind.push(e.map(lost).join('/')); e[1].hp = 0; e[1].linkT = 0; for (const v of e.slice(0, 1)) { v.hp = 1e6; v.linkT = run.time + 5; } hitEnemy(e[0], 1); o.bind.push(lost(e[0]));
        const b = scene('bind+bolt', [[70, 0], [100, 0.3], [70, 3]]); use('bind'); use('bolt'); pshots = []; o.bind.push(b.map(v => +!!v.fire).join('')); b[0].hp = 1; b[1].hp = 1e6; b[1].fire = null; hitEnemy(b[0], 1); wait(0.15); o.bind.push(lost(b[1]) > 0.5); o.bind = o.bind.join(); }
      // 動く物: 竜巻は敵を運び、壁で消える。雷走りは駆けた道だけ。大砲は貫く
      { const e = scene('dash+whirl', [[90, 0]]); delete e[0].at; use('whirl'); use('dash'); player.dashT = 0; e[0].x = player.x + 90; const x0 = e[0].x; for (let i = 0; i < 60; i++) U(1 / 60); o.move = [e[0].x > x0 + 60]; const g = scene('dash+whirl', []); use('whirl'); use('dash'); player.dashT = 0; const h = hazards.find(v => v.k === 'gale'); h.x = 49.5 * TILE; h.y = player.y; wait(0.3); o.move.push(hazards.includes(h));
        const t = scene('dash+thunder', [[100, 0], [100, 1.6]]); use('thunder'); player.strikes = []; for (const v of t) v.hp = 1e6; use('dash'); player.skills.dash = 2; wait(0.25); for (const v of t) v.hp = 1e6; wait(0.6); o.move.push(lost(t[0]) > 0, lost(t[1])); const k = scene('bolt+shield', [[100, 0], [220, 0], [340, 0]]); use('bolt'); pshots = []; use('shield'); const big = pshots.filter(s => s.big).length; wait(1.2); o.move.push(big, k.every(v => lost(v) > 2)); o.move = o.move.join(); }
      // 階が変わると、待っていた分は消える。駆けた直後に階が変わって灯籠を置いても止まらない
      { scene('dash+lantern'); use('dash'); later(0.3, () => { o.leak = true; }); Math.random = rand; startFloor(); enemies = []; o.floor = [player.acts.length]; use('lantern'); wait(0.5); o.floor.push(hazards.some(h => h.k === 'trail'), !!o.leak); o.floor = o.floor.join(); }
      // カード: 両方 Lv2 で出る。覚えるまで出て、覚えたら出ない。変化と重なると1枚
      const cards = (skills, duo = null, evo = {}) => { startRun(); enemies = []; player.skills = { ...perSkill(), ...skills }; Object.assign(player.evo, evo); player.duo = duo; player.slots = [null, null, null]; syncSlots(); run.pendingLv = 1; const seen = new Set(), n = []; for (let i = 0; i < 40; i++) { openLevelUp(); const d = cardOpts.filter(v => v.type === 'duo'); d.forEach(v => seen.add(v.k)); n.push(d.length); } return [Math.min(...n), Math.max(...n), [...seen].sort().join('&')].join(':'); };
      Math.random = rand; window.aimAngle = aim; const M = { bolt: 2, vow: 2, whirl: 2 }, E = { bolt: 1, vow: 1, whirl: 1 };
      o.card = [cards({ bolt: 2, vow: 1 }), cards({ bolt: 2, vow: 2 }), cards(M), cards(M, 'bolt+vow'), cards({ ...M, bolt: 3 }), cards({ bolt: 4, vow: 3, whirl: 5 }, null, E)].join(' ');
      cards({ lantern: 2, orbit: 2 }); let i = cardOpts.findIndex(v => v.type === 'duo'); const el = document.querySelectorAll('#cards .card')[i]; o.pick = [[...el.querySelectorAll('.k,.n,.d,.cm')].map(v => v.textContent).join('｜'), el.classList.contains('evo')]; $('toasts').textContent = ''; cardsAt = -1e9; chooseCard(i); o.pick.push(player.duo, state, $('toasts').textContent, run.pendingLv); startRun(); o.pick.push(player.duo);
      const hint = (skills, k) => { startRun(); player.skills = { ...perSkill(), ...skills }; syncSlots(); const b = []; for (let j = 0; j < 200; j++) { run.pendingLv = 1; openLevelUp(); const n = cardOpts.findIndex(v => v.type === 'skill' && v.k === k); if (n >= 0) return [...document.querySelectorAll('#cards .card')[n].querySelectorAll('.cm')].map(v => v.textContent).filter(v => v.startsWith('重ね技')).join('｜'); } return '札なし'; };
      o.hint = [hint({ bolt: 1, orbit: 1 }, 'lantern'), hint({ bolt: 1, orbit: 2 }, 'bolt'), hint({ bolt: 1, orbit: 1 }, 'bolt'), hint({ bolt: 2, orbit: 2 }, 'bolt')].join(' ');
      show('levelup', false); state = 'play'; run.pendingLv = 0;
      // 光るボタン: 覚えた技の相方だけ。待ち時間の間は光らない
      const glow = () => { updateHud(true); const g = s => [...document.querySelectorAll(s)].map(v => v.classList.contains('glow') ? v.dataset.sk : '').join(''); return g('#skillbar .sk') + '/' + g('#tbtns .tb'); };
      { scene('bolt+whirl', [[70, 0]]); player.skills.vow = 2; syncSlots(); o.glow = [glow()]; use('bolt'); o.glow.push(glow()); player.cds.whirl = 1; o.glow.push(glow()); player.cds.whirl = 0; o.glow.push(glow()); use('whirl'); o.glow.push(glow()); use('vow'); o.glow.push(glow()); o.glow = o.glow.join(' '); Math.random = rand; window.aimAngle = aim; }
      // バッグ
      const bag = (skills, duo = null) => { startRun(); player.skills = { ...perSkill(), ...skills }; player.slots = [null, null, null]; syncSlots(); player.duo = duo; openBag(); const t = $('duoHead').textContent + '｜' + [...$('duos').children].map(v => v.textContent).join('｜'); closeBag(); return t; };
      o.bag = [bag({ bolt: 2 }), bag({ bolt: 2, vow: 1 }), bag({ bolt: 2, vow: 2 }), bag({ bolt: 2, vow: 2, whirl: 1 }, 'bolt+vow')]; o.bag3 = (bag({ bolt: 2, vow: 2, whirl: 1 }).match(/｜/g) || []).length;
      // 中断: 覚えた技とカードが残る。前の版の保存や、今は無い技でも続けられる
      { const back = f => { const s = clone(packRun()); f(s); unpackRun(s); state = 'play'; return player.duo; }; startRun(); Object.assign(player.skills, { bolt: 2, vow: 2 }); syncSlots(); player.duo = 'bolt+vow'; o.save = [back(() => {}), back(s => { s.player.duo = 'bolt+none'; }), back(s => { delete s.player.duo; }), back(s => { s.player.duo = 'constructor'; })]; run.pendingLv = 1; openLevelUp(); const K = cardOpts.map(v => v.type + v.k + (v.c ? v.c.key : '')).join(); const s = clone(packRun()); unpackRun(s); openLevelUp(); o.save.push(K.includes('duobolt+vow'), cardOpts.map(v => v.type + v.k + (v.c ? v.c.key : '')).join() === K); const t = clone(packRun()); t.cards.find(v => v.type === 'duo').k = 'bolt+none'; unpackRun(t); openLevelUp(); o.save.push(cardOpts.length); show('levelup', false); state = 'play'; run.pendingLv = 0; o.save = o.save.join(); }
      // 36通りとも、どちらの順でも、出してから描き続けて止まらない
      o.draw = []; for (const key of KEYS) for (const q of [key.split('+'), key.split('+').reverse()]) { scene(key, [[60, 0], [80, 0.8], [140, -0.5]], 3); Math.random = rand; enemies[2].hp = 5; enemies.push(Object.assign(makeEnemy('caster', player.x + 200, player.y, 7), { aggro: true })); eshots.push({ x: player.x + 60, y: player.y, vx: -50, vy: 0, r: 8, dmg: 5, life: 3, color: '#c58bff', lift: 0 }); try { use(q[0]); for (let i = 0; i < 30; i++) U(1 / 60); use(q[1]); for (let i = 0; i < 150; i++) { if (i === 30) swing(); U(1 / 60); state = 'play'; if (i % 5 === 0) { render(i * 16, 1 / 60); updateHud(); } } } catch (e) { o.draw.push(key + e); } } o.draw = o.draw.join();
      // 絵: それぞれの技の絵で描く。アイコンも36枚そろっている
      o.icons = KEYS.filter(k => !ART[duoArt(k)] || ART[duoArt(k)].naturalWidth !== 32 || ART[duoArt(k)].naturalHeight !== 32).join(); const seen = new Set(), st = stamp, dr = ctx.drawImage; stamp = (k, ...a) => { seen.add(k); return st(k, ...a); }; ctx.drawImage = function (im, ...a) { for (const k of ['fx_link', 'fx_arc']) if (im === ART[k]) seen.add(k); return dr.call(this, im, ...a); };
      const look = (key, art, t = 0.3) => { scene(key, [[56, 0], [80, 0.8]], 2); const [a, b] = key.split('+'); use(a); use(b); seen.clear(); for (let i = 0; i < t * 60; i++) { hold(); U(1 / 60); render(i * 16, 1 / 60); } return art.split(',').every(k => seen.has(k)) ? '' : `${key}に${art}が無い`; };
      o.look = [look('bolt+whirl', 'fx_duo'), look('bolt+lantern', 'fx_flame'), look('lantern+orbit', 'fx_orb'), look('lantern+shield', 'fx_ward'), look('dash+whirl', 'fx_gale'), look('bolt+shield', 'fx_bigfire'), look('bind+vow', 'fx_link'), look('orbit+thunder', 'fx_arc', 1), look('lantern+thunder', 'fx_shock', 0.5)].join(''); stamp = st; ctx.drawImage = dr;
      Math.random = rand; window.aimAngle = aim; window.update = U; return o;
    });
    check('重ね技: スキル9種の組み合わせ36通りが全部あり、名前がほかの技とも重ならない', r.names === '36,true,36,36,true', r.names);
    check('重ね技: 36通りとも、どちらを先に使っても相方が光り、続けて使うと1回出る。覚えていなければ出ない', r.rule === '', r.rule);
    check('重ね技: 光っている間（4秒か、効き目の続く間）だけ出て、1回使った分は1回だけ。両方の段で強くなる', r.once === '112101010010 bolt+whirl/1.5/bolt 0whirl 0thunder', r.once);
    check('重ね技: 36通りの強さは、自動プレイでそろえた値のまま（変えるときは測り直す）', J(r.table) === J(DUO29), J(Object.entries(r.table).filter(([k, v]) => v !== DUO29[k])));
    check('重ね技: スキルの段が上がると、どれも強くなる', r.grow === '', r.grow);
    check('重ね技: 灯籠の技は、燃える・回る・放電・縫い止め・吸うのそれぞれが効き、消える間際でも少し続く', r.lamp === '5,true,false,62,true,true,4,0,true,true,0.35,true,5,true,0', r.lamp);
    check('重ね技: 灯の結界は、中の弾だけを消し、中にいるとダメージが半分になり、5秒で終わる', r.ward === '1,0.5,1', r.ward);
    check('重ね技: 灯の道は、灯籠と自分のあいだだけに火が残り、自分は焼けない', r.path === 'true,true,true,0,true,true,true', r.path);
    check('重ね技: 火の輪の技は、稲妻が走る・広がって戻る・燃やして速くなる・1体に1回だけ縫う・HPは上限まで', r.ring === 'true,true,0,0,1.55,1,true,1.25,true,0,0.16', r.ring);
    check('重ね技: 盾の技は、受けるたび（間を空けて）か、張っている間だけ出て、盾が消えると終わる', r.guard === '0,2,true,0,2,2,true,0,1.35,true,true,true,true,0,', r.guard);
    check('重ね技: 誓いの技は、分身が通常攻撃だけをくり返し、灯火弾の待ち時間が半分になり、誓いと一緒に終わる', r.vow === '1,1.38,1,true,0.35,0.5,1,530,0.38,1000', r.vow);
    check('重ね技: 影つなぎは行ったり来たりせずに伝わり、影焼きは縫った敵だけを燃やして、倒れると爆発する', r.bind === '1/0.42/0,1/0/0,1.63,110,true', r.bind);
    check('重ね技: 竜巻は敵を運んで壁で消え、雷走りは駆けた道だけに落ち、大砲は貫く', r.move === 'true,false,true,0,1,true', r.move);
    check('重ね技: 階が変わると待っていた分は消え、駆けた直後に階を下りて灯籠を置いても止まらない', r.floor === '0,true,false', r.floor);
    check('重ね技: カードは両方Lv2から、覚えるまで2枚まで（変化と重なると1枚）出て、覚えたら出ない', r.card === '0:0: 1:1:bolt+vow 2:2:bolt+vow&bolt+whirl&vow+whirl 0:0: 1:1:bolt+vow&bolt+whirl&vow+whirl 2:2:bolt+vow&bolt+whirl&vow+whirl', r.card);
    check('重ね技: カードを選ぶと覚えて使い方を知らせ、次の挑戦では忘れる', J(r.pick) === J(['重ね技　置き灯籠 ＋ 火の輪｜灯の砦｜2つを続けて使うと、灯籠のまわりにも火の玉が3つ回り、近づく敵を焼く｜覚えられるのは、1回の挑戦で1つだけ', true, 'lantern+orbit', 'play', '重ね技「灯の砦」　置き灯籠と火の輪を続けて使う。光ったボタンが合図', 0, null]), J(r.pick));
    check('重ね技: 新しいスキルの札に、持っているスキルとの技が出る。育てて届く時だけ、強化の札にも出る', r.hint === '重ね技「燃え灯籠」「灯の砦」灯火弾・火の輪と、両方Lv2で選べる 重ね技「飛び火」が選べるようになる  ', J(r.hint));
    check('重ね技: 相方のボタンだけが光り、待ち時間の間と、出した後は光らない（PC・スマホとも）', r.glow === '/ whirl/whirl / whirl/whirl / /', r.glow);
    check('重ね技: バッグに、覚えた技か、覚えられる技とあと何が要るかが出る', J(r.bag) === J(['重ね技　1回の挑戦で1つだけ｜スキルを2つ、Lv2まで育てると覚えられる', '重ね技　1回の挑戦で1つだけ｜血の火灯火弾＋血の誓い誓いのあいだ、灯火弾の待ち時間が半分になる（血の誓いをLv2にすると選べる）', '重ね技　1回の挑戦で1つだけ｜血の火灯火弾＋血の誓い誓いのあいだ、灯火弾の待ち時間が半分になる（次のレベルアップで選べる）', '重ね技　灯火弾と血の誓いを続けて使うと出る｜血の火誓いのあいだ、灯火弾の待ち時間が半分になる']) && r.bag3 === 3, J([r.bag, r.bag3]));
    check('重ね技: 中断しても、覚えた技と出ていたカードが残る。前の版の保存や、今は無い技でも続けられる', r.save === 'bolt+vow,,,,true,true,3', r.save);
    check('重ね技: 36通りとも、どちらの順でも、出して描いても止まらない', r.draw === '', r.draw);
    check('重ね技: アイコン36枚と、竜巻・結界・大きな火の玉・影の糸・稲妻の絵で描く', r.icons === '' && r.look === '', J([r.icons, r.look]));
    await c.close();
    // カードとバッグと光るボタンが、どの画面の大きさでも収まる
    const fit29 = [];
    for (const [width, height] of [[1280, 720], [844, 390], [390, 844], [360, 640]]) {
      const cb = await browser.newContext({ viewport: { width, height } }), b = await openGame(cb);
      fit29.push(await b.evaluate(() => { const bad = new Set(), box = e => e.getBoundingClientRect(), KEYS = Object.keys(DUOS); startRun(); enemies = []; window.update = () => {}; input.mode = innerWidth < 900 ? 'touch' : 'mouse'; applyInputMode();
        const test = why => { for (const v of document.querySelectorAll('#cards .card')) { const f = box(v); if (v.scrollHeight > v.clientHeight + 1 || v.scrollWidth > v.clientWidth + 1) bad.add(why + ' 札からはみ出す'); for (const e of v.querySelectorAll('.k,.n,.d,.cm,.hot')) { const a = box(e); if (a.left < f.left + 8 || a.right > f.right - 8 || a.bottom > f.bottom - 8) bad.add(why + ' 縁に当たる ' + e.className); } } if ($('levelup').scrollWidth > innerWidth) bad.add(why + ' 横にはみ出す'); if (innerWidth > 1000 && box($('cardKeys')).bottom > innerHeight) bad.add(why + ' PCで1画面に入らない'); };
        for (let i = 0; i < 36; i += 3) { run.pendingLv = 1; run.hold = KEYS.slice(i, i + 3).map(k => ({ type: 'duo', k })); openLevelUp(); if (document.querySelectorAll('#cards .evo').length !== 3) bad.add('3枚出ない'); test('重ね技'); }
        for (const pair of KEYS) { player.skills = perSkill(); for (const k of pair.split('+')) player.skills[k] = 1; player.slots = [null, null, null]; syncSlots(); const left = Object.keys(SKILLS).filter(k => !player.skills[k]); for (let i = 0; i < left.length; i += 3) { run.hold = left.slice(i, i + 3).map(k => ({ type: 'skill', k })); while (run.hold.length < 3) run.hold.push({ type: 'skill', k: left[0] }); buildCards(); test('習得'); } }
        show('levelup', false); state = 'play'; run.pendingLv = 0; const ks = Object.keys(SKILLS); for (let i = 0; i < 9; i += 3) { player.skills = perSkill(); for (const k of ks.slice(i, i + 3)) player.skills[k] = 1; player.slots = [null, null, null]; syncSlots(); openBag(); for (const v of document.querySelectorAll('#duos .pair')) if (v.scrollWidth > v.clientWidth + 1 || v.scrollHeight > v.clientHeight + 1 || box(v).right > innerWidth) bad.add('一覧からはみ出す'); if (document.querySelectorAll('#duos .pair').length !== 3) bad.add('一覧に3つ出ない'); closeBag(); }
        player.duo = null; player.skills = perSkill(); player.skills.bolt = player.skills.whirl = 2; player.slots = [null, null, null]; syncSlots(); player.duo = 'bolt+whirl'; useSkill('bolt'); updateHud(true); const g = [...document.querySelectorAll('.glow')].filter(v => v.offsetParent), q = g[0] && getComputedStyle(g[0], '::before'); if (g.length !== 1 || !/ui_duo_(ring|frame)\.png/.test(q.backgroundImage) || parseFloat(q.width) < box(g[0]).width) bad.add('光の輪がボタンより小さい');
        return [...bad].join() || 'ok'; }));
      await cb.close();
    }
    check('重ね技: カード・バッグの一覧・ボタンの光が、PC・スマホ横・スマホ縦のどれでも、はみ出さない', fit29.every(v => v === 'ok'), J(fit29));
  }

  // 30. 技の自動: 入れると待ち時間の終わった技が出る・届く敵がいる時だけ・危ない出し方はしない・技ごとの選び分け・ボタンと保存
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 720 } }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, rand = Math.random, U = update, n2 = v => +v.toFixed(2); window.update = () => {}; o.first = [auto.on, auto.off.join()];
      let used = []; const us = useSkill; useSkill = k => { const a = player.cds[k]; us(k); if (player.cds[k] > a) used.push([k, n2(run.time - t0)]); }; let t0 = 0;
      const scene = (skills, foes, off = []) => {
        Math.random = rand; startWeapon = '片手剣'; startRun(); endFall(); __blank(map); carve(map, 10, 10, 40, 40); map.rooms = []; map.chests = []; map.stairs = null; map.spot = null; delete map.open; delete map.chunks; delete map.dress; delete map.face; flowFrom = -1; hazards = []; pshots = []; eshots = []; drops = []; fx = []; texts = [];
        player.x = player.y = 30 * TILE; input.mode = 'touch'; input.atk = input.atkMouse = input.atkTouch = input.atkKey = false; input.vx = input.vy = 0; input.queue.length = 0; gainXp = () => {}; combo = () => {}; Object.assign(player, { hp: 1000, maxHp: 1000, iframes: 1e9, face: 0 });
        for (const k of skills) player.skills[k] = 2; syncSlots(); Object.assign(auto, { on: true, off, told: true }); used = []; t0 = run.time = 100;
        enemies = foes.map(([d, a]) => { const e = Object.assign(makeEnemy('slime', player.x + Math.cos(a) * d, player.y + Math.sin(a) * d, 1), { aggro: true, wick: 1, spd: 0, dmg: 0, hp: 1e6, maxHp: 1e6, touchCd: 1e9, cd: 1e9 }); e.at = [e.x, e.y]; return e; }); return enemies;
      };
      const wait = s => { for (let i = 0; i < Math.round(s * 60); i++) { for (const e of enemies) { e.kx = e.ky = 0; [e.x, e.y] = e.at; } run.savedAt = run.time; U(1 / 60); state = 'play'; } }, names = () => used.map(v => v[0]).join();
      // 切なら出ない。入なら、待ち時間が終わるたびに出る。続けて出す時は0.2秒あける
      scene(['bolt', 'whirl'], [[60, 0]]); auto.on = false; wait(3); o.basic = [names()]; scene(['bolt'], [[60, 0]]); wait(8); o.basic.push(used.length, used.slice(1).every((v, i) => { const g = v[1] - used[i][1]; return g >= SKILLS.bolt.cd(2) - 0.02 && g < SKILLS.bolt.cd(2) + 0.15; }));
      scene(['bolt', 'whirl', 'thunder'], [[60, 0]]); wait(1); o.basic.push(names(), used.slice(1).every((v, i) => v[1] - used[i][1] >= 0.19 && v[1] - used[i][1] < 0.35)); o.basic = o.basic.join(' ');
      // 技ごとに、届く所では出て、遠いと出ない
      const at = (k, d) => { scene([k], [[d, 0]]); wait(0.4); return names() ? 1 : 0; }; o.reach = ['vow', 'shield', 'lantern', 'orbit', 'bind', 'thunder', 'whirl', 'bolt'].map(k => k + [60, 120, 180, 250, 350, 450].map(d => at(k, d)).join('')).join(' ');
      // まだ気づいていない敵・眠っている主・石像・壁の向こうには出さない
      const quiet = f => { const e = scene(['bolt', 'thunder', 'whirl'], [[60, 0]]); f(e[0]); const en = updateEnemies; updateEnemies = () => {}; wait(1); updateEnemies = en; return names() || '-'; };
      o.quiet = [quiet(e => { e.aggro = false; }), quiet(e => { e.state = 'sleep'; }), quiet(e => { e.state = 'statue'; }), quiet(e => { e.hp = 0; }), quiet(() => { const x = Math.floor((player.x + 40) / TILE); for (let y = 0; y < map.H; y++) map.t[y * map.W + x] = 0; enemies[0].at = [(x + 1) * TILE + 20, player.y]; })].join();
      // 血の誓いはHPが減っていると出さない（背水なら、もう少し減っても出す）。盾は、弾が来ただけでも張る
      const vow = (hp, evo) => { scene(['vow'], [[60, 0]]); player.hp = hp; player.evo.vow = evo; wait(0.4); return used.length; }; o.care = [vow(410, 0), vow(390, 0), vow(390, 2), vow(190, 2)].join(''); scene(['shield'], []); wait(0.4); o.care += used.length; eshots = [{ x: player.x + 150, y: player.y, vx: 0, vy: 0, r: 8, dmg: 1, life: 9, color: '#c58bff', lift: 0 }]; wait(0.3); o.care += used.length;
      // 疾風: はじめは手で出す。自動にしても、進む先に敵がいて、着く所が安全な時だけ
      const dash = (vx, vy, foe, hz, off = []) => { scene(['dash'], [foe], off); if (hz) hazards.push(hz()); input.vx = vx; input.vy = vy; U(1 / 60); const n = used.length; input.vx = input.vy = 0; return n; }; const end = () => player.x + SKILLS.dash.dist(2);
      o.dash = [dash(1, 0, [140, 0]), dash(0, 0, [140, 0]), dash(-1, 0, [140, 0]), dash(0, 1, [140, 0]), dash(1, 0, [30, 0]), dash(1, 0, [140, 0], () => ({ k: 'circle', x: end(), y: player.y, r: 60, t: 0, max: 1, dmg: 0 })), dash(1, 0, [140, 0], () => ({ k: 'line', x: end(), y: player.y - 200, a: Math.PI / 2, len: 400, w: 30, t: 0, max: 1 })), dash(1, 0, [140, 0], () => ({ k: 'circle', x: player.x, y: player.y + 300, r: 60, t: 0, max: 1, dmg: 0 })), dash(1, 0, [140, 0], null, ['dash'])].join('');
      // マウスで遊んでいても、自動の弾は近い敵へ飛ぶ。手で出した弾は、マウスの向きへ飛ぶ
      { scene(['bolt'], [[100, 0]]); input.mode = 'mouse'; input.mouseSeen = true; camX = player.x; camY = player.y; input.mx = 10; input.my = VH / 2; U(1 / 60); const a = Math.sign(pshots[0].vx); pshots = []; auto.on = false; player.cds.bolt = 0; us('bolt'); o.aim = [a, Math.sign(pshots[0].vx), autoAim].join(); input.mode = 'touch'; }
      // 重ね技になる技を先に出す。手で押した技も、そのまま出る
      { const org = { ...DUO_DO }; let duo = 0; DUO_DO['bolt+lantern'] = () => { duo++; }; scene(['lantern', 'bolt', 'whirl'], [[60, 0]]); player.duo = 'bolt+lantern'; wait(0.5); o.duo = [names(), duo]; Object.assign(DUO_DO, org); scene(['bolt', 'whirl'], [[300, 0]], ['whirl']); wait(0.3); input.queue.push('whirl'); wait(0.1); o.duo.push(names()); o.duo = o.duo.join(' '); }
      // 相手がいなくて使えない音を、くり返し鳴らさない
      { const sx = sfx; let deny = 0; sfx = (n, ...a) => { if (n === 'deny') deny++; return sx(n, ...a); }; scene(['thunder', 'bind', 'orbit'], [[290, 0]]); wait(0.5); enemies = []; player.cds.thunder = 0; wait(2); o.deny = deny; sfx = sx; }
      useSkill = us; Math.random = rand; window.update = U; return o;
    });
    check('技の自動: はじめは切で、疾風だけ手で出すようになっている', J(r.first) === '[false,"dash"]', J(r.first));
    check('技の自動: 入れると、待ち時間が終わるたびに出る。切なら出ない。続けて出す時は0.2秒あける', r.basic === ' 4 true thunder,whirl,bolt true', r.basic);
    check('技の自動: 届く所に敵がいる時だけ出す', r.reach === 'vow110000 shield110000 lantern111000 orbit110000 bind110000 thunder111100 whirl100000 bolt111110', r.reach);
    check('技の自動: 気づいていない敵・眠っている主・石像・壁の向こうには出さない', r.quiet === '-,-,-,-,-', r.quiet);
    check('技の自動: 血の誓いはHPが4割を切ると出さない（背水は2割）。盾は弾が来ると張る', r.care === '101001', r.care);
    check('技の自動: 疾風は、進む先に敵がいて、着く所が安全な時だけ。外してあれば出さない', r.dash === '100000010', r.dash);
    check('技の自動: 自動の弾は近い敵へ、手で出した弾はマウスの向きへ飛ぶ', r.aim === '1,-1,false', r.aim);
    check('技の自動: 重ね技の相方を先に出し、手で押した技もそのまま出る', r.duo === 'lantern,bolt,whirl 1 bolt,whirl', r.duo);
    check('技の自動: 使えない時の音を鳴らさない', r.deny === 0, r.deny);
    // ボタン・キー・バッグのどれでも切り替わり、端末に残る。Space で技を出しても切り替わらない
    await p.evaluate(() => { localStorage.removeItem(AUTO_KEY); }); await p.reload(); await p.waitForTimeout(100); await p.evaluate(() => { startRun(); endFall(); show('levelup', false); state = 'play'; run.pendingLv = 0; enemies = []; Object.assign(player.skills, { bolt: 2, whirl: 1, dash: 1 }); syncSlots(); input.mode = 'mouse'; applyInputMode(); updateHud(true); });
    const on = () => p.evaluate(() => updateHud() ?? [auto.on, ...[...document.querySelectorAll('.autob')].map(b => b.getAttribute('aria-pressed') === String(auto.on))].map(Number).join('')), sw = [await on()];
    await p.click('#skillbar .autob'); await p.waitForTimeout(60); sw.push(await on()); await p.keyboard.press('Space'); await p.waitForTimeout(60); sw.push(await on()); await p.keyboard.press('KeyT'); await p.waitForTimeout(60); sw.push(await on()); await p.keyboard.press('KeyT'); await p.waitForTimeout(60); sw.push(await on());
    const say = await p.evaluate(() => [...document.querySelectorAll('.toast.au')].map(v => v.textContent).join('｜'));
    const bag = await p.evaluate(() => { openBag(); const list = () => [...$('autos').children].map(v => v.textContent + (v.getAttribute('aria-pressed') === 'true' ? '*' : '')).join('｜'), L = [list()], tap = n => [...$('autos').children].find(v => v.textContent.startsWith(n)).click(); tap('疾風'); L.push(list()); tap('旋風斬'); tap('入'); L.push(list()); tap('切'); closeBag(); return L; });
    await p.reload(); await p.waitForTimeout(100); const kept = await p.evaluate(() => JSON.stringify(auto)); const broken = []; for (const v of ['{', '{"on":true}', '{"on":true,"off":["none","bolt"]}', 'null']) { await p.evaluate(v => localStorage.setItem(AUTO_KEY, v), v); await p.reload(); await p.waitForTimeout(60); broken.push(await p.evaluate(() => `${auto.on}/${auto.off}`)); }
    check('技の自動: ボタンでも T でも切り替わり、押した後に Space で技を出しても変わらない', sw.join() === '011,111,111,011,111', sw.join());
    check('技の自動: 切り替えると知らせる（手で出す技の名前も）。知らせは1つだけ', say === '技の自動　入　敵が近いと、待ち時間の終わった技が出る（疾風は手で）', say);
    check('技の自動: バッグで、自動で出す技を選べる', J(bag) === J(['入敵が近いと、待ち時間の終わった技が自動で出る*｜旋風斬自動*｜疾風手で出す｜灯火弾自動*', '入敵が近いと、待ち時間の終わった技が自動で出る*｜旋風斬自動*｜疾風自動*｜灯火弾自動*', '切押すと、待ち時間の終わった技が自動で出るようになる｜旋風斬手で出す｜疾風自動｜灯火弾自動']), J(bag));
    check('技の自動: 選んだことが、開き直しても残る。こわれた保存でも止まらない', kept === '{"on":true,"off":["whirl"],"told":true}' && broken.join(' ') === 'false/dash false/dash true/bolt false/dash', J([kept, broken]));
    const once = await p.evaluate(() => { const L = []; for (const told of [false, true]) { auto.told = told; startRun(); enemies = []; $('toasts').textContent = ''; run.pendingLv = 1; openLevelUp(); cardOpts[0] = { type: 'skill', k: 'bolt' }; cardsAt = -1e9; chooseCard(0); L.push([...document.querySelectorAll('.toast')].filter(v => v.textContent.startsWith('技の自動')).length); } return L.join(''); });
    check('技の自動: 初めてスキルを覚えた時に、1度だけ知らせる', once === '10', once);
    await c.close();
    // どの画面の大きさでも、ほかのボタンや階段のボタンに重ならない。移動の指を置いたままでも切り替えられる
    const fit30 = [];
    for (const [width, height, touch] of [[1280, 720, false], [844, 390, true], [640, 360, true], [390, 844, true], [360, 640, true], [320, 568, true]]) {
      const cb = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch }), b = await openGame(cb);
      fit30.push(await b.evaluate(async touch => { const bad = new Set(), box = e => e.getBoundingClientRect(), hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; startRun(); endFall(); enemies = []; run.pendingLv = 0; state = 'play'; input.mode = touch ? 'touch' : 'mouse'; applyInputMode(); for (const k of ['bolt', 'whirl', 'dash']) player.skills[k] = 2; syncSlots(); map.stairs = { x: player.x, y: player.y }; onStairs = true; updateHud(true);
        const A = [...document.querySelectorAll('.autob')].filter(v => v.offsetParent); if (A.length !== 1) return '1つだけ見えるはず ' + A.length; const a = box(A[0]); if (a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight) bad.add('画面の外'); if (a.width < 44 || a.height < 44) bad.add('小さくて押しにくい');
        for (const s of ['.tb', '.sk', '.hbtn', '#homeBtn', '#stairsBtn', '#mini', '#hpBar', '#xpBar']) for (const v of document.querySelectorAll(s)) if (v.offsetParent && hit(a, box(v))) bad.add('重なる ' + s + (v.id || ''));
        if (touch) { const ev = (el, type, id, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true })); ev(cv, 'pointerdown', 1, 60, innerHeight - 90); ev(cv, 'pointermove', 1, 100, innerHeight - 90); const was = auto.on; ev(A[0], 'pointerdown', 2, a.left + 9, a.top + 9); ev(A[0], 'pointerup', 2, a.left + 9, a.top + 9); A[0].click(); readInput(); if (auto.on === was) bad.add('切り替わらない'); if (!(input.vx > 0.5)) bad.add('移動が止まる'); ev(cv, 'pointerup', 1, 100, innerHeight - 90); }
        openBag(); for (const v of document.querySelectorAll('#autos .pair')) if (v.scrollWidth > v.clientWidth + 1 || v.scrollHeight > v.clientHeight + 1 || box(v).right > innerWidth || box(v).height < 44) bad.add('欄からはみ出す ' + v.textContent); if (document.querySelectorAll('#autos .pair').length !== 4) bad.add('欄の数'); closeBag(); return [...bad].join() || 'ok'; }, touch));
      await cb.close();
    }
    check('技の自動: ボタンがどの画面の大きさでも重ならず、移動の指を置いたまま切り替えられ、バッグの欄も収まる', fit30.every(v => v === 'ok'), J(fit30));
  }

  // 31. iPhone で見つかった不具合: 下絵の消し残りが四角い線になる・ボタンの絵の長押しで画像のメニューが開く
  {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, U = update; window.update = () => {}; startWeapon = '短剣'; startRun(); endFall(); run.pendingLv = 0; gainXp = () => {}; player.iframes = 1e9; enemies = []; input.mode = 'touch';
      // 下絵（scratch と、小さい下絵 PADS）から画面へ写すたびに、写す広さより1点以上外まで消してあり、その外まで下絵の中に収まっているか
      const proto = CanvasRenderingContext2D.prototype, wipe = proto.clearRect, draw = ctx.drawImage, W = new Map(); let n = 0, bad = 0, big = 0, small = 0; proto.clearRect = function (x, y, a, b) { W.set(this.canvas, x || y ? 0 : Math.min(a, b)); return wipe.call(this, x, y, a, b); };
      ctx.drawImage = function (im, ...a) { const pad = PADS.some(g => g && g.canvas === im); if (im === scratch || pad) { n++; if (pad) small++; const S = Math.max(a[2], a[3]); big = Math.max(big, S); if (a[0] || a[1] || !(W.get(im) >= S + 1) || im.width < S + 1 || im.height < S + 1) bad++; W.set(im, 0); } return draw.call(this, im, ...a); };
      const go = k => { for (let i = 0; i < k; i++) { U(1 / 60); state = 'play'; player.hp = player.maxHp; camX = player.x; camY = player.y; render(run.time * 1000, 1 / 60); } };
      for (const kind of ['短剣', '片手剣', '戦斧', '大剣']) { player.eq.weapon.kind = kind; explodeAt(player.x + 40, player.y, 90, 0); impact('slam', player.x, player.y, 180); for (const vx of [1, -1]) { input.vx = vx; input.atk = true; go(40); input.atk = false; go(6); } } input.vx = 0; o.wipe = [n > 200, big > 320, small > 100, bad].join(); ctx.drawImage = draw; proto.clearRect = wipe;
      // 絵は指を受けず、下のボタンが受ける（HUD・カード・バッグ・灯台の全部）
      Object.assign(player.skills, { bolt: 2, whirl: 1, lantern: 1 }); syncSlots(); applyInputMode(); updateHud(true); const imgs = () => [...document.images].filter(v => getComputedStyle(v).pointerEvents !== 'none').length, under = v => { const b = v.getBoundingClientRect(), e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return e && e.tagName !== 'IMG' ? e.closest('[id],.card,.cell')?.id || e.closest('.card,.cell')?.className.split(' ')[0] : 'IMG'; };
      o.under = [...document.querySelectorAll('#tbtns .ic')].map(under).join(); let left = imgs(); run.pendingLv = 1; openLevelUp(); left += imgs(); o.under += ' ' + under(document.querySelector('#cards .ic')); show('levelup', false); state = 'play'; run.pendingLv = 0; player.bag = [makeItem(5)]; openBag(); left += imgs(); closeBag(); o.imgs = [document.images.length > 5, left].join();
      const css = [...document.querySelectorAll('style')].map(v => v.textContent).join(''); o.css = [/body\{[^}]*-webkit-touch-callout:none/.test(css), /[\n}]img\{[^}]*-webkit-touch-callout:none/.test(css), /[\n}]img\{[^}]*-webkit-user-drag:none/.test(css)].join();
      // 押し始めで、端末の長押しの動きを止める。攻撃は、押している間だけ続く
      const t = $('tbAtk'), b = t.getBoundingClientRect(), x = b.x + 30, y = b.y + 30, touch = new Touch({ identifier: 1, target: t, clientX: x, clientY: y }), ts = new TouchEvent('touchstart', { touches: [touch], changedTouches: [touch], bubbles: true, cancelable: true }), pe = k => new PointerEvent(k, { pointerId: 5, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true });
      t.dispatchEvent(pe('pointerdown')); t.dispatchEvent(ts); readInput(); o.hold = [ts.defaultPrevented, input.atk]; t.dispatchEvent(pe('pointerup')); readInput(); o.hold.push(input.atk); o.hold = o.hold.join(); window.update = U; return o;
    });
    check('iPhone: 武器や斬撃の下絵は、写す広さより外まで消してから描く（前の効果が、四角い線になって残らない）', r.wipe === 'true,true,true,0', r.wipe);
    check('iPhone: 絵は指を受けず、下のボタンが受ける（長押しで、画像のメニューが開かない）', r.imgs === 'true,0' && r.under === 'tbAtk,tbSkill1,tbSkill2,tbSkill3 card' && r.css === 'true,true,true', J([r.imgs, r.under, r.css]));
    check('iPhone: 攻撃ボタンを押し続けても端末の長押しが働かず、離すと止まる', r.hold === 'true,true,false', r.hold);
    await c.close();
  }

  // 32. 弾や効果が多い時の重さ: canvas から写すと、画像から写すより1回ごとにずっと重い（iPhone で、巨蟹の鐘の弾96発が固まりかけた）。時間はPCによって揺れるので、写した回数で見張る
  {
    const http = require('http'), root = path.dirname(PAGE), srv = http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png' }[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
    await new Promise(k => srv.listen(0, '127.0.0.1', k)); const c = await browser.newContext({ viewport: { width: 390, height: 844 } }), got = [];
    for (const url of [`http://127.0.0.1:${srv.address().port}/${path.basename(PAGE)}`, pathToFileURL(PAGE).href]) { const p = await c.newPage(); p.on('pageerror', e => pageErrors.push('重さ: ' + e.message)); await p.goto(url); await p.waitForFunction(() => ART.fx_shots && ART.fx_bolt && ART.fx_hit && ART.boss_crab !== undefined || performance.now() > 5000);
      got.push(await p.evaluate(async () => {
        const o = {}, U = update; window.update = () => {}; startRun(); endFall(); run.pendingLv = 0; enemies = []; eshots = []; fx = []; const e = makeBoss(15, player.x, player.y - 120); enemies = [e]; camX = player.x; camY = player.y; state = 'play';
        const frame = (on = true) => { eshots = []; fx = []; if (on) for (let k = 0; k < 4; k++) for (let i = 0; i < 24; i++) { enemyShot(e, TAU * (i + (k % 2) * 0.5) / 24, 160, 1, 6, '#82dacc'); const s = eshots.at(-1); s.x = player.x + Math.cos(i) * (30 + k * 30); s.y = player.y + Math.sin(i) * (30 + k * 30); } for (let i = 0; on && i < 20; i++) stamp('fx_hit', i % 3, player.x, player.y, { color: '#8fe3cf' }); render(performance.now(), 1 / 60); };
        frame(); const t0 = performance.now(), http = location.protocol === 'http:'; while (http && performance.now() - t0 < 3000 && ![...SCALED.values(), ...TINTED.values()].every(v => v instanceof HTMLImageElement)) await new Promise(k => setTimeout(k, 30));
        const draw = ctx.drawImage, count = on => { let all = 0, cv = 0, pad = 0; ctx.drawImage = function (im, ...a) { all++; if (im instanceof HTMLCanvasElement) cv++; if (im === scratch || PADS.some(g => g && g.canvas === im)) pad++; return draw.call(this, im, ...a); }; frame(on); ctx.drawImage = draw; return [all, cv, pad]; };
        const A = count(true), n = eshots.length, B = count(false); o.count = [n, A[0] - B[0], A[2] - B[2], http ? A[1] - B[1] : 0].join(); // 弾と火花がある時と無い時の差（床の絵は、いつも canvas から写している）
        // 描き置きは、1枚ずつ下絵に描いた物と1点も違わない（ファイルを直接開いた時は、絵を読み取れないので見ない）
        if (http) { const d = SHEETS.fx_shots, pre = scaled('fx_shots', 0.8), W = pre.H * 2, px = f => { const c = document.createElement('canvas'); c.width = c.height = W; const g = c.getContext('2d'); g.imageSmoothingEnabled = false; f(g); return g.getImageData(0, 0, W, W).data; }; let bad = 0, ink = 0; for (let r = 0; r < 4; r++) for (let n = 0; n < d.n; n++) { const a = px(g => g.drawImage(pre, n * W, r * W, W, W, 0, 0, W, W)), b = px(g => { g.translate(pre.H, pre.H); g.scale(0.8, 0.8); g.drawImage(ART.fx_shots, n * d.w, r * d.h, d.w, d.h, -d.w / 2, -d.h / 2, d.w, d.h); }); for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) bad++; if (b[i]) ink++; } } o.same = [bad, ink > 1000].join(); }
        // 大きさが次々に変わる絵で、描き置きが増え続けない
        for (let i = 0; i < 200; i++) stamp('fx_shots', 0, player.x, player.y, { s: 0.5 + i / 400 }); o.keep = SCALED.size <= 32; window.update = U; return o;
      })); await p.close(); }
    check('重さ: 弾が96発あっても、重い写し方（canvas から写す）を弾の数だけ使わない', got.every(r => r.count === '96,116,0,0'), J(got)); check('重さ: 描き置きした弾の絵は、前と1点も違わない', got[0].same === '0,true', J(got)); check('重さ: 描き置きが増え続けない', got.every(r => r.keep), J(got)); await c.close(); srv.close();
  }

  // 33. 階の制限時間: 階の広さ・ろうそくの減り方と延び方・群れ・敵が寄ってくる・灯狩りの出方と動きと強さ・倒した時・中断と続き・絵が無い時
  {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, U = update, near = (a, b, q = 0.02) => Math.abs(a - b) <= q; window.update = () => {}; Math.random = (a => () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; })(33);
      // 階の広さと、敵の数（狭くしても、数は減らさない）・階段まで歩ける
      startRun(); endFall(); const bad = []; for (let f = 1; f <= 34; f++) for (let k = 0; k < 4; k++) { const m = genFloor(f); if (f % 5 === 0) { if (m.W !== 40 || m.H !== 48) bad.push('主の階'); continue; } if (m.W !== 42 || m.H !== 42 || m.rooms.length < 4 || !(m.dist[Math.floor(m.stairs.y / TILE) * m.W + Math.floor(m.stairs.x / TILE)] > 12)) bad.push(`${f}階 部屋${m.rooms.length}`); map = m; const n = spawnFloorEnemies(f).length; if (n !== Math.min(10 + f * 2, 34)) bad.push(`${f}階 敵${n}`); } o.size = bad.join() || 'OK';
      // 広い床で、ろうそくだけを動かす
      const room = (f = 1) => { run.floor = f; startFloor(); run.pendingLv = 0; run.hunts = 0; __blank(map); carve(map, 10, 10, 40, 40); map.boss = false; map.rooms = []; map.chests = []; map.stairs = null; map.spot = null; for (const k of ['open', 'chunks', 'dress', 'face']) delete map[k]; run.candle = newCandle(); enemies = []; drops = []; hazards = []; fx = []; eshots = []; pshots = []; state = 'play'; Object.assign(player, { x: 30 * TILE, y: 30 * TILE, iframes: 0, dashT: 0, shieldT: 0, parryT: 0, chainN: 0, chainT: 0, hp: 1e6, maxHp: 1e6 }); updateFlow(); };
      const tick = (sec, f = () => updateCandle(1 / 60)) => { for (let i = 0; i < Math.round(sec * 60); i++) f(); }, put = (k, x, y, el) => { const e = makeEnemy(k, player.x + x, player.y + y, run.floor, el); enemies.push(e); return e; };
      room(); const pack0 = callPack; window.callPack = () => {}; tick(10); const a1 = run.candle.left; const kill = (k, el, stray) => { const b = run.candle.left, e = put(k, 60, 0, el); e.stray = stray; e.minion = stray; killEnemy(e); return Math.round((run.candle.left - b) * 100) / 100; }; o.burn = [near(a1, 40), kill('slime'), kill('slime', true), kill('slime', false, true)]; run.candle.left = 49.9; kill('slime', true); o.burn.push(run.candle.left); map.boss = true; tick(5); o.burn.push(run.candle.left); run.candle.left = 7; startFloor(); o.burn.push(run.candle.left); o.burn = o.burn.join();
      // 敵が寄ってくるのは、半分を切ってから。眠っている騎士像は起きない
      room(12); const far = put('sentinel', 560, 0), st = put('statue', -560, 0); run.candle.left = 25.5; tick(0.3); const c0 = far.aggro; tick(0.5); o.call = [c0, far.aggro, st.aggro].join();
      // 群れ: 前半は11秒ごと、半分を切ると7秒ごと。見えない所から、3体（10階ごとに1体増える）。もろくて、物を落とさない
      const at = []; let T = 0; room(); window.callPack = () => { at.push(Math.round(T * 10) / 10); }; tick(49.9, () => { updateCandle(1 / 60); T += 1 / 60; }); o.packs = at.join(); window.callPack = pack0;
      room(21); for (let y = 10; y < 50; y++) for (const x of [26, 34]) map.t[y * map.W + x] = y % 10 === 4 ? 1 : 0; flowFrom = -1; updateFlow(); callPack(); const g = enemies.slice(); o.pack = [g.length, g.every(e => e.minion && e.stray && e.aggro && !los(e, player) && !isWallP(e.x, e.y)), g.every(e => near(e.maxHp / (ETYPES[e.type].hp * hpMul(21)), 0.5)), g.every(e => near(e.xp / (ETYPES[e.type].xp * xpMul(21)), 0.15))]; const s0 = run.shards; for (const e of g) for (let i = 0; i < 200; i++) { fx = []; killEnemy(e); } o.pack.push(drops.length, near((run.shards - s0) / 1000 / (1 + player.stats.shard), 0.15, 0.04)); enemies = Array.from({ length: 12 }, () => Object.assign(makeEnemy('slime', player.x, player.y, 21), { aggro: true })); callPack(); o.pack.push(enemies.length); o.pack = o.pack.join();
      // 尽きると、灯狩りが1体だけ、見える近さに、階段と反対の側から現れる。名前と棒・小地図・主の曲も出る
      room(7); map.stairs = { x: player.x + 500, y: player.y }; run.candle.left = 0.05; tick(0.2); tick(1); updateHud(true); const h = hunter(), d0 = Math.sqrt(dist2(h, player)); o.come = [enemies.length, d0 > 190 && d0 < 280, h.x < player.x - 150, near(h.maxHp, 2700 * hpMul(7), 1), !$('bossWrap').classList.contains('hidden'), $('bossName').textContent, bgmScene(), $('waxNum').textContent, $('killLabel').textContent].join();
      // 動き: 壁を抜けて、灯守りより少し遅く追ってくる。足の遅い灯守りより速くはならない。押されず、止まらず、吹き飛ばない
      const go = ms => { room(7); player.stats.mspd = ms; const e = callHunter(); e.state = 'idle'; e.castCd = 99; e.x = player.x - 600; e.y = player.y; for (let y = 0; y < map.H; y++) map.t[y * map.W + 24] = 0; const x0 = e.x; for (let i = 0; i < 60; i++) updateEnemies(1 / 60); const v = e.x - x0; for (let i = 0; i < 90; i++) updateEnemies(1 / 60); return [Math.round(v), e.x > 25 * TILE, e]; };
      const m1 = go(1), m2 = go(0.7); { const e = m2[2], x = e.x; stun(e, 3); hitEnemy(e, 0.01, { kb: 900 }); o.move = [m1[0], m1[1], m2[0], e.stunT, e.kx, enemyFixed(e)].join(); } computeStats();
      // 攻撃: 振りかぶって0.65秒で薙ぐ。防御力に関係なく、最大HPの半分。離れれば当たらない。壁の向こうにも届かない
      const hit = (dx, def, hunts = 0, wall) => { room(7); player.stats.def = def; run.hunts = hunts; const e = callHunter(); Object.assign(e, { state: 'idle', castCd: 99, x: player.x - 80, y: player.y }); let t = 0; while (e.state !== 'wind' && t < 1) { updateEnemies(1 / 60); t += 1 / 60; } player.x += dx; if (wall) for (let y = 0; y < map.H; y++) map.t[y * map.W + 29] = 0; const h0 = player.hp; t = 0; while (e.state === 'wind') { updateEnemies(1 / 60); t += 1 / 60; } return [Math.round((h0 - player.hp) / 1e5) / 10, near(t, 0.65, 0.03)]; };
      const av = (...q) => { let s = 0; for (let i = 0; i < 20; i++) s += hit(...q)[0]; return Math.round(s / 20 * 20) / 20; }; o.slash = [av(0, 0), av(0, 300), av(0, 0, 3), hit(0, 0)[1], hit(50, 0)[0], hit(40, 0, 0, true)[0]].join(); computeStats();
      // 影の手: 離れていると、足元と走っていく先に3つまで。よけなければ、1つで4分の1
      { room(7); const e = callHunter(); Object.assign(e, { state: 'idle', castCd: 0, x: player.x - 300, y: player.y }); input.vx = 1; input.vy = 0; player.moving = true; for (let i = 0; i < 40; i++) updateEnemies(1 / 60); const H = hazards.filter(v => v.k === 'circle'); const h0 = player.hp; hazards = H.slice(0, 1); for (let i = 0; i < 70; i++) updateHazards(1 / 60); o.cast = [H.length, H.every(v => v.look === 'arm'), Math.round(H[1].x - H[0].x), near((h0 - player.hp) / 1e6, 0.25, 0.03)].join(); input.vx = 0; player.moving = false; }
      // 倒すと、伝説の装備が1つ必ず落ちる。ろうそくは35秒ともり、次の灯狩りはHPが1.6倍で、ひと振りも強い
      { room(7); const e = callHunter(), s0 = run.shards; drops = []; e.hp = 1; hitEnemy(e, 5); updateHud(true); const n = drops.filter(d => d.item), bar = $('bossWrap').classList.contains('hidden'); enemies = enemies.filter(v => v.hp > 0); const e2 = callHunter(); o.down = [n.length, n[0] && n[0].item.rarity, run.hunts, run.candle.left, bar ? '隠れた' : '棒', near(e2.maxHp / e.maxHp, 1.6), run.shards - s0 >= 10].join(); }
      // 中断と続き: ろうそくの残りも、追ってくる灯狩りも、そのまま。前の版の保存（ろうそく無し）でも続けられる
      { startRun(); endFall(); run.pendingLv = 0; run.candle.left = 17; run.hunts = 2; const s = clone(packRun()); callHunter(); hunter().hp *= 0.5; run.candle.left = 0; const s2 = clone(packRun()), hp = hunter().hp; unpackRun(s); const k1 = [run.candle.left, run.hunts]; unpackRun(s2); state = 'play'; const q = hunter(); k1.push(run.candle.left, !!q && near(q.hp, hp, 1), q && q.state, q && q.ghost); for (let i = 0; i < 30; i++) updateEnemies(1 / 60); const old = clone(s); delete old.run.candle; delete old.run.hunts; delete old.run.bestChain; delete old.player.chainN; delete old.player.chainT; unpackRun(old); state = 'play'; k1.push(run.candle.left, run.hunts, player.chainN); o.keep = k1.join(); }
      // 暗くなる: 半分までは同じ明るさ。尽きると4分の3
      room(3); player.stats.light = 300; const L = v => { run.candle.left = v; return Math.round(lightRadius()); }; o.dim = [L(50), L(25), L(12.5), L(0)].join();
      // 絵があっても無くても、現れてから倒れるまで描いて止まらない
      const draw = () => { room(7); const e = callHunter(); for (const [s, t] of [['rise', 1.2], ['rise', 0.4], ['idle', 0], ['wind', 0.5], ['recover', 0.3], ['cast', 0.4]]) { e.state = s; e.st = t; render(1000, 0.016); } e.hp = 1; hitEnemy(e, 5); for (let i = 0; i < 30; i++) { updateFx(1 / 30); render(1000 + i * 33, 0.033); } return 1; }; const A = ART.z0_hunter, F = ART.fx_hunt; o.art = [!!A && A.width === 896 && A.height === 128, !!F && F.width === 896, draw()]; delete ART.z0_hunter; delete ART.fx_hunt; o.art.push(draw()); ART.z0_hunter = A; ART.fx_hunt = F; o.art = o.art.join();
      { room(7); const e = callHunter(); e.state = 'wind'; const f = [enemyFrame(e)]; for (const [s, v] of [['recover', {}], ['idle', { stepT: 0, hurtT: 0 }], ['idle', { hurtT: 0.2 }], ['idle', { hurtT: 0, stepT: 0.1, walk: 0 }], ['idle', { stepT: 0.1, walk: 50 }]]) { Object.assign(e, v, { state: s }); f.push(enemyFrame(e)); } o.frame = f.join(''); }
      // 通しで動かす: 何もせずに居ると、50秒と少しで灯狩りが来る
      startRun(); endFall(); run.pendingLv = 0; window.__d = damagePlayer; damagePlayer = () => 0; let t = 0; while (!hunter() && t < 90) { run.savedAt = run.time; U(1 / 30); if (state !== 'play') { run.pendingLv = 0; show('levelup', false); state = 'play'; } t += 1 / 30; } o.whole = t > 49 && t < 60; damagePlayer = window.__d; window.update = U; return o;
    });
    check('制限時間: ふつうの階は42マス四方。敵の数は今までどおりで、階段まで歩ける', r.size === 'OK', r.size.slice(0, 200));
    check('制限時間: ろうそくは1秒に1ずつ減り、倒すと0.8秒・精鋭3秒・群れ0.3秒延びる。50秒が上限で、主の階では減らず、階ごとに新しくなる', r.burn === 'true,0.8,3,0.3,50,50,50', r.burn);
    check('制限時間: 半分を切ると、遠くの敵も寄ってくる。眠っている騎士像は起きない', r.call === 'false,true,false', r.call);
    check('制限時間: 群れは11秒ごと、半分を切ると7秒ごと', r.packs === '11,22,26.5,33.5,40.5,47.5', r.packs);
    check('制限時間: 群れは見えない所から来る。HP半分・経験値と欠片は0.15倍・落とし物なしで、追ってくる敵が多い時は足さない', r.pack === '5,true,true,true,0,true,12', r.pack);
    check('制限時間: 尽きると、灯狩りが1体だけ、階段と反対の側から現れる。名前と棒・主の曲も出て、残りの数には入れない', r.come === '1,true,true,true,true,灯狩り,boss,尽きた,残り 0体', r.come);
    check('制限時間: 灯狩りは壁を抜けて、灯守りより少し遅く追ってくる。足が遅い時も逃げ切れ、止められず、吹き飛ばない', r.move === '165,true,122,0,0,true', r.move);
    check('制限時間: 灯狩りのひと振りは、防御力に関係なくHPの半分。倒すたびに強くなり、離れるか壁の向こうなら当たらない', r.slash === '0.5,0.5,0.75,true,0,0', r.slash);
    check('制限時間: 灯狩りは、離れた相手の足元と走っていく先に影の手を伸ばす', r.cast === '3,true,150,true', r.cast);
    check('制限時間: 灯狩りを倒すと、伝説の装備が必ず1つ落ち、ろうそくが35秒ともる。次の灯狩りはHPが1.6倍', r.down === '1,legend,1,35,隠れた,true,true', r.down);
    check('制限時間: 中断しても、ろうそくの残りと灯狩りはそのまま。前の版の保存でも続けられる', r.keep === '17,2,0,true,idle,true,50,0,0', r.keep);
    check('制限時間: 灯は、ろうそくが半分を切ると少しずつ狭くなる', r.dim === '300,300,263,225', r.dim);
    check('制限時間: 灯狩りは、動きに合うコマを出す。絵が無くても止まらない', r.art === 'true,true,1,1' && r.frame === '340512', `${r.art} ${r.frame}`);
    check('制限時間: 何もせずに居ると、1分ほどで灯狩りが来る', r.whole, J(r.whole));
    await c.close();
  }

  // 34. 連鎖: 伸び方・切れ方・手で出した技・速さと欠片・画面の数字・結果の画面・中断と続き
  {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, U = update; window.update = () => {}; startRun(); endFall(); __blank(map); carve(map, 10, 10, 40, 40); map.rooms = []; map.chests = []; map.stairs = null; gainXp = () => {}; combo = () => {}; input.mode = 'touch';
      const fresh = () => { state = 'play'; enemies = []; fx = []; drops = []; pshots = []; hazards = []; Object.assign(player, { x: 30 * TILE, y: 30 * TILE, iframes: 1e9, chainN: 0, chainT: 0, handAt: -9, moving: false }); player.cds = perSkill(); run.time = 100; }, foe = (hp = 1) => { const e = makeEnemy('slime', player.x + 50, player.y, 1); e.hp = e.maxHp = hp; enemies.push(e); return e; };
      const dieBy = opt => { hitEnemy(foe(), 9, opt); return player.chainN; };
      // ふつうの攻撃は1つ。手で技を出してから3秒のあいだ、技で倒すと2つ。自動で出した技は1つ
      fresh(); player.skills.whirl = 2; player.slots = ['whirl', null, null]; o.up = [dieBy({ basic: true }), dieBy({})]; useSkill('whirl'); o.up.push(dieBy({}), dieBy({ basic: true })); run.time += 3.1; o.up.push(dieBy({})); player.cds.whirl = 0; player.handAt = -9; autoAim = true; useSkill('whirl'); autoAim = false; o.up.push(dieBy({})); o.up = o.up.join();
      // 4秒で切れる。殴っている間は、少なくとも2秒は切れない
      const left = s => { for (let i = 0; i < Math.round(s * 60); i++) chainTick(1 / 60); return player.chainN; }; fresh(); dieBy({}); o.end = [left(3.9), left(0.2)]; dieBy({}); const big = foe(1e9); left(3.5); hitEnemy(big, 0.01); o.end.push(left(1.9), left(0.2)); hitEnemy(big, 0.01); o.end.push(player.chainN, player.chainT); o.end = o.end.join();
      // 6つごとに1段、5段まで。1段ごとに攻撃と足が3%ずつ速くなり、欠片が5%増える
      const at = n => { fresh(); player.chainN = n; player.chainT = 1e9; const t = chainTier(), a = aspdNow() / player.stats.aspd; input.vx = 1; input.vy = 0; const x = player.x; updatePlayer(0.1); const v = (player.x - x) / (20.5 * player.stats.mspd); input.vx = 0; run.shards = 0; let s = 0; for (let i = 0; i < 6000; i++) { player.chainN = n; fx = []; killEnemy({ x: 0, y: 0, r: 15, type: 'slime', xp: 0, minion: true, dmg: 0, maxHp: 1 }); } s = run.shards / 6000 / (1 + player.stats.shard); return `${t} ${a.toFixed(2)} ${v.toFixed(2)} ${Math.abs(s - (1 + 0.05 * t)) < 0.03}`; };
      o.tier = [5, 6, 17, 30, 200].map(at).join(' / ');
      // 画面: 2つから出る。切れると消える。強いほど火が大きい
      const hud = n => { player.chainN = n; player.chainT = n ? 3 : 0; updateHud(true); const e = $('chain'); return e.classList.contains('hidden') ? '-' : e.querySelector('b').textContent + ':' + e.style.getPropertyValue('--t'); }; o.hud = [1, 2, 12, 30, 0].map(hud).join(); o.img = getComputedStyle($('chain').querySelector('i')).backgroundImage.includes('ui_chain');
      // いちばん長い連鎖は、結果の画面に出る。中断しても連鎖は残る
      fresh(); run.bestChain = 0; for (let i = 0; i < 9; i++) dieBy({}); player.chainN = player.chainT = 0; dieBy({}); o.best = run.bestChain; player.chainN = 7; player.chainT = 3; const s = clone(packRun()); startRun(); o.fresh = `${player.chainN} ${run.bestChain}`; unpackRun(s); o.keep = `${player.chainN} ${player.chainT} ${run.bestChain}`; state = 'play'; endRun('home'); o.row = $('resList').textContent.includes('いちばん長い連鎖9'); window.update = U; return o;
    });
    check('連鎖: 倒すと1つ伸びる。手で出した技で倒すと2つ、自動で出した技やふつうの攻撃なら1つ', r.up === '1,2,4,5,6,7', r.up);
    check('連鎖: 4秒倒せないと切れる。敵を殴っている間は、2秒は切れない', r.end === '1,0,1,0,0,0', r.end);
    check('連鎖: 6つごとに1段（5段まで）。1段ごとに攻撃と足が3%、欠片が5%増える', r.tier === '0 1.00 1.00 true / 1 1.03 1.03 true / 2 1.06 1.06 true / 5 1.15 1.15 true / 5 1.15 1.15 true', r.tier);
    check('連鎖: 画面に数と火が出て、切れると消える', r.hud === '-,2:0,12:1,30:4,-' && r.img, `${r.hud} ${r.img}`);
    check('連鎖: いちばん長い連鎖が結果の画面に出る。中断しても残り、新しい挑戦では0から', r.best === 9 && r.fresh === '0 0' && r.keep === '7 3 9' && r.row, J([r.best, r.fresh, r.keep, r.row]));
    await c.close();
  }

  // 35. 精鋭の個性: 配り方・群れの頭・分かれ身・蝋喰い・道連れ・灯盗み・知らせ・中断と続き・絵が無い時
  {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, U = update, near = (a, b, q = 0.02) => Math.abs(a - b) <= q; window.update = () => {}; Math.random = (a => () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; })(35);
      // 配り方: 地下3階から1つ、21階から違う2つ。ふつうの敵には付かない。持てない敵には出さない。精鋭が5体以上いる階は、4種類以上が混ざる
      gainXp = () => {}; startRun(); endFall(); const bad = [], all = {}; for (let f = 1; f <= 34; f++) for (let k = 0; k < 6; k++) { if (f % 5 === 0) continue; run.floor = f; map = genFloor(f, k % 2 ? 'vault' : 'plain'); const L = spawnFloorEnemies(f), el = L.filter(e => e.elite), want = f < 3 ? 0 : f < 21 ? 1 : 2, kinds = new Set();
        for (const e of L) { const t = traitsOf(e); if (t.length !== (e.elite ? want : 0)) bad.push(`${f}階 ${e.elite} ${e.trait}`); for (const q of t) { kinds.add(q); all[q] = (all[q] || 0) + 1; if (TRAITS[q].not.includes(e.type)) bad.push(`${e.type} ${q}`); } } if (want && el.length >= 5 && kinds.size < 4) bad.push(`${f}階 ${el.length}体で${kinds.size}種類`); }
      o.deal = bad.slice(0, 5).join(' / ') || 'OK'; { const v = Object.values(all), m = v.reduce((a, b) => a + b, 0) / 5; o.even = v.length === 5 && v.every(x => x > m * 0.7 && x < m * 1.3); }
      const room = (f = 12) => { run.floor = f; startFloor(); run.pendingLv = 0; run.met = 'chief split eater blast thief'; __blank(map); carve(map, 10, 10, 40, 40); map.boss = false; map.rooms = []; map.chests = []; map.stairs = null; map.spot = null; for (const k of ['open', 'chunks', 'dress', 'face']) delete map[k]; run.candle = { left: 50, next: 1e9, told: 2 }; run.time = 100; run.shards = 500; run.banked = 0; run.shardLog.kill = 500; enemies = []; drops = []; hazards = []; fx = []; eshots = []; pshots = []; texts = []; state = 'play'; Object.assign(player, { x: 30 * TILE, y: 30 * TILE, iframes: 0, dashT: 0, shieldT: 0, shieldHp: 0, parryT: 0, chainN: 0, chainT: 0, acts: [], hp: 1e6, maxHp: 1e6 }); player.stats.def = 0; player.stats.crit = 0; flowFrom = -1; updateFlow(); };
      const put = (k, x, y, trait) => { const e = makeEnemy(k, player.x + x, player.y + y, run.floor, !!trait); e.trait = trait || undefined; e.aggro = true; e.wick = 1; enemies.push(e); return e; }, run1 = (sec, f) => { for (let i = 0; i < Math.round(sec * 60); i++) { run.time += 1 / 60; f(); } }, all1 = () => { updateTraits(); updateEnemies(1 / 60); updateDuo(1 / 60); updateHazards(1 / 60); enemies = enemies.filter(e => e.hp > 0); };
      const dmg = e => { let s = 0; for (let i = 0; i < 200; i++) { const h = e.hp = 1e9; e.maxHp = 1e9; hitEnemy(e, 1, { kb: 0 }); s += h - e.hp; } return s / 200; };
      // 群れの頭: 200点より近い敵だけ、足が1.25倍、受けるダメージが0.7倍。倒すと1秒ひるむ。別の頭や灯狩りには効かない
      { room(); const a = put('ghoul', 500, 0), b = put('ghoul', 330, 110), far = put('ghoul', 500, 320), boss = put('ghoul', 400, -60, 'chief'), c2 = put('slime', 420, 60, 'chief'), walk = e => { const x = e.x, y = e.y; step(e, 0, 1); const v = Math.hypot(e.x - x, e.y - y); e.x = x; e.y = y; return v; }; updateTraits(); const d0 = dmg(far); o.chief = [near(walk(a), 1.25), near(walk(far), 1), near(walk(c2), 1), near(dmg(a) / d0, 0.7, 0.04), near(dmg(b) / d0, 0.7, 0.04), near(dmg(boss) / d0, 1, 0.04)]; enemies = enemies.filter(e => e !== c2); run.time += 1; updateTraits(); killEnemy(boss); boss.hp = 0; o.chief.push(a.stunT, b.stunT, far.stunT, near(walk(a), 1)); updateTraits(); run.time += 0.3; o.chief.push(near(dmg(a) / d0, 1, 0.04)); o.chief = o.chief.join(); }
      // 分かれ身: 少し後に、小さい3体に分かれる。倒した一撃には巻き込まれない。残りの数に入らず、物を落とさず、もう分かれない
      { room(); const e = put('slime', 60, 0, 'split'); hitEnemy(e, 1e9); const n0 = enemies.filter(v => v.hp > 0).length; run1(0.05, all1); const n1 = enemies.length; run1(0.12, all1); const L = enemies.slice(), q = makeEnemy('slime', 0, 0, 12); updateHud(true); o.split = [n0, n1, L.length, L.every(v => near(v.maxHp / q.maxHp, 0.35) && near(v.r / q.r, 0.8) && near(v.dmg / q.dmg, 0.6) && near(v.xp / q.xp, 0.2) && v.aggro && !v.elite && !v.trait && !isWallP(v.x, v.y)), $('killLabel').textContent]; drops = []; for (const v of L) for (let i = 0; i < 100; i++) { fx = []; killEnemy(v); } run1(0.3, all1); o.split.push(drops.length, enemies.filter(v => !L.includes(v)).length); room(); put('statue', 60, 0, 'split').state = 'idle'; hitEnemy(enemies[0], 1e9); run1(0.2, all1); o.split.push(enemies.length, enemies.every(v => v.state !== 'statue')); room(); player.x = 10 * TILE + 20; updateFlow(); const w = put('brute', 0, 0, 'split'); w.x = 10 * TILE + 12; hitEnemy(w, 1e9); run1(0.2, all1); o.split.push(enemies.length, enemies.every(v => !isWallP(v.x, v.y))); o.split = o.split.join(); }
      // 蝋喰い: 280点より近くで見えている間だけ、ろうそくが倍の速さで減る。2体いても倍まで。縛られている間と壁ごしは減らさない。倒すと喰った分が戻る
      { const burn = (dx, f = () => {}) => { room(); const e = put('ghoul', dx, 0, 'eater'); f(e); const b = run.candle.left; run1(4, () => updateCandle(1 / 60)); return Math.round((b - run.candle.left) * 10) / 10; }; o.eater = [burn(200), burn(330), burn(200, () => put('slime', 0, 100, 'eater')), burn(200, e => { e.stunT = 9; }), burn(200, () => { for (let y = 0; y < map.H; y++) map.t[y * map.W + 32] = 0; }), burn(200, e => { e.aggro = false; })];
        room(); run.candle.left = 30; const e = put('ghoul', 100, 0, 'eater'); run1(5, () => updateCandle(1 / 60)); updateHud(true); const lit = $('candle').classList.contains('eaten'), b = run.candle.left; killEnemy(e); e.hp = 0; o.eater.push(near(b, 20), near(run.candle.left - b, 8), lit); updateCandle(1 / 60); updateHud(true); o.eater.push($('candle').classList.contains('eaten')); { const q = put('ghoul', 100, 0, 'eater'); run.candle.left = 30; updateCandle(1e-4); updateHud(true); const on = $('candle').classList.contains('eaten'); q.x += 600; updateCandle(1e-4); updateHud(); o.eater.push(on && !$('candle').classList.contains('eaten')); } run.candle.left = 49; const e2 = put('ghoul', 100, 0, 'eater'); e2.ate = 20; killEnemy(e2); o.eater.push(run.candle.left); run.candle.left = 0; put('ghoul', 100, 0, 'eater').ate = 20; killEnemy(enemies.at(-1)); o.eater.push(run.candle.left); o.eater = o.eater.join(); }
      // 道連れ: 倒して0.8秒後に、半径105点が爆発する。離れれば当たらない。周りの敵には、攻撃力の2.5倍。壁の向こうの敵には当たらない
      { const boom = (dx, f = () => {}) => { room(); const e = put('ghoul', 60, 0, 'blast'), ex = f(e); hitEnemy(e, 1e9); const H = hazards.filter(h => h.k === 'circle'); player.x += dx; const h0 = player.hp, x0 = ex ? ex.hp : 0; let t = 0; while (player.hp === h0 && (!ex || ex.hp === x0) && t < 1.2) { run1(1 / 60, () => { updateHazards(1 / 60); }); t += 1 / 60; } return { n: H.length, r: H[0].r, t, hit: (h0 - player.hp) / e.dmg, foe: ex ? (x0 - ex.hp) / player.stats.atk : 0, by: H[0].by === e, kind: H[0].kind }; }, foe = (x, y) => () => { const q = put('slime', x, y); q.hp = q.maxHp = 1e9; return q; };
        const a = boom(0), b = boom(-90), q = boom(-400, foe(120, 0)), q2 = boom(-400, foe(240, 0)), q3 = boom(-400, () => { const v = foe(110, 0)(); for (let y = 0; y < map.H; y++) map.t[y * map.W + 32] = 0; v.x = 33.3 * TILE; return v; }); o.blast = [a.n, a.r, near(a.t, 0.8, 0.04), near(a.hit, 1, 0.11), a.by, a.kind, b.hit, near(q.foe, 2.5, 0.26), q2.foe, q3.foe].join(); }
      // 灯盗み: 攻撃が当たると「4＋階」個を奪って、灯守りより遅い足で逃げる。追いついて倒せば倍になって戻り、12秒逃げられると失う
      const thief = (k = 'ghoul', x = 20) => { room(); const e = put(k, x, 0, 'thief'); actor = e; damagePlayer(e.dmg, e.x, e.y); actor = null; return e; };
      { const e = thief(), s1 = run.shards, k1 = run.shardLog.kill, l1 = e.loot; player.iframes = 0; actor = e; damagePlayer(1, e.x, e.y); actor = null; const s2 = run.shards, hp = player.hp; run1(1, all1); const d = Math.hypot(e.x - player.x, e.y - player.y), v = e.walk; drawMini(1); player.iframes = 0; const before = run.shards, R = Math.random; Math.random = () => 0.5; const k0 = player.stats.shard; killEnemy(e); e.hp = 0; const own = roundRand(5 * (1 + k0)); Math.random = R; o.thief = [500 - s1, 500 - k1, l1, s2 === s1, player.hp === hp, near(v, 205 * player.stats.mspd * 0.8, 4) && d > 110, run.shards - before - own, run.shardLog.kill - (500 - l1) - own].join(); }
      { const e = thief(), k = run.kills; let t = 0; while (e.hp > 0 && t < 15) { run1(0.1, all1); t += 0.1; } o.gone = [near(t, 12, 0.2), run.shards, run.kills - k, enemies.length, drops.length].join(); }
      { const none = f => { room(); f(); const e = put('ghoul', 20, 0, 'thief'), s = run.shards; actor = e; damagePlayer(e.dmg, e.x, e.y); actor = null; return `${s - run.shards}${e.loot ? '逃' : ''}`; }; o.spare = [none(() => { run.shards = run.shardLog.kill = 0; }), none(() => { run.banked = 500; }), none(() => { run.banked = 490; }), none(() => { Object.assign(player, { shieldT: 9, shieldHp: 1e9, shieldMax: 1e9 }); }), none(() => { player.dashT = 1; })].join(); player.shieldT = 0; player.dashT = 0; }
      // 逃げ道: 壁のある階でも、灯守りから離れていき、壁に埋まらない
      { let ok = 0, far = 0; for (let i = 0; i < 12; i++) { run.floor = 12; startFloor(); enemies = []; run.pendingLv = 0; state = 'play'; const rm = pick(map.rooms); player.x = (rm.cx + 0.5) * TILE; player.y = (rm.cy + 0.5) * TILE; flowFrom = -1; updateFlow(); const e = makeEnemy('slime', player.x + 30, player.y, 12, true); Object.assign(e, { trait: 'thief', loot: 10, loseT: 12, aggro: true }); enemies = [e]; let wall = 0; for (let j = 0; j < 300; j++) { run.time += 1 / 60; updateEnemies(1 / 60); wall += isWallP(e.x, e.y); } if (!wall) ok++; if (flowAt(e) >= 9) far++; } o.route = `${ok} ${far >= 10}`; }
      // 知らせ: 初めて会った個性だけ、1回の挑戦で1度だけ出る
      { room(); run.met = ''; $('toasts').textContent = ''; put('ghoul', 100, 0, 'chief+blast'); updateTraits(); updateTraits(); const a = $('toasts').textContent; $('toasts').textContent = ''; put('ghoul', 100, 50, 'blast'); updateTraits(); o.tell = [(a.match(/群れの頭/g) || []).length, (a.match(/道連れ/g) || []).length, $('toasts').textContent === ''].join(); startRun(); o.tell += run.met === '' ? ',空' : ',残'; endFall(); }
      // 中断と続き: 個性も、逃げている途中の灯盗みも残る。前の版の保存（個性なし）でも続けられる
      { const e = thief(); run1(1, all1); const s = clone(packRun()), x = e.x, t = e.loseT, D = v => Math.hypot(v.x - player.x, v.y - player.y); unpackRun(s); const q = enemies[0]; state = 'play'; const a = [q.trait, q.loot, near(q.loseT, t), near(q.x, x, 1), run.met.length > 0], d0 = D(q); run1(0.5, all1); a.push(D(q) > d0 + 30); const old = clone(s); delete old.run.met; for (const v of old.enemies) { delete v.trait; delete v.loot; delete v.loseT; } unpackRun(old); state = 'play'; run1(0.2, all1); render(1000, 0.016); a.push(enemies[0].elite, traitsOf(enemies[0]).length, run.met); o.keep = a.join(); }
      // 絵があっても無くても、描いて止まらない
      const names = ['fx_trait', 'fx_lead', 'fx_rally', 'fx_split', 'fx_mote', 'fx_loot'], draw = () => { room(); const e = put('ghoul', 60, 0, 'chief+thief'); e.loot = 5; e.loseT = 3; put('slime', 90, 20); put('ghoul', -60, 0, 'eater+split'); updateCandle(1 / 60); updateTraits(); const ok = !!eating; for (let i = 0; i < 6; i++) render(1000 + i * 130, 0.1); hitEnemy(enemies[2], 1e9); for (let i = 0; i < 10; i++) { updateFx(1 / 20); render(2000 + i * 50, 0.05); } return ok; };
      o.art = [names.every(k => ART[k] && ART[k].width === SHEETS[k].n * SHEETS[k].w && ART[k].height === SHEETS[k].h), draw()]; const keep = names.map(k => ART[k]); names.forEach(k => delete ART[k]); o.art.push(draw()); names.forEach((k, i) => { ART[k] = keep[i]; }); o.art = o.art.join(); window.update = U; return o;
    });
    check('個性: 精鋭だけが、地下3階から1つ、21階から違う2つを持つ。同じ個性ばかりの階にならない', r.deal === 'OK' && r.even, `${r.deal} ${r.even}`);
    check('個性: 群れの頭は、近くの敵の足を1.25倍、受けるダメージを0.7倍にする。倒すと、率いられた敵が1秒ひるむ', r.chief === 'true,true,true,true,true,true,1,1,0,true,true', r.chief);
    check('個性: 分かれ身は、倒すと小さい3体に分かれる。残りの数に入れず、物を落とさず、壁に埋まらない', r.split === '0,0,3,true,残り 0体,0,0,3,true,3,true', r.split);
    check('個性: 蝋喰いが見えている間だけ、ろうそくが倍の速さで減る。離れると、棒の色も戻る。倒すと、喰った分が戻る', r.eater === '8,4,8,4,4,4,true,true,true,false,true,50,0', r.eater);
    check('個性: 道連れは、倒して0.8秒後に爆発する。離れれば当たらず、周りの敵も巻き込む', r.blast === '1,105,true,true,true,道連れ,0,true,0,0', r.blast);
    check('個性: 灯盗みは欠片を奪って逃げる。倒せば倍になって戻る', r.thief === '16,16,16,true,true,true,32,32', r.thief);
    check('個性: 灯盗みに12秒逃げられると、欠片は戻らない。倒した数にも入らない', r.gone === 'true,484,0,0,0', r.gone);
    check('個性: 欠片が無い時・もう持ち帰りが決まった分・盾で受けた時・駆け抜けた時は、奪われない', r.spare === '0,0,10逃,0,0', r.spare);
    check('個性: 灯盗みは、壁のある階でも遠くへ逃げる', r.route === '12 true', r.route);
    check('個性: 初めて会った個性は、何をするかを1回の挑戦で1度だけ知らせる', r.tell === '1,1,true,空', r.tell);
    check('個性: 中断しても、個性と、逃げている灯盗みはそのまま。前の版の保存でも続けられる', r.keep === 'thief,16,true,true,true,true,true,0,', r.keep);
    check('個性: 札・印・輪・火・袋の絵の大きさが合っている。絵が無くても止まらない', r.art === 'true,true,true', r.art);
    await c.close();
  }

  // 36. 短剣の回り込みと、武器の能力・祭壇での移し替え
  {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, U = update, near = (a, b, q = 0.02) => Math.abs(a - b) <= q, rand = (a => () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; })(36); window.update = () => {}; gainXp = () => {}; combo = () => {};
      const gear = (kind, special = null, il = 10, slot = 'weapon') => { const it = makeItem(il, 0, slot, 'magic'); it.kind = kind; it.name = kind; it.special = special; it.base = slot === 'weapon' ? { atk: 30 } : { hp: 50, def: 5 }; it.aff = {}; if (special) it.name = SPECIALS[special].pre + kind; return it; };
      // 乱数は真ん中の値に止める（会心なし・ぶれなし）
      const scene = (kind, special, foes = []) => { Math.random = rand; startWeapon = kind; startRun(); endFall(); run.pendingLv = 0; run.floor = 12; __blank(map); carve(map, 10, 10, 40, 40); map.rooms = []; map.chests = []; map.stairs = null; map.boss = false; map.spot = null; for (const k of ['open', 'chunks', 'dress', 'face']) delete map[k]; flowFrom = -1; state = 'play'; player.eq = { weapon: gear(kind, special), armor: null, charm: null }; player.bag = []; computeStats(); Object.assign(player, { x: 30 * TILE, y: 30 * TILE, hp: 1000, maxHp: 1000, tipKind: kind }); input.mode = 'touch'; input.atk = false; input.vx = input.vy = 0; drops = []; hazards = []; updateFlow(); Math.random = () => 0.5;
        enemies = foes.map(([x, y = 0, type = 'slime']) => Object.assign(makeEnemy(type, player.x + x, player.y + y, 12), { ang: x > 0 ? Math.PI : 0, aggro: true, spd: 0, hp: 1e6, maxHp: 1e6, touchCd: 1e9, wick: 1 })); return enemies; };
      const lost = e => +((1e6 - e.hp) / player.stats.atk).toFixed(2), go = (n, f) => { for (let i = 0; i < n; i++) { f?.(i); run.savedAt = run.time; U(1 / 60); } }, press = () => { input.atk = false; go(1); input.atk = true; go(1); };
      // 回り込み: 押し直すと背後へ抜け、その場で2倍の突きが入る。1.1秒のあいだは正面を向かれても2倍。次は2.5秒後
      { const [e] = scene('短剣', null, [[90]]); press(); const x = player.x - e.x, a = [x > 30 && x < 60, lost(e), player.iframes > 0.2]; e.ang = angTo(e, player); player.atkCd = 0; swing(); a.push(near(lost(e), 2.8, 0.01)); input.atk = false; go(70); e.ang = angTo(e, player); e.kx = e.ky = 0; e.x = player.x - 45; const b = lost(e); player.atkCd = 0; swing(); a.push(+(lost(e) - b).toFixed(2)); const x1 = player.x; go(40); press(); a.push(player.x === x1); input.atk = false; go(60); press(); a.push(player.x < e.x); o.slip = a.join(); }
      { const at = (foes, f = () => {}) => { const L = scene('短剣', null, foes); f(L); const x = player.x; press(); return [player.x !== x, player.braceT > 0].join('/'); }; o.slipNot = [at([[200]]), at([]), at([[90]], () => { for (let y = 0; y < map.H; y++) map.t[y * map.W + 31] = 0; }), at([[90]], L => { L[0].state = 'statue'; }), at([[90]], () => { player.restT = 0.3; })].join(); const [e] = scene('短剣', null, [[90]]); for (let y = 0; y < map.H; y++) for (let x = 33; x < map.W; x++) map.t[y * map.W + x] = 0; press(); o.slipWall = [[-1, -1], [1, 1], [-1, 1], [1, -1]].every(([i, j]) => !isWallP(player.x + i * 13, player.y + j * 13)) && player.x !== 30 * TILE; scene('大剣', null, [[90]]); const x = player.x; press(); o.slipOther = player.x === x; }
      // 落ち方: 武器の16%に、その種類の能力が付き、攻撃力は8割。レジェンドと、武器のほかには付かない
      { scene('大剣'); Math.random = rand; let n = 0, w = 0, bad = 0; const seen = new Set(); for (let i = 0; i < 6000; i++) { const it = makeItem(20), q = it.special && SPECIALS[it.special], v = q && !q.set && q; if (it.slot === 'weapon' && it.rarity !== 'legend') { w++; if (v) { n++; seen.add(it.special); const top = (5 + 20 * 2.3) * WEAPON_BASES.find(b => b.name === it.kind).atk * rarityOf(it).mul * 0.8; if (v.kind !== it.kind || !it.name.startsWith(v.pre) || it.base.atk > top * 1.11 || it.base.atk < top * 0.89) bad++; } } else if (v && v.kind) bad++; } for (let i = 0; i < 300; i++) if (SPECIALS[makeItem(20, 0, 'weapon', 'legend').special].kind || makeItem(20, 0, 'weapon', 'rare').special) bad++; o.drop = [near(n / w, 0.16, 0.025), seen.size, bad].join(); }
      // 能力の中身
      { const [e] = scene('短剣', 'relay', [[45]]); e.hp = 1; e.ang = 0; run.candle.left = 30; swing(); const a = [run.candle.left > 32.4 && run.candle.left < 33.2]; const [f] = scene('短剣', 'relay', [[45]]); f.hp = 1; run.candle.left = 30; swing(); a.push(near(run.candle.left, 30.8, 0.01)); const [g] = scene('短剣', 'relay', [[45]]); g.hp = 1; g.ang = 0; map.boss = true; run.candle.left = 30; swing(); a.push(run.candle.left); o.relay = a.join(); }
      { const [e] = scene('短剣', 'pin', [[45]]); e.ang = 0; swing(); const a = [e.stunT]; e.stunT = 0; e.ang = 0; swing(); a.push(e.stunT); run.time += 4.1; swing(); a.push(e.stunT); const [f] = scene('短剣', 'pin', [[45]]); swing(); a.push(f.stunT); o.pin = a.join(); }
      { const parry = sp => { const [e] = scene('片手剣', sp, [[45]]); press(); const own = lost(e); damagePlayer(200, e.x, e.y); input.atk = false; go(2); return [+((lost(e) - own) * player.stats.atk).toFixed(0), e]; }; const n = parry(null)[0], m = parry('mirror')[0]; o.mirror = [near(m - n, 600, 2), player.stats.specials.mirror]; const [e] = scene('片手剣', 'mirror', [[200]]); press(); eshots.push({ x: player.x + 12, y: player.y, vx: -200, vy: 0, r: 8, dmg: 100, life: 2, color: '#fff', lift: 0 }); input.atk = false; go(40); o.mirror.push(near(lost(e) * player.stats.atk, 300 + 1.4 * player.stats.atk, 3)); o.mirror = o.mirror.join(); }
      { const [e] = scene('片手剣', 'echo', [[45]]), v0 = aspdNow(); press(); damagePlayer(10, e.x, e.y); input.atk = false; go(2); const a = [near(aspdNow() / v0, 1.5)]; go(170); a.push(aspdNow() > v0 * 1.4); go(15); a.push(near(aspdNow() / v0, 1)); o.echo = a.join(); }
      { const hit = (left, boss, sp = 'burnout') => { const [e] = scene('戦斧', sp, [[45]]); run.candle.left = left; map.boss = !!boss; slam(1); return lost(e); }; const b = hit(50, false, null); o.burn = [hit(50), hit(25), hit(0.01), hit(50, true)].map(v => +(v / b).toFixed(2)).join(); }
      { const [e, f] = scene('戦斧', 'quake', [[45], [400]]); slam(0.5); const a = [hazards.length]; slam(1); const b = lost(e), c0 = slamAt(0); a.push(hazards.length, hazards.every(h => h.k === 'trail' && Math.hypot(h.x - c0.x, h.y - c0.y) + h.r <= slamRange(1) * 1.03)); for (let i = 0; i < 200; i++) { run.time += 1 / 60; updateHazards(1 / 60); } a.push(+(lost(e) - b).toFixed(1), lost(f), hazards.length); o.quake = a.join(); }
      { const hit = n => { const [e] = scene('大剣', 'stride', [[45]]); player.chainN = n; player.chainT = 9; swing(); return lost(e) / 1.5; }; o.stride = [0, 10, 50, 90].map(n => +hit(n).toFixed(2)).join(); }
      { const hit = (foes, sp = 'reap') => { const L = scene('大剣', sp, foes); swing(); go(45); return L.map(e => +(lost(e) / 1.5).toFixed(2)).join('/'); }; o.reap = [hit([[50], [50, 30], [50, -30]]), hit([[50], [50, 30]]), hit([[50], [50, 30], [50, -30]], null)].join(); }
      // 祭壇: 移せる能力が無ければ、そのままカード。あれば選ぶ画面
      const altar = (setup) => { scene('短剣'); map.spot = { k: 'altar', x: player.x, y: player.y, room: null }; map.road = 'altar'; setup(); computeStats(); player.hp = player.maxHp; useSpot(); }, paid = () => player.hp === player.maxHp ? 0 : player.maxHp - player.hp === Math.round(player.maxHp / 2) ? '半分' : player.hp, pickN = i => { cardsAt = -1e9; chooseRoad(i); };
      altar(() => { player.bag = [gear('短剣'), gear('大剣', 'reap')]; }); o.altarCard = [state, run.pendingLv, paid(), map.spot].join();
      altar(() => { player.eq.weapon = gear('短剣', 'relay', 5); player.bag = [gear('短剣', null, 20), gear('大剣', null, 20), gear('短剣', 'pin', 8)]; player.bag[0].base.atk = 90; }); o.altar = [state, roadOpts.map(v => v.n).join('/'), paid()]; pickN(1); o.altar.push(state, roadOpts.map(v => v.n).join('/'), paid()); { const strong = player.bag[0]; pickN(0); o.altar.push(state, player.eq.weapon === strong, strong.special, strong.name, strong.base.atk, player.bag.map(v => v.name).join('/'), paid(), map.spot, player.stats.specials.relay); } o.altar = o.altar.join();
      altar(() => { player.eq.weapon = gear('短剣', null, 20); player.bag = [gear('短剣', 'pin', 5)]; }); pickN(1); pickN(0); o.altarBag = [player.eq.weapon.special, player.bag.length, paid()].join();
      altar(() => { player.eq.armor = gear('革の胴着', 'thunder', 5, 'armor'); player.bag = [gear('板金鎧', 'ember', 9, 'armor'), gear('短剣', null, 9)]; }); o.altarSlot = [roadOpts.map(v => v.n).join('/')]; pickN(1); o.altarSlot.push(roadOpts.map(v => v.n + (v.risk ? '×' : '')).join('/')); pickN(0); o.altarSlot.push(player.eq.armor.name, player.eq.armor.special, player.bag.map(v => v.name).join('/')); o.altarSlot = o.altarSlot.join();
      altar(() => { player.bag = [gear('短剣', 'pin', 5)]; }); closeRoads(); o.altarQuit = [state, paid(), !!map.spot].join(); useSpot(); pickN(0); o.altarQuit += ',' + [run.pendingLv, map.spot].join();
      // まとめて分解しても、能力つきは残る。強さの印には数えない。印・専用の絵・説明が出る。初めて拾った時だけ、中身を知らせる
      { scene('短剣'); player.eq.weapon.base.atk = 99; player.bag = [gear('短剣', 'pin', 3), gear('短剣', null, 3), gear('革の胴着', 'ember', 3, 'armor')]; player.eq.armor = gear('板金鎧', null, 30, 'armor'); player.eq.armor.base = { hp: 9999 }; state = 'play'; openBag(); const mark = [...document.querySelectorAll('#cells .mei')].length; $('btnScrapAll').click(); selectItem({ where: 'bag', i: 0 }); o.bag = [mark, player.bag.map(v => v.name).join('/'), /縫い止める/.test($('detail').textContent) && /ほかの短剣へ移せる/.test($('detail').textContent), itemIcon(player.bag[0]).src.endsWith('icon_mei_pin.png'), itemScore(gear('短剣', 'pin')) === itemScore(gear('短剣'))]; closeBag(); $('toasts').textContent = ''; run.met = ''; toastItem(gear('大剣', 'reap'), '拾った'); toastItem(gear('大剣', 'reap'), '拾った'); o.bag.push(($('toasts').textContent.match(/もう1回薙ぎ払う/g) || []).length); o.bag = o.bag.join(); }
      // 中断しても残る
      { scene('大剣', 'reap'); player.bag = [gear('戦斧', 'quake')]; const s = clone(packRun()); scene('短剣'); unpackRun(s); const a = [player.eq.weapon.special, player.stats.specials.reap, player.bag[0].special]; s.player.eq.weapon.special = 'むかしの能力'; unpackRun(s); a.push(player.eq.weapon.special); o.keep = a.join(); state = 'play'; }
      // 絵があっても無くても、描いて止まらない
      const names = ['fx_mei', ...Object.values(SPECIALS).filter(v => v.icon).map(v => 'icon_' + v.icon)], draw = () => { const L = scene('短剣', 'relay', [[90]]); drops = [{ x: player.x + 40, y: player.y, t: 1, vy: 0, item: gear('大剣', 'stride') }]; press(); play('fx_mei', player.x, player.y, { max: 0.8 }); for (let i = 0; i < 12; i++) { go(1); render(1000 + i * 60, 0.06); } openBag(); closeBag(); return 1; }; const size = names.every(k => ART[k] && ART[k].height === (k === 'fx_mei' ? 96 : 32) && ART[k].width === (k === 'fx_mei' ? 672 : 32)); o.art = [names.length, size, draw()]; const keep = names.map(k => ART[k]); names.forEach(k => delete ART[k]); o.art.push(draw()); names.forEach((k, i) => { ART[k] = keep[i]; }); o.art = o.art.join(); Math.random = rand; window.update = U; return o;
    });
    check('短剣: 攻撃ボタンを押し直すと、近くの敵の背後へ回り込み、1.1秒のあいだは2倍で突ける。次は2.5秒後', r.slip === 'true,1.4,true,true,0.7,true,true', r.slip);
    check('短剣: 遠い敵・壁の向こう・石像には回り込まず、待ち時間も使わない。壁には埋まらない', r.slipNot === 'false/false,false/false,false/false,false/false,false/false' && r.slipWall && r.slipOther, J([r.slipNot, r.slipWall, r.slipOther]));
    check('能力: 落ちた武器の16%に、その種類の能力が付き、攻撃力は8割になる。8種類とも出る', r.drop === 'true,8,0', r.drop);
    check('能力: 灯継ぎは、背中を突いて倒すとろうそくが2秒延びる。正面からと主の間では延びない', r.relay === 'true,true,30', r.relay);
    check('能力: 縫い針は、背中を突くと1秒止める。同じ敵には4秒に1回', r.pin === '1,0,1,0', r.pin);
    check('能力: 鏡は、受けるはずだったダメージの3倍を足して返す（弾でも）', r.mirror === 'true,true,true', r.mirror);
    check('能力: 鳴り子は、はじいてから3秒、攻撃が1.5倍速い', r.echo === 'true,true,true', r.echo);
    check('能力: 燃え尽きは、ろうそくが短いほど強く、尽きる寸前で2倍、主の間で1.5倍', r.burn === '1,1.5,2,1.5', r.burn);
    check('能力: 地割りは、ためきった時だけ跡が3秒燃える。離れた敵は燃えない', r.quake === '0,6,true,1.6,0,0', r.quake);
    check('能力: 連なりは、連鎖1つごとに1%、50%まで増える', r.stride === '1,1.1,1.5,1.5', r.stride);
    check('能力: 刈り取りは、3体以上に当てるともう1回薙ぐ', r.reap === '2/2/2,1/1,1/1/1', r.reap);
    check('祭壇: 移せる能力が無ければ、今までどおりカードが1枚', r.altarCard === 'play,1,半分,', r.altarCard);
    check('祭壇: 能力を強い武器へ移せる。元の武器は消え、HPを半分捧げ、祭壇も消える。種類の違う武器へは移せない', r.altar === 'road,祭壇の恵み/灯継ぎの短剣/縫い針の短剣,0,road,短剣/縫い針の短剣,0,play,true,relay,灯継ぎの短剣,90,大剣/縫い針の短剣,半分,,true', r.altar);
    check('祭壇: 持ち物の能力を、身に着けている武器へ移せる', r.altarBag === 'pin,0,半分', r.altarBag);
    check('祭壇: レジェンドの効果も、同じ枠の装備へ移せる。前の能力は消える', r.altarSlot === '祭壇の恵み/雷鳴の革の胴着/残り火の板金鎧,残り火の板金鎧×,雷鳴の板金鎧,thunder,短剣', r.altarSlot);
    check('祭壇: やめれば何も減らず、祭壇も残る', r.altarQuit === 'play,0,true,1,', r.altarQuit);
    check('能力: まとめて分解しても残り、強さの印には数えず、印と専用の絵と説明が出る。中身の知らせは1度だけ', r.bag === '2,縫い針の短剣/残り火の革の胴着,true,true,true,1', r.bag);
    check('能力: 中断しても残る。知らない能力の保存でも続けられる', r.keep === 'reap,true,quake,', r.keep);
    check('能力: 武器の絵と光の大きさが合っている。絵が無くても止まらない', r.art === '9,true,1,1', r.art);
    await c.close();
  }

  // 37. セット装備: 出方・そろえた時の効き目・祭壇で移せない・画面・分解・中断と続き
  {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}, near = (a, b, q = 0.02) => Math.abs(a - b) <= q, rand = (a => () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; })(37); window.update = () => {}; gainXp = () => {}; combo = () => {};
      const BASE = { weapon: ['片手剣', { atk: 30 }], armor: ['鎖帷子', { hp: 100, def: 10 }], charm: ['指輪', { crit: 0.1 }] }, gear = (slot, set, k = 1, kind = BASE[slot][0]) => { const it = makeItem(10, 0, slot, 'magic'); it.kind = kind; it.base = Object.fromEntries(Object.entries(BASE[slot][1]).map(([a, v]) => [a, v * k])); it.aff = {}; it.special = set ? 'set_' + set : null; it.name = (set ? SPECIALS[it.special].pre : '') + kind; return it; };
      const wear = (set, n) => { ['weapon', 'armor', 'charm'].forEach((s, i) => { player.eq[s] = gear(s, i < n ? set : null); }); computeStats(); }, scene = (set, n, f = 12) => { Math.random = rand; startRun(); endFall(); run.pendingLv = 0; run.floor = f; __blank(map); carve(map, 10, 10, 40, 40); map.rooms = []; map.chests = []; map.stairs = null; map.boss = false; map.spot = null; map.road = 'plain'; for (const k of ['open', 'chunks', 'dress', 'face']) delete map[k]; flowFrom = -1; state = 'play'; player.eq = { weapon: null, armor: null, charm: null }; player.bag = []; wear(set, n); Object.assign(player, { x: 30 * TILE, y: 30 * TILE, hp: player.maxHp, iframes: 0, wick: 1 }); run.candle = { left: 50, next: 1e9, told: 2 }; enemies = []; drops = []; hazards = []; fx = []; input.mode = 'touch'; updateFlow(); Math.random = () => 0.5; };
      const foe = (x = 45, aggro = true, type = 'slime') => { const e = Object.assign(makeEnemy(type, player.x + x, player.y, 12), { aggro, ang: Math.PI, hp: 1e6, maxHp: 1e6, wick: 1 }); enemies.push(e); return e; }, hit = (e, m = 1) => { const h = e.hp; hitEnemy(e, m, { kb: 0 }); return +((h - e.hp) / player.stats.atk).toFixed(2); };
      // 出方: 2割に印が付く。集めている組の、まだ無い枠の物が多い。性能は変わらない。レジェンドと、能力つきには付かない。主は必ず1つ落とす
      { scene(null, 0); Math.random = rand; let n = 0, all = 0, bad = 0; const c = {}; for (let i = 0; i < 6000; i++) { const it = makeItem(20), q = it.special && SPECIALS[it.special]; if (it.rarity === 'legend') { if (q.set) bad++; continue; } if (q && q.kind) continue; all++; if (q) { n++; c[q.set] = (c[q.set] || 0) + 1; if (!it.name.startsWith(SETS[q.set].name)) bad++; } } const v = Object.values(c); o.drop = [near(n / all, 0.2, 0.02), v.length === 4 && Math.min(...v) > Math.max(...v) * 0.7, bad];
        scene('hush', 1); Math.random = rand; let a = 0, b = 0; for (let i = 0; i < 1500; i++) if (putSet(makeItem(20, 0, 'armor', 'rare')).special === 'set_hush') a++; for (let i = 0; i < 1500; i++) if (putSet(makeItem(20, 0, 'weapon', 'rare')).special === 'set_hush') b++; o.drop.push(near(a / 1500, 0.85, 0.04), near(b / 1500, 0.25, 0.04)); const it = makeItem(20, 0, 'armor', 'rare'), hp = it.base.hp; putSet(it); o.drop.push(it.base.hp === hp);
        scene(null, 0); Math.random = rand; let boss = 0; for (let i = 0; i < 30; i++) { drops = []; map.boss = true; map.arena = { cx: 30, cy: 30 }; const e = makeBoss(5, player.x, player.y); killEnemy(e); if (drops.some(d => d.item && d.item.special && SPECIALS[d.item.special].set)) boss++; } o.drop.push(boss); o.drop = o.drop.join(); calm = 0; gaze = null; }
      // そろえた数: 2つで攻撃とHPが10%、3つで25%。違う組を混ぜても効かない
      { const v = [0, 1, 2, 3].map(n => { scene('swarm', n); return [player.stats.atk, player.maxHp]; }); o.power = v.map(([a, h]) => (a / v[0][0]).toFixed(2) + '/' + (h / v[0][1]).toFixed(2)).join(); scene('swarm', 1); player.eq.armor = gear('armor', 'hunt'); player.eq.charm = gear('charm', 'blood'); computeStats(); o.power += ',' + (player.stats.atk / v[0][0]).toFixed(2); }
      // 灯狩り
      { const burn = n => { scene('hunt', n); run.candle.left = 40; for (let i = 0; i < 600; i++) updateCandle(1 / 60); return +(40 - run.candle.left).toFixed(1); }; o.hunt = [burn(1), burn(2)]; const ghost = (n, hunts) => { scene('hunt', n); run.hunts = hunts; const e = callHunter(), a = hit(Object.assign(e, { hp: 1e6, maxHp: 1e6 })), b = hit(foe()); return a + '/' + b; }; o.hunt.push(ghost(2, 2), ghost(3, 0), ghost(3, 2)); const legend = n => { scene('hunt', n); const e = callHunter(); e.hp = 1; hitEnemy(e, 5); return drops.filter(d => d.item && d.item.rarity === 'legend').length; }; o.hunt.push(legend(2), legend(3)); o.hunt = o.hunt.join(); }
      // 群れ喰い
      { const t = (n, k) => { scene('swarm', n); chainUp(false); const a = player.chainT; player.chainN = k; return [a, chainTier(), +(aspdNow() / player.stats.aspd).toFixed(2)].join('/'); }; o.swarm = [t(1, 60), t(2, 60), t(3, 24), t(3, 60), t(3, 200)].join(); }
      // 忍び灯: 灯を絞っている間だけ。半分を切っても寄ってこない。気づいていない敵に4倍、倒すとHPが3%戻る
      { const see = (n, w, d) => { scene('hush', n); player.wick = w; const e = foe(d, false); e.idleA = null; e.st = 9; e.wick = null; updateEnemies(1 / 60); return e.aggro; }; o.hush = [see(1, 0, 110), see(2, 0, 110), see(2, 1, 160), see(2, 0, 60)]; const call = n => { scene('hush', n); player.wick = 0; const e = foe(400, false); run.candle.left = 20; updateCandle(1 / 60); return e.aggro; }; o.hush.push(call(1), call(2)); scene('hush', 3); const a = hit(foe(45, false)), b = hit(foe()); player.hp = player.maxHp * 0.5; const h = player.hp, e = foe(45, false); e.hp = 1; hitEnemy(e, 1); const up = (player.hp - h) / player.maxHp; const f = foe(); f.hp = 1; const h2 = player.hp; hitEnemy(f, 1); o.hush.push(a, b, near(up, 0.03, 0.002), player.hp === h2); scene('hush', 2); o.hush.push(hit(foe(45, false))); o.hush = o.hush.join(); }
      // 血の巡礼
      { const low = (n, k) => { scene('blood', n); player.hp = player.maxHp * k; return hit(foe()); }; o.blood = [low(1, 0.4), low(2, 0.4), low(2, 0.6)]; const cost = n => { scene('blood', n); return +(altarCost() / player.maxHp).toFixed(2); }; o.blood.push(cost(2), cost(3)); const road = n => { scene('blood', n); Math.random = rand; let k = 0, same = 0; for (let i = 0; i < 400; i++) { const L = rollRoads(); if (L.includes('altar')) k++; if (new Set(L).size !== 3) same++; } return near(k / 400, n > 2 ? 1 : 0.43, n > 2 ? 0 : 0.1) + '/' + same; }; o.blood.push(road(2), road(3)); map.road = 'altar'; o.blood.push(rollRoads().includes('altar')); o.blood = o.blood.join(); }
      // 祭壇でも移せない（ほかの能力は移せる）。移した先がセットなら、印は消える
      { scene('hunt', 2); map.spot = { k: 'altar', x: player.x, y: player.y, room: null }; player.bag = [gear('armor', null), gear('weapon', null)]; useSpot(); o.altar = [state, run.pendingLv]; scene('hunt', 1); map.spot = { k: 'altar', x: player.x, y: player.y, room: null }; const w = gear('weapon', null); w.special = 'echo'; player.bag = [w]; useSpot(); o.altar.push(roadOpts.length); cardsAt = -1e9; chooseRoad(1); o.altar.push(roadOpts[0].risk); cardsAt = -1e9; chooseRoad(0); o.altar.push(player.eq.weapon.special, JSON.stringify(player.stats.sets)); o.altar = o.altar.join(); }
      // 知らせ: そろった時だけ。付け直しても、同じ数なら出ない。続きから始めた時も出ない
      { scene('swarm', 1); $('toasts').textContent = ''; const say = () => { const t = ($('toasts').textContent.match(/つそろった|群れ喰い [23]つ/g) || []).join('|'); $('toasts').textContent = ''; return t || '-'; }; computeStats(); const a = [say()]; player.eq.armor = gear('armor', 'swarm'); computeStats(); a.push(say()); computeStats(); a.push(say()); player.eq.charm = gear('charm', 'swarm'); computeStats(); a.push(say()); const s = clone(packRun()); unpackRun(s); a.push(say(), player.stats.sets.swarm); state = 'play'; o.tell = a.join(); }
      // 画面: そろえ具合と、あと1つで何が起きるか。印と専用の絵。分解は、同じ組の同じ枠でいちばん良い1つと、古すぎない物だけ残す
      { scene('blood', 2); player.bag = [gear('charm', 'hunt'), gear('weapon', 'hush')]; state = 'play'; openBag(); const t = [...document.querySelectorAll('.setline')].map(v => v.textContent).join(); o.bag = [/^血の巡礼 2\/3攻撃とHP\+10%/.test(t) && /あと1つで：攻撃とHP\+25%。祭壇/.test(t), [...document.querySelectorAll('#cells .mei.set')].map(v => v.style.getPropertyValue('--n')).join('/')]; selectItem({ where: 'bag', i: 0 }); const d = $('detail').textContent; o.bag.push(/セット「灯狩り」/.test(d) && /3つ：攻撃とHP\+25%。灯狩りに/.test(d) && !/祭壇で/.test(d), itemIcon(player.bag[0]).src.endsWith('icon_set_hunt_charm.png'), itemIcon(player.bag[1]).src.endsWith('icon_sword.png')); closeBag();
        scene(null, 0); player.eq.armor = gear('armor', null, 3); player.eq.weapon = gear('weapon', null, 3); computeStats(); const A = gear('armor', 'hunt', 2), B = gear('armor', 'hunt', 1.8), C = gear('armor', 'swarm', 1), D = gear('weapon', 'hush', 2, '大剣'), E = gear('weapon', 'hush', 1.9), F = gear('charm', 'hunt'); player.bag = [A, B, C, D, E, F]; $('btnScrapAll').click(); o.scrap = [A, B, C, D, E, F].map(v => player.bag.includes(v) ? '残' : '分').join(''); state = 'play'; }
      // 絵が無くても止まらない
      { const names = ['fx_set', ...SET_KEYS.flatMap(k => ['icon_set_' + k + '_armor', 'icon_set_' + k + '_charm'])], draw = () => { scene('hush', 1); player.eq.armor = gear('armor', 'hush'); computeStats(); drops = [{ x: player.x + 30, y: player.y, t: 1, vy: 0, item: gear('charm', 'hunt') }]; for (let i = 0; i < 10; i++) { updateFx(0.05); render(1000 + i * 60, 0.06); } openBag(); closeBag(); return 1; }; o.art = [names.every(k => ART[k] && ART[k].height === (k === 'fx_set' ? 128 : 32) && ART[k].width === (k === 'fx_set' ? 896 : 32)), draw()]; const keep = names.map(k => ART[k]); names.forEach(k => delete ART[k]); o.art.push(draw()); names.forEach((k, i) => { ART[k] = keep[i]; }); o.art = o.art.join(); } Math.random = rand; return o;
    });
    check('セット: 落ちた装備の2割に印が付き、集めている組のまだ無い枠が多く出る。性能は同じで、主は必ず1つ落とす', r.drop === 'true,true,0,true,true,true,30', r.drop);
    check('セット: 2つで攻撃とHPが10%、3つで25%増える。違う組を混ぜても増えない', r.power === '1.00/1.00,1.00/1.00,1.10/1.10,1.25/1.25,1.00', r.power);
    check('セット: 灯狩りは、ろうそくの減りが3割遅い。3つで灯狩りに2倍、1体倒すごとに15%強くなり、レジェンドが2つ落ちる', r.hunt === '10,7,1/1,2/1,2.6/1.3,1,2', r.hunt);
    check('セット: 群れ喰いは、連鎖が2秒長く続く。3つで上限が10段、伸びが2倍', r.swarm === '4/5/1.15,6/5/1.15,6/4/1.24,6/10/1.6,6/10/1.6', r.swarm);
    check('セット: 忍び灯は、灯を絞っている間ほとんど気づかれない。3つで、気づいていない敵に4倍、そのまま倒すとHPが3%戻る', r.hush === 'true,false,true,true,true,false,4,1,true,true,1', r.hush);
    check('セット: 血の巡礼は、HPが半分以下で1.5倍。3つで祭壇の代償が半分、祭壇の道が必ず出る（続けては出ない）', r.blood === '1,1.5,1,0.5,0.25,true/0,true/0,false', r.blood);
    check('セット: 印は祭壇でも移せない。能力をセットの装備へ移すと、印は消える', r.altar === 'play,1,2,セット「灯狩り」ではなくなる,echo,{}', r.altar);
    check('セット: 2つ目・3つ目がそろった時だけ知らせる。続きから始めても出ない', r.tell === '-,群れ喰い 2つ,-,群れ喰い 3つ,-,3', r.tell);
    check('セット: バッグに、そろえ具合とあと1つで起きることが出る。印と専用の絵も出る', r.bag.join() === 'true,0/2,true,true,true', r.bag.join());
    check('セット: まとめて分解すると、同じ組の同じ枠はいちばん良い1つだけ残り、古すぎる物は残らない', r.scrap === '残分分分残残', r.scrap);
    check('セット: 絵の大きさが合っている。絵が無くても止まらない', r.art === 'true,1,1', r.art);
    await c.close();
  }

  check('ブラウザのエラーが出ていない', pageErrors.length === 0, pageErrors.slice(0, 3).join(' / '));
  await browser.close();

  const ng = results.filter(r => !r.ok).length;
  console.log(`\n${results.length} 項目中 NG ${ng}`);
  if (SHOTS) console.log(`画面写真: ${TMP}`);
  else fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(ng ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
