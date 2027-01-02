extends SceneTree
## 画面を通した通し確認。キー入力だけで、世界選択 → 主人公の生成 → 依頼の達成 → 次の依頼 → 保存と再開 まで進める。
## 例: godot --path . --script tests/e2e.gd -- --world=bell_citadel --text="…" --shots=/tmp/shots
##   --mock      模擬サーバーの見本で動かす（付けなければ実モデル）
##   --quests=2  続けて達成する依頼の数（最後に、もう1件の生成まで確かめる）

var args := {}
var driver: Driver
var report := {"checks": []}


func _initialize() -> void:
	for a in OS.get_cmdline_user_args():
		var kv := a.trim_prefix("--").split("=", true, 1)
		args[kv[0]] = kv[1] if kv.size() > 1 else "1"
	var main: Main = (load("res://scenes/main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	driver = Driver.new(self, main)
	driver.shots = args.get("shots", "")
	RenderingServer.render_loop_enabled = false
	if driver.shots != "":
		DirAccess.make_dir_recursive_absolute(driver.shots)
	_run.call_deferred()


func check(ok: bool, text: String) -> bool:
	print(("  OK " if ok else "  NG ") + text)
	report["checks"].append([ok, text])
	return ok


func _finish() -> void:
	var bad := 0
	for c: Array in report["checks"]:
		if not c[0]:
			bad += 1
	print("結果: %s（%d項目、NG %d、キー入力 %d 回）" % ["OK" if bad == 0 else "NG", report["checks"].size(), bad, driver.keys_sent])
	if args.has("report"):
		var f := FileAccess.open(args["report"], FileAccess.WRITE)
		f.store_string(JSON.stringify(report, "  ", false))
	quit(1 if bad else 0)


func _run() -> void:
	var main := driver.main
	var mock: MockOllama
	if args.has("mock"):
		mock = MockOllama.new()
		root.add_child(mock)
		mock.start()
		main.generator.client.port = mock.port
		var event_id := "quest_1"
		mock.queue = [{"content": Samples.shadow_hero(), "delay": 0.6}, {"content": Samples.shadow_quest(), "delay": 0.6}, {"content": Samples.next_quest(event_id), "delay": 0.6}]
		args["text"] = Samples.shadow_text()
		args["world"] = "bell_citadel"
	if args.has("timeout"):
		Settings.values()["timeout_sec"] = float(args["timeout"])
	if args.has("seed"):
		main.generator.fixed_seed = int(args["seed"])
	SaveStore.dir = "user://saves_test"   # 遊んだセーブには触らない
	for slot in range(1, SaveStore.SLOTS + 1):
		SaveStore.erase(slot)
	main.show_title()
	await driver.frames(5)
	await driver.shot("title")
	check(await driver.press_button("はじめから"), "タイトルから始める")
	await driver.frames(3)
	await driver.shot("worlds")
	var world := WorldData.load_by_id(args["world"])
	for w in WorldData.load_all():
		if w.id == world.id:
			break
		await driver.key(KEY_TAB)
	check(await driver.press_button("この世界にする"), "世界を選ぶ")
	await driver.frames(3)
	var screen := main.screen as HeroScreen
	if not check(screen != null and screen.world.id == args["world"], "選んだ世界の主人公入力が開く"):
		_finish()
		return
	await driver.shot("hero_empty")
	await driver.type_text(args["text"])
	check(screen.edit.text == args["text"], "日本語の文章を入力できる")
	await driver.key(KEY_ENTER, true)
	await driver.frames(20)
	await driver.shot("busy")
	var t0 := Time.get_ticks_msec()
	await driver.idle_until(func() -> bool: return screen.busy == null)
	report["first_generation_sec"] = (Time.get_ticks_msec() - t0) / 1000.0
	if not check(not screen.hero.is_empty() and not screen.quest.is_empty(), "主人公と最初の依頼ができる（%.0f秒）" % report["first_generation_sec"]):
		await driver.shot("error")
		_finish()
		return
	report["hero"] = screen.hero
	report["quest1"] = screen.quest
	_print_hero(screen.hero, world)
	_print_quest(screen.sim, screen.quest)
	await driver.shot("result")
	screen._scroll.scroll_vertical = 100000
	await driver.shot("result_quest")
	await driver.key(KEY_ENTER)
	await driver.frames(4)
	if not check(driver.play() != null and driver.play().sim.quest_phase == "active", "確定して遊びはじめる"):
		_finish()
		return
	await driver.shot("play_start")
	for n in range(1, int(args.get("quests", "1")) + 1):
		if not await _one_quest(n):
			break
	_finish()


func _one_quest(n: int) -> bool:
	var p := driver.play()
	var total: int = p.sim.quest["steps"].size()
	var turn := p.sim.turn
	var err := await driver.finish_steps(func(_a: Dictionary) -> void:
		await driver.shot("play_q%d_step%d" % [n, p.sim.step]))
	if not check(err == "", "依頼%d「%s」の%d手順をキー操作で達成（%dターン）%s" % [n, p.sim.quest["title"], total, p.sim.turn - turn, err]):
		await driver.shot("stuck")
		return false
	report["usage%d" % n] = p.sim.usage.keys()
	print("  効いた手段: ", p.sim.usage.keys())
	await driver.frames(3)
	await driver.shot("choice%d" % n)
	var pick := (n - 1) % 2
	check(await driver.choose("choice:%d" % pick), "結末を選ぶ")
	check(p.sim.quest_phase == "cleared", "依頼%dが解決済みになる（%s）" % [n, p.sim.events.back()["text"]])
	await driver.frames(3)
	await driver.shot("cleared%d" % n)
	await driver.key(KEY_ESCAPE)

	# 保存して、タイトルから再開する
	await driver.key(KEY_F5)
	var before := JSON.stringify(Sim.ints(JSON.parse_string(JSON.stringify(p.sim.to_dict()))))
	await driver.key(KEY_ESCAPE)
	await driver.choose("title")
	await driver.frames(4)
	if n == 1:
		await driver.shot("title_continue")
	check(await driver.press_button("つづきから 1"), "タイトルから再開する")
	await driver.frames(4)
	p = driver.play()
	if not check(p != null, "プレイ画面に戻る"):
		return false
	var after := JSON.stringify(Sim.ints(JSON.parse_string(JSON.stringify(p.sim.to_dict()))))
	check(before == after, "主人公・依頼・選択の結果が保存前と同じ")

	await driver.key(KEY_N)
	var t0 := Time.get_ticks_msec()
	await driver.idle_until(func() -> bool: return p.mode != "busy")
	var ok := check(p.sim.drafts.has("offer"), "結果を受けた次の依頼ができる（%.0f秒）" % ((Time.get_ticks_msec() - t0) / 1000.0))
	await driver.frames(4)
	await driver.shot("offer%d" % (n + 1))
	if not ok:
		return false
	var offer: Dictionary = p.sim.drafts["offer"]
	report["quest%d" % (n + 1)] = offer
	_print_quest(p.sim, offer)
	check(offer["follows"] != "", "前の出来事を受けている（%s）" % offer["follows"])
	check(await driver.choose("accept"), "次の依頼を引き受ける")
	check(p.sim.quest_phase == "active" and p.sim.quest_no == n + 1, "依頼%dが始まる" % (n + 1))
	await driver.shot("play_q%d" % (n + 1))
	return true


func _print_hero(h: Dictionary, w: WorldData) -> void:
	print("  主人公: %s（%s）体力%d 気力%d 人あたり%d" % [h["name"], h["title"], h["hp_max"], h["en_max"], h["influence"]])
	for a: Dictionary in h["abilities"]:
		print("    能力 %s Lv%d「%s」%s" % [a["effect"], a["level"], a["quote"], "（置き換え）" if a["substitute"] else ""])
	for a: Dictionary in h["weaknesses"]:
		print("    弱点 %s Lv%d「%s」" % [a["effect"], a["level"], a["quote"]])
	for a: Dictionary in h["on_hold"]:
		print("    保留「%s」%s → %s" % [a["quote"], a["reason"], a["nearest"]])
	print("    目的 %s / %s: %s" % [h["motive"]["kind"], w.label(h["motive"]["about"]), h["motive"]["text"]])


func _print_quest(sim: Sim, q: Dictionary) -> void:
	print("  依頼「%s」%s: %s" % [q["title"], sim.world.label(q["giver"]), q["request"]])
	for s: Dictionary in q["steps"]:
		print("    - ", sim.step_label(s))
	print("    つながり: ", q["link"])
	print("    確認済みの道: %dターン %s" % [q["route"]["turns"], q["route"]["hint"]])
