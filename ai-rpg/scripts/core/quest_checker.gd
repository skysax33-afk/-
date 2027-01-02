class_name QuestChecker
extends RefCounted
## AI が返したクエスト案を調べ、成立するものだけをゲーム用のクエストに確定する。

const MIN_STEPS := 2
const MAX_STEPS := 4
const MIN_TURNS := 8
const STEP_FIELDS := {
	"reach": ["location"], "talk": ["npc"], "persuade": ["npc"], "treat": ["npc"],
	"obtain": ["item"], "inspect": ["feature"], "deliver": ["item", "npc"],
}


## strict=true のときは、能力や動機とのつながりも必須にする。
## 戻り値: {ok, quest, errors, solution}
static func check(sim: Sim, raw: Dictionary, strict: bool = true) -> Dictionary:
	var w := sim.world
	var errors: PackedStringArray = []
	var quest := {
		"title": TextTools.label_or(raw.get("title", ""), 30, ""),
		"incident": String(raw.get("incident", "")),
		"giver": String(raw.get("giver", "")),
		"follows": String(raw.get("follows", "")),
		"request": w.localize(TextTools.sentence(raw.get("request", ""), 220)),
		"link": w.localize(TextTools.sentence(raw.get("link", ""), 140)),
		"steps": [], "choices": [], "approaches": [], "lines": {},
	}
	if quest["title"] == "":
		errors.append("title を日本語で書いてください。")
	for key: String in ["request", "link"]:
		if not TextTools.is_japanese(quest[key]):
			errors.append("%s を日本語の文で書いてください。" % key)
	# 「ルーク、…」のように依頼主の名を呼んで始まる文は、主人公のせりふになってしまっている
	if strict and w.npcs.has(quest["giver"]) and String(quest["request"]).begins_with(w.npcs[quest["giver"]]["name"] + "、"):
		errors.append("request が主人公のせりふになっています。依頼主の%sが、主人公に頼む言葉にしてください。" % w.npcs[quest["giver"]]["name"])
	if not w.incidents.has(quest["incident"]):
		errors.append("incident「%s」は存在しません。" % TextTools.clean(quest["incident"], 30))
	if not w.npcs.has(quest["giver"]):
		errors.append("giver「%s」というNPCは存在しません。" % TextTools.clean(quest["giver"], 30))
	_read_steps(sim, raw.get("steps", []), quest, errors)
	_read_choices(sim, raw.get("choices", []), quest, errors)
	_read_lines(sim, raw.get("lines", []), quest)
	_check_follow(sim, quest, errors)
	if strict and quest["steps"].size() > 0:
		var verbs: Array = Rules.motives()[sim.hero["motive"]["kind"]]["verbs"]
		var matched := false
		for s: Dictionary in quest["steps"]:
			matched = matched or s["type"] in verbs
		if not matched:
			errors.append("主人公の目的「%s」に合う手順（%s のどれか）がありません。" % [Rules.motives()[sim.hero["motive"]["kind"]]["name"], " / ".join(PackedStringArray(verbs))])
	if not errors.is_empty():
		return {"ok": false, "quest": quest, "errors": errors, "solution": {}}

	# ここからは達成できるかの確認。プレイと同じルールで最後まで歩いてみる。
	var trial := sim.clone()
	trial.start_quest(quest)
	if trial.quest_phase == "choice" or trial.step > 0:
		errors.append("「%s」は、始めた時点ですでに達成済みです。別の手順にしてください。" % sim.step_label(quest["steps"][0]))
		return {"ok": false, "quest": quest, "errors": errors, "solution": {}}
	var solution := Solver.solve(trial)
	if not solution["ok"]:
		errors.append("手順%dで行き詰まります。%s。" % [int(solution["at_step"]) + 1, solution["why"]])
		return {"ok": false, "quest": quest, "errors": errors, "solution": solution}
	if solution["turns"] < MIN_TURNS:
		errors.append("すぐに終わってしまいます（%dターン）。離れた場所の手順を入れてください。" % solution["turns"])
	var powers := Solver.powers_in(solution["usage"])
	if strict and powers.is_empty():
		errors.append("主人公の能力を使わなくても達成できる手順の組み合わせです。opening と closing を、key_step と別の場所にしてください。")
	_read_approaches(sim, raw.get("approaches", []), quest, powers)
	quest["route"] = {"turns": solution["turns"], "means": solution["usage"].keys(), "powers": powers, "hint": route_hint(sim, solution)}
	return {"ok": errors.is_empty(), "quest": quest, "errors": errors, "solution": solution}


static func _read_steps(sim: Sim, rows: Variant, quest: Dictionary, errors: PackedStringArray) -> void:
	var w := sim.world
	if not rows is Array:
		errors.append("手順がありません。")
		return
	var tables := {"npc": w.npcs, "item": w.items, "feature": w.features}
	var seen := {}
	for row: Variant in rows:
		if not row is Dictionary:
			continue
		var type := String(row.get("type", ""))
		if not STEP_FIELDS.has(type):
			errors.append("手順の種類「%s」は使えません。" % TextTools.clean(type, 30))
			continue
		var s := {"type": type, "text": w.localize(TextTools.clean(row.get("text", ""), 80))}
		if _is_usual_line(w, s["text"]):
			s["text"] = ""
		var valid := true
		for field: String in STEP_FIELDS[type]:
			var id := String(row.get(field, ""))
			var exists: bool = not w.zone_by_id(id).is_empty() if field == "location" else tables[field].has(id)
			if not exists:
				errors.append("%s の %s「%s」は、この世界に存在しません。" % [type, field, TextTools.clean(id, 40)])
				valid = false
			s[field] = id
		if not valid:
			continue
		var signature := "%s:%s%s%s%s" % [type, s.get("location", ""), s.get("npc", ""), s.get("item", ""), s.get("feature", "")]
		if seen.has(signature):
			errors.append("同じ手順が2回あります（%s）。" % sim.step_label(s))
			continue
		seen[signature] = true
		if s.has("item"):
			var state := String(sim.item_state[s["item"]])
			if type == "obtain" and state == "hero":
				errors.append("「%s」はもう持っています。" % w.label(s["item"]))
				continue
			if state == "used" or state.begins_with("given:"):
				errors.append("「%s」はもう手に入りません。" % w.label(s["item"]))
				continue
		if type == "treat" and int(sim.npc_state[s["npc"]]["ill"]) == 0:
			errors.append("%sは病気でもけがでもないので、treat は使えません。" % w.label(s["npc"]))
			continue
		quest["steps"].append(s)
	var n: int = quest["steps"].size()
	if n > MAX_STEPS:
		quest["steps"] = quest["steps"].slice(0, MAX_STEPS)
	elif n < MIN_STEPS and errors.is_empty():
		errors.append("手順が%dつしかありません。%d〜%dつ必要です。" % [n, MIN_STEPS, MAX_STEPS])


static func _read_choices(sim: Sim, rows: Variant, quest: Dictionary, errors: PackedStringArray) -> void:
	var w := sim.world
	if not rows is Array or rows.size() < 2:
		errors.append("choices は2つ必要です。")
		return
	var used := {}
	var about := _ids_in(quest)
	var unrelated := 0
	for row: Variant in rows:
		if not row is Dictionary or quest["choices"].size() >= 3:
			continue
		var id := String(row.get("outcome", ""))
		if not w.outcomes.has(id):
			errors.append("outcome「%s」は存在しません。" % TextTools.clean(id, 40))
			continue
		if used.has(id):
			errors.append("2つの choices が同じ outcome「%s」です。違う結末にしてください。" % id)
			continue
		if not id in open_outcomes(sim):
			errors.append("結末「%s」は、いまの世界では選べません。" % w.label(id))
			continue
		var relates: Array = w.outcomes[id].get("relates", [])
		if not relates.is_empty() and not relates.any(func(x: String) -> bool: return x in about):
			unrelated += 1
			continue
		used[id] = true
		var text := w.localize(TextTools.clean(row.get("text", ""), 60)).trim_suffix("。")
		quest["choices"].append({"outcome": id, "text": text if TextTools.is_japanese(text) else w.label(id)})


	# 依頼と関わりのない結末は、作り直さずに、いま選べるほかの結末へ差し替える
	for id: String in open_outcomes(sim):
		if unrelated > 0 and not used.has(id) and w.outcomes[id].get("relates", []).is_empty():
			used[id] = true
			unrelated -= 1
			quest["choices"].append({"outcome": id, "text": w.label(id)})


## いま選べる結末
static func open_outcomes(sim: Sim) -> Array:
	var list: Array = []
	for id: String in sim.world.outcomes:
		var o: Dictionary = sim.world.outcomes[id]
		if o.has("requires_flag_absent") and sim.flags.has(o["requires_flag_absent"]):
			continue
		list.append(id)
	return list


## 口調の例として渡した、いつもの一言をそのまま写しただけの文か
static func _is_usual_line(w: WorldData, line: String) -> bool:
	for id: String in w.npcs:
		if TextTools.normalize(w.npcs[id]["line"]) == TextTools.normalize(line):
			return true
	return false


static func _read_lines(sim: Sim, rows: Variant, quest: Dictionary) -> void:
	if not rows is Array:
		return
	for row: Variant in rows:
		if row is Dictionary and sim.world.npcs.has(String(row.get("npc", ""))):
			var line := sim.world.localize(TextTools.sentence(row.get("line", ""), 120))
			if TextTools.is_japanese(line) and not _is_usual_line(sim.world, line):
				quest["lines"][String(row["npc"])] = line


## AI が挙げた手段のうち、確認済みの経路で実際に効いた能力と、手に入る品だけを残す
static func _read_approaches(sim: Sim, rows: Variant, quest: Dictionary, powers: Array) -> void:
	if not rows is Array:
		return
	for row: Variant in rows:
		if not row is Dictionary:
			continue
		var means := String(row.get("means", ""))
		var text := sim.world.localize(TextTools.sentence(row.get("text", ""), 120))
		if TextTools.is_japanese(text) and sim.own_level(means) > 0:
			quest["approaches"].append({"means": means, "text": text, "confirmed": means in powers})


## 出来事に関わる人・場所・品・事件の ID（結末の ID は、依頼の手順に使えないので除く）。
## 選んだ結末で信頼が動いた勢力の人も、結果の影響を受けた人として加える。
static func event_ids(sim: Sim, event: Dictionary) -> Array:
	var w := sim.world
	var ids: Array = (event["ids"] as Array).filter(func(id: String) -> bool: return not w.outcomes.has(id))
	if event.has("outcome") and w.outcomes.has(event["outcome"]):
		for e: Dictionary in w.outcomes[event["outcome"]]["effects"]:
			for npc_id: String in w.npcs:
				var touched: bool = w.npcs[npc_id]["faction"] == e.get("faction", "") or npc_id == e.get("trust", "")
				if touched and not npc_id in ids:
					ids.append(npc_id)
	return ids


static func _check_follow(sim: Sim, quest: Dictionary, errors: PackedStringArray) -> void:
	var cleared := sim.events.filter(func(e: Dictionary) -> bool: return e.has("quest_no"))
	if cleared.is_empty():
		quest["follows"] = ""
		return
	var event: Dictionary = {}
	for e: Dictionary in sim.events:
		if e["id"] == quest["follows"]:
			event = e
	if event.is_empty():
		errors.append("follows「%s」という出来事はありません。" % TextTools.clean(quest["follows"], 30))
		return
	var ids := _ids_in(quest)
	if not event_ids(sim, event).any(func(x: String) -> bool: return x in ids):
		errors.append("follows に選んだ出来事「%s」と依頼につながりがありません。giver・incident・手順に、%s のどれかを使ってください。" % [event["id"], "・".join(PackedStringArray(event_ids(sim, event)))])
	for e: Dictionary in cleared:
		if _signature(e["steps"]) == _signature(quest["steps"]):
			errors.append("前に済ませた依頼と手順が同じです。")


static func _signature(steps: Array) -> String:
	var parts: PackedStringArray = []
	for s: Dictionary in steps:
		parts.append("%s%s%s%s%s" % [s["type"], s.get("npc", ""), s.get("item", ""), s.get("feature", ""), s.get("location", "")])
	parts.sort()
	return "|".join(parts)


static func _ids_in(quest: Dictionary) -> Array:
	var ids: Array = [quest["giver"], quest["incident"]]
	for s: Dictionary in quest["steps"]:
		for key: String in ["npc", "item", "feature", "location"]:
			if s.has(key):
				ids.append(s[key])
	return ids


## 確認済みの経路を、ねたばらししすぎない手がかりの文にする
static func route_hint(sim: Sim, solution: Dictionary) -> String:
	var parts: PackedStringArray = []
	for key: String in solution["usage"]:
		var id := key.get_slice(":", 1)
		match key.get_slice(":", 0):
			"effect":
				parts.append("能力「%s」" % sim.world.label(id))
			"item":
				parts.append(sim.world.label(id))
			"trust":
				parts.append("%sの信頼" % sim.world.label(id))
	return "、".join(parts)
