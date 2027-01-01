# BGM

曲は、このPCで動く音楽生成モデル **ACE-Step 1.5** で作る（2026-12-31 にユーザーが「参考になる曲を選んで生成する」と決定）。
フリーの曲をそのまま使うことはしない。

## 決まり

- 参考曲から借りるのは、**雰囲気・速さ・楽器の編成だけ**。メロディは似せない
- そのため、参考曲の音声を生成モデルに読み込ませない（渡すのは下の文章と数字だけ）。曲名・作者名・ゲーム名も指示文に入れない
- 歌なし。効果音（`sounds.js`）と敵の気配が聞こえるように、派手な高音と急な大音量を避ける
- 1場面につき4曲を候補にして、ユーザーが聞いて1つに決める。2026-12-31 に「BGM入れたい」と言われた時点では番号がまだだったので、Claude が測った値で1曲ずつ選んで入れてある（下の「今入っている曲」）。替えたい場面があれば、番号で差し替える
- くり返しは `build_bgm.py` が作る。曲の中でいちばん似ている2か所を探して切り、3秒かけて重ねる。前後に続きを0.25秒ずつ足すので、MP3 の頭に無音が付いてもずれない
- 置く形は `game/snd/bgm_〇〇.js`（MP3 を文字にして1曲ずつ入れた物。`sounds.js` と同じ形なので、ファイルを直接開いても鳴る）。ゲームは要る場面になってから読む。曲が無くても、鳴らないだけでゲームは動く

## 場面と参考曲

参考曲はすべて CC0。速さと明るさは、配布ページの試聴用の音声を計算で測った値（速さは半分・倍に取り違えることがある）。耳で選んだのではなく、測った値・ページの説明・お気に入りの数で選んだので、聞いて違うと感じたら替える。

| 場面 | ファイル | 参考曲 | 測った値 | 借りるところ |
|---|---|---|---|---|
| 灯台 | bgm_base | [Snowfall](https://opengameart.org/content/snowfall)（Kistol） | 約80 BPM・短調・高音が少ない | 静かなピアノの3拍子。音数の少なさ |
| 崩れた坑道 | bgm_z1 | [Cave Theme](https://opengameart.org/content/cave-theme)（Brandon75689） | 約103 BPM・短調・音の7割が低音 | 低い音が中心の、正体の分からない不気味さ |
| 水没した聖堂 | bgm_z2 | [Cathedral](https://opengameart.org/content/cathedral-0)（Umplix） | 約100 BPM（遅く感じるなら50） | オルガンと合唱の、がらんとした響き |
| 灯の奥底 | bgm_z3 | [Evil temple Ambiance loop](https://opengameart.org/content/evil-temple-ambiance-loop)（Brandon Morris） | 拍がはっきりしない・音量の差が小さい | 途切れない低い持続音と、遠くの詠唱 |
| 主との戦い | bgm_boss | [Boss Battle Music](https://opengameart.org/content/boss-battle-music)（SubspaceAudio） | 約70（倍で140）BPM・明るい音が多い | 太鼓・金管・低い弦の、大きな編成 |

## 今入っている曲

| 場面 | 曲 | 種 | 速さ・拍子 | 長さ | 聴き比べページの番号 |
|---|---|---|---|---|---|
| 灯台 | base_106d | 106 | 72・3 | 82秒 | 1 |
| 崩れた坑道 | z1_22 | 22 | 84・4 | 64秒 | 1 |
| 水没した聖堂 | z2_106d | 106 | 60・4 | 96秒 | 2 |
| 灯の奥底 | z3_101d | 101 | 66・4 | 91秒 | 1 |
| 主との戦い | boss_108d | 108 | 140・4 | 96秒 | 1 |

ほかの候補（番号順）: 灯台 base_106d・101d・113d・119d ／ 坑道 z1_22・44・105d・101d ／ 聖堂 z2_101d・106d・105d・107d ／ 奥底 z3_101d・33・22・105d ／ 主 boss_108d・11・44・103d。曲名の数字が種で、後ろの d は「構成を考えずにすぐ作る」方式（`serve.py` の dit）、d なしは「構成を考えてから作る」方式（lm）。元の wav は `D:/acestep/work/out/`。奥底の2番は48秒しかなく、テストの「50秒以上」にかかる。

選び方は、くり返したときのつなぎ目の近さ・長さ・音量のむらと、**スマホのスピーカーで聞こえるか**（350Hz より下を落として測った大きさ）。聖堂の1番と奥底の4番などは低い音ばかりで、スマホではほとんど聞こえない。

## 大きさ

`index.html` の `BGM_VOL` で、戦いの効果音（K特性で約 -11 LUFS）より12dBほど下に来るようにそろえてある。今の値は 灯台 0.9・坑道 1.1・聖堂 1・奥底 1.4・主 1。曲を替えたら測り直して、`play.js` 節20 の `LEVEL`（曲の平均の大きさ＋`BGM_VOL`）も直す。

## 生成の指示

共通: `instrumental=true`、歌詞の欄は `[Instrumental]`、モデルは turbo（`shift=3.0`）、書き出しは wav。

### 灯台（bgm_base）

90秒・72 BPM・3/4・D minor

```
Solo felt piano waltz, steady gentle left-hand arpeggio accompaniment throughout, simple sparse melody, soft sustain pedal, warm low cello drone underneath, faint music box, lonely lighthouse on a cliff at night, quiet hope, melancholic but warm, minimal, slow, even dynamics, continuous without pauses, no drums, no build-up, seamless loop, instrumental
```

### 崩れた坑道（bgm_z1）

120秒・84 BPM・4/4・D minor

```
Dark dungeon exploration, low bowed double bass and contrabassoon, muted hand drum pulse, distant metallic mine echoes, sparse plucked dulcimer notes, dry cave reverb, uneasy and patient, slowly walking tension, acoustic dark fantasy, low register, no bright synths, no big climax, even dynamics, continuous without pauses, seamless loop, instrumental
```

### 水没した聖堂（bgm_z2）

120秒・60 BPM・4/4・G minor

```
Flooded ruined cathedral, soft pipe organ chords, wordless distant choir, slow glass harmonica and low bells, long wet hall reverb, sorrowful and sacred, cold water atmosphere, floating and slow, sparse low strings, dark fantasy ambient, no drums, no climax, even dynamics, continuous without pauses, seamless loop, instrumental
```

### 灯の奥底（bgm_z3）

120秒・66 BPM・4/4・C minor

```
Abyssal dark ambient, deep sustained drone, low male throat chant far away without words, slow irregular frame drum heartbeat, detuned bowed metal, smoldering embers, oppressive and hollow, last lantern in total darkness, dark fantasy, minimal melody, no bright synths, no climax, even dynamics, continuous without pauses, seamless loop, instrumental
```

### 主との戦い（bgm_boss）

100秒・140 BPM・4/4・D minor

```
Dark fantasy boss battle, driving low string ostinato, taiko and frame drums, heavy low brass, short wordless choir stabs, church bell accents, desperate and heroic, orchestral, acoustic, relentless energy from the first bar, no electric guitar, no electronic beat, seamless loop, instrumental
```

## 道具

| 物 | 配布元 | 大きさ | 権利 |
|---|---|---|---|
| ACE-Step 1.5（Windows 用のひとまとめ） | https://files.acemusic.ai/acemusic/win/ACE-Step-1.5.7z （[公式の手順](https://github.com/ace-step/ACE-Step-1.5/blob/main/docs/en/INSTALL.md)に載っている物） | 2.4GB | MIT |
| モデル本体（初回に自動で取りに行く） | https://huggingface.co/ACE-Step/Ace-Step1.5 | 10.1GB | MIT。作った曲の商用利用も可と明記 |

2026-12-31 に配布元で確かめた。必要な GPU メモリは 4〜6GB 以上で、このPC（RTX 5070・12GB）は足りる。

## 曲を入れ替えるとき

1. ACE-Step で作った wav を選ぶ
2. `python game/snd/build_bgm.py <場面> <wav> <BPM> <1小節の拍数>`（numpy・scipy・soundfile が必要）
3. `node game/test/play.js`（節20 が、場面の切り替わり・つなぎ目・大きさ・曲が無いときを確かめる）
4. 使った曲の種（seed）を、上の「生成の指示」に書く
