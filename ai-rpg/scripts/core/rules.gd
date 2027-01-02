class_name Rules
extends RefCounted
## 全世界で共通のルール表（data/rules/effects.json）を読む。
## 効果の名前・数値・説明文はこの表が正で、AI の出力からは取らない。

const PATH := "res://data/rules/effects.json"
const ABILITY_BUDGET := 4        ## 能力レベルの合計の基本枠
const REGEN_EVERY := 6           ## 気力が1戻るターン数
const PERMISSION_TRUST := 2      ## 「盗まない誓い」でも持ち出せる信頼
const TRUST_MIN := -3
const TRUST_MAX := 6

static var _data: Dictionary = {}


static func data() -> Dictionary:
	if _data.is_empty():
		_data = read_json(PATH)
	return _data


static func read_json(path: String) -> Dictionary:
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return {}
	var parsed: Variant = JSON.parse_string(f.get_as_text())
	return parsed if parsed is Dictionary else {}


static func abilities() -> Dictionary:
	return data()["abilities"]


static func weaknesses() -> Dictionary:
	return data()["weaknesses"]


static func motives() -> Dictionary:
	return data()["motives"]


static func tiles() -> Dictionary:
	return data()["tiles"]


static func ability(id: String) -> Dictionary:
	return abilities().get(id, {})


static func effect_name(id: String) -> String:
	if abilities().has(id):
		return abilities()[id]["name"]
	if weaknesses().has(id):
		return weaknesses()[id]["name"]
	var item_effects: Dictionary = data()["item_effects"]
	if item_effects.has(id):
		return item_effects[id]["name"]
	return id


## 能力のレベルごとの数値。例: shadow_step の range
static func ability_value(id: String, level: int, key: String, fallback: int = 0) -> int:
	var def := ability(id)
	if def.is_empty() or level <= 0:
		return fallback
	var levels: Array = def["levels"]
	var row: Dictionary = levels[clampi(level, 1, levels.size()) - 1]
	return int(row.get(key, fallback))


static func ability_text(id: String, level: int, extra_cost: int = 0) -> String:
	var def := ability(id)
	if def.is_empty():
		return ""
	var values := {"level": level, "cost": int(def.get("cost", 0)) + extra_cost}
	var levels: Array = def["levels"]
	var row: Dictionary = levels[clampi(level, 1, levels.size()) - 1]
	for key: String in row:
		values[key] = int(row[key])
	return String(def["text"]).format(values)


static func weakness_text(id: String, level: int, sound_label: String) -> String:
	var def: Dictionary = weaknesses().get(id, {})
	if def.is_empty():
		return ""
	var texts: Array = def["text"]
	return String(texts[clampi(level, 1, texts.size()) - 1]).format({"sound": sound_label})
