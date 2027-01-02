extends SceneTree
## 実モデルでの生成確認（画面なし）。主人公と最初の依頼を作り、結果と差を表示する。
## 例: godot --headless --path . --script tests/real_model.gd -- --cases=0,1 --timeout=600 --out=/tmp/real.json
##   --cases   CASES の番号（省略ですべて）
##   --next=セーブのパス --times=3   依頼を済ませたセーブから、次の依頼だけを作る

const CASES: Array = [
	["bell_citadel", 0], ["bell_citadel", 1], ["bell_citadel", 2],
	["floodgate_city", 0], ["floodgate_city", 1], ["floodgate_city", 2],
]


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	var args := {}
	for a in OS.get_cmdline_user_args():
		var kv := a.trim_prefix("--").split("=", true, 1)
		args[kv[0]] = kv[1] if kv.size() > 1 else "1"
	Settings.values()["timeout_sec"] = float(args.get("timeout", "600"))
	var gen := Generator.new()
	root.add_child(gen)
	if args.has("seed"):
		gen.fixed_seed = int(args["seed"])
	if args.has("next"):
		await _next(gen, args["next"], int(args.get("times", "1")))
		return
	var picks: Array = Array((args["cases"] as String).split(",")) if args.has("cases") else range(CASES.size())
	var results: Array = []
	for p: Variant in picks:
		var c: Array = CASES[int(p)]
		var world := WorldData.load_by_id(c[0])
		var text: String = world.raw["hero_examples"][c[1]]
		print("==== %s ／ %s" % [world.name, text])
		var t0 := Time.get_ticks_msec()
		var h: Dictionary = await gen.make_hero(world, text)
		_attempts(h)
		if not h["ok"]:
			print("  NG 主人公: ", h["message"])
			continue
		var hero: Dictionary = h["hero"]
		print("  OK 主人公 %d秒 %s" % [(Time.get_ticks_msec() - t0) / 1000, h["stats"]])
		print("  %s（%s）体力%d 気力%d 人あたり%d" % [hero["name"], hero["title"], hero["hp_max"], hero["en_max"], hero["influence"]])
		print("  %s / %s / %s" % [hero["looks"], hero["past"], hero["nature"]])
		for a: Dictionary in hero["abilities"]:
			print("   能力 %s%d「%s」%s: %s%s" % [a["effect"], a["level"], a["quote"], a["name"], a["how"], "（置き換え）" if a["substitute"] else ""])
		for a: Dictionary in hero["weaknesses"]:
			print("   弱点 %s%d「%s」%s: %s" % [a["effect"], a["level"], a["quote"], a["name"], a["how"]])
		for a: Dictionary in hero["on_hold"]:
			print("   保留「%s」%s → %s" % [a["quote"], a["reason"], a["nearest"]])
		for n: String in hero["notes"]:
			print("   注 ", n)
		print("   目的 %s/%s: %s" % [hero["motive"]["kind"], hero["motive"]["about"], hero["motive"]["text"]])
		t0 = Time.get_ticks_msec()
		var sim := Sim.create(world, hero)
		var q: Dictionary = await gen.make_quest(sim)
		_attempts(q)
		if not q["ok"]:
			print("  NG 依頼: ", q["message"])
			continue
		var quest: Dictionary = q["quest"]
		print("  OK 依頼 %d秒 %s" % [(Time.get_ticks_msec() - t0) / 1000, q["stats"]])
		print("  「%s」%s: %s" % [quest["title"], world.label(quest["giver"]), quest["request"]])
		print("   つながり: ", quest["link"])
		for s: Dictionary in quest["steps"]:
			print("   - %s（%s）" % [sim.step_label(s), s["text"]])
		for a: Dictionary in quest["approaches"]:
			print("   手段 %s: %s %s" % [a["means"], a["text"], "確認済み" if a["confirmed"] else ""])
		for id: String in quest["lines"]:
			print("   %s「%s」" % [world.label(id), quest["lines"][id]])
		for x: Dictionary in quest["choices"]:
			print("   結末 %s: %s" % [x["outcome"], x["text"]])
		print("   道 %dターン %s" % [quest["route"]["turns"], quest["route"]["means"]])
		results.append({"world": world.id, "text": text, "hero": hero, "quest": quest, "hero_raw": h["raw"], "quest_raw": q["raw"]})
		if args.has("out"):
			var f := FileAccess.open(args["out"], FileAccess.WRITE)
			f.store_string(JSON.stringify(results, "  ", false))
	print("結果: %d / %d 件で、遊べる主人公と依頼ができた" % [results.size(), picks.size()])
	quit(0 if results.size() == picks.size() else 1)


func _next(gen: Generator, path: String, times: int) -> void:
	var good := 0
	for i in times:
		var state: Dictionary = Sim.ints(JSON.parse_string(FileAccess.get_file_as_string(path)))["state"]
		var loaded := Sim.from_dict(WorldData.load_by_id(state["world_id"]), state)
		var t0 := Time.get_ticks_msec()
		var q: Dictionary = await gen.make_quest(loaded)
		_attempts(q)
		if not q["ok"]:
			print("  NG 次の依頼: ", q["message"])
			continue
		good += 1
		var quest: Dictionary = q["quest"]
		print("  OK 次の依頼 %d秒 作り直し%d回 きっかけ %s 「%s」%s: %s" % [(Time.get_ticks_msec() - t0) / 1000, q["attempts"].size(), quest["follows"], quest["title"], loaded.world.label(quest["giver"]), quest["request"]])
		for s: Dictionary in quest["steps"]:
			print("   - ", loaded.step_label(s))
		print("   道 %dターン %s" % [quest["route"]["turns"], quest["route"]["means"]])
	print("結果: %d / %d 件で、次の依頼ができた" % [good, times])
	quit(0 if good == times else 1)


func _attempts(r: Dictionary) -> void:
	for a: Dictionary in r.get("attempts", []):
		print("   見送り: ", " ".join(PackedStringArray(a["errors"])))
