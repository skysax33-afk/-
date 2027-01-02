class_name MapView
extends Control
## 地図の描画。状態は Sim から読むだけで、ここでは何も変えない。

const CELL := 32

signal cell_clicked(cell: Vector2i)

var sim: Sim
var aim_cells: Array[Vector2i] = []     ## 技の行き先候補
var aim_cursor := Vector2i(-1, -1)
var target_cells: Array[Vector2i] = []  ## いまの手順の目印
var target_zone := ""
var _terrain: Terrain
var _hero_at := Vector2.ZERO
var _guard_at: Dictionary = {}
var _flash := 0.0
var _names: Array = []
var _font: Font


func _init(s: Sim) -> void:
	sim = s


func _ready() -> void:
	custom_minimum_size = Vector2(sim.world.width, sim.world.height) * CELL
	size = custom_minimum_size
	clip_contents = true
	_font = ThemeDB.get_project_theme().default_font if ThemeDB.get_project_theme() != null and ThemeDB.get_project_theme().default_font != null else load("res://assets/fonts/BIZUDPGothic-Regular.ttf")
	_terrain = Terrain.new(sim)
	_terrain.show_behind_parent = true
	_terrain.size = size
	add_child(_terrain)
	_hero_at = Vector2(sim.pos)


func refresh() -> void:
	_terrain.queue_redraw()


func flash_bad() -> void:
	_flash = 1.0
	_hero_at = Vector2(sim.pos)


func _process(delta: float) -> void:
	_hero_at = _hero_at.move_toward(Vector2(sim.pos), delta * maxf(10.0, _hero_at.distance_to(Vector2(sim.pos)) * 9.0))
	var ph := sim.phase()
	for g in sim.active_guards():
		var goal := Vector2(sim.guard_cell(g, ph))
		var at: Vector2 = _guard_at.get(g["id"], goal)
		_guard_at[g["id"]] = goal if at.distance_to(goal) > 2.5 else at.move_toward(goal, delta * 9.0)
	_flash = maxf(_flash - delta * 2.0, 0.0)
	queue_redraw()


func _gui_input(event: InputEvent) -> void:
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		cell_clicked.emit(Vector2i((event.position / CELL).floor()))


static func tile_color(w: WorldData, t: String) -> Color:
	var p: Dictionary = w.raw["palette"]
	match t:
		"wall":
			return Color(String(p["wall"]))
		"grass":
			return Color(String(p["grass"]))
		"water":
			return Color(String(p["water"]))
		"tidal":
			return Color(String(p["water"])).lerp(Color(String(p["floor"])), 0.55)
		"shadow":
			return Color(String(p["floor"])).darkened(0.62)
		"bright":
			return Color(String(p["floor"])).lerp(Color("#ffe3a0"), 0.5)
		"dark":
			return Color("#0b0a11")
		"climb":
			return Color(String(p["wall_top"])).darkened(0.15)
		"bridge":
			return Color("#7a5b3c")
	return Color(String(p["floor"]))


func _draw() -> void:
	var w := sim.world
	var ph := sim.phase()
	var time := Time.get_ticks_msec() / 1000.0
	_draw_vision(ph, time)
	# 手順の目印になっている場所
	if target_zone != "":
		for i in w.size:
			if w.zone_at(w.cell(i)).get("id", "") == target_zone and w.tiles[i] != "wall":
				draw_rect(Rect2(Vector2(w.cell(i)) * CELL, Vector2(CELL, CELL)), Color(0.88, 0.7, 0.35, 0.10 + 0.05 * sin(time * 3.0)))
	for c in aim_cells:
		var r := Rect2(Vector2(c) * CELL + Vector2(3, 3), Vector2(CELL - 6, CELL - 6))
		draw_rect(r, Color(0.62, 0.5, 0.95, 0.45))
		draw_rect(r, Color("#cdbcff"), false, 2.0)
	_names.clear()
	for item_id: String in w.items:
		if sim.item_state[item_id] == "map":
			var c := WorldData.to_cell(w.items[item_id]["pos"])
			if w.tile(c) == "dark" and not _lit(c):
				continue
			var tex := Sprites.icon(w.items[item_id]["kind"])
			_sprite(tex, Vector2(c) + Vector2(0, -0.05 + 0.04 * sin(time * 2.5 + c.x)))
			_name(c, w.label(item_id), UiKit.TEXT)
	for feature_id: String in w.features:
		var c := WorldData.to_cell(w.features[feature_id]["pos"])
		if w.tile(c) == "dark" and not _lit(c):
			continue
		_sprite(Sprites.icon(w.features[feature_id]["icon"]), Vector2(c))
		_name(c, w.label(feature_id), UiKit.DIM)
	for npc_id: String in w.npcs:
		var c := sim.npc_pos(npc_id)
		var look := Vector2i.DOWN
		if (sim.pos - c).length_squared() == 1:
			look = sim.pos - c
		_shade(Vector2(c))
		_sprite(Sprites.person(Color(String(w.npcs[npc_id]["color"])), Color("#4a3a35").lerp(Color("#c9c3bd"), fposmod(npc_id.hash() * 0.13, 1.0)), look), Vector2(c))
		_name(c, w.label(npc_id), Color(String(w.npcs[npc_id]["color"])).lightened(0.35))
	for g in sim.active_guards():
		var at: Vector2 = _guard_at.get(g["id"], Vector2(sim.guard_cell(g, ph)))
		_shade(at)
		_sprite(Sprites.person(Color("#3d5288") if sim.world.cycle.get("halt_law", false) else Color("#2f6f78"), Color.BLACK, sim.guard_dir(g, ph), true), at)
	_shade(_hero_at)
	var frozen := sim.is_frozen(sim.pos, ph)
	_sprite(Sprites.person(Color("#a8423f"), Color("#1d1a26"), sim.facing), _hero_at, Color(0.6, 0.7, 1.0) if frozen else Color.WHITE)
	draw_arc((_hero_at + Vector2(0.5, 0.9)) * CELL, 13, 0, TAU, 20, Color(1, 0.85, 0.5, 0.55), 1.5)
	if frozen:
		for k in 4:
			var a := time * 2.0 + k * TAU / 4
			draw_circle((_hero_at + Vector2(0.5, 0.45)) * CELL + Vector2(cos(a) * 17, sin(a) * 9), 2.5, Color("#bcd3ff"))
	_draw_dark()
	_zone_names()
	for c in target_cells:
		var y := -10.0 + 4.0 * sin(time * 4.0)
		var at := (Vector2(c) + Vector2(0.5, 0)) * CELL + Vector2(0, y)
		draw_colored_polygon([at + Vector2(-8, -9), at + Vector2(8, -9), at + Vector2(0, 2)], UiKit.GOLD)
		draw_polyline([at + Vector2(-8, -9), at + Vector2(8, -9), at + Vector2(0, 2), at + Vector2(-8, -9)], UiKit.INK, 1.5)
	if sim.sound_on(ph):
		_draw_sound(time)
	_draw_names()
	if aim_cursor.x >= 0:
		draw_rect(Rect2(Vector2(aim_cursor) * CELL, Vector2(CELL, CELL)), UiKit.GOLD, false, 3.0)
	if _flash > 0:
		draw_rect(Rect2(Vector2.ZERO, size), Color(0.9, 0.2, 0.15, _flash * 0.4))


func _lit(c: Vector2i) -> bool:
	return sim.world.zone_at(sim.pos).get("id", "") == sim.world.zone_at(c).get("id", "") and sim.world.tile(sim.pos) == "dark"


## 見張りの視界。咎められる場所は赤、いまは平気な場所は薄く。
func _draw_vision(ph: int, time: float) -> void:
	var w := sim.world
	var seen := sim.seen_table()
	for i in w.size:
		if seen[ph * w.size + i] == 0:
			continue
		var c := w.cell(i)
		var bad: bool = sim.offence(c, ph, true)["why"] != ""
		var color := Color(0.95, 0.35, 0.25, 0.27 + 0.05 * sin(time * 4)) if bad else Color(1.0, 0.93, 0.7, 0.10)
		draw_rect(Rect2(Vector2(c) * CELL, Vector2(CELL, CELL)), color)


func _draw_dark() -> void:
	var w := sim.world
	for i in w.size:
		if w.tiles[i] != "dark":
			continue
		var c := w.cell(i)
		var near := 1.0 - clampf((Vector2(c) - _hero_at).length() / 4.5, 0.0, 1.0) if _lit(c) else 0.0
		draw_rect(Rect2(Vector2(c) * CELL, Vector2(CELL, CELL)), Color(0.03, 0.02, 0.06, lerpf(0.72, 0.0, near)))


func _draw_sound(time: float) -> void:
	var bad := sim.weak("sound_freeze") > 0 and not sim.world.is_silent(sim.pos)
	var color := Color(0.95, 0.75, 0.35, 0.5)
	for k in 3:
		var t := fposmod(time * 0.6 + k / 3.0, 1.0)
		draw_rect(Rect2(Vector2(4, 4) + Vector2(1, 1) * t * 26, size - Vector2(8, 8) - Vector2(2, 2) * t * 26), Color(color, (1 - t) * (0.55 if bad else 0.3)), false, 3.0)


func _shade(at: Vector2) -> void:
	draw_set_transform((at + Vector2(0.5, 0.92)) * CELL, 0, Vector2(1, 0.4))
	draw_circle(Vector2.ZERO, 10, Color(0, 0, 0, 0.35))
	draw_set_transform(Vector2.ZERO)


func _sprite(tex: Texture2D, at: Vector2, tint: Color = Color.WHITE) -> void:
	var s := tex.get_size() * 2.0
	draw_texture_rect(tex, Rect2((at + Vector2(0.5, 1.0)) * CELL - Vector2(s.x / 2, s.y), s), false, tint)


## 名札は近くのものか、手順の目的だけに出す
func _name(c: Vector2i, text: String, color: Color) -> void:
	if (c - sim.pos).length() <= 3.5 or c in target_cells:
		_names.append([c, text, color])


func _draw_names() -> void:
	var used: Array[Rect2] = []
	for row: Array in _names:
		var c: Vector2i = row[0]
		var width := _font.get_string_size(row[1], HORIZONTAL_ALIGNMENT_LEFT, -1, 13).x
		var at := Vector2((c.x + 0.5) * CELL - width / 2, (c.y + 1) * CELL + 13)
		at.x = clampf(at.x, 4, size.x - width - 4)
		if at.y > size.y - 4:
			at.y = c.y * CELL - 6
		var r := Rect2(at - Vector2(4, 12), Vector2(width + 8, 16))
		for tries in 4:
			for other in used:
				if r.intersects(other):
					r.position.y = other.end.y + 1
		used.append(r)
		draw_rect(r, Color(0.06, 0.05, 0.1, 0.82))
		draw_string(_font, r.position + Vector2(4, 12), row[1], HORIZONTAL_ALIGNMENT_LEFT, -1, 13, row[2])


func _zone_names() -> void:
	var font: Font = UiKit.bold()
	for z in sim.world.zones:
		var r: Array = z["rects"][0]
		var width := font.get_string_size(z["name"], HORIZONTAL_ALIGNMENT_LEFT, -1, 13).x
		var span := (int(r[2]) - int(r[0]) + 1) * CELL
		var x := int(r[0]) * CELL + maxf((span - width) / 2, 3)
		x = clampf(x, 4, sim.world.width * CELL - width - 4)
		# 部屋の上の壁に書く。壁がなければ部屋の上端に。
		var y := int(r[1]) * CELL - 11
		if sim.world.tile(Vector2i(int(r[0]), int(r[1]) - 1)) != "wall":
			y = int(r[1]) * CELL + 14
		draw_rect(Rect2(x - 4, y - 12, width + 8, 16), Color(0.06, 0.05, 0.1, 0.6))
		draw_string(font, Vector2(x, y), z["name"], HORIZONTAL_ALIGNMENT_LEFT, -1, 13, Color("#d9d0e6"))


## 動かない地形。状態が変わったときだけ描き直す。
class Terrain:
	extends Control
	var sim: Sim

	func _init(s: Sim) -> void:
		sim = s
		mouse_filter = Control.MOUSE_FILTER_IGNORE

	func _rand(c: Vector2i, k: int) -> float:
		return fposmod(sin(c.x * 127.1 + c.y * 311.7 + k * 74.7) * 43758.5453, 1.0)

	func _draw() -> void:
		var w := sim.world
		var high := sim.high_water(sim.phase())
		for i in w.size:
			_tile(w.cell(i), w.tiles[i], high)
		for i in w.size:
			if w.tiles[i] == "bright":
				var mid := (Vector2(w.cell(i)) + Vector2(0.5, 0.5)) * MapView.CELL
				draw_circle(mid, 30, Color(1, 0.85, 0.5, 0.06))
		for gate in w.gates:
			var opened := sim.gate_open_by(gate) != ""
			for c: Vector2i in gate["cells"]:
				_gate(c, gate["kind"], opened)

	func _tile(c: Vector2i, t: String, high: bool) -> void:
		var w := sim.world
		var s := MapView.CELL
		var at := Vector2(c) * s
		var p: Dictionary = w.raw["palette"]
		var base := MapView.tile_color(w, t)
		match t:
			"wall":
				draw_rect(Rect2(at, Vector2(s, s)), base)
				if w.tile(c + Vector2i.DOWN) != "wall" and c.y < w.height - 1:
					var top := Color(String(p["wall_top"]))
					draw_rect(Rect2(at, Vector2(s, s)), top.darkened(0.45))
					draw_rect(Rect2(at, Vector2(s, 7)), top)
					for k in 3:
						draw_rect(Rect2(at + Vector2(0, 7 + k * 9), Vector2(s, 1)), top.darkened(0.62))
						draw_rect(Rect2(at + Vector2(fposmod(k * 13.0 + c.x * 7.0, 28.0), 8 + k * 9), Vector2(1, 8)), top.darkened(0.62))
				else:
					draw_rect(Rect2(at + Vector2(1, 1), Vector2(s - 2, s - 2)), base.lightened(0.045))
			"water":
				_water(at, c, base)
			"tidal":
				if high:
					_water(at, c, Color(String(p["water"])).lightened(0.05))
				else:
					draw_rect(Rect2(at, Vector2(s, s)), Color(String(p["water"])))
					for k in 3:
						draw_rect(Rect2(at + Vector2(3, 3 + k * 10), Vector2(s - 6, 7)), Color("#8a8d80").darkened(0.1 * k))
			"climb":
				draw_rect(Rect2(at, Vector2(s, s)), base.darkened(0.35))
				draw_rect(Rect2(at, Vector2(s, 5)), base.lightened(0.1))
				for k in 4:
					draw_rect(Rect2(at + Vector2(4 + (k % 2) * 13, 9 + k * 6), Vector2(10, 3)), base.lightened(0.25))
			"dark":
				draw_rect(Rect2(at, Vector2(s, s)), Color("#2b2836"))
				draw_rect(Rect2(at + Vector2(2, 2), Vector2(s - 4, s - 4)), Color("#322e3f"))
			"bridge":
				draw_rect(Rect2(at, Vector2(s, s)), base.darkened(0.35))
				for k in 4:
					draw_rect(Rect2(at + Vector2(1, k * 8 + 1), Vector2(s - 2, 6)), base.lightened(0.08 * (k % 2)))
			"grass":
				draw_rect(Rect2(at, Vector2(s, s)), base)
				for k in 7:
					var g := at + Vector2(_rand(c, k) * 28, _rand(c, k + 9) * 26)
					draw_rect(Rect2(g, Vector2(2, 5)), base.lightened(0.16 if k % 2 else -0.12))
			_:
				var floor_color := Color(String(p["floor"] if (c.x + c.y) % 2 == 0 else p["floor2"]))
				draw_rect(Rect2(at, Vector2(s, s)), floor_color)
				draw_rect(Rect2(at, Vector2(s, 1)), floor_color.darkened(0.18))
				draw_rect(Rect2(at, Vector2(1, s)), floor_color.darkened(0.18))
				if _rand(c, 1) > 0.6:
					draw_rect(Rect2(at + Vector2(_rand(c, 2) * 22 + 3, _rand(c, 3) * 22 + 3), Vector2(4, 2)), floor_color.darkened(0.12))
				if t == "shadow":
					draw_rect(Rect2(at, Vector2(s, s)), Color(0.06, 0.03, 0.14, 0.66))
					for k in 4:
						draw_line(at + Vector2(k * 9, s), at + Vector2(k * 9 + 8, 0), Color(0.45, 0.35, 0.75, 0.22), 2.0)
				elif t == "bright":
					draw_rect(Rect2(at, Vector2(s, s)), Color(1.0, 0.85, 0.5, 0.34))
					draw_circle(at + Vector2(16, 16), 5, Color(1.0, 0.93, 0.7, 0.55))

	func _water(at: Vector2, c: Vector2i, base: Color) -> void:
		var s := MapView.CELL
		draw_rect(Rect2(at, Vector2(s, s)), base)
		for k in 3:
			draw_rect(Rect2(at + Vector2(_rand(c, k) * 16 + 2, 5 + k * 10), Vector2(11, 2)), base.lightened(0.16))

	func _gate(c: Vector2i, kind: String, opened: bool) -> void:
		var s := MapView.CELL
		var at := Vector2(c) * s
		if opened:
			draw_rect(Rect2(at, Vector2(3, s)), Color("#b58a4c"))
			draw_rect(Rect2(at + Vector2(s - 3, 0), Vector2(3, s)), Color("#b58a4c"))
			return
		match kind:
			"checkpoint":
				for k in 4:
					draw_rect(Rect2(at + Vector2(k * 8, 12), Vector2(8, 7)), Color("#c9534a") if k % 2 == 0 else Color("#e9dfc6"))
			"machine":
				draw_rect(Rect2(at, Vector2(s, s)), Color("#3a2c22"))
				draw_arc(at + Vector2(16, 16), 9, 0, TAU, 16, Color("#aab0bd"), 3)
				draw_line(at + Vector2(7, 16), at + Vector2(25, 16), Color("#aab0bd"), 3)
				draw_line(at + Vector2(16, 7), at + Vector2(16, 25), Color("#aab0bd"), 3)
			_:
				draw_rect(Rect2(at, Vector2(s, s)), Color("#4b3626"))
				for k in 4:
					draw_rect(Rect2(at + Vector2(3 + k * 8, 1), Vector2(3, s - 2)), Color("#98a0b0"))
				draw_rect(Rect2(at + Vector2(12, 13), Vector2(8, 8)), Color("#e0b25a"))
