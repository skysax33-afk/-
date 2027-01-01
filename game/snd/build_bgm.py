# BGM を作る。生成した曲（wav）から、くり返してもつなぎ目の分からない所を選んで切り、大きさをそろえ、MP3 にして bgm_〇〇.js に入れる。
# 使い方: python game/snd/build_bgm.py <場面> <wav> <BPM> <1小節の拍数>     （numpy・scipy・soundfile が必要）
import sys, io, json, base64, pathlib, numpy as np, soundfile as sf
from scipy.signal import resample_poly, butter, sosfilt
SR, PAD, FADE = 44100, .25, 3.0    # PAD は index.html の BGM_PAD と同じ値。FADE は曲の終わりと頭を重ねる長さ（秒）
LOUD = {'base': -25, 'z1': -24, 'z2': -24, 'z3': -24, 'boss': -20}    # 場面ごとの大きさ（dB）。主の曲だけ大きめ

def feature(m, hop=1024, n=4096):    # 音の高さと強さの並び。似た所を探すのに使う
    k = (len(m) - n) // hop; S = np.abs(np.fft.rfft(m[np.arange(n)[None] + hop * np.arange(k)[:, None]] * np.hanning(n), axis=1))
    b = np.unique(np.geomspace(4, n // 2, 49).astype(int)); F = np.log1p(np.stack([S[:, a:c].sum(1) for a, c in zip(b[:-1], b[1:])], 1)); return F, SR / hop

def body(x):    # 曲の頭と終わりの静かな所を除いた、中身だけにする。終わり際の音が薄くなる所も使わない
    k = SR // 2; e = np.sqrt(np.convolve([(x[i:i + k] ** 2).mean() for i in range(0, len(x) - k, k)], np.ones(6) / 6, 'same')); on = np.flatnonzero(e > np.sqrt(np.mean(np.sort(e)[len(e) // 4:] ** 2)) * 10 ** (-9 / 20))
    return x[on[0] * k:max(on[-1] - 4, on[0] + 60) * k]

def loop(x, bpm, beats):    # 頭 a から長さ L だけ使う。a から FADE 秒と、a+L から FADE 秒が、いちばん似ている組を選ぶ
    m = x.mean(1); F, fr = feature(m, 2048); F = ((F - F.mean(0)) / (F.std(0) + 1e-6)).astype(np.float32); N = len(F); w = int(FADE * fr); bar = 60 / bpm * beats; best = (9e9,)
    for g in range(int(N * .45), N - w - int(1.0 * fr)):    # g は長さ（コマ数）。どの長さでも、似ていれば候補にする
        d = ((F[:N - g] - F[g:]) ** 2).mean(1); c = np.concatenate([[0], np.cumsum(d)]); v = (c[w:] - c[:-w]) / w; i0 = int(1.0 * fr); v = v[i0:N - g - w - int(.5 * fr)]
        if not len(v): continue
        r = g / fr / bar; e = v * (1 + .6 * (1 - g / N)) * (1 + .5 * min(1, abs(r - round(r)) * 4)); k = int(np.argmin(e))    # 長いほどよい。小節の数が半端なら少し下げる
        if e[k] < best[0]: best = (float(e[k]), (i0 + k) / fr, g / fr, float(v[k]))
    _, a, L, e = best; s = int(a * SR); n = int(2.0 * SR); r = int(.08 * SR); q = 4; y = m[::q]; ref = y[s // q:(s + n) // q]; z = (s + int(L * SR)) // q    # 最後は、音の立ち上がりと波の形で合わせる
    c = [float(np.dot(ref, y[z + d:z + d + len(ref)])) for d in range(-r // q, r // q)]; d0 = (int(np.argmax(c)) - r // q) * q; L0 = int(L * SR) + d0; ref = m[s:s + n]
    c = [float(np.dot(ref, m[s + L0 + d:s + L0 + d + n])) for d in range(-q, q + 1)]; L0 += int(np.argmax(c)) - q; return s, L0, e, round(L0 / SR / bar, 2)

def make(wav, bpm, beats, loud):
    x, sr = sf.read(wav, dtype='float64', always_2d=True); x = np.repeat(x, 2, 1) if x.shape[1] == 1 else x[:, :2]
    if sr != SR: g = np.gcd(sr, SR); x = resample_poly(x, SR // g, sr // g)
    x = sosfilt(butter(2, 35, 'hp', fs=SR, output='sos'), x, axis=0); x = body(x); s, L, e, bars = loop(x, bpm, beats); f = int(FADE * SR); y = x[s:s + L].copy()
    t = np.linspace(0, np.pi / 2, f)[:, None]; y[:f] = x[s:s + f] * np.sin(t) + x[s + L:s + L + f] * np.cos(t)    # 終わりの続きから、頭へなめらかに移る
    y *= 10 ** (loud / 20) / np.sqrt((y ** 2).mean()); peak = np.abs(y).max(); lim = .89
    if peak > lim: y = np.where(np.abs(y) > lim * .7, np.sign(y) * lim * (.7 + .3 * np.tanh((np.abs(y) / lim - .7) / .3)), y)
    p = int(PAD * SR); return np.concatenate([y[-p:], y, y[:p]]), L / SR, dict(bars=bars, start=round(s / SR, 2), sec=round(L / SR, 3), diff=round(e, 3), peak=round(float(peak), 2))

if __name__ == '__main__':
    name, wav, bpm, beats = sys.argv[1], sys.argv[2], float(sys.argv[3]), int(sys.argv[4]); y, L, info = make(wav, bpm, beats, LOUD[name]); b = io.BytesIO()
    sf.write(b, y.astype(np.float32), SR, format='MP3', subtype='MPEG_LAYER_III', compression_level=.55, bitrate_mode='VARIABLE')
    out = pathlib.Path(sys.argv[5]) if len(sys.argv) > 5 else pathlib.Path(__file__).with_name(f'bgm_{name}.js')
    out.write_text('// build_bgm.py が作るファイル。手では直さない（作り方は BGM.md）\n(window.BGM_DATA ??= {}).' + name + ' = ' + json.dumps({'len': round(L, 5), 'mp3': base64.b64encode(b.getvalue()).decode()}) + ';\n', encoding='utf-8', newline='\n')
    print(name, info, f'{len(b.getvalue()) / 1024:.0f}KB → {out}')
