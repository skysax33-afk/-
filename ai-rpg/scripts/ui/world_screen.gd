class_name WorldScreen
extends Control

var main: Main


func _init(m: Main) -> void:
	main = m


func _ready() -> void:
	var title := UiKit.label("世界を選ぶ", 32, UiKit.TEXT, true)
	title.position = Vector2(48, 32)
	add_child(title)
	var note := UiKit.label("同じ主人公でも、世界が変わると使える力と掟が変わります。", 16, UiKit.DIM)
	note.position = Vector2(50, 80)
	add_child(note)
	var scroll := ScrollContainer.new()
	UiKit.place(scroll, 48, 116, 1184, 520)
	scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.follow_focus = true
	add_child(scroll)
	var row := UiKit.hbox(20)
	scroll.add_child(row)
	var first: Button = null
	for world in WorldData.load_all():
		var b := _card(row, world)
		if first == null:
			first = b
	var back := UiKit.button("タイトルへ戻る", main.show_title)
	back.position = Vector2(48, 654)
	add_child(back)
	if not WorldData.load_errors.is_empty():
		var bad := UiKit.label("読み込めなかった世界　" + "　".join(WorldData.load_errors), 14, UiKit.BAD)
		bad.position = Vector2(220, 662)
		add_child(bad)
	if first != null:
		first.grab_focus()
	else:
		note.text = "世界データがありません。data/worlds に JSON を置いてください。"


func _card(row: HBoxContainer, world: WorldData) -> Button:
	var accent := Color(String(world.raw["palette"]["accent"]))
	var p := UiKit.panel(UiKit.PANEL, accent.darkened(0.4), 18)
	p.custom_minimum_size = Vector2(580, 510)
	row.add_child(p)
	var v := UiKit.vbox(9)
	p.add_child(v)
	var mini := MiniMap.new(world)
	mini.custom_minimum_size = Vector2(540, 190)
	v.add_child(mini)
	v.add_child(UiKit.para(world.name, 23, accent, true))
	v.add_child(UiKit.para(world.raw["tagline"], 16))
	v.add_child(UiKit.para(world.raw["summary"], 14, UiKit.DIM))
	v.add_child(UiKit.para("掟　" + String(world.raw["law"]), 14))
	v.add_child(UiKit.para("異能　" + String(world.raw["magic"]), 14))
	var space := Control.new()
	space.size_flags_vertical = Control.SIZE_EXPAND_FILL
	v.add_child(space)
	var b := UiKit.main_button("この世界にする", main.show_hero.bind(world), 17)
	v.add_child(b)
	return b


class MiniMap:
	extends Control
	var world: WorldData

	func _init(w: WorldData) -> void:
		world = w

	func _draw() -> void:
		var p: Dictionary = world.raw["palette"]
		draw_rect(Rect2(Vector2.ZERO, size), Color(String(p["bg"])))
		var s := minf(size.x / world.width, size.y / world.height)
		var off := Vector2((size.x - s * world.width) / 2, 0)
		for i in world.size:
			var c := world.cell(i)
			var color := MapView.tile_color(world, world.tiles[i])
			draw_rect(Rect2(off + Vector2(c) * s, Vector2(s + 0.5, s + 0.5)), color)
		for npc_id: String in world.npcs:
			draw_circle(off + (Vector2(WorldData.to_cell(world.npcs[npc_id]["pos"])) + Vector2(0.5, 0.5)) * s, s * 0.45, Color(String(world.npcs[npc_id]["color"])))
