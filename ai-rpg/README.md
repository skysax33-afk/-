# ひとことの主人公（ローカルAI RPG 試作）

主人公を日本語の文章ひとつで書くと、PCの中で動くAIが、能力・弱点・目的と最初の依頼を作ります。
書いた文章は攻略に効きます。「影から影に渡れる」と書けば検問の裏へ抜けられ、「鐘の音で動けなくなる」と書けば鐘の鳴るあいだ足が止まります。

- AI は Ollama（`http://127.0.0.1:11434`）だけを使います。クラウドのAI・APIキー・課金は使いません
- 初回の準備が終われば、インターネットなしで遊べます
- 対応: Windows x64。想定環境は GeForce RTX 5070（VRAM 12GB）

## はじめかた（Windows）

PowerShell でこのフォルダ（`ai-rpg`）を開き、順に実行します。

```powershell
powershell -ExecutionPolicy Bypass -File .\setup.ps1    # 初回だけ
powershell -ExecutionPolicy Bypass -File .\play.ps1     # 遊ぶとき
```

`setup.ps1` は次のものをそろえ、日本語の応答とJSON出力まで確かめます。入っているものは取得しません。管理者権限は不要です。

| もの | 版 | 取得元 | 大きさ | 置き場所 |
|---|---|---|---|---|
| Godot（ポータブル） | 4.8-stable | Godot 公式の GitHub リリース | 約70MB | `tools\godot` |
| Ollama | 0.40.26（導入済みならその版） | Ollama 公式の GitHub リリース | 約2.1GB | `%LOCALAPPDATA%\Programs\Ollama` |
| 学習済みモデル | `qwen3.5:4b` | Ollama 公式ライブラリ | 約3.3GB | `%USERPROFILE%\.ollama\models` |

Godot と Ollama は、ダウンロードしたファイルのハッシュ値を公式の値と照合してから使います。

実行ファイルを作る場合（はじめの1回は、書き出しテンプレート約1.4GBを取得します）:

```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1    # build\windows\LocalAiRpg.exe ができる
```

`LocalAiRpg.exe` があると、`play.ps1` はそれを起動します。exe を直接開くときは、先に Ollama を起動してください。
署名のない試作品なので、Windows の SmartScreen が確認を出すことがあります。

## 遊びかた

1. 世界を選ぶ
2. 主人公を文章で書き、Ctrl+Enter。容姿・経歴・できること・弱点・望みを自由に混ぜてよい
3. 結果を見る。気に入らなければ、文章を直して作り直す
4. 依頼をこなし、結末を選ぶ。結末は世界に残り、次の依頼に引き継がれる。依頼を終えると出発点に戻り、体力と気力が回復する

見張りに見つかると、体力が1減って出発点へ戻されます。

| キー | 動作 |
|---|---|
| 矢印 / WASD | 歩く（1歩で1ターン） |
| Space | 1ターン待つ |
| E / Enter | 話す・調べる・拾う・開ける |
| 1 2 3 | 能力を使う |
| I / Tab | 手帳（人物・持ち物・依頼） |
| H | 達成できると確かめた道の手がかり |
| N | 次の依頼を作る |
| F5 | 保存（3枠。区切りでも自動で保存） |
| M | 音を消す |
| Esc | メニュー / 戻る / 生成の取り消し |

会話や選択肢は数字キーでも選べます。

| 世界 | 特徴 |
|---|---|
| 鐘守りの城塞領ベルグラント | 影と残響の小さな異能がある。停止の鐘が鳴るあいだに歩くと、夜警に連れ戻される |
| 水門都市ナナセキ | 魔法はない。満潮で足場が沈み、北岸は許可証がないと歩けない。影渡りのような異能は「保留」になり、近い力に置き換わる |

## モデルを変える

次のどれかで変えられます。上にあるものが優先です。

1. ゲームのタイトル →「設定（AIモデル）」。PCに入っているモデルから選べる
2. `config.json` の `model`（exe では、隣に置いた `config.json`）

新しいモデルの取得は `.\setup.ps1 -Model qwen3.5:9b` か `ollama pull qwen3.5:9b` です。
12GB の VRAM では、まず `qwen3.5:4b` を勧めます。インターネット上で動くモデル（名前の末尾が `cloud`）は使えません。

`config.json` のほかの項目: `timeout_sec`（1回の生成を待つ秒数）、`max_attempts`（作り直しの上限）、`num_ctx`（文脈の長さ）、`temperature`（ばらつき）。

## 世界を増やす

`data/worlds/` に JSON を足すと、世界選択に並びます。プログラムの変更は要りません。
書式は [docs/world-format.md](docs/world-format.md) にあります。

## 困ったとき

| 表示 | すること |
|---|---|
| Ollama に接続できません | スタートメニューから Ollama を起動し、「もう一度試す」 |
| モデルがまだ入っていません | `setup.ps1` か `ollama pull qwen3.5:4b` |
| 時間内に返答がありませんでした | もう一度試す。CPU で動いている場合は `config.json` の `timeout_sec` を増やす |
| 4回試しましたが… | 画面に見送った理由が出る。もう一度試すか、文章を少し変える |

Ollama が止まっていても、セーブデータの続きは遊べます。
セーブと生成の記録は `%APPDATA%\LocalAiRpg` にあります。`generations` には、AI へ渡した文、返答、見送った理由が残ります。

## しくみ

AI が決めるのは「文章のどの部分が、どの効果に当たるか」と文面だけです。数値・対象・成立するかどうかは、ゲーム側が決めます。

1. **主人公**: 効果のID一覧（能力14種・弱点11種）から JSON Schema で選ばせる。文章に根拠がない能力は外し、強さの合計を枠に収める
2. **依頼**: その主人公が行ける場所、能力が効く対象を先に調べ、存在するIDだけを選ばせる
3. **確認**: プレイと同じルールで最後まで歩いてみて、達成できる道が見つかった依頼だけを採用する。だめなら理由を添えて作り直し、4回で止まる

| 場所 | 内容 |
|---|---|
| `data/worlds/` `data/rules/` | 世界のデータ / 能力と弱点の定義 |
| `scripts/core/` | ルール、達成できるかの確認、保存 |
| `scripts/ai/` | Ollama との通信、指示文と JSON Schema、作り直し |
| `scripts/ui/` | 画面 |
| `tests/` | テスト。`mock_ollama.gd` は異常系を再現する模擬サーバー |

## 検証

@@VERIFY@@

### テストの実行

```powershell
$godot = '.\tools\godot\Godot_v4.8-stable_win64_console.exe'
& $godot --headless --path . --script tests/run_tests.gd                            # ルール・確認・保存・通信（模擬サーバー）
& $godot --path . --script tests/e2e.gd -- --mock                                   # 画面を通した確認（模擬サーバー）
& $godot --path . --script tests/e2e_errors.gd                                      # 停止・取り消し・再試行の画面（模擬サーバー）
& $godot --headless --path . --script tests/real_model.gd -- --cases=0,1            # 実モデルで主人公と依頼を作る
& $godot --path . --script tests/e2e.gd -- --world=bell_citadel --text="名はカゲリ。影から影に渡れるが、鐘の音を聞くと動けなくなる。妹の行方の真相を探している。"
```

画面のテストは同じポートを使うので、ひとつずつ動かしてください。
テストのセーブは `saves_test` に分けてあるので、遊んだデータは消えません。

## ライセンス

同梱フォント BIZ UDPGothic は SIL Open Font License 1.1（`assets/fonts/OFL.txt`）です。画像と音は、プログラムで描いた仮のものです。
