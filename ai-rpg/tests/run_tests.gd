extends SceneTree
## 自動テスト（AI なし。生成まわりは模擬サーバーの見本を使う）
## 全部:   godot --headless --path . --script tests/run_tests.gd
## 一部:   … --script tests/run_tests.gd -- rules solver
## 種類:   data / rules / solver / build / save / generate

const GROUPS: PackedStringArray = ["data", "rules", "solver", "build", "save", "generate"]
const SAVE_SLOT_TEST := 9

var passed := 0
var failed := 0


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	SaveStore.dir = "user://saves_test"   # 遊んだセーブには触らない
	var wanted := OS.get_cmdline_user_args()
	for g in GROUPS:
		if wanted.is_empty() or g in wanted:
			print("[%s]" % g)
			await call("_test_" + g)
	print("結果: %s（OK %d / NG %d）" % ["OK" if failed == 0 else "NG", passed, failed])
	quit(1 if failed else 0)


func check(ok: bool, text: String) -> void:
	if ok:
		passed += 1
		print("  OK ", text)
	else:
		failed += 1
		print("  NG ", text)


func world(id: String) -> WorldData:
	return WorldData.load_by_id(id)


## 能力と弱点だけを指定した主人公で始める
func start(w: WorldData, abilities: Dictionary, weaknesses: Dictionary = {}, extra: Dictionary = {}) -> Sim:
	var hero := {"name": "試", "hp_max": 4, "en_max": 5, "influence": 1, "abilities": [], "weaknesses": [], "motive": {"kind": "truth", "about": w.incidents.keys()[0], "text": "試す"}}
	for id: String in abilities:
		hero["abilities"].append({"effect": id, "level": abilities[id], "name": id, "quote": "", "how": ""})
	for id: String in weaknesses:
		hero["weaknesses"].append({"effect": id, "level": weaknesses[id], "name": id, "quote": "", "how": ""})
	hero.merge(extra, true)
	return Sim.create(w, hero)


func quest_of(w: WorldData, steps: Array) -> Dictionary:
	return {"title": "試し", "giver": w.npcs.keys()[0], "incident": w.incidents.keys()[0], "steps": steps, "choices": [], "follows": ""}


func has_text(list: Variant, part: String) -> bool:
	return Array(list).any(func(t: String) -> bool: return t.contains(part))


# ---- 世界データ ------------------------------------------------------------

func _test_data() -> void:
	var worlds := WorldData.load_all()
	check(worlds.size() == 2, "世界が2つ読める")
	for w in worlds:
		check(WorldData.check_raw(w.raw).is_empty(), "%s: 形式の誤りなし" % w.name)
		check(w.npcs.size() >= 4 and w.incidents.size() >= 3 and w.outcomes.size() >= 5, "%s: NPC %d・事件 %d・結末 %d" % [w.name, w.npcs.size(), w.incidents.size(), w.outcomes.size()])
		var good := true
		for g in w.guards:
			good = good and w.period % (g["cells"] as Array).size() == 0
			for c: Vector2i in g["cells"]:
				good = good and not w.tile(c) in ["wall", "water"]
		check(good, "%s: 見張りの巡回が周期に合い、壁に入らない" % w.name)
		# 何でもできる主人公なら、すべての場所・人・品・対象に手が届く
		var all := {}
		for id: String in w.raw["abilities"]:
			all[id] = 3
		var sv := Solver.survey(start(w, all, {}, {"influence": 3}))
		check(sv["locations"].size() == w.zones.size() and sv["npcs"].size() == w.npcs.size() and sv["items"].size() == w.items.size() and sv["features"].size() == w.features.size(), "%s: 届かない場所・人・品・対象がない" % w.name)
	var raw: Dictionary = worlds[0].raw.duplicate(true)
	raw["gates"][0]["opens"].append({"item": "ghost_key"})
	raw["abilities"].append("fly")
	raw["map"][3] = raw["map"][3] + "#"
	var errors := WorldData.check_raw(raw)
	check(has_text(errors, "長さが違います"), "壊れた世界データ: 地図の幅の誤りを見つける")
	raw["map"][3] = String(raw["map"][3]).left(-1)
	errors = WorldData.check_raw(raw)
	check(has_text(errors, "ghost_key") and has_text(errors, "fly"), "壊れた世界データ: 存在しないIDと未実装の能力を見つける")


# ---- ルール --------------------------------------------------------------

func _test_rules() -> void:
	var bell := world("bell_citadel")
	var city := world("floodgate_city")

	# 影渡り
	var s := start(bell, {"shadow_step": 2})
	s.pos = Vector2i(8, 8)
	s.turn = 20 - 20
	check(s.act({"a": "shadow", "to": [8, 6]})["ok"] and s.pos == Vector2i(8, 6) and s.en == 3, "影渡り: 検問の壁を越えて中庭の影へ移り、気力を2使う")
	check(not s.act({"a": "shadow", "to": [20, 5]})["ok"], "影渡り: 射程の外へは渡れない")
	s.pos = Vector2i(9, 8)
	check(s.act({"a": "shadow", "to": [8, 6]})["why"].contains("影のマス"), "影渡り: 影に立っていないと使えない")
	s.pos = Vector2i(8, 8)
	s.en = 1
	check(s.act({"a": "shadow", "to": [8, 6]})["why"].contains("気力"), "影渡り: 気力が足りないと使えない")

	# 鐘で硬直
	s = start(bell, {"shadow_step": 2}, {"sound_freeze": 2})
	s.pos = Vector2i(7, 8)
	s.turn = 16
	check(s.is_frozen(s.pos, 16) and not s.act({"a": "move", "d": [1, 0]})["ok"] and not s.act({"a": "shadow", "to": [8, 6]})["ok"], "鐘で硬直: 鳴っているあいだは歩けず、影渡りもできない")
	check(s.act({"a": "wait"})["ok"], "鐘で硬直: 待つことはできる")
	s.turn = 24
	check(s.act({"a": "move", "d": [1, 0]})["ok"], "鐘で硬直: 鳴りやめば動ける")
	s.turn = 16
	s.inventory.append("wax_plugs")
	check(not s.is_frozen(s.pos, 16), "鐘で硬直: 耳栓があれば防げる")
	s.inventory.clear()
	check(not s.is_frozen(Vector2i(25, 9), 16), "鐘で硬直: 音の届かない地下水路では起きない")
	s = start(bell, {}, {"sound_freeze": 1})
	check(s.is_frozen(s.pos, 16) and not s.is_frozen(s.pos, 21), "鐘で硬直（軽い）: 前半だけ動けない")
	s = start(city, {}, {"sound_freeze": 2})
	check(s.is_frozen(s.pos, 12) and not s.is_frozen(s.pos, 16), "水門都市では満潮の警笛で固まる")

	# 検問と立ち入り
	s = start(bell, {})
	s.pos = Vector2i(13, 8)
	check(s.act({"a": "move", "d": [0, -1]})["why"].contains("北検問"), "検問: 通行証も身分もなければ通れない")
	s = start(bell, {"authority": 1})
	s.pos = Vector2i(13, 8)
	check(s.act({"a": "move", "d": [0, -1]})["ok"], "検問: 顔が利けば通れる")
	s = start(bell, {"authority": 1}, {"wanted": 1})
	s.pos = Vector2i(13, 8)
	check(not s.act({"a": "move", "d": [0, -1]})["ok"], "検問: 追われる身だと身分では通れない")
	s.inventory.append("watch_cloak")
	check(s.act({"a": "move", "d": [0, -1]})["ok"], "検問: 追われる身でも変装なら通れる")

	# 見つかる
	s = start(bell, {})
	var spot := Vector2i(-1, -1)
	for i in bell.size:
		if s.seen_table()[1 * bell.size + i] == 1 and bell.zone_at(bell.cell(i)).get("id", "") == "upper_yard" and bell.tiles[i] == "floor":
			spot = bell.cell(i)
	s.pos = spot
	var r := s.act({"a": "wait"})
	check(r["caught"] and s.pos == bell.start and s.hp == 3, "見張り: 立入制限の場所で見られると連れ戻され、体力が1減る")
	s = start(bell, {"authority": 2})
	s.pos = spot
	check(not s.act({"a": "wait"})["caught"], "見張り: 身分があれば同じ場所でも咎められない")
	var plain := start(bell, {})
	var sneaky := start(bell, {"stealth": 3})
	check(sneaky.seen_table().count(1) < plain.seen_table().count(1), "忍び足: 見られるマスが減る（%d → %d）" % [plain.seen_table().count(1), sneaky.seen_table().count(1)])
	s = start(bell, {})
	s.hp = 1
	s.pos = spot
	s.act({"a": "wait"})
	check(s.hp == s.hp_max() and has_text(s.events.map(func(e: Dictionary) -> String: return e["id"]), "collapse"), "体力が尽きても続けられ、出来事として残る")

	# 水・壁・暗闇・疾走・遅い足
	s = start(city, {})
	s.pos = Vector2i(3, 9)
	s.turn = 12
	check(not s.act({"a": "move", "d": [0, -1]})["ok"], "潮: 満潮では低い足場に入れない")
	s.turn = 0
	check(s.act({"a": "move", "d": [0, -1]})["ok"], "潮: 引き潮なら渡れる")
	s.turn = 11
	r = s.act({"a": "wait"})
	check(r["caught"] and s.pos == city.start, "潮: 足場に残っているとさらわれる")
	s = start(city, {"swim": 1})
	s.pos = Vector2i(5, 9)
	check(s.act({"a": "move", "d": [0, -1]})["ok"] and s.en == 3, "泳ぎ: 深い水に入れて、気力を2使う")
	s = start(bell, {"climb": 3})
	s.pos = Vector2i(20, 8)
	check(s.act({"a": "move", "d": [0, -1]})["ok"] and s.en == 5, "登攀3: 気力なしで壁を登る")
	s = start(bell, {"night_eye": 1}, {})
	s.pos = Vector2i(24, 10)
	check(s.block_reason(Vector2i(24, 11), 0) == "", "夜目: 灯りなしで暗闇に入れる")
	s = start(bell, {}, {"dark_fear": 1})
	s.inventory.append("lantern")
	check(s.block_reason(Vector2i(24, 11), 0) != "", "暗闇が怖い: 灯りがあっても入れない")
	s = start(bell, {"dash": 3})
	s.pos = Vector2i(12, 16)
	check(s.act({"a": "dash", "d": [-1, 0]})["ok"] and s.pos == Vector2i(8, 16) and s.turn == 1, "疾走3: 1ターンで4マス進む")
	s = start(bell, {}, {"slow": 2})
	s.act({"a": "move", "d": [0, 1]})
	check(s.turn == 2, "足が遅い（重い）: 1マスに2ターンかかる")
	s = start(bell, {"shadow_step": 1}, {"power_toll": 2})
	check(s.skill_cost("shadow_step") == 4, "力の代償: 技の気力が増える")

	# 人・品・対象
	s = start(bell, {}, {"no_steal": 1})
	check(s.act_block({"a": "pick", "id": "grapnel"}).contains("盗まない"), "盗まない誓い: 人の物を持ち出せない")
	s.add_trust("toma", 2)
	check(s.act_block({"a": "pick", "id": "grapnel"}) == "", "盗まない誓い: 信頼が2あれば借りられる")
	s = start(bell, {}, {"illiterate": 1})
	check(s.act_block({"a": "inspect", "id": "notice_board"}) != "", "字が読めない: 掲示板を読めない")
	s = start(bell, {"persuade": 2})
	check(s.influence("toma")["total"] == 4 and s.act_block({"a": "persuade", "id": "toma"}) == "", "話術2: 説得力4で、必要3のトマを説得できる")
	s = start(bell, {}, {"poor_speech": 2})
	check(s.act_block({"a": "persuade", "id": "toma"}).contains("説得力"), "口下手: 説得できない")
	s = start(bell, {"heal": 2})
	check(s.act_block({"a": "treat", "id": "odo"}) == "", "手当て2: 重さ2のオドを治せる")
	s = start(bell, {"heal": 1})
	check(s.act_block({"a": "treat", "id": "odo"}) != "", "手当て1: 重さ2は治せない")
	s.inventory.append("fever_tonic")
	check(s.act_block({"a": "treat", "id": "odo"}) == "", "薬があれば治せる")
	s.start_quest(quest_of(bell, [{"type": "deliver", "item": "fever_tonic", "npc": "helma"}]))
	check(s.act_block({"a": "treat", "id": "odo"}) != "", "依頼で渡す品は、薬として使わない")

	# 結末が世界を変える
	s = start(bell, {})
	s.start_quest({"title": "試し", "giver": "mina", "incident": "extra_toll", "steps": [{"type": "talk", "npc": "mina"}], "choices": [{"outcome": "silence_bell", "text": "止める"}, {"outcome": "free_prisoner", "text": "出す"}]})
	s.pos = Vector2i(14, 12)
	s.act({"a": "talk", "id": "mina"})
	check(s.quest_phase == "choice", "手順を終えると決断になる")
	s.hp = 1
	s.choose(0)
	check(s.pos == bell.start and s.turn % bell.period == 0 and s.hp == s.hp_max() and s.en == s.en_max(), "依頼を終えると出発点に戻り、体力と気力が回復する")
	check(s.quest_phase == "cleared" and not s.cycle_active(18) and s.events.back()["outcome"] == "silence_bell", "結末「大鐘を止める」で、以後は鐘が鳴らない")
	s.flags["odo_free"] = true
	check(s.npc_pos("odo") == Vector2i(21, 14), "結末「オドを牢から出す」で、オドの居場所が変わる")


# ---- ソルバー --------------------------------------------------------------

func _test_solver() -> void:
	var rng := RandomNumberGenerator.new()
	rng.seed = 20270102
	var builds: Array = [
		[{}, {}], [{"shadow_step": 2}, {"sound_freeze": 2}], [{"shadow_step": 1}, {"light_averse": 1}], [{"dash": 3}, {}],
		[{"swim": 2, "climb": 1}, {"wanted": 2}], [{"authority": 2}, {"slow": 2}], [{"stealth": 2, "night_eye": 1}, {"sound_freeze": 1}]]
	for id: String in ["bell_citadel", "floodgate_city"]:
		var w := world(id)
		var none := PackedByteArray()
		none.resize(w.size)
		var replay_bad := 0
		var replayed := 0
		var outside := 0
		for b: Array in builds:
			var s := start(w, b[0], b[1])
			var nav := Solver.explore(s, none)
			# 探索が「着ける」と言ったマスへ、実際のルールで歩いてみる
			for i in w.size:
				if nav.first[i] == -1 or rng.randf() > 0.25:
					continue
				var walker := s.clone()
				for a in Solver.path_to(s, nav, nav.first[i]):
					var r := walker.act(a)
					if not r["ok"] or r["caught"]:
						replay_bad += 1
						break
				replayed += 1
				if walker.pos != w.cell(i):
					replay_bad += 1
			# でたらめに歩いて、探索が「着けない」と言ったマスに入れてしまわないか
			var drift := s.clone()
			for k in 3000:
				var pick := rng.randi() % 10
				var d := Sim.DIRS[rng.randi() % 4]
				var a := {"a": "move", "d": [d.x, d.y]}
				if pick == 0:
					a = {"a": "wait"}
				elif pick == 1:
					a = {"a": "dash", "d": [d.x, d.y]}
				elif pick <= 3:
					var t := drift.shadow_targets(drift.pos)
					if not t.is_empty():
						var c: Vector2i = t[rng.randi() % t.size()]
						a = {"a": "shadow", "to": [c.x, c.y]}
				drift.act(a)
				drift.quest_phase = "none"
				if nav.first[w.index(drift.pos)] == -1:
					outside += 1
		check(replay_bad == 0, "%s: 見つけた経路 %d 本を、実際のルールでたどれる" % [w.name, replayed])
		check(outside == 0, "%s: でたらめに 21000 手歩いても、到達不能としたマスに入れない" % w.name)

	# 主人公が違うと、同じ目的でも道が変わる
	var bell := world("bell_citadel")
	var goal := [{"type": "obtain", "item": "bell_ledger"}]
	var means := {}
	for b: Array in [["影渡り", {"shadow_step": 2}, {"sound_freeze": 2}], ["顔利き", {"authority": 2}, {}], ["泳ぎ", {"swim": 2}, {}], ["怪力", {"force": 3, "night_eye": 1}, {"no_steal": 1}]]:
		var s := start(bell, b[1], b[2])
		s.start_quest(quest_of(bell, goal))
		var r := Solver.solve(s)
		means[b[0]] = Solver.powers_in(r["usage"])
		check(r["ok"] and not means[b[0]].is_empty(), "鐘撞き台帳への道（%s）: %dターン・%s" % [b[0], r["turns"], r["usage"].keys()])
	check(means["影渡り"] != means["顔利き"] and means["顔利き"] != means["泳ぎ"], "能力ごとに違う手段で達成する")

	# 達成できない条件
	var s := start(bell, {}, {"dark_fear": 1, "no_steal": 1, "poor_speech": 2}, {"influence": 0})
	s.start_quest(quest_of(bell, [{"type": "obtain", "item": "old_token"}]))
	var r := Solver.solve(s)
	check(not r["ok"] and r["why"] != "", "達成不能を見抜く: %s" % r["why"])


# ---- AI の返答を確定する処理 -------------------------------------------------

	# 不利な弱点を2つ持つ主人公でも、着いた先に閉じ込められない（達成したあと、出発点まで戻れる）
	for c: Array in [["floodgate_city", {"stealth": 1}, {"sound_freeze": 2, "wanted": 2}], ["bell_citadel", {"shadow_step": 2}, {"sound_freeze": 2, "poor_speech": 1}]]:
		var w: WorldData = world(c[0])
		var hard := start(w, c[1], c[2], {"en_max": 6})
		var base := Solver.survey(hard)
		var steps: Array = []
		for pair: Array in [["obtain", "item", "items"], ["inspect", "feature", "features"], ["reach", "location", "locations"], ["talk", "npc", "npcs"]]:
			for id: String in base[pair[2]]:
				steps.append({"type": pair[0], pair[1]: id})
		var results: Array = []
		results.resize(steps.size())
		var job := func(i: int) -> void:
			var trip := hard.clone()
			trip.start_quest(quest_of(w, [steps[i]]))
			if trip.quest_phase != "active":
				return                                   # 始めた時点で達成済み
			var out := Solver.solve(trip)
			if out["ok"]:
				trip.start_quest(quest_of(w, [steps[i], {"type": "reach", "location": w.zone_at(w.start)["id"]}]))
				var back := Solver.solve(trip)
				results[i] = "" if back["ok"] else w.label(steps[i].values()[1])
		WorkerThreadPool.wait_for_group_task_completion(WorkerThreadPool.add_group_task(job, steps.size()))
		var stuck := results.filter(func(x: Variant) -> bool: return x != null and x != "")
		check(results.count("") > 20 and stuck.is_empty(), "%s: 行けた先から出発点まで戻れる（%d件。戻れない: %s）" % [w.name, results.count(""), stuck])


func _test_build() -> void:
	var bell := world("bell_citadel")
	var city := world("floodgate_city")
	var a := HeroBuilder.build(bell, Samples.shadow_hero(), Samples.shadow_text())
	var b := HeroBuilder.build(bell, Samples.guard_hero(), Samples.guard_text())
	check(a["ok"] and b["ok"], "見本の主人公2人を確定できる")
	check(a["hero"]["hp_max"] != b["hero"]["hp_max"] and a["hero"]["en_max"] != b["hero"]["en_max"], "数値に差がある（体力 %d と %d、気力 %d と %d）" % [a["hero"]["hp_max"], b["hero"]["hp_max"], a["hero"]["en_max"], b["hero"]["en_max"]])

	var raw := Samples.shadow_hero()
	raw["abilities"][0]["effect"] = "time_stop"
	var r := HeroBuilder.build(bell, raw, Samples.shadow_text())
	check(not r["ok"] and has_text(r["errors"], "time_stop"), "存在しない能力IDをはじく")
	raw = Samples.shadow_hero()
	raw["abilities"].append({"quote": "空を自在に飛べる竜の末裔", "effect": "climb", "level": 3, "name": "飛翔", "how": ""})
	r = HeroBuilder.build(bell, raw, Samples.shadow_text())
	check(has_text(r["errors"], "quote") and r["hero"]["abilities"].size() == 1, "文章に根拠のない能力を外す")
	raw = Samples.shadow_hero()
	raw["abilities"][0]["level"] = 99
	raw["body"] = 50
	r = HeroBuilder.build(bell, raw, Samples.shadow_text())
	check(r["hero"]["abilities"][0]["level"] == 3 and r["hero"]["hp_max"] <= 6, "大きすぎる数値を範囲に収める")
	raw = Samples.guard_hero()
	raw["abilities"] = [{"quote": "夜警に顔が利く", "effect": "authority", "level": 3}, {"quote": "腕力は誰にも負けない", "effect": "force", "level": 3}, {"quote": "大男", "effect": "stealth", "level": 3}]
	raw["weaknesses"] = []
	r = HeroBuilder.build(bell, raw, Samples.guard_text())
	var total := 0
	for x: Dictionary in r["hero"]["abilities"]:
		total += int(x["level"])
	check(total <= Rules.ABILITY_BUDGET, "能力レベルの合計を枠に収める（9 → %d）" % total)
	r = HeroBuilder.build(city, Samples.shadow_hero() , Samples.shadow_text())
	check(r["hero"]["abilities"][0]["effect"] == "stealth" and r["hero"]["abilities"][0]["substitute"] and r["hero"]["on_hold"].size() == 1, "魔法のない世界では、影渡りを忍び足に置き換えて保留を示す")
	check("shadow_step" in JSON.stringify(Prompts.hero_schema(city)) and "この世界では使えない力" in Prompts.hero_messages(city, "影から影に渡れる。", [])[0]["content"], "この世界で使えない力も、そのまま返させて、ゲーム側で置き換える")
	raw = Samples.shadow_hero()
	raw["abilities"].append({"quote": raw["weaknesses"][0]["quote"], "effect": "shadow_step", "level": 1, "name": "音に凍りつく", "how": ""})
	raw["motive"]["about"] = "lost_diver"
	r = HeroBuilder.build(city, raw, Samples.shadow_text())
	check(r["ok"] and r["hero"]["on_hold"].size() == 1, "弱点と同じ言葉を根拠にした能力は数えない")
	raw = Samples.shadow_hero()
	raw["on_hold"] = [{"quote": "追手から逃れて", "reason": "使えない", "nearest": "none"}]
	r = HeroBuilder.build(city, raw, Samples.shadow_text() + "追手から逃れて暮らす。")
	check(r["hero"]["weaknesses"].any(func(x: Dictionary) -> bool: return x["effect"] == "wanted") and not r["hero"]["on_hold"].any(func(x: Dictionary) -> bool: return x["quote"] == "追手から逃れて"), "保留に入れられた弱点を、弱点として拾う")
	raw = Samples.shadow_hero()
	raw["abilities"] = [{"quote": "影から影に渡れる", "effect": "shadow_step", "level": 2}, {"quote": "人と話す", "effect": "persuade", "level": 2}]
	r = HeroBuilder.build(bell, raw, Samples.shadow_text())
	check(r["hero"]["abilities"].size() == 1, "弱点と矛盾する能力（口下手と話術）を保留にする")
	raw = Samples.guard_hero()
	raw["abilities"][0]["name"] = "night_police_f"
	raw["past"] = "夜警隊を追われた。rook（ルーク）に罪を着せられ、いまは町の外れで"
	r = HeroBuilder.build(bell, raw, Samples.guard_text())
	check(r["hero"]["abilities"][0]["name"] == Rules.effect_name("authority"), "英字の技名は、日本語の名前に直す")
	check(r["hero"]["past"] == "夜警隊を追われた。", "途中で切れた文を、最後の句点までに整える")
	check(TextTools.sentence("「「台帳が一枚足りません」」", 100) == "台帳が一枚足りません" and TextTools.sentence("「行くぞ」と彼は「言った」", 100) == "「行くぞ」と彼は「言った」", "外側のかぎ括弧だけを外す")
	check(bell.localize("台帳（bell_ledger）を読み、archiveへ行く。") == "台帳を読み、記録庫へ行く。", "文章に混ざったIDを、名前に直す（%s）" % bell.localize("台帳（bell_ledger）を読み、archiveへ行く。"))
	check(bell.localize("metal_shard に基づき、NPCのmina（友人）と話す。") == "それに基づき、NPCのミナ（友人）と話す。", "存在しないIDも、文章には残さない（%s）" % bell.localize("metal_shard に基づき、NPCのmina（友人）と話す。"))
	check("poor_speech" in Prompts.hero_messages(bell, "話すのは苦手だ。", [])[1]["content"], "見落としやすい弱点の手がかりを、AIに渡す")
	var cue := Prompts._cue_note(bell, Samples.guard_text() + "泳げない。")
	check("authority" in cue and "force" in cue and "slow" in cue and not "swim" in cue, "能力と弱点の手がかりを、否定の文と取り違えない")
	raw = Samples.guard_hero()
	raw["motive"] = {"kind": "reclaim", "about": "helma", "text": "鐘の余分な一打の夜に荷が運び出された件を暴き、名誉を取り戻したい。"}
	r = HeroBuilder.build(bell, raw, Samples.guard_text())
	check(r["hero"]["motive"]["about"] == "extra_toll", "目的の文に出てこない人が対象なら、話の近い事件に直す（%s）" % r["hero"]["motive"]["about"])
	# 実モデルが実際に返した読み違い: 弱点の言い回しから、能力を2つ作ってきた
	var gate_city := world("floodgate_city")
	var runaway := "影から影に渡れる流れ者クロ。鐘や大きな音を聞くと動けなくなる。追手から逃れて自由に暮らしたい。"
	raw = Samples.shadow_hero()
	raw["abilities"] = [
		{"quote": "影から影に渡れる", "effect": "shadow_step", "level": 2, "name": "影移り", "how": "影を移る。"},
		{"quote": "追手から逃れて", "effect": "stealth", "level": 3, "name": "無気配", "how": "気配を消す。"},
		{"quote": "追手から逃れて", "effect": "climb", "level": 2, "name": "壁登り", "how": "壁を登る。"}]
	raw["weaknesses"] = [{"quote": "鐘や大きな音を聞くと動けなくなる", "effect": "sound_freeze", "level": 2, "name": "音すくみ", "how": "音で固まる。"}]
	raw["motive"] = {"kind": "freedom", "about": "false_tide", "text": "追手から逃れて自由に暮らしたい。"}
	r = HeroBuilder.build(gate_city, raw, runaway)
	var ids := func(list: Array) -> Array: return list.map(func(e: Dictionary) -> String: return e["effect"])
	check(r["ok"] and ids.call(r["hero"]["abilities"]) == ["stealth"] and r["hero"]["abilities"][0]["substitute"] and ids.call(r["hero"]["weaknesses"]) == ["sound_freeze", "wanted"], "弱点の言い回しから作った能力は、弱点に直す（能力 %s / 弱点 %s）" % [ids.call(r["hero"]["abilities"]), ids.call(r["hero"]["weaknesses"])])
	raw["abilities"] = [{"quote": "「追手をまくのがうまい」", "effect": "stealth", "level": 2, "name": "雲隠れ", "how": "人波に消える。"}]
	raw["weaknesses"] = []
	r = HeroBuilder.build(gate_city, raw, "追手をまくのがうまい。")
	check(ids.call(r["hero"]["abilities"]) == ["stealth"], "能力の言い回しもある文なら、能力のまま残す")
	check(r["hero"]["abilities"][0]["quote"] == "追手をまくのがうまい", "根拠の言葉は、囲みのかっこを外して見せる")
	check(TextTools.paragraph(["痩せた若者", "妹を探している。", ""]) == "痩せた若者。妹を探している。", "紹介文をつなぐとき、抜けた句点を足す")
	r = HeroBuilder.build(bell, {}, "てすと")
	check(not r["ok"], "空の返答でも落ちずに、理由を返す（%d件）" % r["errors"].size())

	var sim := Sim.create(bell, a["hero"])
	var q := QuestChecker.check(sim, Samples.shadow_quest())
	check(q["ok"] and "shadow_step" in q["quest"]["route"]["powers"], "見本の依頼が成立し、影渡りが効く（%s）" % q["quest"].get("route", {}).get("hint", ""))
	var sim_b := Sim.create(bell, b["hero"])
	var qb := QuestChecker.check(sim_b, Samples.guard_quest())
	check(qb["ok"] and qb["quest"]["route"]["powers"] != q["quest"]["route"]["powers"], "別の主人公の依頼は、別の手段で達成する（%s）" % qb["quest"].get("route", {}).get("hint", ""))

	var later := Sim.create(bell, a["hero"])
	later._add_event("quest_1", "依頼を済ませた", ["odo", "silent_ringer", "publish_truth"], {"quest_no": 1, "outcome": "publish_truth", "incident": "silent_ringer", "steps": []})
	later._add_event("took_watch_cloak", "外套を持ち出した", ["rook", "watch_cloak"])
	later._add_event("collapse", "倒れて介抱された", [])
	var follow := Prompts.follow_events(later)
	check(follow.size() == 2 and follow[0]["id"] == "quest_1", "済ませた依頼を先頭に、関わりのある出来事だけを次の依頼のきっかけにする")
	var linked := QuestChecker.event_ids(later, follow[0])
	check("odo" in linked and "rook" in linked and not "publish_truth" in linked and not "helma" in linked, "きっかけのIDは、関わった人と、結末で信頼が動いた勢力の人（%s）" % "・".join(PackedStringArray(linked)))
	var survey := Solver.survey(later)
	survey["powers"] = {"obtain:bell_ledger": ["shadow_step"], "inspect:court_shelf": ["shadow_step"], "reach:archive": ["shadow_step"]}
	var schema: Dictionary = Prompts.quest_schema(later, survey)["properties"]
	var picks: Array = []
	for kind: Dictionary in schema["key_step"]["anyOf"]:
		for field: String in ["item", "feature", "location", "npc"]:
			for id: String in kind["properties"].get(field, {}).get("enum", []):
				picks.append("%s:%s" % [kind["properties"]["type"]["enum"][0], id])
	var verbs: Array = Rules.motives()[later.hero["motive"]["kind"]]["verbs"]
	check(not picks.is_empty() and picks.all(func(k: String) -> bool: return survey["powers"].has(k) and k.get_slice(":", 0) in verbs), "山場の候補は、能力が効いて目的にも合う手順だけ（%s）" % "・".join(PackedStringArray(picks)))
	check(schema["follows"]["enum"] == ["quest_1"] and schema["giver"]["enum"].all(func(id: String) -> bool: return id in linked), "続きの依頼主は、前の出来事に関わった人だけから選ばせる（%s）" % "・".join(PackedStringArray(schema["giver"]["enum"])))
	check(not Prompts.quest_schema(sim, survey)["properties"].has("follows"), "最初の依頼では、きっかけを聞かない")
	var split := {"opening": [{"type": "talk", "npc": "mina", "text": "a"}, {"type": "inspect", "feature": "court_shelf", "text": "b"}], "key_step": {"type": "inspect", "feature": "court_shelf", "text": "c"}, "closing": [{"type": "talk", "npc": "toma", "text": "d"}]}
	split["opening"].push_front({"type": "talk", "npc": "toma", "text": "z"})
	Prompts.join_steps(split)
	check(split["steps"].map(func(s: Dictionary) -> String: return s["text"]) == ["a", "c", "d"], "分けて書かれた手順を順につなぎ、同じ手順のくり返しを省く")

	var copied := Samples.shadow_quest()
	copied["lines"] = [{"npc": "mina", "line": bell.npcs["mina"]["line"]}, {"npc": "toma", "line": "台帳なら、上の棚 の奥だ。"}]
	q = QuestChecker.check(sim, copied)
	check(q["quest"]["lines"] == {"toma": "台帳なら、上の棚の奥だ。"}, "いつもの一言を写しただけの台詞は使わない（%s）" % q["quest"]["lines"])

	var far := Samples.shadow_quest()
	far["giver"] = "mina"
	far["incident"] = "extra_toll"
	far["steps"] = [{"type": "obtain", "item": "bell_ledger", "text": ""}, {"type": "talk", "npc": "toma", "text": ""}]
	far["choices"] = [{"outcome": "publish_truth", "text": "町に知らせる"}, {"outcome": "free_prisoner", "text": "牢から出す"}]
	q = QuestChecker.check(sim, far, false)
	check(q["quest"]["choices"].size() == 2 and q["quest"]["choices"][1]["outcome"] != "free_prisoner", "依頼と関わりのない結末は、ほかの結末に差し替える（%s）" % bell.label(q["quest"]["choices"][1]["outcome"]))

	var cases: Array = [
		["存在しないNPC", func(x: Dictionary) -> void: x["steps"][2]["npc"] = "ghost", "ghost"],
		["存在しない品", func(x: Dictionary) -> void: x["steps"][0]["item"] = "excalibur", "excalibur"],
		["存在しない依頼主", func(x: Dictionary) -> void: x["giver"] = "nobody", "nobody"],
		["存在しない結末", func(x: Dictionary) -> void: x["choices"][0]["outcome"] = "destroy_world", "destroy_world"],
		["使えない手順の種類", func(x: Dictionary) -> void: x["steps"][0] = {"type": "kill", "npc": "rook"}, "kill"],
		["同じ結末が2つ", func(x: Dictionary) -> void: x["choices"][1]["outcome"] = "publish_truth", "同じ outcome"],
		["手順が足りない", func(x: Dictionary) -> void: x["steps"] = [x["steps"][0]], "2〜4"],
		["病気でない相手の治療", func(x: Dictionary) -> void: x["steps"][2] = {"type": "treat", "npc": "toma"}, "病気"],
		["目的に合う手順がない", func(x: Dictionary) -> void: x["steps"] = [{"type": "reach", "location": "archive"}, {"type": "talk", "npc": "mina"}], "目的"],
		["達成できない説得", func(x: Dictionary) -> void: x["steps"][2] = {"type": "persuade", "npc": "helma"}, "手順3"],
		["能力が要らない", func(x: Dictionary) -> void: x["steps"] = [{"type": "obtain", "item": "lantern"}, {"type": "obtain", "item": "herb_bundle"}], "能力"],
		["主人公のせりふになった依頼文", func(x: Dictionary) -> void: x["request"] = "ミナ、私の影渡りで記録庫を調べたい。", "主人公のせりふ"],
		["日本語でない依頼文", func(x: Dictionary) -> void: x["request"] = "Please find the ledger.", "日本語"],
	]
	for c: Array in cases:
		var x := Samples.shadow_quest()
		c[1].call(x)
		var res := QuestChecker.check(sim, x)
		check(not res["ok"] and has_text(res["errors"], c[2]), "不成立をはじく（%s）: %s" % [c[0], res["errors"][0] if res["errors"].size() > 0 else "素通り"])


# ---- 保存 ----------------------------------------------------------------

func _test_save() -> void:
	var bell := world("bell_citadel")
	var hero: Dictionary = HeroBuilder.build(bell, Samples.shadow_hero(), Samples.shadow_text())["hero"]
	var s := Sim.create(bell, hero)
	s.start_quest(QuestChecker.check(s, Samples.shadow_quest())["quest"])
	var plan: Array = Solver.solve(s.clone())["plan"]
	# 途中で保存して読み直しても、続きが同じ結果になる
	for k in plan.size():
		@warning_ignore("integer_division")
		if k == plan.size() / 2:
			check(SaveStore.save(SAVE_SLOT_TEST, s) == OK, "途中で保存できる")
			var loaded := SaveStore.load_slot(SAVE_SLOT_TEST)
			check(loaded["ok"] and JSON.stringify(loaded["sim"].to_dict()) == JSON.stringify(s.to_dict()), "読み直した内容が同じ")
			s = loaded["sim"]
		s.act(plan[k])
	check(s.quest_phase == "choice", "再開後も同じ手順で最後まで進む")
	s.choose(1)
	SaveStore.save(SAVE_SLOT_TEST, s)
	var again: Sim = SaveStore.load_slot(SAVE_SLOT_TEST)["sim"]
	check(again.flags.has("bell_silenced") and again.events.back()["outcome"] == "silence_bell" and again.hero["name"] == "カゲリ", "結末・世界の変化・主人公を引き継ぐ")
	var f := FileAccess.open(SaveStore.path(SAVE_SLOT_TEST), FileAccess.WRITE)
	f.store_string("{壊れたデータ")
	f.close()
	check(not SaveStore.load_slot(SAVE_SLOT_TEST)["ok"], "壊れたセーブでも落ちずに知らせる")
	SaveStore.erase(SAVE_SLOT_TEST)


# ---- 生成（模擬サーバー） ----------------------------------------------------

func _test_generate() -> void:
	var bell := world("bell_citadel")
	var gen := Generator.new()
	root.add_child(gen)
	var mock := MockOllama.new()
	root.add_child(mock)
	check(gen.client.base_url() == "http://127.0.0.1:11434", "既定の接続先がローカルの Ollama")

	gen.client.port = 11998   # だれも待ち受けていない
	var r: Dictionary = await gen.make_hero(bell, Samples.shadow_text())
	check(not r["ok"] and r["kind"] == "offline", "Ollama 停止: 起動していないと分かる案内を出す")

	check(mock.start() == OK, "模擬サーバーを起動（%d）" % mock.port)
	gen.client.port = mock.port
	mock.models = ["other:1b"]
	r = await gen.make_hero(bell, Samples.shadow_text())
	check(r["kind"] == "no_model" and r["message"].contains("ollama pull"), "モデル未取得: 取得コマンドを案内する")
	mock.models = ["qwen3.5:cloud", {"name": "big:120b", "remote_host": "https://ollama.com:443"}]
	r = await gen.client.check("qwen3.5:cloud")
	check(r["kind"] == "cloud", "クラウドで動くモデルは使わない")
	r = await gen.client.check("big:120b")
	check(not r["ok"] and r["models"].is_empty(), "遠隔で動くモデルは候補に出さない")
	mock.models = [Settings.model()]

	# 停止からの再試行
	mock.queue = [{"content": Samples.shadow_hero()}]
	r = await gen.make_hero(bell, Samples.shadow_text())
	check(r["ok"], "起動後の再試行で成功する")
	var body: Dictionary = mock.requests.back()
	check(body["stream"] == false and body["think"] == false and body["format"]["type"] == "object" and body["model"] == Settings.model(), "要求に stream:false・think:false・JSON Schema が入る")
	var hero: Dictionary = r["hero"]
	var sim := Sim.create(bell, hero)

	# 存在しないID → 達成不能 → 成功
	var ghost := Samples.shadow_quest()
	ghost["steps"][0]["item"] = "excalibur"
	var hopeless := Samples.shadow_quest()
	hopeless["steps"][2] = {"type": "persuade", "npc": "helma", "text": "説得する"}
	mock.requests.clear()
	mock.queue = [{"content": ghost}, {"content": hopeless}, {"content": Samples.shadow_quest()}]
	r = await gen.make_quest(sim)
	check(r["ok"] and r["attempts"].size() == 2, "存在しないIDと達成不能を退け、3回目で成立する")
	var second: String = mock.requests[1]["messages"].back()["content"]
	var third: String = mock.requests[2]["messages"].back()["content"]
	check(second.contains("excalibur") and third.contains("手順3"), "退けた理由を、次の要求に添える")

	# 壊れた JSON、途中で切れた返答
	mock.queue = [{"content": "{\"title\": \"途中", "done_reason": "length"}, {"content": "すみません、作れません"}, {"content": "```json\n" + JSON.stringify(Samples.shadow_quest(), "", false) + "\n```"}]
	r = await gen.make_quest(sim)
	check(r["ok"] and r["attempts"].size() == 2, "壊れたJSONは作り直し、``` 付きの返答は読む")

	# 有限回で止まる
	mock.requests.clear()
	mock.queue = [{"content": ghost}, {"content": ghost}, {"content": ghost}, {"content": ghost}, {"content": ghost}]
	r = await gen.make_quest(sim)
	check(not r["ok"] and r["kind"] == "rejected" and mock.requests.size() == int(Settings.values()["max_attempts"]), "%d回で止まり、理由つきで返る" % mock.requests.size())

	# 時間切れ・取り消し・エラー・切断
	Settings.values()["timeout_sec"] = 1
	mock.queue = [{"hang": true}]
	r = await gen.make_hero(bell, Samples.shadow_text())
	check(r["kind"] == "timeout", "時間切れを知らせる")
	Settings.values()["timeout_sec"] = 30
	mock.queue = [{"hang": true}]
	mock.closed_early = 0
	create_timer(0.5).timeout.connect(gen.cancel)
	r = await gen.make_hero(bell, Samples.shadow_text())
	await create_timer(0.3).timeout
	check(r["kind"] == "cancelled" and mock.closed_early == 1, "取り消すと、通信も切れる")
	mock.queue = [{"code": 500, "error": "out of memory"}]
	r = await gen.make_hero(bell, Samples.shadow_text())
	check(r["kind"] == "server" and r["message"].contains("out of memory"), "サーバーのエラー内容を見せる")
	mock.queue = [{"drop": true}]
	r = await gen.make_hero(bell, Samples.shadow_text())
	check(r["kind"] == "lost", "途中の切断を知らせる")
	mock.queue = [{"content": Samples.shadow_hero()}]
	r = await gen.make_hero(bell, Samples.shadow_text())
	check(r["ok"], "失敗のあとでも、もう一度試せば成功する")
	mock.stop()
