# 効果音

ゲームが読むのは `sounds.js` だけ（30種類・61本。MP3 を文字にして1つにまとめたもの）。
`build.py` が、下のフリーの録音を重ねて作る。`sounds.js` は手で直さない。

## 音を直すとき

1. 下の素材を1か所のフォルダに置く（表の「フォルダ名」の中に、zip・7z の中身を出す）
2. `build.py` の `RECIPES` を直す（どの録音を、どの大きさ・速さ・時間で重ねるか）
3. `python game/snd/build.py <素材のフォルダ>`（numpy・scipy・soundfile が必要）
4. `node game/test/play.js` で確かめる

音の種類を足すときは、`index.html` の `SOUNDS` にも足す。響きの強さ `r` は、両方で同じ値にする。

## 素材（すべて CC0。加工・同梱・公開は自由で、作者名の表示も義務ではない）

2026-12-29 に、配布ページと同梱の説明で CC0 であることを確かめた。

| フォルダ名 | 素材 | 作者 | ファイル |
|---|---|---|---|
| swish | [Swishes Sound Pack](https://opengameart.org/content/swishes-sound-pack) | artisticdude | swishes.zip |
| hits | [37 hits/punches](https://opengameart.org/content/37-hitspunches) | Independent.nu | independent_nu_ljudbank-hits_and_punches.7z |
| rpgpack | [RPG Sound Pack](https://opengameart.org/content/rpg-sound-pack) | artisticdude | rpg_sound_pack.zip |
| rpg80 | [80 CC0 RPG SFX](https://opengameart.org/content/80-cc0-rpg-sfx) | rubberduck | 80-CC0-RPG-SFX_0.zip |
| kenney | [50 RPG sound effects](https://opengameart.org/content/50-rpg-sound-effects) | Kenney | RPGsounds_Kenney.zip |
| crea1 | [80 CC0 creature SFX](https://opengameart.org/content/80-cc0-creature-sfx) | rubberduck | 80-CC0-creature-SFX_0.zip |
| crea2 | [80 CC0 creature SFX #2](https://opengameart.org/content/80-cc0-creture-sfx-2) | rubberduck | 80-CC0-creature-sfx-2.zip |
| roar | [CC0 Deep Monster Roar](https://opengameart.org/content/cc0-deep-monster-roar) | trazzz123 | monster_roar.wav |
| bang | [25 CC0 bang / firework SFX](https://opengameart.org/content/25-cc0-bang-firework-sfx) | rubberduck | 25-CC0-bang-sfx.zip |
| sfx100 | [100 CC0 SFX #2](https://opengameart.org/content/100-cc0-sfx-2) | rubberduck | sfx_100_v2.zip |
| jingle | [85 Short music jingles](https://opengameart.org/content/85-short-music-jingles) | Kenney | jingleSounds_Kenney.zip |