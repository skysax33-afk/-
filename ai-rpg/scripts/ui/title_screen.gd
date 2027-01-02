class_name TitleScreen
extends Control

var main: Main
var _list: VBoxContainer


func _init(m: Main) -> void:
	main = m


func _ready() -> void:
	var art := TitleArt.new()
	art.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(art)
	var title := UiKit.label("ひとことの主人公", 52, UiKit.TEXT, true)
	title.position = Vector2(80, 110)
	add_child(title)
	var sub := UiKit.label("あなたの一文が、攻略のしかたになる。ローカルAIと遊ぶ小さなRPGの試作。", 18, UiKit.DIM)
	sub.position = Vector2(84, 186)
	add_child(sub)
	_list = UiKit.vbox(10)
	UiKit.place(_list, 84, 250, 480, 400)
	add_child(_list)
	_menu()


func _menu() -> void:
	UiKit.clear(_list)
	var first := UiKit.main_button("はじめから", main.show_worlds)
	_list.add_child(first)
	var has_save := false
	for slot in range(1, SaveStore.SLOTS + 1):
		if not FileAccess.file_exists(SaveStore.path(slot)):
			continue
		has_save = true
		var r := SaveStore.load_slot(slot)
		if r["ok"]:
			var sim: Sim = r["sim"]
			var what: String = "依頼%d「%s」" % [sim.quest_no, sim.quest["title"]] if not sim.quest.is_empty() else "依頼を受ける前"
			if sim.quest_phase == "cleared":
				what += "を解決済み"
			var b := UiKit.button("つづきから %d　%s ／ %s\n%s　%s" % [slot, sim.hero["name"], sim.world.name, what, r["saved_at"]], main.start_play.bind(sim, slot))
			b.alignment = HORIZONTAL_ALIGNMENT_LEFT
			b.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
			b.clip_text = true
			b.custom_minimum_size.y = 58
			_list.add_child(b)
		else:
			var broken := UiKit.button("つづきから %d　%s" % [slot, r["why"]], func() -> void: pass)
			broken.disabled = true
			_list.add_child(broken)
	if not has_save:
		_list.add_child(UiKit.label("セーブデータはまだありません。", 15, UiKit.DIM))
	_list.add_child(UiKit.button("設定（AIモデル）", main.show_settings))
	_list.add_child(UiKit.button("ゲームを終わる", get_tree().quit))
	_list.add_child(UiKit.label("↑↓で選んで Enter、またはクリック", 14, UiKit.DIM))
	first.grab_focus()


## 夜の城下町の影絵
class TitleArt:
	extends Control
	var _time := 0.0

	func _process(delta: float) -> void:
		_time += delta
		queue_redraw()

	func _draw() -> void:
		var w := size.x
		var h := size.y
		for i in 24:
			var t := i / 23.0
			draw_rect(Rect2(0, h * t, w, h / 23.0 + 1), Color("#171426").lerp(Color("#3b2f4a"), t))
		for i in 70:
			var x := fposmod(sin(i * 91.7) * 7919.0, w)
			var y := fposmod(sin(i * 37.3) * 4211.0, h * 0.6)
			draw_rect(Rect2(x, y, 2, 2), Color(1, 0.95, 0.8, 0.25 + 0.25 * sin(_time * 1.3 + i)))
		draw_circle(Vector2(w * 0.83, h * 0.2), 46, Color("#efe2bd"))
		draw_circle(Vector2(w * 0.845, h * 0.185), 40, Color("#241f36"))
		var far := Color("#221c30")
		for i in 14:
			var bw := 90.0
			var bh := 90 + 70 * absf(sin(i * 2.1))
			draw_rect(Rect2(i * bw - 10, h - bh - 60, bw + 2, bh + 60), far)
		var near := Color("#100e17")
		# 鐘楼
		var bx := w * 0.68
		draw_rect(Rect2(bx, h * 0.3, 96, h), near)
		draw_colored_polygon([Vector2(bx - 16, h * 0.3), Vector2(bx + 48, h * 0.17), Vector2(bx + 112, h * 0.3)], near)
		draw_rect(Rect2(bx + 22, h * 0.34, 52, 70), Color("#e0b25a"))
		var sway := sin(_time * 1.6) * 7
		draw_colored_polygon([Vector2(bx + 48 + sway * 0.3, h * 0.35), Vector2(bx + 30 + sway, h * 0.35 + 42), Vector2(bx + 66 + sway, h * 0.35 + 42)], near)
		for i in 9:
			var x := w * 0.5 + i * 88
			var bh := 120 + 60 * absf(cos(i * 1.7))
			draw_rect(Rect2(x, h - bh, 80, bh), near)
			draw_colored_polygon([Vector2(x - 8, h - bh), Vector2(x + 40, h - bh - 34), Vector2(x + 88, h - bh)], near)
			if i % 2 == 0:
				draw_rect(Rect2(x + 20, h - bh + 28, 12, 16), Color("#d79b4a"))
				draw_rect(Rect2(x + 48, h - bh + 28, 12, 16), Color("#7a5a33"))
