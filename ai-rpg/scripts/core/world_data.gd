class_name WorldData
extends RefCounted
## 世界データ（data/worlds/*.json）の読み込みと参照。共通形式なので、JSON を足すだけで世界が増える。

const DIR := "res://data/worlds"
const VERBS := {"talk": "話す", "obtain": "手に入れる", "deliver": "届ける", "inspect": "調べる", "reach": "行く", "persuade": "説得する", "treat": "手当てする"}
const PERIOD_DIVISORS: Array[int] = [1, 2, 3, 4, 6, 8, 12, 24]

static var load_errors: PackedStringArray = []     ## 読み込めなかったファイルと理由。世界選択の画面に出す

var raw: Dictionary
var id: String
var name: String
var width: int
var height: int
var size: int
var tiles: PackedStringArray       ## tile 種別 id（wall / floor / …）を index 順に
var start: Vector2i
var period: int = 24
var cycle: Dictionary
var zones: Array[Dictionary] = []
var gates: Array[Dictionary] = []
var guards: Array[Dictionary] = []
var npcs: Dictionary = {}
var items: Dictionary = {}
var features: Dictionary = {}
var incidents: Dictionary = {}
var outcomes: Dictionary = {}
var factions: Dictionary = {}

var _zone_of: PackedInt32Array
var _gate_of: PackedInt32Array
var _silent: PackedByteArray


static func list_paths() -> Array[String]:
	var paths := _json_in(DIR)
	# 配布ビルドでは、実行ファイルの隣の worlds フォルダに置いた JSON も、あとに続けて読む
	if not OS.has_feature("editor"):
		paths.append_array(_json_in(OS.get_executable_path().get_base_dir().path_join("worlds")))
	return paths


static func _json_in(dir: String) -> Array[String]:
	var paths: Array[String] = []
	if DirAccess.dir_exists_absolute(dir):
		for file in DirAccess.get_files_at(dir):
			if file.ends_with(".json"):
				paths.append(dir.path_join(file))
	paths.sort()
	return paths


static func load_all() -> Array[WorldData]:
	load_errors.clear()
	var list: Array[WorldData] = []
	for path in list_paths():
		var world := WorldData.load_from(path)
		if world != null:
			list.append(world)
	return list


static func load_by_id(world_id: String) -> WorldData:
	for path in list_paths():
		var world := WorldData.load_from(path)
		if world != null and world.id == world_id:
			return world
	return null


static func load_from(path: String) -> WorldData:
	var data := Rules.read_json(path)
	if data.is_empty():
		push_error("世界データを読めません: %s" % path)
		load_errors.append("%s: JSON として読めません" % path.get_file())
		return null
	var errors := WorldData.check_raw(data)
	if not errors.is_empty():
		push_error("世界データに誤りがあります: %s\n%s" % [path, "\n".join(errors)])
		load_errors.append("%s: %s" % [path.get_file(), errors[0]])
		return null
	return WorldData.new(data)


func _init(data: Dictionary) -> void:
	raw = data
	id = data["id"]
	name = data["name"]
	var rows: Array = data["map"]
	height = rows.size()
	width = String(rows[0]).length()
	size = width * height
	var tile_defs := Rules.tiles()
	tiles.resize(size)
	for y in height:
		for x in width:
			tiles[y * width + x] = tile_defs[String(rows[y])[x]]["id"]
	start = to_cell(data["start"])
	cycle = data["cycle"]
	period = int(cycle["period"])
	for z: Dictionary in data["zones"]:
		zones.append(z)
	for g: Dictionary in data["gates"]:
		var gate := g.duplicate(true)
		gate["cells"] = []
		for t: Array in g["tiles"]:
			gate["cells"].append(to_cell(t))
		gates.append(gate)
	for g: Dictionary in data["guards"]:
		var guard := g.duplicate(true)
		_expand_route(guard)
		guards.append(guard)
	for row: Dictionary in data["npcs"]:
		npcs[row["id"]] = row
	for row: Dictionary in data["items"]:
		items[row["id"]] = row
	for row: Dictionary in data["features"]:
		features[row["id"]] = row
	for row: Dictionary in data["incidents"]:
		incidents[row["id"]] = row
	for row: Dictionary in data["outcomes"]:
		outcomes[row["id"]] = row
	for row: Dictionary in data["factions"]:
		factions[row["id"]] = row
	_index_cells()


static func to_cell(a: Variant) -> Vector2i:
	return Vector2i(int(a[0]), int(a[1]))


func _index_cells() -> void:
	_zone_of.resize(size)
	_gate_of.resize(size)
	_silent.resize(size)
	_zone_of.fill(-1)
	_gate_of.fill(-1)
	var silent_ids: Array = cycle.get("silent_zones", [])
	for zi in zones.size():
		for r: Array in zones[zi]["rects"]:
			for y in range(int(r[1]), int(r[3]) + 1):
				for x in range(int(r[0]), int(r[2]) + 1):
					var i := y * width + x
					if _zone_of[i] == -1:
						_zone_of[i] = zi
						_silent[i] = 1 if zones[zi]["id"] in silent_ids else 0
	for gi in gates.size():
		for c: Vector2i in gates[gi]["cells"]:
			_gate_of[index(c)] = gi


## 巡回路を1周期ぶんの位置と向きに展開する。往復し、端で立ち止まって周期の約数に合わせる。
func _expand_route(guard: Dictionary) -> void:
	var route: Array = guard["route"]
	var line: Array[Vector2i] = [to_cell(route[0])]
	for k in range(1, route.size()):
		var target := to_cell(route[k])
		while line.back() != target:
			var here: Vector2i = line.back()
			var d := target - here
			if d.x != 0:
				line.append(here + Vector2i(signi(d.x), 0))
			else:
				line.append(here + Vector2i(0, signi(d.y)))
	var n := line.size()
	var steps := 2 * (n - 1)
	var span := period
	for div in PERIOD_DIVISORS:
		if period % div == 0 and div >= maxi(steps, 1):
			span = div
			break
	var hold := span - steps
	var hold_far := int(hold / 2.0)
	var cells: Array[Vector2i] = []
	var dirs: Array[Vector2i] = []
	var forward := (line[1] - line[0]) if n > 1 else Vector2i.DOWN
	for k in n:
		cells.append(line[k])
		dirs.append(line[k] - line[k - 1] if k > 0 else forward)
	for k in hold_far:
		cells.append(line[n - 1])
		dirs.append(dirs.back())
	for k in range(n - 2, 0, -1):
		cells.append(line[k])
		dirs.append(line[k] - line[k + 1])
	for k in hold - hold_far + (1 if n > 1 else 0):
		if cells.size() >= span:
			break
		cells.append(line[0])
		dirs.append(line[0] - line[1] if n > 1 else forward)
	guard["cells"] = cells
	guard["dirs"] = dirs


func index(c: Vector2i) -> int:
	return c.y * width + c.x


func cell(i: int) -> Vector2i:
	@warning_ignore("integer_division")
	return Vector2i(i % width, i / width)


func inside(c: Vector2i) -> bool:
	return c.x >= 0 and c.y >= 0 and c.x < width and c.y < height


func tile(c: Vector2i) -> String:
	return tiles[index(c)] if inside(c) else "wall"


func zone_at(c: Vector2i) -> Dictionary:
	if not inside(c):
		return {}
	var zi := _zone_of[index(c)]
	return zones[zi] if zi >= 0 else {}


func zone_by_id(zone_id: String) -> Dictionary:
	for z in zones:
		if z["id"] == zone_id:
			return z
	return {}


func gate_at(c: Vector2i) -> Dictionary:
	if not inside(c):
		return {}
	var gi := _gate_of[index(c)]
	return gates[gi] if gi >= 0 else {}


func gate_by_id(gate_id: String) -> Dictionary:
	for g in gates:
		if g["id"] == gate_id:
			return g
	return {}


func is_silent(c: Vector2i) -> bool:
	return _silent[index(c)] == 1


func sound_label() -> String:
	return cycle["sound"]["label"]


## 表示名。ID の種類を問わない。
func label(any_id: String) -> String:
	for table: Dictionary in [npcs, items, features, incidents, outcomes, factions]:
		if table.has(any_id):
			return table[any_id]["name"]
	for z in zones:
		if z["id"] == any_id:
			return z["name"]
	for g in gates:
		if g["id"] == any_id:
			return g["name"]
	return Rules.effect_name(any_id)


## AI の文章に混ざった ID を、画面に出せる名前に直す
func localize(text: String) -> String:
	var re := RegEx.create_from_string(" ?([（(]?)([a-z]+(?:_[a-z]+)*)([）)]?) ?")
	var out := ""
	var at := 0
	for m in re.search_all(text):
		var word := m.get_string(2)
		var known: String = VERBS.get(word, label(word))
		if word.length() < 3 or (known == word and not "_" in word):
			continue
		out += text.substr(at, m.get_start() - at)
		# 「裁きの台帳（bell_ledger）」のような注記は落とす。文の部品なら名前にし、存在しない ID は「それ」とする
		if m.get_string(1) == "" or m.get_string(3) == "":
			out += m.get_string(1) + (known if known != word else "それ") + m.get_string(3)
		at = m.get_end()
	return out + text.substr(at)


## 世界データの形式チェック。戻り値は誤りの一覧（空なら正常）。
static func check_raw(data: Dictionary) -> PackedStringArray:
	var errors: PackedStringArray = []
	for key: String in ["id", "name", "tagline", "summary", "law", "magic", "palette", "abilities", "weaknesses", "cycle", "start", "map", "zones", "gates", "guards", "factions", "npcs", "items", "features", "incidents", "outcomes"]:
		if not data.has(key):
			errors.append("項目がありません: %s" % key)
	if not errors.is_empty():
		return errors
	var rows: Array = data["map"]
	var w := String(rows[0]).length()
	for y in rows.size():
		if String(rows[y]).length() != w:
			errors.append("地図の%d行目の長さが違います" % y)
		for ch in String(rows[y]):
			if not Rules.tiles().has(ch):
				errors.append("地図の%d行目に未定義の記号: %s" % [y, ch])
	if not errors.is_empty():
		return errors
	var walkable := func(p: Variant) -> bool:
		var c := WorldData.to_cell(p)
		return c.x >= 0 and c.y >= 0 and c.x < w and c.y < rows.size() and not String(rows[c.y])[c.x] in "#~^"
	if not walkable.call(data["start"]):
		errors.append("開始位置が歩けないマスです")
	var ids := {}
	var add_id := func(any_id: String, where: String) -> void:
		if ids.has(any_id):
			errors.append("IDが重複しています: %s（%s と %s）" % [any_id, ids[any_id], where])
		ids[any_id] = where
	for group: String in ["zones", "gates", "factions", "npcs", "items", "features", "incidents", "outcomes"]:
		for row: Dictionary in data[group]:
			add_id.call(row["id"], group)
	for a: String in data["abilities"]:
		if not Rules.abilities().has(a):
			errors.append("未実装の能力: %s" % a)
	for a: String in data["weaknesses"]:
		if not Rules.weaknesses().has(a):
			errors.append("未実装の弱点: %s" % a)
	var check_conds := func(conds: Array, owner: String) -> void:
		for c: Dictionary in conds:
			if c.has("effect") and not Rules.abilities().has(c["effect"]):
				errors.append("%s の条件に未実装の能力: %s" % [owner, c["effect"]])
			if c.has("item") and ids.get(c["item"], "") != "items":
				errors.append("%s の条件に存在しないアイテム: %s" % [owner, c["item"]])
			if c.has("trust") and ids.get(c["trust"], "") != "npcs":
				errors.append("%s の条件に存在しないNPC: %s" % [owner, c["trust"]])
	for z: Dictionary in data["zones"]:
		check_conds.call(z.get("restricted", []), z["id"])
	for g: Dictionary in data["gates"]:
		check_conds.call(g["opens"], g["id"])
	var used := {}
	for row: Dictionary in data["npcs"]:
		if not walkable.call(row["pos"]):
			errors.append("%s の位置が歩けないマスです" % row["id"])
		if ids.get(row["faction"], "") != "factions":
			errors.append("%s の勢力が存在しません" % row["id"])
		for give: Dictionary in row.get("gives", []):
			if ids.get(give["item"], "") != "items":
				errors.append("%s が渡すアイテムが存在しません: %s" % [row["id"], give["item"]])
			check_conds.call(give["when"], row["id"])
		used[str(WorldData.to_cell(row["pos"]))] = row["id"]
	for row: Dictionary in data["features"]:
		if not walkable.call(row["pos"]):
			errors.append("%s の位置が歩けないマスです" % row["id"])
		check_conds.call(row.get("needs", []), row["id"])
		var key := str(WorldData.to_cell(row["pos"]))
		if used.has(key):
			errors.append("%s と %s の位置が重なっています" % [row["id"], used[key]])
		used[key] = row["id"]
	for row: Dictionary in data["items"]:
		if row.has("pos"):
			if not walkable.call(row["pos"]):
				errors.append("%s の位置が歩けないマスです" % row["id"])
		elif ids.get(row.get("held_by", ""), "") != "npcs":
			errors.append("%s の在りかがありません" % row["id"])
	for row: Dictionary in data["incidents"]:
		for ref: String in row["ids"]:
			if not ids.has(ref):
				errors.append("事件 %s が存在しないIDを参照: %s" % [row["id"], ref])
	for row: Dictionary in data["outcomes"]:
		for ref: String in row.get("relates", []):
			if not ids.has(ref):
				errors.append("結末 %s が存在しないIDを参照: %s" % [row["id"], ref])
	return errors
