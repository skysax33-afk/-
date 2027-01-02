class_name HeroBuilder
extends RefCounted
## AI が返した主人公案を、ゲームで使える主人公に確定する。
## 効果IDの可否・レベル・体力などの数値はここで決まり、AI の値はそのまま使わない。

const STAT_TOTAL := 9
const CONFLICTS := {
	"water_fear": "swim", "dark_fear": "night_eye", "slow": "dash",
	"poor_speech": "persuade", "wanted": "authority",
}


## 戻り値: {ok, hero, errors}。errors は再生成のときに AI へ伝える理由。
static func build(world: WorldData, raw: Dictionary, source_text: String) -> Dictionary:
	var errors: PackedStringArray = []
	var hero := {
		"name": TextTools.clean(raw.get("name", ""), 20),
		"title": TextTools.label_or(raw.get("title", ""), 30, "旅の者"),
		"looks": world.localize(TextTools.sentence(raw.get("looks", ""), 120)),
		"past": world.localize(TextTools.sentence(raw.get("past", ""), 160)),
		"nature": world.localize(TextTools.sentence(raw.get("nature", ""), 120)),
		"source_text": source_text,
		"world_id": world.id,
		"abilities": [], "weaknesses": [], "on_hold": [], "notes": [],
	}
	if hero["name"] == "":
		errors.append("name が空です。名前が文章になければ、世界に合う名前を付けてください。")
	for key: String in ["looks", "past", "nature"]:
		if not TextTools.is_japanese(hero[key]):
			errors.append("%s を日本語の文で書いてください。" % key)

	var notes: Array = hero["notes"]
	var traits := _sort_traits(world, raw.get("abilities", []), raw.get("weaknesses", []), notes)
	_collect(world, traits["abilities"], source_text, true, hero, errors)
	_collect(world, traits["weaknesses"], source_text, false, hero, errors)
	_collect_on_hold(world, raw.get("on_hold", []), source_text, hero)
	_resolve_conflicts(hero, notes)
	if hero["abilities"].is_empty():
		errors.append("有効な能力がひとつもありません。文章から読み取れる能力を、一覧の effect から少なくともひとつ選んでください。")
	_fit_budget(hero, notes)
	_set_stats(hero, raw)

	var motive: Variant = raw.get("motive", {})
	if not motive is Dictionary:
		motive = {}
	var kind := String(motive.get("kind", ""))
	if not Rules.motives().has(kind):
		errors.append("motive.kind「%s」は存在しません。一覧から選んでください。" % TextTools.clean(kind, 30))
		kind = "truth"
	var about := String(motive.get("about", ""))
	if not world.npcs.has(about) and not world.incidents.has(about):
		errors.append("motive.about「%s」はこの世界に存在しません。" % TextTools.clean(about, 30))
		about = world.incidents.keys()[0]
	var motive_text := world.localize(TextTools.sentence(motive.get("text", ""), 120))
	if not TextTools.is_japanese(motive_text):
		errors.append("motive.text を日本語の文で書いてください。")
	hero["motive"] = {"kind": kind, "about": _motive_target(world, about, motive_text, source_text), "text": motive_text}
	return {"ok": errors.is_empty(), "hero": hero, "errors": errors}


## 目的の文に出てこない人が対象に選ばれていたら、文に出てくる人か、文にいちばん近い事件に直す
static func _motive_target(world: WorldData, about: String, motive_text: String, source_text: String) -> String:
	if world.incidents.has(about) or motive_text.contains(world.npcs[about]["name"]):
		return about
	for id: String in world.npcs:
		if motive_text.contains(world.npcs[id]["name"]):
			return id
	var best := ""
	var best_score := -1
	for id: String in world.incidents:
		var score := TextTools.shared_pairs(world.incidents[id]["name"] + world.incidents[id]["facts"], motive_text + source_text)
		if score > best_score:
			best = id
			best_score = score
	return best


## ひとつの言葉を二重に数えないように、能力と弱点を整理する。
## - 弱点の根拠と同じ言葉や、すでに使った言葉からは、能力を作らない
## - 弱点の言い回しだけを根拠にした能力（「追手から逃れて」→ 忍び足 など）は、弱点として扱う
static func _sort_traits(world: WorldData, abilities: Variant, weaknesses: Variant, notes: Array) -> Dictionary:
	if not abilities is Array or not weaknesses is Array:
		return {"abilities": abilities, "weaknesses": weaknesses}
	var kept: Array = []
	var weak: Array = weaknesses.duplicate()
	var used: Array = []
	var known: Array = []
	for r: Variant in weaknesses:
		if r is Dictionary:
			used.append(str(r.get("quote", "")))
			known.append(str(r.get("effect", "")))
	for r: Variant in abilities:
		if not r is Dictionary:
			kept.append(r)
			continue
		var quote := str(r.get("quote", ""))
		if quote != "" and quote in used:
			continue
		used.append(quote)
		var meant := "" if _has_cue(Rules.abilities(), str(r.get("effect", "")), quote) else _cued_weakness(world, quote)
		if meant == "":
			kept.append(r)
		elif not meant in known:
			known.append(meant)
			weak.append({"quote": quote, "effect": meant, "level": 1})
			notes.append("「%s」は、能力ではなく弱点「%s」として扱いました。" % [TextTools.unquoted(TextTools.clean(quote, 30)), Rules.effect_name(meant)])
	return {"abilities": kept, "weaknesses": weak}


static func _has_cue(table: Dictionary, effect: String, quote: String) -> bool:
	return table.get(effect, {}).get("cues", []).any(func(cue: String) -> bool: return quote.contains(cue))


static func _cued_weakness(world: WorldData, quote: String) -> String:
	for id: String in world.raw["weaknesses"]:
		if _has_cue(Rules.weaknesses(), id, quote):
			return id
	return ""


static func _collect(world: WorldData, rows: Variant, source_text: String, is_ability: bool, hero: Dictionary, errors: PackedStringArray) -> void:
	if not rows is Array:
		return
	var out: Array = hero["abilities"] if is_ability else hero["weaknesses"]
	var table := Rules.abilities() if is_ability else Rules.weaknesses()
	var allowed: Array = world.raw["abilities"] if is_ability else world.raw["weaknesses"]
	for row: Variant in rows:
		if not row is Dictionary or out.size() >= 3:
			continue
		var effect := String(row.get("effect", ""))
		var quote := TextTools.unquoted(TextTools.clean(row.get("quote", ""), 60))
		if not table.has(effect):
			errors.append("effect「%s」は存在しません。一覧の id だけを使ってください。" % TextTools.clean(effect, 30))
			continue
		if not TextTools.is_grounded(quote, source_text):
			hero["notes"].append("「%s」は、書かれた文章に根拠が見つからないため外しました。" % Rules.effect_name(effect))
			errors.append("「%s」の quote が主人公の文章にありません。quote には文章の言葉をそのまま抜き出してください。" % effect)
			continue
		if not effect in allowed:
			_hold(world, effect, quote, "この世界では使えない力です。", hero)
			continue
		var level := clampi(int(row.get("level", 1)), 1, (table[effect]["levels"] as Array).size())
		var entry := {
			"effect": effect, "level": level, "quote": quote,
			"name": TextTools.label_or(row.get("name", ""), 20, Rules.effect_name(effect)),
			"how": world.localize(TextTools.sentence(row.get("how", ""), 100)),
			"substitute": false,
		}
		var same := -1
		for i in out.size():
			if out[i]["effect"] == effect:
				same = i
		if same == -1:
			out.append(entry)
		elif out[same]["level"] < level:
			out[same] = entry


## 使えない力は、世界が定めた近い効果に置き換える。なければ保留として見せる。
static func _hold(world: WorldData, effect: String, quote: String, reason: String, hero: Dictionary) -> void:
	var nearest := String(world.raw.get("ability_nearest", {}).get(effect, ""))
	_apply_nearest(world, nearest, quote, reason, hero)


static func _apply_nearest(world: WorldData, nearest: String, quote: String, reason: String, hero: Dictionary) -> void:
	var used := ""
	if nearest in world.raw["abilities"] and hero["abilities"].size() < 3:
		var exists := false
		for a: Dictionary in hero["abilities"]:
			exists = exists or a["effect"] == nearest
		if not exists:
			hero["abilities"].append({"effect": nearest, "level": 1, "quote": quote, "name": Rules.effect_name(nearest), "how": "この世界で実現できる形に置き換えた力。", "substitute": true})
		used = nearest
	for h: Dictionary in hero["on_hold"]:
		if h["quote"] == quote:
			return
	hero["on_hold"].append({"quote": quote, "reason": reason, "nearest": used})


static func _collect_on_hold(world: WorldData, rows: Variant, source_text: String, hero: Dictionary) -> void:
	if not rows is Array:
		return
	for row: Variant in rows:
		if not row is Dictionary or hero["on_hold"].size() >= 3:
			continue
		var quote := TextTools.unquoted(TextTools.clean(row.get("quote", ""), 60))
		if not TextTools.is_grounded(quote, source_text):
			continue
		# すでに能力や弱点として採用した言葉は、保留にしない
		var already := false
		for a: Dictionary in hero["abilities"] + hero["weaknesses"]:
			already = already or a["quote"] == quote
		if already or _as_weakness(world, quote, hero):
			continue
		var reason := TextTools.clean(row.get("reason", ""), 100)
		_apply_nearest(world, String(row.get("nearest", "")), quote, reason if reason != "" else "この世界では表現できない設定です。", hero)


## 保留にされた言葉が、用意した弱点の言い回しに当たるなら、軽い弱点として拾う
static func _as_weakness(world: WorldData, quote: String, hero: Dictionary) -> bool:
	for id: String in world.raw["weaknesses"]:
		for cue: String in Rules.weaknesses()[id].get("cues", []):
			if not quote.contains(cue):
				continue
			var known: bool = hero["weaknesses"].any(func(w: Dictionary) -> bool: return w["effect"] == id)
			if not known and hero["weaknesses"].size() < 3:
				hero["weaknesses"].append({"effect": id, "level": 1, "quote": quote, "name": Rules.effect_name(id), "how": "", "substitute": false})
			return true
	return false


static func _resolve_conflicts(hero: Dictionary, notes: Array) -> void:
	for w: Dictionary in hero["weaknesses"]:
		var ability: String = CONFLICTS.get(w["effect"], "")
		if ability == "":
			continue
		for a: Dictionary in hero["abilities"].duplicate():
			if a["effect"] == ability:
				hero["abilities"].erase(a)
				notes.append("弱点「%s」と両立しないため、能力「%s」は保留にしました。" % [Rules.effect_name(w["effect"]), Rules.effect_name(ability)])
				hero["on_hold"].append({"quote": a["quote"], "reason": "弱点「%s」と両立しない力です。" % Rules.effect_name(w["effect"]), "nearest": ""})


## 能力レベルの合計を枠に収める。弱点が重いほど枠が増える。
static func _fit_budget(hero: Dictionary, notes: Array) -> void:
	var weak_total := 0
	for w: Dictionary in hero["weaknesses"]:
		weak_total += int(w["level"])
	var budget := Rules.ABILITY_BUDGET + mini(weak_total, 2)
	var total := func() -> int:
		var sum := 0
		for a: Dictionary in hero["abilities"]:
			sum += int(a["level"])
		return sum
	var reduced := false
	while total.call() > budget:
		var target: Dictionary = {}
		for a: Dictionary in hero["abilities"]:
			if int(a["level"]) > 1 and (target.is_empty() or int(a["level"]) >= int(target["level"])):
				target = a
		if target.is_empty():
			break
		target["level"] -= 1
		reduced = true
	hero["budget"] = budget
	if reduced:
		notes.append("能力レベルの合計を、枠の%dに収まるよう調整しました。" % budget)


static func _set_stats(hero: Dictionary, raw: Dictionary) -> void:
	var stats: Array[float] = []
	var sum := 0.0
	for key: String in ["body", "mind", "social"]:
		var v := clampf(float(raw.get(key, 3)), 1.0, 5.0)
		stats.append(v)
		sum += v
	# 3つの合計が常に同じになるようにそろえ、万能な主人公を作らせない
	var fixed: Array[int] = []
	for v in stats:
		fixed.append(clampi(roundi(v * STAT_TOTAL / sum), 1, 5))
	var guard := 0
	while fixed[0] + fixed[1] + fixed[2] != STAT_TOTAL and guard < 10:
		var diff := STAT_TOTAL - (fixed[0] + fixed[1] + fixed[2])
		var pick := 0
		for i in 3:
			var better := fixed[i] < 5 and stats[i] > stats[pick] if diff > 0 else fixed[i] > 1 and fixed[i] > fixed[pick]
			if better:
				pick = i
		fixed[pick] = clampi(fixed[pick] + signi(diff), 1, 5)
		guard += 1
	hero["stats"] = {"body": fixed[0], "mind": fixed[1], "social": fixed[2]}
	var toll := 0
	hero["hp_max"] = 1 + fixed[0]
	hero["en_max"] = 2 + fixed[1]
	hero["influence"] = maxi(fixed[2] - 2, 0)
	for w: Dictionary in hero["weaknesses"]:
		if w["effect"] == "frail":
			hero["hp_max"] -= int(w["level"])
		if w["effect"] == "power_toll":
			toll = int(w["level"])
	hero["hp_max"] = maxi(hero["hp_max"], 1)
	# 持っている技を最低1回は使えるようにする
	for a: Dictionary in hero["abilities"]:
		var need := int(Rules.ability(a["effect"]).get("cost", 0))
		if need > 0:
			hero["en_max"] = maxi(hero["en_max"], need + toll)
		hero["en_max"] = maxi(hero["en_max"], Rules.ability_value(a["effect"], int(a["level"]), "enter"))
