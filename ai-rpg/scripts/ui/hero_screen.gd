class_name HeroScreen
extends Control
## 主人公の入力 → 主人公の確定案 → 最初の依頼、を見せて、始めるか作り直すかを選んでもらう画面。

const MAX_TEXT := 400

var main: Main
var world: WorldData
var hero: Dictionary = {}
var quest: Dictionary = {}
var sim: Sim
var edit: TextEdit
var busy: BusyOverlay
var _start_text := ""
var _count: Label
var _result: VBoxContainer
var _scroll: ScrollContainer
var _buttons: HBoxContainer
var _make: Button


func _init(m: Main, w: WorldData, text: String = "") -> void:
	main = m
	world = w
	_start_text = text


func _ready() -> void:
	var accent := Color(String(world.raw["palette"]["accent"]))
	var left := UiKit.vbox(10)
	UiKit.place(left, 40, 28, 480, 664)
	add_child(left)
	left.add_child(UiKit.para(world.name, 18, accent, true))
	left.add_child(UiKit.label("どんな主人公？", 30, UiKit.TEXT, true))
	left.add_child(UiKit.para("容姿、経歴、できること、弱点、望み。思いつくまま書くと、ゲームで使える形に直します。", 15, UiKit.DIM))
	edit = TextEdit.new()
	edit.wrap_mode = TextEdit.LINE_WRAPPING_BOUNDARY
	edit.placeholder_text = "例: 影から影に渡れるけど、鐘を聞くと動けなくなる。"
	edit.custom_minimum_size = Vector2(480, 210)
	edit.add_theme_font_size_override("font_size", 18)
	edit.text = _start_text
	edit.text_changed.connect(_on_text)
	left.add_child(edit)
	_count = UiKit.label("", 14, UiKit.DIM)
	left.add_child(_count)
	_make = UiKit.main_button("この文章で主人公を作る（Ctrl+Enter）", make_all)
	left.add_child(_make)
	left.add_child(UiKit.label("書き出しの例（押すと入ります）", 14, UiKit.DIM))
	for text: String in world.raw.get("hero_examples", []):
		var b := UiKit.button(text, func() -> void:
			edit.text = text
			_on_text(), 14)
		b.clip_text = true
		b.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.custom_minimum_size.y = 32
		left.add_child(b)
	var back := UiKit.button("世界選択へ戻る", main.show_worlds)
	back.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	left.add_child(back)

	var frame := UiKit.panel(UiKit.PANEL, UiKit.LINE, 20)
	UiKit.place(frame, 552, 28, 688, 604)
	add_child(frame)
	_scroll = ScrollContainer.new()
	_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	frame.add_child(_scroll)
	_result = UiKit.vbox(6)
	_result.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_scroll.add_child(_result)
	_buttons = UiKit.hbox(10)
	UiKit.place(_buttons, 552, 644, 688, 48)
	add_child(_buttons)
	_show_guide()
	_on_text()
	edit.grab_focus()


func _exit_tree() -> void:
	if busy != null:
		main.generator.cancel()


func _on_text() -> void:
	var n := edit.text.strip_edges().length()
	_count.text = "%d / %d 文字" % [n, MAX_TEXT] + ("　長すぎます。少し削ってください" if n > MAX_TEXT else "")
	_count.add_theme_color_override("font_color", UiKit.BAD if n > MAX_TEXT else UiKit.DIM)
	_make.disabled = n < 4 or n > MAX_TEXT


func _input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and event.ctrl_pressed and event.keycode == KEY_ENTER and busy == null and not _make.disabled:
		get_viewport().set_input_as_handled()
		make_all()


func _show_guide() -> void:
	UiKit.clear(_result)
	_result.add_child(UiKit.label("この世界で表せる力", 18, UiKit.GOLD, true))
	_result.add_child(UiKit.para("、".join(PackedStringArray((world.raw["abilities"] as Array).map(Rules.effect_name))), 15))
	_result.add_child(UiKit.label("この世界で表せる弱点", 18, UiKit.GOLD, true))
	_result.add_child(UiKit.para("、".join(PackedStringArray((world.raw["weaknesses"] as Array).map(Rules.effect_name))), 15))
	_result.add_child(UiKit.para("言葉づかいは自由です。近い力に読みかえ、表せない設定は「保留」として見せます。弱点が重いほど、能力に回せる枠が増えます。", 15, UiKit.DIM))


## 主人公 → 依頼 の順に生成する
func make_all() -> void:
	if busy != null:
		return
	hero = {}
	quest = {}
	sim = null
	var text := edit.text.strip_edges()
	_open_busy()
	var r: Dictionary = await main.generator.make_hero(world, text)
	if not is_inside_tree():
		return
	if not r["ok"]:
		_close_busy()
		_show_error("主人公を作れませんでした", r, make_all)
		return
	hero = r["hero"]
	sim = Sim.create(world, hero)
	sim.drafts["hero_raw"] = r["raw"]
	_show_result()
	await _make_quest_part()


func make_quest_only() -> void:
	if busy != null or sim == null:
		return
	quest = {}
	_show_result()
	_open_busy()
	await _make_quest_part()


func _make_quest_part() -> void:
	var r: Dictionary = await main.generator.make_quest(sim)
	if not is_inside_tree():
		return
	_close_busy()
	if not r["ok"]:
		_show_error("主人公は決まりましたが、依頼を作れませんでした", r, make_quest_only)
		return
	quest = r["quest"]
	sim.drafts["quest_raw"] = r["raw"]
	_show_result()


func _open_busy() -> void:
	busy = BusyOverlay.new()
	add_child(busy)
	busy.cancel_pressed.connect(main.generator.cancel)
	main.generator.progress.connect(busy.set_text)


func _close_busy() -> void:
	if busy != null:
		main.generator.progress.disconnect(busy.set_text)
		busy.queue_free()
		busy = null


func _show_result() -> void:
	UiKit.clear(_result)
	UiKit.clear(_buttons)
	HeroCards.hero_into(_result, world, hero)
	if quest.is_empty():
		return
	_result.add_child(HSeparator.new())
	HeroCards.quest_into(_result, sim, quest)
	_scroll.scroll_vertical = 0
	var start := UiKit.main_button("この主人公と依頼で始める", begin)
	_buttons.add_child(start)
	_buttons.add_child(UiKit.button("依頼だけ作り直す", make_quest_only))
	_buttons.add_child(UiKit.label("左の文章を直して作り直せます", 14, UiKit.DIM))
	start.grab_focus()


func _show_error(title: String, r: Dictionary, retry: Callable) -> void:
	if hero.is_empty():
		UiKit.clear(_result)
	else:
		_show_result()
		_result.add_child(HSeparator.new())
	UiKit.clear(_buttons)
	ErrorText.into(_result, title, r)
	var again := UiKit.main_button("もう一度試す", retry)
	_buttons.add_child(again)
	if sim != null:
		_buttons.add_child(UiKit.button("依頼はあとにして始める", begin))
	again.grab_focus()
	await get_tree().process_frame
	_scroll.scroll_vertical = 100000


func begin() -> void:
	var slot := SaveStore.first_free()
	if slot == 0:
		_ask_slot()
		return
	_begin_in(slot)


func _ask_slot() -> void:
	UiKit.clear(_buttons)
	_buttons.add_child(UiKit.label("空きがありません。上書きする枠:", 15))
	for slot in range(1, SaveStore.SLOTS + 1):
		var r := SaveStore.load_slot(slot)
		_buttons.add_child(UiKit.button("%d %s" % [slot, r["sim"].hero["name"] if r["ok"] else "読めない枠"], _begin_in.bind(slot)))
	_buttons.add_child(UiKit.button("やめる", _show_result))


func _begin_in(slot: int) -> void:
	if not quest.is_empty():
		sim.start_quest(quest)
	main.slot = slot
	main.save(sim)
	main.start_play(sim, slot)
