# 世界データの形式

世界は `data/worlds/*.json` に1ファイルずつ置きます。置いたファイルは、次の起動から世界選択に並びます。プログラムの変更は要りません。
配布した `LocalAiRpg.exe` に足すときは、exe の隣に `worlds` フォルダを作って JSON を入れます。

## 追加の手順

1. `data/worlds/bell_citadel.json`（異能のある世界）か `floodgate_city.json`（魔法のない世界）を複製し、`id` と中身を書き換える
2. 形式と遊べることを確かめる

   ```powershell
   .\tools\godot\Godot_v4.8-stable_win64_console.exe --headless --path . --script tests/run_tests.gd -- data
   ```

   未定義のID、歩けない場所への配置、地図の行の長さ違いは、ここと起動時の両方で見つかります。誤りのある世界は一覧に出ず、世界選択の画面の下に理由が出ます。

AI へ渡す説明（世界の概要、人の知っていること、品の説明など）も、このファイルから自動で組み立てられます。

## 全体

| 項目 | 内容 |
|---|---|
| `id` / `name` / `tagline` | 英数字のID / 世界名 / 選択画面の一行 |
| `summary` / `law` / `magic` | 世界の概要 / 掟 / 異能の扱い。画面と AI の両方に使う |
| `start_note` / `start` | 始まりの文 / 開始位置 `[x, y]`（左上が `[0, 0]`） |
| `palette` | 色。`floor` `floor2` `wall` `wall_top` `grass` `water` `accent` `bg` |
| `abilities` / `weaknesses` | この世界で使える効果のID。`data/rules/effects.json` にあるものから選ぶ |
| `ability_nearest` | 使えない能力を置き換える先（例: `"shadow_step": "stealth"`）。なければ保留として表示する |
| `cycle` | 時間で変わる掟（下記） |
| `map` | 文字で書いた地図。すべての行を同じ長さにする |
| `hero_examples` | 入力画面に出す例文。3つまで |

### 地図の記号

`#` 壁　`.` 床　`g` 草地　`s` 影（隠れられる）　`l` 明るい場所　`~` 深い水　`t` 潮で沈む足場　`^` 登れる壁　`d` 暗闇　`=` 橋

### 掟の周期 `cycle`

| 項目 | 内容 |
|---|---|
| `period` | 一周のターン数。見張りの巡回もこの中で一周するため、24 を基本にする |
| `active_from` / `active_len` | 掟が効き始めるターンと長さ |
| `sound` | `{label, from, len}` 大きな音が鳴る時間。弱点「音で硬直」が反応する |
| `halt_law` | `true` なら、掟のあいだに動くと見張りに捕まる（停止の鐘） |
| `high_water` | `true` なら、掟のあいだ `t` が水に沈む（満潮） |
| `silent_zones` | 掟と音が届かない区域のID |
| `off_flag` | このフラグが立つと、掟そのものが止まる |

## 配置

座標はすべて `[x, y]` です。IDは種類をまたいで重複させないでください。

| 項目 | 主な中身 |
|---|---|
| `zones` | `name` `desc` `rects`（`[左, 上, 右, 下]` の配列）。`restricted` に条件を書くと、満たさない者は立入禁止になる |
| `gates` | 閉じた扉や検問。`kind`（`lock` / `checkpoint` / `machine`）、`tiles`、`opens`（開く条件）、`hint`。`id_check: true` は弱点「お尋ね者」が札や身分で通れない検問。条件側に `no_id: true` を付けると例外になる |
| `guards` | 見張り。`vision`（視界のマス数）、`route`（往復する道の曲がり角）。`when_flag` を付けると、そのフラグのあとだけ現れる |
| `factions` | 勢力。`name` `desc` |
| `npcs` | `role` `faction` `pos` `color` `persona`（口調。AI に渡す）`knows`（知っていること。AI に渡す）`line`（いつもの一言）、`trust`（最初の信頼）、`stubborn`（説得に要る点）、`ill`（病気の重さ。0 は健康）、`gives`（信頼などの条件で渡す品）、`convinced_by`（見せると説得しやすくなる品）、`moves`（フラグのあとの居場所） |
| `items` | `kind`（`key` `permit` `disguise` `tool` `medicine` `evidence` `material` `keepsake`）、`desc`、在りかとして `pos` か `held_by`。`owner` を書くと持ち出しが盗みになる。`grants` は持つだけで得る効果、`medicine` は薬の強さ |
| `features` | 調べる対象。`icon`（`mold` `valve` `stone` `shelf` `board` `bell`）、`needs`（調べる条件）、`hint`、`reveals`（分かること）。`reading: true` は弱点「字が読めない」が効く |

### 条件の書き方

`opens` `restricted` `needs` `when` は条件の配列で、**どれかひとつ**を満たせば通ります。空なら条件なしです。

```json
[{"item": "bridge_pass"}, {"effect": "authority", "min": 1}, {"trust": "sayo", "min": 2}, {"flag": "bridge_open"}]
```

能力だけ、品だけ、信頼だけでも通れるよう2つ以上並べると、どんな主人公でも道が残ります。

## クエストの素材

| 項目 | 内容 |
|---|---|
| `incidents` | 事件。`name` `facts`（AI に渡す事実）`ids`（関係する人・場所・品） |
| `outcomes` | 結末の選択肢。`name` `result`（選んだあとの文）`effects`。`relates` を書くと、そのIDが関わる依頼でだけ選べる。`requires_flag_absent` はフラグが立つと選べなくなる |

`effects` に書けるもの: `{"flag": "…"}` `{"faction": "…", "add": 1}` `{"trust": "…", "add": 2}`

結末のフラグは、扉の `opens`・見張りの `when_flag`・人の `moves`・掟の `off_flag` から参照できます。これで、選んだ結末が次の依頼の地図に残ります。

## 新しい能力や弱点を足すとき

効果の数値・判定はゲーム側の部品です。`data/rules/effects.json` に定義を足し、`scripts/core/sim.gd`（効き目）と `scripts/core/solver.gd`（達成できるかの確認）に扱いを加えます。JSON だけでは増やせません。

`effects.json` の `cues` は、文章に出やすい言い回しの一覧です。ここに言葉を足すと、AI が能力や弱点を見落としにくくなります。
