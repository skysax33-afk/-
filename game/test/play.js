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
  + '</head><body>' + fs.readFileSync(GAME, 'utf8') + '</body></html>');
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
      const ally = spawn('slime', spot(pr, 45), 14); ally.hp = ally.maxHp * 0.3; ally.spd = 0; // 歩いて回復の範囲から出ないようにする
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
    check('記録: 2つのタブで開いても、二重に増えず買った強化も消えない', b1.shards === 300 && a1.shards === 480 && a1.runs === 1 && a1.hp === 1, `後のタブ ${J(b1)} → 先のタブ ${J(a1)}`);
    await c.close();
  }
  {
    let cloud = null;
    const device = async (legacy) => {
      const c = await browser.newContext();
      await c.exposeFunction('__cloudGet', () => cloud);
      await c.exposeFunction('__cloudSet', o => { cloud = o; });
      await c.addInitScript(old => {
        if (old && !localStorage.getItem('lantern-labyrinth-save-v1')) localStorage.setItem('lantern-labyrinth-save-v1', JSON.stringify(old));
        window.claude = { use: async n => n === 'user' ? { id: async () => 'u1' } : { doc: () => ({
          get: async () => { const v = await window.__cloudGet(); return { exists: !!v, data: () => v, metadata: { fromCache: !!window.__stale } }; },
          set: async o => { await window.__cloudSet(o); },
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
    check('記録: 2台で別々に買った強化が、どちらも残る', cloud.shards === 560 && cloud.up.hp === 1 && cloud.up.atk === 1, J(cloud));
    await pc.reload(); await pc.waitForTimeout(300); await phone.reload(); await phone.waitForTimeout(300);
    const r1 = await rec(pc), r2 = await rec(phone);
    check('記録: 2台とも開き直すと同じ記録になり、増えも減りもしない', J(r1) === J(r2) && r1.shards === 560 && r1.runs === 2 && cloud.shards === 560, `${J(r1)} / ${J(r2)}`);
    // クラウドが古い控えしか返さないときは書き込まず、つながったら足す
    await pc.evaluate(() => { window.__stale = true; }); await finish(pc, 40); await pc.waitForTimeout(150);
    const held = cloud.shards, note = await pc.evaluate(() => $('syncNote').textContent);
    await pc.evaluate(() => { window.__stale = false; saveMeta(); }); await pc.waitForTimeout(150);
    check('記録: クラウドを確かめられない間は上書きせず、後で足す', held === 560 && note === 'この端末に保存' && cloud.shards === 600, `その間 ${held}・表示「${note}」→ 後 ${cloud.shards}`);
    // 直す前の版で保存した端末（合わせた記録なし）は、今までどおり新しい方を使う
    const old = await device({ v: 1, shards: 90, up: {}, best: 3, runs: 1, kills: 5, bosses: 0, updatedAt: 1000 });
    const r3 = await rec(old);
    check('記録: 前の版の古い保存が残る端末でも、クラウドの記録を使い二重に足さない', r3.shards === 600 && cloud.shards === 600, J(r3));
    // 残り1段の強化を両方で買ったら、余分に払った欠片を返す
    const refund = await pc.evaluate(() => { const cost = upCost(UPGRADES.find(u => u.key === 'revive'), 0), b = defaultMeta(); b.shards = 5000; const x = clone(b), y = clone(b); for (const o of [x, y]) { o.shards -= cost; o.up.revive = 1; } const m = mergeMeta(x, b, y); return { shards: m.shards + cost, revive: m.up.revive }; });
    check('記録: 両方で買って上限を超えた分は欠片で返す', refund.shards === 5000 && refund.revive === 1, J(refund));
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
      const arts = new Set(Object.values(ART)), hero = new Set([ART.player, ART.player_front, ART.player_back]); // 灯守りの絵が1枚だけ描かれること。ほかの絵（階段・宝箱など）は迷宮の形で数が変わる
      let n = 0, all = 0; const org = ctx.drawImage; ctx.drawImage = function (im, ...a) { if (hero.has(im)) n++; if (arts.has(im)) all++; return org.call(this, im, ...a); };
      render(performance.now(), 0); const withArt = n; all = 0;
      const keep = { ...ART }; for (const k in ART) delete ART[k];
      let error = null; try { for (const a of [0, 1.6, 3.1, -1.6]) { player.face = a; render(performance.now(), 0); } } catch (e) { error = String(e); }
      const without = all; Object.assign(ART, keep); delete ctx.drawImage; return { withArt, without, error };
    });
    check('絵: 画面に絵で描き、絵が無いときは図形で描いてエラーなし', drawn.withArt === 1 && drawn.without === 0 && !drawn.error, J(drawn));
    await c.close();
  }
  // 11. 敵の絵: 実際の動きに合うコマを出し、当たると白く光り、倒れた姿を少し残す
  {
    const c = await browser.newContext(), p = await openGame(c);
    const r = await p.evaluate(() => {
      const o = {}; startRun(); input.mode = 'touch';
      map.t.fill(0); carve(map, 18, 18, 24, 24); map.start = { x: 30.5 * TILE, y: 30.5 * TILE }; flowFrom = -1; // 部屋の広さに左右されないよう、広い床の真ん中で確かめる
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
      const arcs = q => { const a = [], org = ctx.arc; ctx.arc = function (x, y, r, s, e2) { a.push([r, +((s + e2) / 2).toFixed(2)]); return org.call(this, x, y, r, s, e2); }; try { drawEnemy(q, 0); } finally { delete ctx.arc; } return JSON.stringify(a); };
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
      q = spawnAt('sentinel', 90); q.ang = -1.2; const sh = JSON.parse(arcs(q)); o.shield = `${sh.length} ${sh[0]?.[1]}`;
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
      { q = spawnAt('statue', 0, 90); q.ang = -1.57; const wide = [], org = ctx.arc; q.state = 'wind'; ctx.arc = function (x, y, r2, s2, e2) { wide.push([r2, +s2.toFixed(2), +e2.toFixed(2)]); return org.call(this, x, y, r2, s2, e2); }; try { drawEnemy(q, 0); } finally { delete ctx.arc; } q.state = 'idle'; o.statueArc = `${JSON.stringify(wide)} ${arcs(q)}`; }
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
    check('敵の絵: 影法師は、現れてから斬るまでの間だけ、斬る向きを弧で示す', r.shadeArc === '[[25,-1.57]] []', r.shadeArc);
    check('敵の絵: 影法師は、床に埋もれないように細くふちどり、消える間は外す', r.shadeRim === '他他他絵 他他他絵 絵 絵 1', r.shadeRim);
    check('敵の絵: 影法師は倒れると、霧になって散る', r.shadeDown === 6, String(r.shadeDown));
    check('敵の絵: 騎士像は、離れている間は像のまま動かず、近づくと 起動→構え→攻撃 と変わる', r.statueSize === '672x96' && r.statueStill === '0' && /^12?45/.test(r.statue) && / 当たり5$/.test(r.statue), `${r.statueSize} 像${r.statueStill} ${r.statue}`);
    check('敵の絵: 騎士像は斬られると起き、斬られても体は動じず白く光るだけ', J(r.statueHit) === '[1,2,"白"]', J(r.statueHit));
    check('敵の絵: 騎士像は左右の足を入れ替えて歩く', r.statueWalk === '23', r.statueWalk);
    check('敵の絵: 騎士像は、構えの間だけ、薙ぎ払う範囲の向きを弧で示す', r.statueArc === '[[36,-2.77,-0.37]] []', r.statueArc);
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
    check('敵の絵: 鱗の番兵は、盾の向きを弧で示す', r.shield === '1 -1.2', r.shield);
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
    check('敵の絵: 坑道の亡者は、構えの間だけ引っかく向きを弧で示す', r.arc === '[[26,-1.57]] []', r.arc);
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
      b.hp = 1; fx = []; hitEnemy(b, 1); const v = fx.find(f => f.k === 'corpse'); o.dead = v ? `${v.art} ${v.n} ${v.max}` : 'なし';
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
    check('主の絵: 倒すと立ち姿のまま消えていき、絵が無いときは図形で描く', r.dead === 'boss1_golem 0 1.4' && r.shape === true, J([r.dead, r.shape]));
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
      const o = {}; state = 'play'; enemies = []; map.t.fill(0); carve(map, 18, 18, 24, 24); map.start = { x: 30.5 * TILE, y: 30.5 * TILE }; flowFrom = -1;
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
    const reach = [];
    for (const [width, height] of [[1280, 720], [844, 390], [390, 844]]) {
      const cb = await browser.newContext({ viewport: { width, height } }), b = await openGame(cb);
      await b.evaluate(() => { startRun(); update = () => {}; const it = makeItem(12, 0, 'weapon', 'legend'); it.aff = { crit: 0.06, aspd: 0.08, hp: 25, leech: 0.02 }; player.bag = [it]; openBag(); });
      await b.locator('#cells .cell').first().click();
      reach.push(await b.evaluate(() => { const e = [...document.querySelectorAll('#detail button')].find(v => v.textContent === '装備する'), q = e.getBoundingClientRect(); return q.top >= 0 && q.bottom <= innerHeight && document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2) === e; }));
      if (process.env.BAGSHOT) await b.screenshot({ path: `${process.env.BAGSHOT}/bag_${width}.png` });
      await cb.close();
    }
    check('遊びやすさ: 装備を選ぶと、「装備する」がすぐ押せる所に出る（PC・スマホ横・スマホ縦）', J(reach) === '[true,true,true]', J(reach));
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
      startRun(); window.__upd = update; update = () => {}; map.t.fill(0); carve(map, 18, 18, 24, 24); map.arena = { cx: 30, cy: 30 }; flowFrom = -1;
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
      endRun('retreat'); meta = defaultMeta(); meta.shards = 100; meta.up = { hp: 2, start: 1 }; $('btnResBack').click(); renderBase();
      const at = n => [...document.querySelectorAll('.up')].find(u => u.textContent.includes(n)).querySelector('button'); o.shop = [at('生命の灯').textContent, at('熟練の記憶').disabled]; at('生命の灯').click(); o.shop.push(meta.shards, meta.up.hp, at('生命の灯').disabled);
      return o;
    });
    check('難しさ: 敵のHPと攻撃は、決めた形で階ごとに伸びる', r.curve, J([r.hp, r.dmg].map(a => a.map(v => +v.toFixed(1)))));
    check('難しさ: レベルに要る経験値は、Lv16 までは1.22倍ずつ、その先は1.14倍ずつ増える', r.xp === '12,26,71,236,270,400,1483,5499', r.xp);
    check('難しさ: ふつうの敵の攻撃は1.3倍、精鋭はHP3倍・攻撃1.4倍', r.enemy === '6.72 5.65 3 1.4', r.enemy);
    check('難しさ: 主6体のHPと攻撃は決めた数字で、2周目は1.3倍', r.boss === '855/18.0 1120/20.0 1200/22.0 1350/26.0 1144/20.0 1560/28.0 1112/23.4', r.boss);
    check('難しさ: 吸血の回復は1秒に最大HPの3%まで。上限より少ない回復は減らない', r.leech.every(Boolean) && r.full === '1000 520', J([r.leech, r.full]));
    check('難しさ: 吸血の上限を、カードとバッグに書く（吸血が無いときはバッグに出さない）', r.card === '与えたダメージの2%を回復（1秒に最大HPの3%まで）' && r.note === 'false true', J([r.card, r.note]));
    check('難しさ: 灯台の強化の値段', r.cost === 'hp 20〜2372、atk 20〜2372、def 15〜1360、light 25〜164、luck 40〜640、start 80〜720、shard 50〜800、revive 1000〜1000', J([r.cost, r.total]));
    check('難しさ: 灯台では値段どおりに欠片が減り、足りなければ押せない', J(r.shop) === '["強化する　欠片 58",true,42,3,true]', J(r.shop));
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
      const used = fn => { const u = []; const org = ctx.drawImage; ctx.drawImage = function (im, ...a) { u.push(src(im)); return org.call(this, im, ...a); }; try { fn(); } finally { delete ctx.drawImage; } return u.join(); };
      drops = [{ x: player.x, y: player.y, t: 1, item: player.bag[1] }, { x: player.x, y: player.y, t: 1, item: player.bag[2] }]; o.drop = used(() => drawDrops(0)); ART.icon_sword = keep; o.drop += ' ' + used(() => drawDrops(0)); drops = []; closeBag();
      // 薬・宝箱・階段・灯台の欠片
      o.things = ['item_potion', 'item_chest', 'obj_stairs'].map(k => ART[k] ? `${ART[k].naturalWidth}x${ART[k].naturalHeight}` : 'なし').join(); const purse = document.querySelector('.purse img'); o.purse = `${src(purse)} ${purse?.naturalWidth}`;
      const frames = fn => { const u = []; const org = ctx.drawImage; ctx.drawImage = function (im, ...a) { u.push(`${src(im)}:${a.length > 4 ? a[0] / 48 : ''}`); return org.call(this, im, ...a); }; try { fn(); } finally { delete ctx.drawImage; } return u.join(); };
      const glows = fn => { let n = 0; const org = ctx.createRadialGradient; ctx.createRadialGradient = function (...a) { n++; return org.apply(this, a); }; try { fn(); } finally { delete ctx.createRadialGradient; } return n; };
      map.stairs = { x: player.x, y: player.y + 90 }; const box = { x: player.x + 90, y: player.y, open: false }; map.chests = [box]; drops = [{ x: player.x, y: player.y, t: 1, potion: true }];
      const all = () => frames(() => { drawStairs(0); drawChests(); drawDrops(0); }); o.drawn = all(); const g1 = glows(drawChests); openChest(box); drops = [{ x: player.x, y: player.y, t: 1, potion: true }]; o.opened = `${all()} ${g1}${glows(drawChests)}`;
      const hold = {}; for (const k of ['item_potion', 'item_chest', 'obj_stairs']) { hold[k] = ART[k]; delete ART[k]; } o.noArt = all(); Object.assign(ART, hold); drops = [];
      return o;
    });
    check('置物: 薬・宝箱・階段・灯台の欠片の絵を読み込む', r.things === '32x32,96x48,48x48' && r.purse === 'item_shard.png 32', J([r.things, r.purse]));
    check('置物: 階段・宝箱・薬を絵で描き、箱は開けると中身が見えて、光が消える', r.drawn === 'obj_stairs.png:,item_chest.png:0,item_potion.png:' && r.opened === 'obj_stairs.png:,item_chest.png:1,item_potion.png: 10', J([r.drawn, r.opened]));
    check('置物: 絵が読めないときは、図形で描く', r.noArt === '', r.noArt);
    check('アイコン: 装備の絵12個を読み込む', r.size === '12 32x32', r.size);
    check('アイコン: どの装備にも種類の絵があり、最初の装備は片手剣と外套', r.kind === true && r.kinds === 11 && r.start === '片手剣,灯守りの外套', J([r.kind, r.kinds, r.start]));
    check('アイコン: バッグは種類ごとの絵で、珍しさは枠の色で出す', r.cells === true && r.eqs === 'icon_sword.png,icon_cloak.png,' && r.detail === 'icon_axe.png true', J([r.cells, r.eqs, r.detail]));
    check('アイコン: 絵が読めないときは、文字と図形で出す', r.plain === '剣 false 剣' && r.drop === 'icon_axe.png icon_sword.png,icon_axe.png', J([r.plain, r.drop]));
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
        const o = {}, ups = UPGRADES.map(u => 'icon_up_' + u.key), stats = STAT_CARDS.map(s => 'icon_stat_' + s.key), skills = ['whirl', 'dash', 'bolt', 'attack'].map(s => 'icon_skill_' + s);
        o.realBg = `${ART.bg_lighthouse?.naturalWidth}x${ART.bg_lighthouse?.naturalHeight} ${$('base').classList.contains('lit')} ${getComputedStyle($('base')).backgroundImage.includes('art/bg_lighthouse.png')}`;
        o.real = [1, 2, 3].map(z => ART['tiles_z' + z] ? `${ART['tiles_z' + z].naturalWidth}x${ART['tiles_z' + z].naturalHeight}` : 'なし').join();
        // 本物の絵: 20個がそろっていて、名前どおりの場所に出る
        const all20 = [...ups, ...stats, ...skills], file = v => { const i = v.querySelector('img.ic'); return i ? i.src.split('/').pop().replace('.png', '') : 'なし'; }, shown = q => [...document.querySelectorAll(q)].map(file).join();
        o.icons = all20.length + ' ' + all20.filter(k => ART[k]?.naturalWidth !== 32 || ART[k]?.naturalHeight !== 32 || !ART[k].src.endsWith(`art/${k}.png`)).join(); o.iconUp = shown('.up') === ups.join(); const four = ['attack', 'whirl', 'dash', 'bolt'].map(s => 'icon_skill_' + s).join(); o.iconSk = shown('.sk') === four && shown('.tb') === four;
        const imgs = q => [...document.querySelectorAll(q)].map(v => v.querySelector('img.ic')?.src ?? null), is = (a, names) => a.length === names.length && a.every((v, i) => v !== null && v === ART[names[i]].src);
        for (const k of [...ups, ...stats, ...skills, 'bg_lighthouse', 'tiles_z1', 'tiles_z2', 'tiles_z3']) delete ART[k]; $('base').classList.remove('lit'); renderBase(); document.querySelectorAll('[data-sk] .ic').forEach(v => v.remove());
        o.before = imgs('.up').every(v => v === null) && document.querySelectorAll('.up .nm').length === 8;
        await fakeArt([...ups, ...stats, ...skills].map((k, i) => [k, 32, 32, 1]).concat([['bg_lighthouse', 480, 270, 1]]));
        // 見本は全部同じ絵になるので、絵ごとに印を付けて見分ける
        for (const k of [...ups, ...stats, ...skills]) ART[k] = { src: ART[k].src + '#' + k }; renderBase(); document.querySelectorAll('[data-sk] .ic').forEach(v => v.remove()); for (const k of skills) artReady(k);
        o.up = is(imgs('.up'), ups); const bg = getComputedStyle($('base')).backgroundImage; o.bg = $('base').classList.contains('lit') && bg.includes('data:image/png') && bg.includes('linear-gradient');
        o.skill = is(imgs('.sk'), ['attack', 'whirl', 'dash', 'bolt'].map(s => 'icon_skill_' + s)) && is(imgs('.tb'), ['attack', 'whirl', 'dash', 'bolt'].map(s => 'icon_skill_' + s)); artReady('icon_skill_whirl'); o.once = document.querySelectorAll('.sk[data-sk=whirl] .ic').length;
        startRun(); window.update = () => {}; const seen = new Set(); let good = true; for (let i = 0; i < 60; i++) { run.pendingLv = 1; openLevelUp(); cardOpts.forEach((c, j) => { const want = c.type === 'skill' ? 'icon_skill_' + c.k : 'icon_stat_' + c.c.key; seen.add(want); const el = document.querySelectorAll('.card')[j]; if (el.querySelector('img.ic')?.src !== ART[want].src || !el.textContent.includes(c.type === 'skill' ? SKILLS[c.k].name : c.c.name)) good = false; }); }
        o.card = `${good} ${seen.size}`; for (const k of [...stats, ...skills]) delete ART[k]; openLevelUp(); o.cardPlain = imgs('.card').every(v => v === null) && [...document.querySelectorAll('.card .n')].every(v => v.textContent); show('levelup', false); state = 'pause';
        // 床と壁
        await fakeArt([1, 2, 3].map(z => ['tiles_z' + z, 320, 40, 8])); const draw = fn => { const u = []; const org = ctx.drawImage, orf = ctx.fillRect; let fill = 0; ctx.drawImage = function (im, sx, sy, sw, sh, x, y, w, h2) { u.push([im, sx / 40, x / TILE, y / TILE, w, sw]); return org.call(this, im, sx, sy, sw, sh, x, y, w, h2); }; ctx.fillRect = function (...a) { fill++; return orf.apply(this, a); }; try { fn(); } finally { delete ctx.drawImage; delete ctx.fillRect; } return [u, fill]; };
        o.zone = []; o.tile = true; for (const f2 of [3, 13, 23, 33]) { run.floor = f2; startFloor(); camX = player.x; camY = player.y; const [u, fill] = draw(drawTiles); o.zone.push([1, 2, 3].find(z => u.every(v => v[0] === ART['tiles_z' + z])) + ':' + fill);
          const kinds = new Set(); for (const [, n, x, y, w, sw] of u) { kinds.add(n); const open = map.t[y * map.W + x], below = y + 1 < map.H && map.t[(y + 1) * map.W + x], h = thash(x, y), want = open ? (h % 13 === 0 ? 4 : h % 17 === 0 ? 5 : h & 3) : below ? 7 : 6; if (n !== want || w <= TILE || sw !== 40) o.tile = `${x},${y} ${n} ${want}`; } if (kinds.size !== 8) o.tile = '種類が' + kinds.size; }
        for (const z of [1, 2, 3]) delete ART['tiles_z' + z]; const [u0, fill0] = draw(drawTiles); o.tilePlain = u0.length === 0 && fill0 > 50;
        return o;
      });
      check('灯台の背景: 絵を読み込み、灯台の画面の後ろに敷く', r.realBg === '480x270 true true', r.realBg);
      check('アイコン: スキル・能力・灯台の強化の絵20個を読み込む', r.icons === '20 ', r.icons);
      check('アイコン: 灯台の強化8つとスキルのボタン4つに、本物の絵が名前どおりに出る', r.iconUp === true && r.iconSk === true, J([r.iconUp, r.iconSk]));
      check('床と壁: 3区画の絵を読み込む', r.real === '320x40,320x40,320x40', r.real);
      check('受け入れ口: 灯台の強化・スキルのボタン・背景に、読めた絵が入る', r.before && r.up && r.skill && r.once === 1 && r.bg, J([r.before, r.up, r.skill, r.once, r.bg]));
      check('受け入れ口: レベルアップのカードに、スキルと能力の絵が入る。無ければ文字だけ', r.card === 'true 11' && r.cardPlain, J([r.card, r.cardPlain]));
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
      map.t.fill(0); carve(map, 12, 12, 36, 36); map.start = { x: 30.5 * TILE, y: 30.5 * TILE }; map.stairs = null; map.chests = []; map.boss = false; flowFrom = -1;
      const home = (evo, lv = 3) => { state = 'play'; run.pendingLv = 0; hazards = []; fx = []; pshots = []; eshots = []; drops = []; enemies = []; Object.assign(player, { x: map.start.x, y: map.start.y, hp: 1e6, maxHp: 1e6, dashT: 0, whirlT: 0, twinT: 0, trailAt: null, iframes: 0, face: 0, skills: { whirl: lv, dash: lv, bolt: lv }, cds: { whirl: 0, dash: 0, bolt: 0 }, evo: { whirl: false, dash: false, bolt: false, ...evo } }); };
      const put = (type, dx, dy, set = {}) => { const e = makeEnemy(type, player.x + dx, player.y + dy, 1); Object.assign(e, { hp: 1e9, maxHp: 1e9, spd: 0, cd: 99, touchCd: 99, aggro: true }, set); enemies.push(e); return e; };
      const tick = (sec, each) => { for (let i = 0; i < sec * 60; i++) { input.keys.clear(); input.atkKey = input.atkTouch = input.atkMouse = false; readInput(); state = 'play'; up(1 / 60); each?.(i); } };
      // カード: Lv2 では出ず、Lv3 で必ず1枚。選ぶと効いて、もう出ない
      const evoCards = () => { let n = 0; for (let i = 0; i < 40; i++) { run.pendingLv = 1; openLevelUp(); n += cardOpts.filter(v => v.type === 'evo').length; } return n; };
      home({}); player.skills = { whirl: 2, dash: 2, bolt: 2 }; const n2 = evoCards(); player.skills.whirl = 3; const n3 = evoCards(); const el = document.querySelector('.card.evo'); o.text = [...el.querySelectorAll('.k,.n,.d')].map(v => v.textContent).join('|');
      run.pendingLv = 1; chooseCard(cardOpts.findIndex(v => v.type === 'evo')); o.card = [n2, n3, player.evo.whirl, evoCards()].join(' '); show('levelup', false); state = 'play'; updateHud(true); o.hud = document.querySelector('.sk[data-sk=whirl] .rk').textContent + ' ' + document.querySelector('.sk[data-sk=dash] .rk').textContent; openBag(); o.bag = $('statList').textContent.includes('変化したスキル：引き寄せの渦'); closeBag();
      // 引き寄せの渦: 届かない所の敵も当たる。主・構えの途中・壁の向こうは引き寄せない
      const spin = evo => { home({ whirl: evo }); const a = put('ghoul', 185, 0), b = put('ghoul', 0, -170), boss = put('ghoul', -190, 0, { boss: true, ai: 'none' }), aim = put('ghoul', 0, 185, { telegraph: {} }); const x0 = [boss.x, aim.y]; useSkill('whirl'); let at = null; tick(0.5, i => { if (at === null && (a.hp < 1e9 || fx.some(f => f.k === 'whirl'))) at = i; }); return [[a, b, boss, aim].map(e => +(e.hp < 1e9)).join(''), Math.abs(boss.x - x0[0]) < 1 && Math.abs(aim.y - x0[1]) < 1, at]; };
      const on = spin(true), off = spin(false); o.pull = J2([on[0], on[1], on[2] >= 8 && on[2] <= 11, off[0]]);
      home({ whirl: true }); for (let y = 12; y < 48; y++) map.t[y * map.W + 32] = 0; const far = put('ghoul', 150, 0), farX = far.x; useSkill('whirl'); tick(0.4); o.wall = far.hp === 1e9 && Math.abs(far.x - farX) < 1; for (let y = 12; y < 48; y++) map.t[y * map.W + 32] = 1;
      // 火の足跡: 走った跡に残り、敵だけを0.4秒ごとに焼いて、2.2秒で消える
      const run_ = evo => { home({ dash: evo }); const aim = aimAngle, x0 = player.x; window.aimAngle = () => 0; useSkill('dash'); window.aimAngle = aim; const hp0 = player.hp; let e = null, hits = 0, hp = 1e9, most = 0; tick(3, i => { if (i === 20) { e = put('ghoul', 0, 0); e.x = x0 + 120; e.y = player.y; } if (e && e.hp < hp) { hits++; hp = e.hp; } /* 走り終わってから、跡の真ん中に敵を立たせる */ most = Math.max(most, hazards.filter(h => h.k === 'trail').length); }); return [most, hits, player.hp === hp0, hazards.length]; };
      const t1 = run_(true), t0 = run_(false); o.trail = J2([t1[0] >= 7 && t1[0] <= 12, t1[1] >= 5 && t1[1] <= 6, t1[2], t1[3], t0[0], t0[1]]); o.trailRaw = J2([t1, t0]);
      // はぜる灯: 1回だけ3つに分かれて、少し離れた敵にも当たる
      const shoot = evo => { home({ bolt: evo }); put('ghoul', 160, 0); const ring = [0, 1, 2, 3, 5, 6, 7].map(i => put('ghoul', 160 + Math.cos(i * TAU / 8) * 135, Math.sin(i * TAU / 8) * 135)); player.x -= 0; input.mode = 'touch'; const org = explodeAt; let booms = [], most = 0; window.explodeAt = (x, y, rad, m) => { booms.push(rad); org(x, y, rad, m); }; const aim = aimAngle; window.aimAngle = () => 0; useSkill('bolt'); window.aimAngle = aim; tick(1.5, () => { most = Math.max(most, pshots.length); }); window.explodeAt = org; return [booms.join(), most, ring.filter(e => e.hp < 1e9).length]; };
      const s1 = shoot(true), s0 = shoot(false); o.split = J2([s1[0], s1[1], s1[2] >= 2, s0[0], s0[2]]); o.splitRaw = J2([s1, s0]);
      startRun(); o.reset = Object.values(player.evo).every(v => v === false);
      function J2(v) { return JSON.stringify(v); }
      return o;
    });
    check('スキルの変化: Lv3 になると、選ぶまで毎回1枚出て、選んだ後は出ない', r.card === '0 40 true 0' && r.text === '旋風斬が変化|引き寄せの渦|旋風斬で回る直前に、周りの敵を引き寄せる', J([r.card, r.text]));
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
        startRun(); window.update = () => {}; run.floor = 125; startFloor(); player.maxHp = 12345; player.hp = 12340; player.lv = 128; run.shards = 123456; map.stairs = { x: player.x, y: player.y }; bossRef = { hp: 5, maxHp: 10, x: 0, y: 0 }; bossAwake = true; $('bossName').textContent = '灯を呑むもの'; show('bossWrap', true); for (let i = 0; i < 3; i++) toast('拾った：', '#fff', '灼けつく灯守りの外套 ▲'); updateHud(true);
        for (const stairs of [false, true]) { // 主と戦っている間と、階段の上（主の棒と階段のボタンは、同時には出ない）
        if (stairs) { bossRef = null; show('bossWrap', false); onStairs = true; updateHud(true); }
        const wrap = $('bossWrap'), bar = box($('bossBar')), hud = { 体力など: box($('hudTL')), 地図: box(document.querySelector('.mapbox')), バッグ: box($('btnBag')), 停止: box($('btnPause')), 主の名前と棒: { l: Math.min(box(wrap).l, bar.l - 54), r: Math.max(box(wrap).r, bar.r + 54), t: box(wrap).t, b: bar.b + 16 }, 拾った知らせ: box($('toasts')), 帰る: box($('homeBtn')), 下りる: box($('stairsBtn')) }; for (const k of stairs ? ['主の名前と棒'] : ['帰る', '下りる']) delete hud[k];
        document.querySelectorAll(touch ? '.tb' : '.sk').forEach((e, i) => { hud['スキル' + i] = box(e); if (on(e) === false) bad.push('スキルが出ていない'); }); const K = Object.keys(hud);
        for (let i = 0; i < K.length; i++) { const a = hud[K[i]]; if (a.l < 0 || a.r > innerWidth || a.t < 0 || a.b > innerHeight) bad.push(K[i] + 'が画面の外'); for (let j = i + 1; j < K.length; j++) if (hit(a, hud[K[j]]) && !(K[i].startsWith('スキル') && touch)) bad.push(`${K[i]}と${K[j]}が重なる`); }
        if (stairs && hit(hud.帰る, { l: innerWidth / 2 - 14, r: innerWidth / 2 + 14, t: innerHeight / 2 - 40, b: innerHeight / 2 })) bad.push('帰るボタンが灯守りを隠す'); }
        for (const id of ['btnBag', 'btnPause']) { const s = $(id).querySelector('span'); if (!$(id).textContent.trim() || box(s).w > 1.5 || !getComputedStyle($(id).querySelector('.mk')).backgroundImage.includes('ui_marks')) bad.push(id + 'の印'); } text(document, '#homeBtn,#stairsBtn', '戦闘');
        player.skills = { whirl: 3, dash: 3, bolt: 3 }; run.pendingLv = 2; for (let i = 0; i < 25; i++) { openLevelUp(); text($('levelup'), '.card .n,.card .d,.plate', '札'); for (const v of document.querySelectorAll('.card')) { const f = box(v); for (const e of v.querySelectorAll('.ic,.k,.n,.d,.hot')) { const b = box(e); if (b.l < f.l + 14 || b.r > f.r - 14 || b.t < f.t + 10 || b.b > f.b - 12) bad.push('札の縁に当たる ' + e.className); } } } show('levelup', false);
        state = 'play'; player.bag = Array.from({ length: 15 }, (_, i) => makeItem(120, 0, ['weapon', 'armor', 'charm'][i % 3], 'legend')); openBag(); for (let i = 0; i < 15; i += 4) { document.querySelectorAll('#cells .cell')[i].click(); text($('bag'), '.btn,.plate,.detail .nm,.detail .d', 'バッグ'); const f = box($('detail')); for (const e of $('detail').querySelectorAll('li,.btn,.nm,.diff span')) if (box(e).r > f.r - 10 || box(e).l < f.l + 8) bad.push('性能の紙からはみ出す'); } if ($('bag').scrollWidth > $('bag').clientWidth) bad.push('バッグが横にはみ出す'); closeBag();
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
      startRun(); window.update = () => {}; player.skills = { whirl: 3, dash: 1, bolt: 0 }; do openLevelUp(); while (!cardOpts.some(o => o.type === 'evo') || !cardOpts.some(o => o.type === 'stat')); look('.card .k,.card .n,.card .d', PAPER); look('#luTitle', BRASS); show('levelup', false); state = 'play';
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

  check('ブラウザのエラーが出ていない', pageErrors.length === 0, pageErrors.slice(0, 3).join(' / '));
  await browser.close();

  const ng = results.filter(r => !r.ok).length;
  console.log(`\n${results.length} 項目中 NG ${ng}`);
  if (SHOTS) console.log(`画面写真: ${TMP}`);
  else fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(ng ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
