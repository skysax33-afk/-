# 効果音 sounds.js を作る。素材（フリーの録音）を重ねて、大きさをそろえ、MP3 にして1つのファイルにまとめる。
# 使い方: python game/snd/build.py <素材のフォルダ>     素材の入手先と置き方は README.md
# 必要: numpy・scipy・soundfile
import base64, io, pathlib, re, sys
import numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, resample_poly
SR = 44100
IDX = {}
for d in sorted(p for p in pathlib.Path(sys.argv[1]).iterdir() if p.is_dir()):
    for p in sorted(d.rglob('*')):
        if p.suffix.lower() not in ('.wav', '.ogg', '.flac'): continue
        n = re.sub(r'\.mp3$|^.*jingles_|^OGG_|^sfx100v2_|^swishes_(?=swish)', '', p.stem.replace(' ', '-'))
        for k in (n, f'{p.parent.name}_{n}'.replace(' ', '-')): IDX.setdefault(f'{d.name}/{k}', p)
def env(x, ms=5): n = int(SR * ms / 1000); return np.sqrt(np.convolve(x**2, np.ones(n) / n, 'same'))
_c = {}
def load(k):
    if k not in _c:
        x, sr = sf.read(IDX[k], always_2d=True); x = x.mean(1)
        if sr != SR: g = np.gcd(sr, SR); x = resample_poly(x, SR // g, sr // g)
        _c[k] = x - x.mean()
    return _c[k]
# k: 素材、g: 大きさ(dB)、at: 鳴り始め、r: 速さ（低いほど低い音）、hp/lp: 削る高さ、a/b: 使う範囲(秒)、tight: 山の何割から始めるか、fi/fo: 出入りのなめらかさ
def lay(k, g=0, at=0, r=1.0, hp=0, lp=0, a=0, b=None, tight=.03, fi=.002, fo=.04, rev=False):
    x = load(k); v = env(x); on = np.flatnonzero(v > v.max() * tight); x = x[max(0, on[0] - int(.002 * SR)):on[-1] + 1]
    x = x[int(a * SR):None if b is None else int(b * SR)]
    if rev: x = x[::-1].copy()
    if r != 1: x = np.interp(np.arange(0, len(x) - 1, r), np.arange(len(x)), x)
    if hp: x = sosfilt(butter(2, hp, 'hp', fs=SR, output='sos'), x)
    if lp: x = sosfilt(butter(2, lp, 'lp', fs=SR, output='sos'), x)
    x = x.copy(); n = min(len(x) // 2, int(fi * SR)); x[:n] *= np.linspace(0, 1, n); n = min(len(x) - 1, int(fo * SR)); x[-n:] *= np.linspace(1, 0, n)**1.5
    return int(at * SR), x / (env(x, 20).max() + 1e-9) * 10**(g / 20)
def aw(f): f2 = np.maximum(f, 1.)**2; return 12194**2 * f2**2 / ((f2 + 20.6**2) * np.sqrt((f2 + 107.7**2) * (f2 + 737.9**2)) * (f2 + 12194**2)) * 1.2589
def loud(x, phone=0):
    n = int(SR * .05); x = np.pad(x, (0, max(0, n - len(x)))); best = 1e-12
    for i in range(0, len(x) - n + 1, n // 2): q = np.maximum(np.fft.rfftfreq(n, 1 / SR), 1); F = np.fft.rfft(x[i:i + n]) * aw(q) / np.sqrt(1 + (phone / q)**6); best = max(best, 2 * np.sum(np.abs(F)**2) / n**2)
    return 10 * np.log10(best)
# 重ねて、軽くつぶして一体にし、耳で感じる大きさを to(dB) にそろえる
def mix(layers, to=-17, drive=1.6):
    n = max(a + len(x) for a, x in layers); o = np.zeros(n)
    for a, x in layers: o[a:a + len(x)] += x
    o = np.tanh(o / (np.abs(o).max() + 1e-9) * drive); o = sosfilt(butter(2, 45, 'hp', fs=SR, output='sos'), o)
    v = env(o); last = np.flatnonzero(v > v.max() * .008)[-1]; o = o[:last + 1]; m = min(len(o) // 3, int(.03 * SR)); o[-m:] *= np.linspace(1, 0, m)
    o *= 10**((to - loud(o)) / 20); top = np.abs(o).max()
    return o * min(1, .95 / top)
L = lay
H, S, R, K, P, C1, C2, B, X, J, U = 'hits/hit', 'swish/swish-', 'rpg80/', 'kenney/', 'rpgpack/', 'crea1/', 'crea2/', 'bang/', 'sfx100/', 'jingle/', 'ui/'
# 名前: (大きさdB, つぶし具合, 地下室の響き（index.html の SOUNDS の r と同じ）, [ばらつき1, 2, 3 …])
def pain(h, *more): return [L(H + h, 0, hp=70, tight=.12), L(H + '10', -6, tight=.2), L(K + 'cloth2', -12), *more]
RECIPES = {
 'swing': (-24, 1.4, .16, [[L(S + '9', 0, r=.62), L(X + 'air_03', -7, r=.95, hp=1200, b=.17, fi=.05, fo=.1)], [L(S + '4', 0, r=.6), L(X + 'air_03', -7, r=.85, hp=1200, b=.16, fi=.05, fo=.1)], [L(S + '8', 0, r=.62), L(P + 'battle_swing', -3, r=.7), L(X + 'air_03', -8, r=1.05, hp=1200, b=.18, fi=.05, fo=.1)]]),
 'hit': (-17, 1.8, .22, [[L(H + '10', 0, tight=.2), L(H + '28', -5, tight=.15, lp=400), L(K + 'knifeSlice2', -5, hp=900, b=.2, r=.95)], [L(H + '15', 0, tight=.2), L(H + '29', -5, tight=.15, lp=400), L(R + 'blade_03', -5, hp=900, r=.9)], [L(H + '17', 0, tight=.2), L(H + '22', -5, tight=.15, lp=400), L(R + 'blade_01', -5, hp=900, r=.92)]]),
 'crit': (-13.5, 2.2, .30, [[L(H + h, 0, tight=.2), L(C2 + 'stomp_01', -4), L(K + 'knifeSlice2', -2, hp=700, r=r), L(P + 'battle_sword-unsheathe' + u, -10, hp=2000)] for h, r, u in (('11', .9, '2'), ('15', .85, '4'), ('17', .95, '3'))]),
 'kill': (-16, 1.8, .28, [[L(H + '15', -2, tight=.2), L(C2 + 'slime_04', 0, r=.9), L(R + 'creature_slime_02', -4, r=.9)], [L(H + '10', -2, tight=.2), L(P + 'gutteral-beast_mnstr7', 0, r=1.05)], [L(H + '17', -2, tight=.2), L(P + 'shade_shade5', 0, r=.85)], [L(H + '02', 0, tight=.2), L(P + 'giant_giant1', -1, r=.85), L(R + 'stones_03', -10, b=.5)]]),
 'hurt': (-14.5, 2.0, .1, [pain('24'), pain('34'), pain('36')]),
 'boom': (-13, 2.2, .35, [[L(B + 'bang_02', 0, r=.78), L(B + 'bang_03', -2, r=.9), L(R + 'spell_fire_05', -9, b=.6, at=.03, fo=.3)], [L(B + 'bang_01', 0, r=.8, tight=.1), L(B + 'cannon_01', -4, r=.8, tight=.1)], [L(B + 'bang_04', 0, r=.8, tight=.1), L(B + 'bang_03', -2, r=.85)]]),
 'roar': (-12.5, 3.0, .28, [[L('roar/monster_roar', 0, a=.25, b=2.7, r=1.15, fi=.08, fo=.9), L('roar/monster_roar', 0, a=.4, b=2.8, r=1.7, hp=350, fi=.08, fo=.6), L(C2 + 'roar_06', -2, r=.7, hp=200, fi=.05, fo=.4)]]),
 'levelup': (-14.5, 1.3, .4, [[L(R + 'spell_01', -2, r=.85), L(R + 'spell_fire_06', -9, b=.7, fi=.25, fo=.4), L(J + 'STEEL10', 0, r=.75, at=.18, fo=.4), L(R + 'item_gem_04', -10, at=.2)]]),
 'legend': (-13.5, 1.3, .5, [[L(P + 'inventory_metal-ringing', 0, r=.6, fo=.2), L(P + 'inventory_metal-ringing', -4, r=.9, at=.1, fo=.2), L(J + 'STEEL00', -1, r=.75, at=.05, fo=.4), L(R + 'item_gem_04', -9, at=.12)]]),
 # ここから下は候補1つ
 'guard': (-16.5, 1.8, .25, [[L(X + 'metal_hit_01', 0, r=r, hp=250, b=.45, fo=.3), L(H + '10', -7, tight=.2), L(P + 'battle_sword-unsheathe4', -11, hp=2500)] for r in (1, 1.13, .9)]),
 'die': (-14, 1.8, .36, [[L(H + '07', 0, r=.72, tight=.15), L(R + 'spell_fire_07', -3, r=.65, at=.18, fo=.4), L(P + 'battle_spell', -7, r=.7, b=1.3, at=.1, fi=.1, fo=.9), L(K + 'cloth3', -6, at=.35, r=.8)]]),
 'revive': (-14, 1.6, .45, [[L(R + 'spell_fire_06', 0, fi=.15, fo=.4), L(B + 'bang_03', -4, r=.9), L(J + 'STEEL10', -2, r=.6, at=.15, fo=.5), L(R + 'item_gem_04', -9, at=.3)]]),
 'whirl': (-17, 1.6, .15, [[L(S + a, 0, r=.55), L(P + 'battle_swing', 0, r=.55, at=.08), L(S + b, 0, r=.5, at=.17), L(X + 'air_03', -5, r=.7, hp=900, at=.02, fi=.06, fo=.12), L(R + 'blade_02', -8, hp=1200, at=.1, r=.85)] for a, b in (('9', '4'), ('4', '8'), ('8', '9'))]),
 'dash': (-19.5, 1.5, .12, [[L(S + a, 0, r=.5), L(X + 'air_03', -3, r=r, hp=700, fi=.03, fo=.12), L(K + 'cloth2', -7)] for a, r in (('7', .75), ('9', .85), ('3', .68))]),
 'fire': (-18, 1.7, .2, [[L(R + 'spell_fire_07', 0, r=1.15, tight=.55, fo=.15), L(R + f, -3, b=.38, hp=300, fo=.25), L(S + '9', -3, r=.7)] for f in ('spell_fire_02', 'spell_fire_05', 'spell_fire_06')]),
 'zap': (-15.5, 2.4, .35, [[L(B + 'shot_02', 0, r=r, tight=.1), L(X + 'thunder_01', -2, a=.55, b=1.5, r=1.5, fo=.4), L(B + 'shot_01', -4, at=.05, r=r)] for r in (1, 1.15, .9)]),
 'shot': (-23, 1.4, .2, [[L(R + 'spell_02', 0, r=.8, lp=5500, fo=.15), L(P + 'battle_magic1', -5, r=1.5, b=.45, fo=.2)], [L(R + 'spell_02', 0, r=.92, lp=5500, fo=.15), L(P + 'battle_magic1', -5, r=1.7, b=.45, fo=.2)], [L(R + 'spell_02', 0, r=.72, lp=5500, fo=.15), L(P + 'battle_magic1', -5, r=1.35, b=.45, fo=.2)]]),
 'slam': (-14, 2.2, .35, [[L(C2 + 'stomp_01', 0, r=.9), L(B + 'bang_03', -1, r=.85), L(H + '02', -4, tight=.2), L(R + s, -7, r=.8, at=.03)] for s in ('stones_03', 'stones_01', 'stones_02')]),
 'fuse': (-22, 1.2, .1, [[L(X + 'air_01', 0, b=.75, hp=1500, fi=.12, fo=.1), L(R + 'spell_fire_02', -4, b=.6, hp=1200, fi=.1, fo=.1)]]),
 'bossDie': (-12.5, 2.4, .32, [[L('roar/monster_roar', 0, a=.25, b=2.2, r=.95, fi=.04, fo=1.4), L(C2 + 'roar_06', -4, r=.6, fo=.6), L(B + 'bang_01', -2, r=.7, at=.55, tight=.1), L(R + 'stones_02', -5, r=.7, at=.65), L(B + 'bang_03', -2, r=.7, at=1.05), L(R + 'stones_03', -6, r=.65, at=1.1)]]),
 'get': (-20.5, 1.4, .08, [[L(P + 'inventory_armor-light', 0, r=1.1, b=.28), L(K + 'metalLatch', -8, at=.05)], [L(K + 'handleSmallLeather2', 0), L(P + 'inventory_metal-small1', -6, at=.05)], [L(K + 'cloth2', 0, r=1.2, hp=150), L(P + 'inventory_metal-small3', -7, at=.03)]]),
 'potion': (-18.5, 1.4, .1, [[L(P + 'inventory_bottle', 0, hp=120), L(P + 'inventory_bubble2', -1, at=.14)], [L(P + 'inventory_bottle', 0, hp=120, r=1.08), L(P + 'inventory_bubble', -1, at=.14, r=1.1)]]),
 'chest': (-16, 1.6, .3, [[L(R + 'lock_03', 0), L(K + 'creak3', -5, at=.16, r=.75), L(K + 'doorOpen_1', -4, at=.2, r=1.15, b=.55, fo=.2), L(K + 'handleCoins2', -6, at=.5)]]),
 'stairs': (-18, 1.6, .45, [[L(K + 'footstep00', 0, r=.88), L(K + 'footstep05', 0, r=.9, at=.3), L(K + 'footstep01', 0, r=.8, at=.62), L(K + 'cloth2', -12, at=.2)]]),
 'card': (-20, 1.3, .12, [[L(K + 'bookFlip3', 0), L(K + 'bookPlace2', -2, at=.13)]]),
 'tap': (-27, 1.2, 0, [[L(R + 'wood_02', 0, b=.07, r=1.1)]]),
 'equip': (-17.5, 1.5, .12, [[L(P + 'inventory_chainmail1', 0, b=.32, fo=.12), L(K + 'beltHandle1', -5), L(K + 'metalLatch', 0, at=.2, r=.85)], [L(P + 'inventory_chainmail2', 0, b=.32, fo=.12), L(K + 'beltHandle2', -5), L(K + 'metalLatch', 0, at=.2, r=.8)]]),
 'scrap': (-17, 1.6, .15, [[L(K + 'metalPot3', 0, b=.35, r=.85, fo=.2), L(R + 'stones_04', -4, at=.05), L(K + 'handleCoins2', -6, at=.2)]]),
 'upgrade': (-14.5, 1.5, .4, [[L(R + 'spell_fire_01', 0, b=.8, fi=.05, fo=.4), L(J + 'STEEL16', -2, r=.75, at=.28, fo=.4), L(R + 'item_gem_01', -9, at=.28)]]),
 'deny': (-21, 1.4, .05, [[L(X + 'wood_hit_02', 0, hp=90), L(X + 'wood_hit_02', -1, at=.14, r=.9, hp=90)]]),
}

if __name__ == '__main__':
    out, total = [], 0
    for n, (to, drive, _, variations) in RECIPES.items():
        enc = []
        for v in variations:
            b = io.BytesIO(); sf.write(b, mix(v, to, drive).astype(np.float32), SR, format='MP3', subtype='MPEG_LAYER_III', compression_level=.55, bitrate_mode='VARIABLE')
            enc.append(base64.b64encode(b.getvalue()).decode()); total += len(b.getvalue())
        out.append(f"  {n}: [{', '.join(repr(s) for s in enc)}],")
    f = pathlib.Path(__file__).with_name('sounds.js')
    f.write_text('// build.py が作るファイル。手では直さない（素材は README.md）\nconst SOUND_DATA = {\n' + '\n'.join(out) + '\n};\n', encoding='utf-8', newline='\n')
    print(f'{len(RECIPES)}種類 {sum(len(r[3]) for r in RECIPES.values())}本 {total / 1024:.0f}KB → {f}')
