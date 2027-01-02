class_name Sim
extends RefCounted
## ゲームの状態と、行動の可否・結果をすべて決めるターン制シミュレーション。
## 画面・ソルバー・テストは、同じ act() を通して同じルールで動く。

const DIRS: Array[Vector2i] = [Vector2i.UP, Vector2i.RIGHT, Vector2i.DOWN, Vector2i.LEFT]
const SAVE_KEYS: PackedStringArray = ["facing", "turn", "hp", "en", "inventory", "item_state", "npc_state", "open_gates", "flags", "quest", "step", "quest_phase", "events", "quest_no", "caught_count", "usage", "seen_features", "drafts"]

var world: WorldData
var hero: Dictionary
var pos: Vector2i
var facing := Vector2i.DOWN
var turn := 0
var hp := 1
var en := 1
var inventory: Array = []
var item_state: Dictionary = {}     ## item_id -> "map" / "npc" / "hero" / "used" / "given:<npc_id>"
var npc_state: Dictionary = {}      ## npc_id -> {trust, talked, persuaded, ill}
var open_gates: Dictionary = {}
var flags: Dictionary = {}
var quest: Dictionary = {}
var step := 0
var quest_phase := "none"           ## none / active / choice / cleared
var events: Array = []              ## 次のクエスト生成に渡す出来事
var quest_no := 0
var caught_count := 0
var usage: Dictionary = {}          ## 今のクエストで効いた手段 -> 回数
var seen_features: Dictionary = {}  ## 調べ終えた対象
var drafts: Dictionary = {}         ## 生成の生データ（確認・再現用）

var messages: Array[String] = []    ## 画面のログに流す文。画面側が取り出す
var last_caught := false

var _abilities: Dictionary = {}     ## effect_id -> level
var _weak: Dictionary = {}          ## weakness_id -> level
var _seen_cache: Dictionary = {}


static func create(w: WorldData, hero_data: Dictionary) -> Sim:
	var sim := Sim.new()
	sim.world = w
	sim.set_hero(hero_data)
	sim.pos = w.start
	sim.hp = sim.hp_max()
	sim.en = sim.en_max()
	for item_id: String in w.items:
		sim.item_state[item_id] = "map" if w.items[item_id].has("pos") else "npc"
	for npc_id: String in w.npcs:
		var row: Dictionary = w.npcs[npc_id]
		sim.npc_state[npc_id] = {"trust": int(row["trust"]), "talked": false, "persuaded": false, "ill": int(row.get("ill", 0))}
	return sim


func set_hero(hero_data: Dictionary) -> void:
	hero = hero_data
	_abilities.clear()
	_weak.clear()
	for a: Dictionary in hero.get("abilities", []):
		_abilities[a["effect"]] = int(a["level"])
	for a: Dictionary in hero.get("weaknesses", []):
		_weak[a["effect"]] = int(a["level"])
	_dirty()


# ---- 保存・複製 ----------------------------------------------------------

func to_dict() -> Dictionary:
	var d := {"world_id": world.id, "hero": hero.duplicate(true), "pos": [pos.x, pos.y]}
	for key in SAVE_KEYS:
		var v: Variant = get(key)
		if v is Vector2i:
			v = [v.x, v.y]
		elif v is Dictionary or v is Array:
			v = v.duplicate(true)
		d[key] = v
	return d


static func from_dict(w: WorldData, d: Dictionary) -> Sim:
	var sim := Sim.new()
	sim.world = w
	var clean: Dictionary = Sim.ints(d.duplicate(true))
	sim.set_hero(clean["hero"])
	sim.pos = WorldData.to_cell(clean["pos"])
	for key in SAVE_KEYS:
		if not clean.has(key):
			continue
		if key == "facing":
			sim.facing = WorldData.to_cell(clean[key])
		else:
			sim.set(key, clean[key])
	# 世界データに後から足された NPC・アイテムがあっても開けるように補う
	for item_id: String in w.items:
		if not sim.item_state.has(item_id):
			sim.item_state[item_id] = "map" if w.items[item_id].has("pos") else "npc"
	for npc_id: String in w.npcs:
		if not sim.npc_state.has(npc_id):
			var row: Dictionary = w.npcs[npc_id]
			sim.npc_state[npc_id] = {"trust": int(row["trust"]), "talked": false, "persuaded": false, "ill": int(row.get("ill", 0))}
	return sim


## JSON を通すと整数が小数になるので戻す
static func ints(v: Variant) -> Variant:
	if v is float and is_equal_approx(v, roundf(v)):
		return int(v)
	if v is Dictionary:
		for k: Variant in v:
			v[k] = ints(v[k])
	elif v is Array:
		for i in v.size():
			v[i] = ints(v[i])
	return v


func clone() -> Sim:
	return Sim.from_dict(world, to_dict())


# ---- 主人公の数値 --------------------------------------------------------

func hp_max() -> int:
	return int(hero.get("hp_max", 3))


func en_max() -> int:
	return int(hero.get("en_max", 4))


func weak(id: String) -> int:
	return int(_weak.get(id, 0))


func own_level(effect: String) -> int:
	return int(_abilities.get(effect, 0))


## 能力と所持品を合わせた効果。{level, key} を返す。能力で足りるなら能力を優先する。
func effect_source(effect: String, minimum: int = 1) -> Dictionary:
	if own_level(effect) >= minimum:
		return {"level": own_level(effect), "key": "effect:" + effect}
	for item_id: String in inventory:
		var grants: Dictionary = world.items[item_id].get("grants", {})
		if int(grants.get(effect, 0)) >= minimum:
			return {"level": int(grants[effect]), "key": "item:" + item_id}
	return {}


func skill_cost(effect: String) -> int:
	return int(Rules.ability(effect).get("cost", 0)) + weak("power_toll")


func trust(npc_id: String) -> int:
	return int(npc_state[npc_id]["trust"])


func add_trust(npc_id: String, amount: int) -> void:
	npc_state[npc_id]["trust"] = clampi(trust(npc_id) + amount, Rules.TRUST_MIN, Rules.TRUST_MAX)


## 説得力の内訳。画面にもそのまま出す。
func influence(npc_id: String) -> Dictionary:
	var parts: Array = []
	var total := int(hero.get("influence", 0))
	parts.append(["人あたり", total])
	var level := own_level("persuade")
	if level > 0:
		var bonus := Rules.ability_value("persuade", level, "influence")
		parts.append(["話術", bonus])
		total += bonus
	if weak("poor_speech") > 0:
		parts.append(["口下手", -weak("poor_speech")])
		total -= weak("poor_speech")
	if trust(npc_id) != 0:
		parts.append(["信頼", trust(npc_id)])
		total += trust(npc_id)
	for item_id: String in world.npcs[npc_id].get("convinced_by", []):
		if item_id in inventory:
			parts.append([world.label(item_id), 2])
			total += 2
			break
	return {"total": total, "need": int(world.npcs[npc_id]["stubborn"]), "parts": parts}


# ---- 条件の判定 ----------------------------------------------------------

## 条件の一覧のうち、ひとつでも満たせばよい。満たしたものの key を返す（なければ空）。
func satisfied_by(conds: Array, id_check: bool = false) -> String:
	for c: Dictionary in conds:
		var checks_id: bool = id_check and not c.get("no_id", false) and (c.has("item") or c.has("effect"))
		if checks_id and weak("wanted") > 0:
			continue
		if c.has("effect"):
			var src := effect_source(c["effect"], int(c.get("min", 1)))
			if not src.is_empty():
				return src["key"]
		elif c.has("item"):
			if c["item"] in inventory:
				return "item:" + String(c["item"])
		elif c.has("trust"):
			if trust(c["trust"]) >= int(c.get("min", 1)):
				return "trust:" + String(c["trust"])
		elif c.has("flag"):
			if flags.has(c["flag"]):
				return "flag:" + String(c["flag"])
	return ""


func gate_open_by(gate: Dictionary) -> String:
	if gate["kind"] != "checkpoint":
		if open_gates.has(gate["id"]):
			return "gate:" + String(gate["id"])
		for c: Dictionary in gate["opens"]:
			if c.has("flag") and flags.has(c["flag"]):
				return "flag:" + String(c["flag"])
		return ""
	return satisfied_by(gate["opens"], gate.get("id_check", false))


func npc_pos(npc_id: String) -> Vector2i:
	var row: Dictionary = world.npcs[npc_id]
	for m: Dictionary in row.get("moves", []):
		if flags.has(m["flag"]):
			return WorldData.to_cell(m["pos"])
	return WorldData.to_cell(row["pos"])


func occupant(c: Vector2i) -> String:
	for npc_id: String in world.npcs:
		if npc_pos(npc_id) == c:
			return npc_id
	for feature_id: String in world.features:
		if WorldData.to_cell(world.features[feature_id]["pos"]) == c:
			return feature_id
	return ""


# ---- 周期（鐘・潮）と見張り ----------------------------------------------

func phase(offset: int = 0) -> int:
	return (turn + offset) % world.period


func cycle_off() -> bool:
	return flags.has(world.cycle.get("off_flag", ""))


func cycle_active(ph: int) -> bool:
	return not cycle_off() and _in_window(ph, int(world.cycle["active_from"]), int(world.cycle["active_len"]))


func sound_on(ph: int) -> bool:
	var s: Dictionary = world.cycle["sound"]
	return not cycle_off() and _in_window(ph, int(s["from"]), int(s["len"]))


func high_water(ph: int) -> bool:
	return world.cycle.get("high_water", false) and cycle_active(ph)


func _in_window(ph: int, from: int, length: int) -> bool:
	return posmod(ph - from, world.period) < length


## 弱点「音で硬直」で動けないか
func is_frozen(c: Vector2i, ph: int) -> bool:
	var level := weak("sound_freeze")
	if level == 0 or not sound_on(ph) or world.is_silent(c):
		return false
	if not effect_source("mute").is_empty():
		return false
	var s: Dictionary = world.cycle["sound"]
	var portion: float = Rules.weaknesses()["sound_freeze"]["levels"][level - 1]["portion"]
	return posmod(ph - int(s["from"]), world.period) < ceili(int(s["len"]) * portion)


func active_guards() -> Array[Dictionary]:
	var list: Array[Dictionary] = []
	for g in world.guards:
		if g.has("when_flag") and not flags.has(g["when_flag"]):
			continue
		if g.has("unless_flag") and flags.has(g["unless_flag"]):
			continue
		list.append(g)
	return list


func guard_cell(g: Dictionary, ph: int) -> Vector2i:
	return g["cells"][ph % g["cells"].size()]


func guard_dir(g: Dictionary, ph: int) -> Vector2i:
	return g["dirs"][ph % g["dirs"].size()]


func guard_range(g: Dictionary, with_stealth: bool = true) -> int:
	var r := int(g["vision"])
	if with_stealth:
		r -= Rules.ability_value("stealth", own_level("stealth"), "vision")
	if weak("wanted") > 0:
		r += 1
	return maxi(r, 1)


func _opaque(c: Vector2i) -> bool:
	var t := world.tile(c)
	if t == "wall" or t == "climb":
		return true
	var gate := world.gate_at(c)
	return not gate.is_empty() and gate["kind"] == "lock" and gate_open_by(gate) == ""


func _line_clear(a: Vector2i, b: Vector2i) -> bool:
	var d := b - a
	var n := maxi(absi(d.x), absi(d.y))
	for k in range(1, n):
		var c := Vector2i(roundi(a.x + d.x * k / float(n)), roundi(a.y + d.y * k / float(n)))
		if _opaque(c):
			return false
	return true


## 見られているマスの表（周期×マス）。1=見られている
func seen_table(with_stealth: bool = true) -> PackedByteArray:
	var key := "s" if with_stealth else "n"
	if _seen_cache.has(key):
		return _seen_cache[key]
	var table := PackedByteArray()
	table.resize(world.period * world.size)
	for g in active_guards():
		var r := guard_range(g, with_stealth)
		for ph in world.period:
			var at := guard_cell(g, ph)
			var dir := guard_dir(g, ph)
			var side := Vector2i(-dir.y, dir.x)
			for f in range(0, r + 1):
				for s in range(-maxi(f, 1), maxi(f, 1) + 1):
					var c := at + dir * f + side * s
					if not world.inside(c) or world.tile(c) == "wall":
						continue
					# 影のマスでは半分の距離まで近づかれないと見つからない
					if world.tile(c) == "shadow" and maxi(f, absi(s)) > maxi(int(r / 2.0), 1):
						continue
					if _line_clear(at, c):
						table[ph * world.size + world.index(c)] = 1
	_seen_cache[key] = table
	return table


func is_seen(c: Vector2i, ph: int) -> bool:
	return seen_table()[ph * world.size + world.index(c)] == 1


## 見られると連れ戻される状況か。咎められない根拠がある場合は ok_by に入る。
func offence(c: Vector2i, ph: int, moved: bool) -> Dictionary:
	var zone := world.zone_at(c)
	if moved and world.cycle.get("halt_law", false) and cycle_active(ph) and not world.is_silent(c):
		return {"why": "%sのあいだに動いた" % world.cycle["name"], "ok_by": ""}
	if weak("wanted") >= 2:
		return {"why": "追われる身だと気づかれた", "ok_by": ""}
	if zone.has("restricted"):
		var by := satisfied_by(zone["restricted"], true) if not _has_disguise(zone) else _disguise_key(zone)
		if by == "":
			return {"why": "%sへの立ち入りを咎められた" % zone["name"], "ok_by": ""}
		return {"why": "", "ok_by": by}
	return {"why": "", "ok_by": ""}


## 変装（外套・作業着）は身分を確かめられないので、追われる身でも効く
func _has_disguise(zone: Dictionary) -> bool:
	return _disguise_key(zone) != ""


func _disguise_key(zone: Dictionary) -> String:
	for c: Dictionary in zone["restricted"]:
		if c.has("item") and c["item"] in inventory and world.items[c["item"]]["kind"] == "disguise":
			return "item:" + String(c["item"])
	return ""


func _dirty() -> void:
	_seen_cache.clear()


# ---- 移動 ---------------------------------------------------------------

## そのマスに入れない理由。入れるなら空文字。
func block_reason(c: Vector2i, ph: int) -> String:
	if not world.inside(c):
		return "これ以上は進めない"
	var t := world.tile(c)
	if t == "wall":
		return "壁がある"
	var who := occupant(c)
	if who != "":
		return "%sがある" % world.label(who) if world.features.has(who) else "%sがいる" % world.label(who)
	var gate := world.gate_at(c)
	if not gate.is_empty() and gate_open_by(gate) == "":
		if gate["kind"] == "checkpoint" and weak("wanted") > 0:
			return "%sは通れない。顔を改められてしまう（%s）" % [gate["name"], gate["hint"]]
		return "%sは閉ざされている（%s）" % [gate["name"], gate["hint"]]
	match t:
		"water":
			if weak("water_fear") > 0:
				return "水が怖くて入れない"
			if effect_source("swim").is_empty():
				return "深い水だ。泳げないと渡れない"
		"tidal":
			if weak("water_fear") > 0:
				return "潮で沈む足場が怖くて進めない"
			if high_water(ph) and effect_source("swim").is_empty():
				return "%sで足場が沈んでいる" % world.cycle["name"]
		"climb":
			if effect_source("climb").is_empty():
				return "登る手段がないと越えられない"
		"dark":
			if weak("dark_fear") > 0:
				return "暗闇が怖くて進めない"
			if effect_source("night_eye").is_empty():
				return "暗くて進めない。灯りか夜目が要る"
	return ""


## マスに入るときに払う気力
func entry_cost(from: Vector2i, to: Vector2i, ph: int) -> int:
	var t := world.tile(to)
	var cost := 0
	if _is_swimming(to, ph) and not _is_swimming(from, ph):
		cost += Rules.ability_value("swim", int(effect_source("swim")["level"]), "enter")
	elif t == "climb" and world.tile(from) != "climb":
		cost += Rules.ability_value("climb", int(effect_source("climb")["level"]), "enter")
		if weak("slow") > 0:
			cost += 1
	elif t == "bright":
		cost += weak("light_averse")
	return cost


func _is_swimming(c: Vector2i, ph: int) -> bool:
	var t := world.tile(c)
	return t == "water" or (t == "tidal" and high_water(ph))


func move_ticks() -> int:
	return 2 if weak("slow") >= 2 else 1


func dash_range() -> int:
	return 0 if weak("slow") > 0 else Rules.ability_value("dash", own_level("dash"), "range")


## 疾走で届く先。何にもぶつからない範囲で、いちばん遠いマス。
func dash_target(from: Vector2i, dir: Vector2i, ph: int) -> Vector2i:
	var c := from
	for k in dash_range():
		var next := c + dir
		if block_reason(next, ph) != "" or entry_cost(c, next, ph) > 0:
			break
		c = next
	return c


## 影渡りの行き先候補
func shadow_targets(from: Vector2i) -> Array[Vector2i]:
	var list: Array[Vector2i] = []
	var r := Rules.ability_value("shadow_step", own_level("shadow_step"), "range")
	if r == 0 or world.tile(from) != "shadow":
		return list
	for dy in range(-r, r + 1):
		for dx in range(-r + absi(dy), r - absi(dy) + 1):
			var c := from + Vector2i(dx, dy)
			if c != from and world.inside(c) and world.tile(c) == "shadow" and occupant(c) == "":
				list.append(c)
	return list


# ---- 行動 ---------------------------------------------------------------

## すべての行動の入口。{ok, why} を返す。失敗した行動はターンを使わない。
func act(action: Dictionary) -> Dictionary:
	last_caught = false
	match action["a"]:
		"wait":
			_tick(false)
			return _ok()
		"move":
			return _move(WorldData.to_cell(action["d"]))
		"dash":
			return _dash(WorldData.to_cell(action["d"]))
		"shadow":
			return _shadow(WorldData.to_cell(action["to"]))
		"rest_heal":
			return _self_heal()
	# ここから先は、その場での働きかけ（ターンは進まない）
	var why := act_block(action)
	if why != "":
		return _fail(why)
	if not _in_reach(action):
		return _fail("近くにいない")
	if action["a"] != "talk" and is_frozen(pos, phase()):
		return _fail("%sで体が固まって動けない" % world.sound_label())
	match action["a"]:
		"pick":
			return _pick(action["id"])
		"talk":
			return _talk(action["id"])
		"ask":
			return _ask(action["id"])
		"persuade":
			return _persuade(action["id"])
		"treat":
			return _treat(action["id"])
		"give":
			return _give(action["id"], action["npc"])
		"open":
			return _open(action["id"])
		"inspect":
			return _inspect(action["id"])
	return _fail("できない行動です")


func _ok() -> Dictionary:
	return {"ok": true, "why": "", "caught": last_caught}


func _fail(why: String) -> Dictionary:
	return {"ok": false, "why": why, "caught": false}


func _use(key: String) -> void:
	if key != "" and quest_phase == "active":
		usage[key] = int(usage.get(key, 0)) + 1


func _move(dir: Vector2i) -> Dictionary:
	facing = dir
	if is_frozen(pos, phase()):
		return _fail("%sで体が固まって動けない。鳴りやむのを待とう" % world.sound_label())
	var to := pos + dir
	var ticks := move_ticks()
	var why := block_reason(to, phase(ticks))
	if why != "":
		return _fail(why)
	var cost := entry_cost(pos, to, phase(ticks))
	if cost > en:
		return _fail("気力が足りない（必要 %d）" % cost)
	en -= cost
	if ticks == 2:
		_tick(false)
		if last_caught:
			return _ok()
	_note_entry(to, phase(1))
	pos = to
	_tick(true)
	if not last_caught:
		_progress("reach", "")
	return _ok()


## どの手段のおかげで入れたかを記録する
func _note_entry(to: Vector2i, ph: int) -> void:
	var t := world.tile(to)
	if _is_swimming(to, ph):
		_use(effect_source("swim").get("key", ""))
	elif t == "climb":
		_use(effect_source("climb").get("key", ""))
	elif t == "dark" and world.tile(pos) != "dark":
		_use(effect_source("night_eye").get("key", ""))
	var gate := world.gate_at(to)
	if not gate.is_empty():
		_use(gate_open_by(gate))


func _dash(dir: Vector2i) -> Dictionary:
	facing = dir
	if own_level("dash") == 0:
		return _fail("疾走の能力がない")
	if weak("slow") > 0:
		return _fail("足が遅く、駆け抜けられない")
	var why := _skill_block("dash")
	if why != "":
		return _fail(why)
	var to := dash_target(pos, dir, phase(1))
	if to == pos:
		return _fail("その向きには駆け抜けられない")
	en -= skill_cost("dash")
	_use("effect:dash")
	pos = to
	_tick(true)
	if not last_caught:
		_progress("reach", "")
	return _ok()


func _skill_block(effect: String) -> String:
	if is_frozen(pos, phase()):
		return "%sで体が固まって動けない。鳴りやむのを待とう" % world.sound_label()
	if weak("light_averse") > 0 and world.tile(pos) == "bright":
		return "明るすぎて技を使えない"
	if en < skill_cost(effect):
		return "気力が足りない（必要 %d）" % skill_cost(effect)
	return ""


func _shadow(to: Vector2i) -> Dictionary:
	if own_level("shadow_step") == 0:
		return _fail("影渡りの能力がない")
	if world.tile(pos) != "shadow":
		return _fail("影のマスに立っていないと渡れない")
	var why := _skill_block("shadow_step")
	if why != "":
		return _fail(why)
	if not to in shadow_targets(pos):
		return _fail("届く範囲の影ではない")
	en -= skill_cost("shadow_step")
	_use("effect:shadow_step")
	messages.append("影に沈み、別の影へ抜けた。")
	pos = to
	_tick(true)
	if not last_caught:
		_progress("reach", "")
	return _ok()


func _self_heal() -> Dictionary:
	if own_level("heal") == 0:
		return _fail("手当ての能力がない")
	if hp >= hp_max():
		return _fail("体力は減っていない")
	var why := _skill_block("heal")
	if why != "":
		return _fail(why)
	en -= skill_cost("heal")
	hp = mini(hp + Rules.ability_value("heal", own_level("heal"), "power"), hp_max())
	messages.append("自分の傷を手当てした。")
	_tick(false)
	return _ok()


func _tick(moved: bool) -> void:
	turn += 1
	if turn % Rules.REGEN_EVERY == 0:
		en = mini(en + 1, en_max())
	var ph := phase()
	if world.tile(pos) == "tidal" and high_water(ph) and effect_source("swim").is_empty():
		_send_back("満ちてきた潮にさらわれた")
		return
	if not is_seen(pos, ph):
		if own_level("stealth") > 0 and offence(pos, ph, moved)["why"] != "" and seen_table(false)[ph * world.size + world.index(pos)] == 1:
			_use("effect:stealth")
		return
	var off := offence(pos, ph, moved)
	if off["why"] != "":
		_send_back("見つかった。%s" % off["why"])
	else:
		_use(off["ok_by"])


func _send_back(why: String) -> void:
	last_caught = true
	caught_count += 1
	hp -= 1
	pos = world.start
	messages.append("%s。%sへ連れ戻された（体力 -1）" % [why, world.zone_at(world.start)["name"]])
	if hp <= 0:
		hp = hp_max()
		messages.append("力尽きて倒れ、しばらく介抱された。体力が戻った。")
		_add_event("collapse", "%sは無理を重ねて倒れ、介抱された" % hero["name"], [])


# ---- その場での働きかけ --------------------------------------------------

## 行動が届くマスの中心。位置に関係しない行動は (-1,-1)
func target_cell(action: Dictionary) -> Vector2i:
	match action["a"]:
		"pick":
			return WorldData.to_cell(world.items[action["id"]]["pos"])
		"talk", "persuade", "treat":
			return npc_pos(action["id"])
		"ask":
			return npc_pos(world.items[action["id"]]["held_by"])
		"give":
			return npc_pos(action["npc"])
		"inspect":
			return WorldData.to_cell(world.features[action["id"]]["pos"])
	return Vector2i(-1, -1)


func _in_reach(action: Dictionary) -> bool:
	if action["a"] == "open":
		for c: Vector2i in world.gate_by_id(action["id"])["cells"]:
			if (c - pos).length_squared() <= 1:
				return true
		return false
	return (target_cell(action) - pos).length_squared() <= 1


## 位置を除いた可否。できない理由を返す（できるなら空文字）。ソルバーもこれを使う。
func act_block(action: Dictionary) -> String:
	var id: String = action["id"]
	match action["a"]:
		"pick":
			if item_state.get(id, "") != "map":
				return "もうここにはない"
			var owner_id: String = world.items[id].get("owner", "")
			if owner_id != "" and weak("no_steal") > 0 and trust(owner_id) < Rules.PERMISSION_TRUST:
				return "盗まない誓いがある。%sの信頼が%d以上なら借りられる" % [world.label(owner_id), Rules.PERMISSION_TRUST]
		"talk":
			if not world.npcs.has(id):
				return "相手がいない"
		"ask":
			if item_state.get(id, "") != "npc":
				return "もう持っていない"
			for give: Dictionary in world.npcs[world.items[id]["held_by"]].get("gives", []):
				if give["item"] == id and satisfied_by(give["when"]) != "":
					return ""
			return "まだ信頼が足りない（%s）" % need_text(_give_conds(id))
		"persuade":
			var inf := influence(id)
			if inf["total"] < inf["need"]:
				return "説得力が足りない（%d / %d）" % [inf["total"], inf["need"]]
		"treat":
			var ill := int(npc_state[id]["ill"])
			if ill == 0:
				return "手当ては必要ない"
			if _treat_source(id).is_empty():
				return "治す手段がない（重さ%dの手当てか薬が要る）" % ill
		"give":
			if not id in inventory:
				return "%sを持っていない" % world.label(id)
			var s := current_step()
			if s.get("type", "") != "deliver" or s["item"] != id or s["npc"] != action["npc"]:
				return "今は渡すときではない"
		"open":
			var gate := world.gate_by_id(id)
			if gate["kind"] == "checkpoint" or gate_open_by(gate) != "":
				return "開ける必要はない"
			if satisfied_by(gate["opens"]) == "":
				return "開けられない（%s）" % gate["hint"]
		"inspect":
			var f: Dictionary = world.features[id]
			if f.get("reading", false) and weak("illiterate") > 0:
				return "字が読めない"
			if not f["needs"].is_empty() and satisfied_by(f["needs"]) == "":
				return "見ただけでは分からない（%s）" % f["hint"]
	return ""


func _give_conds(item_id: String) -> Array:
	for give: Dictionary in world.npcs[world.items[item_id]["held_by"]].get("gives", []):
		if give["item"] == item_id:
			return give["when"]
	return []


## 条件を文にする
func need_text(conds: Array) -> String:
	var parts: PackedStringArray = []
	for c: Dictionary in conds:
		if c.has("trust"):
			parts.append("%sの信頼%d" % [world.label(c["trust"]), int(c["min"])])
		elif c.has("item"):
			parts.append(world.label(c["item"]))
		elif c.has("effect"):
			parts.append("%s%d" % [Rules.effect_name(c["effect"]), int(c.get("min", 1))])
	return "か".join(parts)


func _pick(id: String) -> Dictionary:
	var owner_id: String = world.items[id].get("owner", "")
	_gain(id)
	messages.append("%sを手に入れた。" % world.label(id))
	if owner_id != "" and trust(owner_id) < Rules.PERMISSION_TRUST:
		messages.append("%sの物を、断りなく持ち出した。" % world.label(owner_id))
		_add_event("took_" + id, "%sは%sの「%s」を断りなく持ち出した" % [hero["name"], world.label(owner_id), world.label(id)], [owner_id, id])
	elif owner_id != "":
		_use("trust:" + owner_id)
	_progress("obtain", id)
	return _ok()


func _gain(id: String) -> void:
	item_state[id] = "hero"
	inventory.append(id)
	_dirty()


func _talk(id: String) -> Dictionary:
	if not npc_state[id]["talked"]:
		npc_state[id]["talked"] = true
		add_trust(id, 1)
		messages.append("%sと言葉を交わした（信頼 +1）" % world.label(id))
	_progress("talk", id)
	return _ok()


func _ask(id: String) -> Dictionary:
	var giver: String = world.items[id]["held_by"]
	_use(satisfied_by(_give_conds(id)))
	_gain(id)
	messages.append("%sから%sを受け取った。" % [world.label(giver), world.label(id)])
	_progress("obtain", id)
	return _ok()


func _persuade(id: String) -> Dictionary:
	var inf := influence(id)
	if own_level("persuade") > 0 and inf["total"] - Rules.ability_value("persuade", own_level("persuade"), "influence") < inf["need"]:
		_use("effect:persuade")
	for item_id: String in world.npcs[id].get("convinced_by", []):
		if item_id in inventory and inf["total"] - 2 < inf["need"]:
			_use("item:" + item_id)
	_use("trust:" + id)
	messages.append("%sを説き伏せた（説得力 %d / %d）" % [world.label(id), inf["total"], inf["need"]])
	if not npc_state[id]["persuaded"]:
		npc_state[id]["persuaded"] = true
		add_trust(id, 1)
	_progress("persuade", id)
	return _ok()


## 治す手段。手当ての能力があれば優先し、なければ薬を使う。
func _treat_source(id: String) -> Dictionary:
	var ill := int(npc_state[id]["ill"])
	if Rules.ability_value("heal", own_level("heal"), "power") >= ill and en >= skill_cost("heal"):
		return {"key": "effect:heal"}
	for item_id: String in inventory:
		if int(world.items[item_id].get("medicine", 0)) >= ill and not _reserved(item_id):
			return {"key": "item:" + item_id, "item": item_id}
	return {}


## この先のクエスト手順で渡す品は、薬として使わない
func _reserved(item_id: String) -> bool:
	if quest_phase != "active":
		return false
	for k in range(step, quest["steps"].size()):
		var s: Dictionary = quest["steps"][k]
		if s["type"] in ["deliver", "obtain"] and s["item"] == item_id:
			return true
	return false


func _treat(id: String) -> Dictionary:
	var src := _treat_source(id)
	_use(src["key"])
	if src.has("item"):
		inventory.erase(src["item"])
		item_state[src["item"]] = "used"
		_dirty()
		messages.append("%sを使って%sを治した（信頼 +2）" % [world.label(src["item"]), world.label(id)])
	else:
		en -= skill_cost("heal")
		messages.append("%sを手当てした（信頼 +2）" % world.label(id))
	npc_state[id]["ill"] = 0
	add_trust(id, 2)
	_add_event("treated_" + id, "%sは%sの病を治した" % [hero["name"], world.label(id)], [id])
	_progress("treat", id)
	return _ok()


func _give(id: String, npc_id: String) -> Dictionary:
	inventory.erase(id)
	item_state[id] = "given:" + npc_id
	_use("item:" + id)
	_dirty()
	add_trust(npc_id, 1)
	messages.append("%sに%sを渡した（信頼 +1）" % [world.label(npc_id), world.label(id)])
	_progress("deliver", npc_id, id)
	return _ok()


func _open(id: String) -> Dictionary:
	var gate := world.gate_by_id(id)
	var key := satisfied_by(gate["opens"])
	_use(key)
	open_gates[id] = true
	_dirty()
	messages.append("%sを開けた（%s）" % [gate["name"], world.label(key.get_slice(":", 1))])
	return _ok()


func _inspect(id: String) -> Dictionary:
	var f: Dictionary = world.features[id]
	if not f["needs"].is_empty():
		_use(satisfied_by(f["needs"]))
	seen_features[id] = true
	messages.append("%sを調べた。%s" % [f["name"], f["reveals"]])
	_progress("inspect", id)
	return _ok()


# ---- クエスト ------------------------------------------------------------

func start_quest(q: Dictionary) -> void:
	quest = q.duplicate(true)
	step = 0
	usage = {}
	quest_no += 1
	quest_phase = "active"
	messages.append("依頼を受けた: %s" % quest["title"])
	_progress("", "")


func current_step() -> Dictionary:
	if quest_phase != "active":
		return {}
	return quest["steps"][step]


## 行動の結果で手順が進むかを調べる。すでに満たしている手順は続けて進む。
func _progress(kind: String, id: String, item_id: String = "") -> void:
	while quest_phase == "active":
		var s := current_step()
		var done := false
		match s["type"]:
			"reach":
				done = world.zone_at(pos).get("id", "") == s["location"]
			"obtain":
				done = s["item"] in inventory
			"deliver":
				done = kind == "deliver" and s["npc"] == id and s["item"] == item_id
			"talk", "persuade", "treat":
				done = kind == s["type"] and s["npc"] == id
			"inspect":
				done = kind == "inspect" and s["feature"] == id
		if not done:
			return
		messages.append("達成: %s" % step_label(s))
		step += 1
		kind = ""   # ひとつの行動で進むのは、行動が必要な手順ひとつまで
		if step >= quest["steps"].size():
			quest_phase = "choice"
			messages.append("決断のときだ。")


func step_label(s: Dictionary) -> String:
	match s["type"]:
		"reach":
			return "%sへ行く" % world.label(s["location"])
		"obtain":
			return "%sを手に入れる" % world.label(s["item"])
		"deliver":
			return "%sを%sに渡す" % [world.label(s["item"]), world.label(s["npc"])]
		"talk":
			return "%sと話す" % world.label(s["npc"])
		"persuade":
			return "%sを説得する" % world.label(s["npc"])
		"treat":
			return "%sの病を治す" % world.label(s["npc"])
		"inspect":
			return "%sを調べる" % world.label(s["feature"])
	return ""


## 結末を選ぶ。世界の変化は outcomes の effects だけで決まる。
func choose(choice_index: int) -> Dictionary:
	if quest_phase != "choice":
		return _fail("まだ結末を選べない")
	var choice: Dictionary = quest["choices"][choice_index]
	var outcome: Dictionary = world.outcomes[choice["outcome"]]
	for e: Dictionary in outcome["effects"]:
		if e.has("flag"):
			flags[e["flag"]] = true
		elif e.has("trust"):
			add_trust(e["trust"], int(e["add"]))
		elif e.has("faction"):
			for npc_id: String in world.npcs:
				if world.npcs[npc_id]["faction"] == e["faction"]:
					add_trust(npc_id, int(e["add"]))
	_dirty()
	quest_phase = "cleared"
	quest["chosen"] = choice_index
	var ids: Array = [quest["giver"], quest["incident"], choice["outcome"]]
	for s: Dictionary in quest["steps"]:
		for key: String in ["npc", "item", "feature", "location"]:
			if s.has(key) and not s[key] in ids:
				ids.append(s[key])
	_add_event("quest_%d" % quest_no, "依頼「%s」で%sは「%s」を選んだ。%s" % [quest["title"], hero["name"], outcome["name"], outcome["result"]], ids, {"quest_no": quest_no, "outcome": choice["outcome"], "incident": quest["incident"], "steps": quest["steps"].duplicate(true)})
	messages.append(outcome["result"])
	_rest_at_start()
	return _ok()


## 依頼を終えたら出発点に戻り、ひと息つく。次の依頼は、いつも落ち着いた場所から始まる。
func _rest_at_start() -> void:
	pos = world.start
	turn = (turn / world.period + 1) * world.period
	hp = hp_max()
	en = en_max()
	last_caught = false
	_dirty()
	messages.append("仕事を終え、%sでひと息ついた。体力と気力が戻った。" % world.zone_at(world.start)["name"])


func _add_event(id: String, text: String, ids: Array, extra: Dictionary = {}) -> void:
	for e: Dictionary in events:
		if e["id"] == id:
			return
	var row := {"id": id, "text": text, "ids": ids, "turn": turn}
	row.merge(extra)
	events.append(row)


## 近くでできることの一覧。画面の E キーとテストが使う。
func nearby() -> Array[Dictionary]:
	var list: Array[Dictionary] = []
	for npc_id: String in world.npcs:
		if (npc_pos(npc_id) - pos).length_squared() == 1:
			list.append({"kind": "npc", "id": npc_id, "cell": npc_pos(npc_id)})
	for item_id: String in world.items:
		if item_state[item_id] == "map":
			var c := WorldData.to_cell(world.items[item_id]["pos"])
			if (c - pos).length_squared() <= 1:
				list.append({"kind": "item", "id": item_id, "cell": c})
	for feature_id: String in world.features:
		var c := WorldData.to_cell(world.features[feature_id]["pos"])
		if (c - pos).length_squared() == 1:
			list.append({"kind": "feature", "id": feature_id, "cell": c})
	for gate in world.gates:
		if gate["kind"] == "checkpoint" or gate_open_by(gate) != "":
			continue
		for c: Vector2i in gate["cells"]:
			if (c - pos).length_squared() == 1:
				list.append({"kind": "gate", "id": gate["id"], "cell": c})
				break
	# 向いている方向のものを先に
	list.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		return (a["cell"] == pos + facing) and (b["cell"] != pos + facing))
	return list
