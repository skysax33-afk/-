extends SceneTree
## real_model.gd の --out で保存した主人公と依頼を、キー入力だけで最後まで遊ぶ。
## 例: godot --path . --script tests/replay.gd -- --from=/tmp/real.json --shots=/tmp/shots --only=3

var driver: Driver
var bad := 0


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var args := {}
	for a in OS.get_cmdline_user_args():
		var kv := a.trim_prefix("--").split("=", true, 1)
		args[kv[0]] = kv[1] if kv.size() > 1 else "1"
	SaveStore.dir = "user://saves_test"   # 遊んだセーブには触らない
	var main: Main = (load("res://scenes/main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	driver = Driver.new(self, main)
	driver.shots = args.get("shots", "")
	RenderingServer.render_loop_enabled = false
	if driver.shots != "":
		DirAccess.make_dir_recursive_absolute(driver.shots)
	var rows: Array = Sim.ints(JSON.parse_string(FileAccess.get_file_as_string(args["from"])))
	for i in rows.size():
		if args.has("only") and int(args["only"]) != i:
			continue
		var world := WorldData.load_by_id(rows[i]["world"])
		var sim := Sim.create(world, rows[i]["hero"])
		sim.start_quest(rows[i]["quest"])
		main.start_play(sim, 1)
		await driver.frames(4)
		await driver.shot("r%d_start" % i)
		var turn := sim.turn
		var err := await driver.finish_steps(func(_a: Dictionary) -> void: await driver.shot("r%d_step%d" % [i, sim.step]))
		await driver.frames(3)
		await driver.shot("r%d_choice" % i)
		var ok := err == "" and await driver.choose("choice:0") and sim.quest_phase == "cleared"
		bad += 0 if ok else 1
		print("  %s %s ／ %s「%s」 %dターン 効いた手段 %s %s" % ["OK" if ok else "NG", world.name, sim.hero["name"], sim.quest["title"], sim.turn - turn, sim.usage.keys(), err])
		await driver.key(KEY_ESCAPE)
	print("結果: %s（NG %d、キー入力 %d 回）" % ["OK" if bad == 0 else "NG", bad, driver.keys_sent])
	quit(1 if bad else 0)
