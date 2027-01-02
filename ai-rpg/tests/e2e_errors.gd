extends SceneTree
## 生成がうまくいかないときの画面を、キー入力で確かめる（模擬サーバー）。
## 例: godot --path . --script tests/e2e_errors.gd -- --shots=/tmp/shots

var driver: Driver
var mock: MockOllama
var bad := 0
var count := 0


func _initialize() -> void:
	var shots := ""
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--shots="):
			shots = a.trim_prefix("--shots=")
			DirAccess.make_dir_recursive_absolute(shots)
	var main: Main = (load("res://scenes/main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	driver = Driver.new(self, main)
	driver.shots = shots
	RenderingServer.render_loop_enabled = false
	_run.call_deferred()


func check(ok: bool, text: String) -> void:
	count += 1
	bad += 0 if ok else 1
	print(("  OK " if ok else "  NG ") + text)


func _result_text(screen: HeroScreen) -> String:
	var out := ""
	for c in screen._result.find_children("*", "Label", true, false):
		out += (c as Label).text + "\n"
	return out


func _wait(screen: HeroScreen) -> void:
	await driver.idle_until(func() -> bool: return screen.busy == null)
	await driver.frames(5)


func _run() -> void:
	var main := driver.main
	mock = MockOllama.new()
	root.add_child(mock)
	main.generator.client.port = mock.port
	main.show_hero(WorldData.load_by_id("bell_citadel"))
	await driver.frames(4)
	var screen := main.screen as HeroScreen
	await driver.type_text(Samples.shadow_text())

	# Ollama が止まっている
	await driver.key(KEY_ENTER, true)
	await _wait(screen)
	check("Ollama" in _result_text(screen) and screen.hero.is_empty(), "Ollama が止まっていると、画面で案内する")
	check(screen.edit.text == Samples.shadow_text(), "書いた文章は残っている")
	await driver.shot("offline")

	# 起動したが、モデルがない
	mock.start()
	mock.models = ["other:1b"]
	await driver.key(KEY_ENTER)
	await _wait(screen)
	check("ollama pull" in _result_text(screen), "モデルがないと、取得のコマンドを案内する")
	await driver.shot("no_model")

	# 生成を途中で取り消す
	mock.models = [Settings.model()]
	mock.queue = [{"hang": true}]
	await driver.key(KEY_ENTER)
	await driver.idle_until(func() -> bool: return mock.requests.size() == 1)
	await driver.key(KEY_ESCAPE)
	await _wait(screen)
	check("取り消し" in _result_text(screen), "生成中に Esc で取り消せる")

	# 存在しないIDと達成できない条件が続いたら、主人公を残して再試行画面へ
	var ghost := Samples.shadow_quest()
	ghost["steps"][2]["npc"] = "ghost"
	var stuck := Samples.shadow_quest()
	stuck["steps"][2] = {"type": "persuade", "npc": "helma"}
	mock.queue = [{"content": Samples.shadow_hero()}]
	for k in int(Settings.values()["max_attempts"]):
		mock.queue.append({"content": ghost if k % 2 == 0 else stuck})
	await driver.key(KEY_ENTER)
	await _wait(screen)
	var text := _result_text(screen)
	check("ghost" in text and "行き詰まります" in text, "存在しないIDと達成できない手順を見送り、理由を見せる")
	check(mock.queue.is_empty() and not screen.hero.is_empty() and screen.quest.is_empty(), "%d回で止まり、主人公は残る" % int(Settings.values()["max_attempts"]))
	await driver.shot("rejected")

	# 再試行で成功する
	mock.queue = [{"content": Samples.shadow_quest()}]
	await driver.key(KEY_ENTER)
	await _wait(screen)
	check(not screen.quest.is_empty(), "もう一度試すと、同じ主人公のまま依頼ができる")
	await driver.shot("recovered")
	print("結果: %s（%d項目、NG %d）" % ["OK" if bad == 0 else "NG", count, bad])
	quit(1 if bad else 0)
