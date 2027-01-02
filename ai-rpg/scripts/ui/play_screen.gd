class_name PlayScreen
extends Control
## 歩く・話す・使う・調べる。入力を Sim の行動に変え、結果を表示する。

const MOVE_KEYS := {
	KEY_UP: Vector2i.UP, KEY_W: Vector2i.UP, KEY_RIGHT: Vector2i.RIGHT, KEY_D: Vector2i.RIGHT,
	KEY_DOWN: Vector2i.DOWN, KEY_S: Vector2i.DOWN, KEY_LEFT: Vector2i.LEFT, KEY_A: Vector2i.LEFT,
}
const FIRST_REPEAT := 0.24
const NEXT_REPEAT := 0.11

var main: Main
var sim: Sim
var mode := "walk"                 ## walk / aim_shadow / aim_dash / modal / busy
var options: Array = []            ## 開いている窓の選択肢 {label, run, disabled, tag}
var map: MapView
var _modal: Control
var _busy: BusyOverlay
var _side: VBoxContainer
var _log_box: VBoxContainer
var _prompt: Label
var _strip: CycleStrip
var _cycle_text: Label
var _log: Array[String] = []
var _hold := 0.0
var _hint := ""


func _init(m: Main, s: Sim) -> void:
	main = m
	sim = s


func _ready() -> void:
	var bg := ColorRect.new()
	bg.color = Color(String(sim.world.raw["palette"]["bg"]))
	bg.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(bg)
	var title := UiKit.label(sim.world.name, 18, Color(String(sim.world.raw["palette"]["accent"])), true)
	title.position = Vector2(12, 13)
	add_child(title)
	_cycle_text = UiKit.label("", 15)
	_cycle_text.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	UiKit.place(_cycle_text, 330, 15, 300, 22)
	add_child(_cycle_text)
	_strip = CycleStrip.new(sim)
	UiKit.place(_strip, 640, 14, 264, 22)
	add_child(_strip)
	map = MapView.new(sim)
	map.position = Vector2(8, 46)
	map.cell_clicked.connect(_on_cell)
	add_child(map)
	_prompt = UiKit.label("", 16, UiKit.GOLD, true)
	UiKit.place(_prompt, 12, 627, 888, 22)
	add_child(_prompt)
	_log_box = UiKit.vbox(0)
	UiKit.place(_log_box, 12, 651, 888, 64)
	add_child(_log_box)
	var side_panel := UiKit.panel(UiKit.PANEL, UiKit.LINE, 14)
	UiKit.place(side_panel, 912, 8, 360, 704)
	add_child(side_panel)
	_side = UiKit.vbox(5)
	side_panel.add_child(_side)
	if sim.turn == 0:
		sim.messages.push_front(String(sim.world.raw["start_note"]))
	refresh()
	match sim.quest_phase:
		"choice":
			_show_choice.call_deferred()
		"none", "cleared":
			_log_line("N キーで次の依頼を探せます。")


func _exit_tree() -> void:
	if _busy != null:
		main.generator.cancel()


# ---- 入力 ---------------------------------------------------------------

func _input(event: InputEvent) -> void:
	if not event is InputEventKey or not event.pressed or mode == "busy":
		return
	var key: Key = event.keycode
	if mode == "modal":
		_modal_key(event, key)
		return
	if event.echo:
		if MOVE_KEYS.has(key):
			get_viewport().set_input_as_handled()
		return
	get_viewport().set_input_as_handled()
	if mode == "aim_shadow" or mode == "aim_dash":
		_aim_key(key)
		return
	if MOVE_KEYS.has(key):
		_hold = FIRST_REPEAT
		act({"a": "move", "d": [MOVE_KEYS[key].x, MOVE_KEYS[key].y]})
		return
	match key:
		KEY_SPACE, KEY_PERIOD:
			act({"a": "wait"})
		KEY_E, KEY_ENTER, KEY_KP_ENTER:
			interact()
		KEY_1, KEY_2, KEY_3:
			use_skill(key - KEY_1)
		KEY_I, KEY_TAB:
			show_notebook()
		KEY_H:
			show_hint()
		KEY_N:
			next_quest()
		KEY_M:
			main.sounds.muted = not main.sounds.muted
			_log_line("音を消しました。" if main.sounds.muted else "音を出します。")
		KEY_F5:
			_save(true)
		KEY_ESCAPE:
			show_menu()


func _process(delta: float) -> void:
	if mode != "walk":
		return
	var dir := Vector2i.ZERO
	for key: Key in MOVE_KEYS:
		if Input.is_key_pressed(key):
			dir = MOVE_KEYS[key]
	if dir == Vector2i.ZERO:
		return
	_hold -= delta
	if _hold <= 0:
		_hold = NEXT_REPEAT
		act({"a": "move", "d": [dir.x, dir.y]})


func _modal_key(event: InputEventKey, key: Key) -> void:
	if event.echo:
		return
	if key >= KEY_1 and key <= KEY_9:
		get_viewport().set_input_as_handled()
		choose_option(key - KEY_1)
	elif key == KEY_ESCAPE:
		get_viewport().set_input_as_handled()
		for o: Dictionary in options:
			if o.get("tag", "") == "close":
				o["run"].call()
				return


func choose_option(index: int) -> void:
	if index < options.size() and not options[index].get("disabled", false):
		options[index]["run"].call()


func _on_cell(c: Vector2i) -> void:
	if mode == "aim_shadow" and c in map.aim_cells:
		_finish_shadow(c)
	elif mode == "walk" and (c - sim.pos).length_squared() == 1:
		act({"a": "move", "d": [c.x - sim.pos.x, c.y - sim.pos.y]})


# ---- 行動 ---------------------------------------------------------------

func act(action: Dictionary) -> Dictionary:
	var step_before := sim.step
	var phase_before := sim.quest_phase
	var sound_before := sim.sound_on(sim.phase())
	var r := sim.act(action)
	_hint = ""
	if not r["ok"]:
		_log_line(r["why"])
		refresh()
		return r
	if r["caught"]:
		map.flash_bad()
		main.sounds.play("bad")
	elif action["a"] in ["pick", "ask", "open", "treat", "give"]:
		main.sounds.play("get")
	if not sound_before and sim.sound_on(sim.phase()):
		main.sounds.play("bell" if sim.world.cycle.get("halt_law", false) else "horn")
	if sim.step != step_before or sim.quest_phase != phase_before or r["caught"]:
		if sim.step != step_before:
			main.sounds.play("step")
		_save(false)
	refresh()
	if sim.quest_phase == "choice" and phase_before == "active":
		_show_choice()
	return r


func active_skills() -> Array[String]:
	var list: Array[String] = []
	for a: Dictionary in sim.hero["abilities"]:
		if Rules.ability(a["effect"])["kind"] == "active":
			list.append(a["effect"])
	return list


func use_skill(index: int) -> void:
	var skills := active_skills()
	if index >= skills.size():
		_log_line("その番号の技はありません。")
		return
	match skills[index]:
		"shadow_step":
			if sim.world.tile(sim.pos) != "shadow":
				_log_line("影渡りは、影のマスに立っているときだけ使えます。")
				return
			var cells := sim.shadow_targets(sim.pos)
			if cells.is_empty():
				_log_line("届く範囲に、ほかの影がありません。")
				return
			mode = "aim_shadow"
			map.aim_cells = cells
			map.aim_cursor = sim.pos
			_prompt.text = "影渡り　矢印で行き先の影を選び、Enter で渡る（Esc でやめる）"
		"dash":
			mode = "aim_dash"
			_prompt.text = "疾走　駆け抜ける向きを矢印で（Esc でやめる）"
		"heal":
			act({"a": "rest_heal"})


func _aim_key(key: Key) -> void:
	if key == KEY_ESCAPE:
		_end_aim()
	elif mode == "aim_dash" and MOVE_KEYS.has(key):
		_end_aim()
		_hold = FIRST_REPEAT
		act({"a": "dash", "d": [MOVE_KEYS[key].x, MOVE_KEYS[key].y]})
	elif mode == "aim_shadow":
		if MOVE_KEYS.has(key):
			var next: Vector2i = map.aim_cursor + MOVE_KEYS[key]
			if sim.world.inside(next):
				map.aim_cursor = next
		elif key in [KEY_ENTER, KEY_KP_ENTER, KEY_E, KEY_SPACE]:
			if map.aim_cursor in map.aim_cells:
				_finish_shadow(map.aim_cursor)
			else:
				_log_line("そこは渡れる影ではありません。")


func _finish_shadow(c: Vector2i) -> void:
	_end_aim()
	act({"a": "shadow", "to": [c.x, c.y]})


func _end_aim() -> void:
	mode = "walk"
	map.aim_cells = []
	map.aim_cursor = Vector2i(-1, -1)
	refresh()


# ---- 近くのものへの働きかけ ----------------------------------------------

func interact() -> void:
	var near := sim.nearby()
	if near.is_empty():
		_log_line("近くに、話せる相手や調べられるものはありません。")
		return
	if near.size() == 1:
		_touch(near[0])
		return
	var list: Array = []
	for n in near:
		list.append({"label": _touch_label(n), "run": func() -> void:
			close_modal()
			_touch(n), "tag": "touch:" + String(n["id"])})
	list.append(_close_option("やめる"))
	show_dialog("何をする？", "", list)


func _touch_label(n: Dictionary) -> String:
	var name := sim.world.label(n["id"])
	match n["kind"]:
		"npc":
			return "%sと話す" % name
		"item":
			return "%sを拾う" % name
		"gate":
			return "%sを開ける" % name
	return "%sを調べる" % name


func _touch(n: Dictionary) -> void:
	var id: String = n["id"]
	match n["kind"]:
		"npc":
			act({"a": "talk", "id": id})
			if mode == "walk":
				talk_to(id)
		"item":
			_pick(id)
		"gate":
			act({"a": "open", "id": id})
		"feature":
			var r := act({"a": "inspect", "id": id})
			var f: Dictionary = sim.world.features[id]
			if r["ok"] and mode == "walk":
				show_dialog(f["name"], f["reveals"], [_close_option("閉じる")])


func _pick(id: String) -> void:
	var row: Dictionary = sim.world.items[id]
	var owner_id: String = row.get("owner", "")
	if owner_id == "" or sim.trust(owner_id) >= Rules.PERMISSION_TRUST or sim.weak("no_steal") > 0:
		act({"a": "pick", "id": id})
		return
	show_dialog(row["name"], "%s\nこれは%sの持ち物です。断りなく持ち出しますか？" % [row["desc"], sim.world.label(owner_id)], [
		{"label": "持ち出す", "tag": "take", "run": func() -> void:
			close_modal()
			act({"a": "pick", "id": id})},
		_close_option("やめておく")])


func talk_to(id: String, line: String = "") -> void:
	var npc: Dictionary = sim.world.npcs[id]
	var lines: Dictionary = sim.quest.get("lines", {}) if sim.quest_phase == "active" else {}
	if line == "":
		line = lines.get(id, npc["line"])
		if sim.quest_phase == "active" and sim.quest["giver"] == id and not lines.has(id):
			line = sim.quest["request"]
	var list: Array = []
	var again := func(action: Dictionary, reply: String) -> void:
		close_modal()
		var r := act(action)
		if mode == "walk":
			talk_to(id, reply if r["ok"] else "")
	# 依頼の品を渡す
	var s := sim.current_step()
	if s.get("type", "") == "deliver" and s["npc"] == id:
		list.append(_act_option("%sを渡す" % sim.world.label(s["item"]), {"a": "give", "id": s["item"], "npc": id}, again, "……たしかに受け取った。"))
	list.append({"label": "知っていることを聞く", "tag": "ask_info", "run": func() -> void:
		close_modal()
		talk_to(id, "（%s）" % npc["knows"])})
	if not sim.npc_state[id]["persuaded"] or (s.get("type", "") == "persuade" and s["npc"] == id):
		var inf := sim.influence(id)
		var parts: PackedStringArray = []
		for p: Array in inf["parts"]:
			parts.append("%s%+d" % [p[0], p[1]])
		list.append(_act_option("説得する　説得力%d / 必要%d（%s）" % [inf["total"], inf["need"], " ".join(parts)], {"a": "persuade", "id": id}, again, "……分かった。あなたの言うとおりにしよう。"))
	if int(sim.npc_state[id]["ill"]) > 0:
		list.append(_act_option("病を治す　重さ%d" % sim.npc_state[id]["ill"], {"a": "treat", "id": id}, again, "……体が軽い。ありがとう。"))
	for give: Dictionary in npc.get("gives", []):
		if sim.item_state[give["item"]] == "npc":
			list.append(_act_option("%sを頼む" % sim.world.label(give["item"]), {"a": "ask", "id": give["item"]}, again, "持っていくといい。なくすなよ。"))
	list.append(_close_option("立ち去る"))
	show_dialog("%s　%s　信頼 %d" % [npc["name"], npc["role"], sim.trust(id)], "「%s」" % line if not line.begins_with("（") else line, list)


func _act_option(text: String, action: Dictionary, run: Callable, reply: String) -> Dictionary:
	var why := sim.act_block(action)
	return {
		"label": text if why == "" else "%s　― %s" % [text, why], "disabled": why != "",
		"tag": "%s:%s" % [action["a"], action["id"]], "run": run.bind(action, reply)}


func _close_option(text: String) -> Dictionary:
	return {"label": text, "run": close_modal, "tag": "close"}


# ---- 窓 -----------------------------------------------------------------

func close_modal() -> void:
	if _modal != null:
		_modal.queue_free()
		_modal = null
	options = []
	mode = "walk"
	get_viewport().gui_release_focus()
	refresh()


func _open_modal(list: Array) -> void:
	if _modal != null:
		_modal.queue_free()
	_modal = Control.new()
	_modal.set_anchors_preset(Control.PRESET_FULL_RECT)
	_modal.mouse_filter = Control.MOUSE_FILTER_STOP
	add_child(_modal)
	mode = "modal"
	options = list


func _option_buttons(into: Container, size_px: int = 16) -> void:
	var focused := false
	for i in options.size():
		var o: Dictionary = options[i]
		var b := UiKit.button("%d　%s" % [i + 1, o["label"]], choose_option.bind(i), size_px)
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.disabled = o.get("disabled", false)
		b.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		into.add_child(b)
		if not focused and not b.disabled:
			b.grab_focus.call_deferred()
			focused = true


## 画面の下側に出る会話の窓
func show_dialog(title: String, text: String, list: Array) -> void:
	_open_modal(list)
	var holder := UiKit.vbox(0)
	UiKit.place(holder, 60, 60, 792, 556)
	holder.alignment = BoxContainer.ALIGNMENT_END
	_modal.add_child(holder)
	var p := UiKit.panel(Color(0.1, 0.09, 0.14, 0.97), UiKit.GOLD, 20)
	holder.add_child(p)
	var v := UiKit.vbox(8)
	p.add_child(v)
	v.add_child(UiKit.label(title, 18, UiKit.GOLD, true))
	if text != "":
		var body := UiKit.para(text, 18)
		v.add_child(body)
	_option_buttons(v)


## 画面中央の大きな窓。fill が中身を作る。
func show_page(fill: Callable, list: Array) -> void:
	_open_modal(list)
	var p := UiKit.panel(Color(0.1, 0.09, 0.14, 0.985), UiKit.GOLD, 22)
	UiKit.place(p, 80, 40, 752, 640)
	_modal.add_child(p)
	var v := UiKit.vbox(10)
	p.add_child(v)
	var scroll := ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	v.add_child(scroll)
	var body := UiKit.vbox(6)
	body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(body)
	fill.call(body)
	_option_buttons(v)


func show_menu() -> void:
	show_dialog("ひと休み", "進みぐあいは、依頼が進むたびに自動で保存されます。", [
		_close_option("つづける"),
		{"label": "セーブする（F5）", "tag": "save", "run": func() -> void:
			close_modal()
			_save(true)},
		{"label": "セーブしてタイトルへ", "tag": "title", "run": func() -> void:
			_save(false)
			main.show_title()}])


func show_notebook() -> void:
	show_page(func(v: VBoxContainer) -> void:
		if not sim.quest.is_empty():
			HeroCards.quest_into(v, sim, sim.quest)
			v.add_child(HSeparator.new())
		HeroCards.hero_into(v, sim.world, sim.hero)
		v.add_child(HSeparator.new())
		v.add_child(UiKit.label("持ち物", 16, UiKit.GOLD, true))
		if sim.inventory.is_empty():
			v.add_child(UiKit.para("まだ何も持っていない。", 15, UiKit.DIM))
		for id: String in sim.inventory:
			v.add_child(UiKit.para("%s　%s" % [sim.world.label(id), sim.world.items[id]["desc"]], 15))
		v.add_child(UiKit.label("これまでの出来事", 16, UiKit.GOLD, true))
		if sim.events.is_empty():
			v.add_child(UiKit.para("まだ何も起きていない。", 15, UiKit.DIM))
		for e: Dictionary in sim.events:
			v.add_child(UiKit.para("・" + String(e["text"]), 15))
		v.add_child(UiKit.label("人々の信頼", 16, UiKit.GOLD, true))
		var names: PackedStringArray = []
		for id: String in sim.world.npcs:
			names.append("%s %d" % [sim.world.label(id), sim.trust(id)])
		v.add_child(UiKit.para("　".join(names), 15))
	, [_close_option("手帳を閉じる")])


func show_hint() -> void:
	if sim.quest_phase != "active":
		_log_line("いまは進行中の依頼がありません。")
		return
	if _hint != "":
		_log_line(_hint)
		return
	mode = "busy"
	_prompt.text = "道を確かめています…"
	var snapshot := sim.clone()
	var r: Dictionary = await main.generator.run_async(func() -> Dictionary: return Solver.solve(snapshot))
	if not is_inside_tree():
		return
	mode = "walk"
	refresh()
	if not r["ok"]:
		show_dialog("道が見つかりません", "いまの状態からは、この依頼を最後まで進める道が見つかりませんでした。\n%s" % r["why"], [
			{"label": "新しい依頼を探す", "tag": "renew", "run": func() -> void:
				close_modal()
				generate_next()}, _close_option("もう少し歩いてみる")])
		return
	_hint = "手がかり: " + describe_plan(r["plan"])
	_log_line(_hint)


## 確認した手順のうち、歩く以外の行動を3つまで言葉にする
func describe_plan(plan: Array) -> String:
	var parts: PackedStringArray = []
	for a: Dictionary in plan:
		var text := ""
		match a["a"]:
			"shadow":
				text = "影渡りで影から影へ"
			"dash":
				text = "疾走で駆け抜ける"
			"pick":
				text = "%sを拾う" % sim.world.label(a["id"])
			"talk":
				text = "%sと話す" % sim.world.label(a["id"])
			"ask":
				text = "%sを頼んで受け取る" % sim.world.label(a["id"])
			"persuade":
				text = "%sを説得する" % sim.world.label(a["id"])
			"treat":
				text = "%sの病を治す" % sim.world.label(a["id"])
			"give":
				text = "%sを渡す" % sim.world.label(a["id"])
			"open":
				text = "%sを開ける" % sim.world.label(a["id"])
			"inspect":
				text = "%sを調べる" % sim.world.label(a["id"])
		if text != "" and (parts.is_empty() or parts[parts.size() - 1] != text):
			parts.append(text)
		if parts.size() >= 3:
			break
	if parts.is_empty():
		return "%sまで、見張りの間をぬって歩く" % sim.step_label(sim.current_step())
	return " → ".join(parts)


# ---- 結末と次の依頼 --------------------------------------------------------

func _show_choice() -> void:
	var list: Array = []
	for i in sim.quest["choices"].size():
		var c: Dictionary = sim.quest["choices"][i]
		var outcome_name := sim.world.label(c["outcome"])
		var same: bool = TextTools.normalize(c["text"]) == TextTools.normalize(outcome_name)
		list.append({"label": outcome_name if same else "%s　（%s）" % [c["text"], outcome_name], "tag": "choice:%d" % i, "run": _choose.bind(i)})
	show_dialog("決断", "「%s」は、あとひとつ決めれば終わる。%sは、どうする？\nこの選択は世界に残り、次の依頼に影響する。" % [sim.quest["title"], sim.hero["name"]], list)


func _choose(index: int) -> void:
	close_modal()
	sim.choose(index)
	main.sounds.play("done")
	_save(false)
	refresh()
	var outcome: Dictionary = sim.world.outcomes[sim.quest["choices"][index]["outcome"]]
	show_dialog("依頼を解決した", "%s\n%s" % [outcome["result"], changes_text(outcome)], [
		{"label": "次の依頼を探す（N）", "tag": "next", "run": func() -> void:
			close_modal()
			next_quest()},
		{"label": "しばらく町を歩く", "tag": "close", "run": close_modal}])


func changes_text(outcome: Dictionary) -> String:
	var parts: PackedStringArray = []
	for e: Dictionary in outcome["effects"]:
		if e.has("faction"):
			parts.append("%sの信頼 %+d" % [sim.world.label(e["faction"]), int(e["add"])])
		elif e.has("trust"):
			parts.append("%sの信頼 %+d" % [sim.world.label(e["trust"]), int(e["add"])])
		elif e["flag"] == sim.world.cycle.get("off_flag", ""):
			parts.append("%sが起こらなくなった" % sim.world.cycle["name"])
		else:
			for gate in sim.world.gates:
				for c: Dictionary in gate["opens"]:
					if c.get("flag", "") == e["flag"]:
						parts.append("%sが開いた" % gate["name"])
			for g in sim.world.guards:
				if g.get("when_flag", "") == e["flag"]:
					parts.append("%sが加わった" % g["name"])
			for npc_id: String in sim.world.npcs:
				for m: Dictionary in sim.world.npcs[npc_id].get("moves", []):
					if m["flag"] == e["flag"]:
						parts.append("%sの居場所が変わった" % sim.world.label(npc_id))
	return "変化: " + "、".join(parts)


func next_quest() -> void:
	if sim.quest_phase in ["active", "choice"]:
		_log_line("いまの依頼を終えてから探しましょう。")
		return
	if sim.drafts.has("offer"):
		_show_offer(sim.drafts["offer"])
		return
	generate_next()


func generate_next() -> void:
	if mode == "busy":
		return
	if sim.quest_phase == "active":
		# 行き詰まった依頼を取り下げるとき
		sim.quest_phase = "none"
		sim.quest = {}
	sim.drafts.erase("offer")
	mode = "busy"
	_busy = BusyOverlay.new()
	add_child(_busy)
	_busy.cancel_pressed.connect(main.generator.cancel)
	main.generator.progress.connect(_busy.set_text)
	var r: Dictionary = await main.generator.make_quest(sim)
	if not is_inside_tree():
		return
	main.generator.progress.disconnect(_busy.set_text)
	_busy.queue_free()
	_busy = null
	mode = "walk"
	refresh()
	if r["ok"]:
		# 受ける前にやめても、生成した依頼は残す
		sim.drafts["offer"] = r["quest"]
		sim.drafts["quest_raw"] = r["raw"]
		_save(false)
		_show_offer(r["quest"])
		return
	show_page(func(v: VBoxContainer) -> void: ErrorText.into(v, "次の依頼を作れませんでした", r), [
		{"label": "もう一度試す", "tag": "retry", "run": func() -> void:
			close_modal()
			generate_next()},
		_close_option("町に戻る（N キーでいつでも探せます）")])


func _show_offer(quest: Dictionary) -> void:
	show_page(func(v: VBoxContainer) -> void: HeroCards.quest_into(v, sim, quest), [
		{"label": "引き受ける", "tag": "accept", "run": func() -> void:
			sim.drafts.erase("offer")
			close_modal()
			sim.start_quest(quest)
			_save(false)
			refresh()},
		{"label": "別の依頼にする", "tag": "another", "run": func() -> void:
			close_modal()
			generate_next()},
		_close_option("あとで決める")])


func _save(notify: bool) -> void:
	var ok := main.save(sim)
	if notify or not ok:
		_log_line("セーブしました（枠%d）。" % main.slot if ok else "セーブできませんでした。空き容量を確かめてください。")


# ---- 表示の更新 ------------------------------------------------------------

func _log_line(text: String) -> void:
	_log.append(text)
	_draw_log()


func _draw_log() -> void:
	while _log.size() > 3:
		_log.pop_front()
	UiKit.clear(_log_box)
	for i in _log.size():
		var l := UiKit.label(_log[i], 15, UiKit.TEXT if i == _log.size() - 1 else UiKit.DIM)
		l.clip_text = true
		l.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		l.custom_minimum_size = Vector2(888, 20)
		_log_box.add_child(l)


func refresh() -> void:
	if not sim.messages.is_empty():
		_log.append_array(sim.messages)
		sim.messages.clear()
		_draw_log()
	_strip.queue_redraw()
	_cycle_text.text = _cycle_line()
	map.refresh()
	_mark_target()
	if mode == "walk":
		var near := sim.nearby()
		if sim.is_frozen(sim.pos, sim.phase()):
			_prompt.text = "%sで体が動かない。Space で待つ" % sim.world.sound_label()
		elif not near.is_empty():
			_prompt.text = "E　" + _touch_label(near[0]) + ("　ほか%d件" % (near.size() - 1) if near.size() > 1 else "")
		elif sim.quest_phase in ["none", "cleared"]:
			_prompt.text = "N　次の依頼を探す"
		else:
			_prompt.text = "%s" % sim.world.zone_at(sim.pos).get("name", "")
	_fill_side()


func _cycle_line() -> String:
	if sim.cycle_off():
		return "%sは起こらない" % sim.world.cycle["name"]
	var ph := sim.phase()
	var from := int(sim.world.cycle["active_from"])
	if sim.cycle_active(ph):
		return "%s　終わるまで %d ターン" % [sim.world.cycle["name"], int(sim.world.cycle["active_len"]) - posmod(ph - from, sim.world.period)]
	return "%sまで %d ターン" % [sim.world.cycle["name"], posmod(from - ph, sim.world.period)]


func _mark_target() -> void:
	map.target_cells = []
	map.target_zone = ""
	var s := sim.current_step()
	if s.is_empty():
		return
	match s["type"]:
		"reach":
			map.target_zone = s["location"]
		"obtain":
			var id: String = s["item"]
			if sim.item_state[id] == "map":
				map.target_cells = [WorldData.to_cell(sim.world.items[id]["pos"])]
			elif sim.item_state[id] == "npc":
				map.target_cells = [sim.npc_pos(sim.world.items[id]["held_by"])]
		"inspect":
			map.target_cells = [WorldData.to_cell(sim.world.features[s["feature"]]["pos"])]
		"deliver":
			if s["item"] in sim.inventory:
				map.target_cells = [sim.npc_pos(s["npc"])]
			elif sim.item_state[s["item"]] == "map":
				map.target_cells = [WorldData.to_cell(sim.world.items[s["item"]]["pos"])]
			else:
				map.target_cells = [sim.npc_pos(sim.world.items[s["item"]]["held_by"])]
		_:
			map.target_cells = [sim.npc_pos(s["npc"])]


func _fill_side() -> void:
	UiKit.clear(_side)
	_side.add_child(UiKit.label(sim.hero["name"], 20, UiKit.TEXT, true))
	_side.add_child(_gauge("体力", sim.hp, sim.hp_max(), Color("#d76a5b")))
	_side.add_child(_gauge("気力", sim.en, sim.en_max(), Color("#6fa6d8")))
	var skills := active_skills()
	for i in skills.size():
		var id := skills[i]
		var level := sim.own_level(id)
		var b := UiKit.button("%d　%s Lv%d　気力%d" % [i + 1, Rules.effect_name(id), level, sim.skill_cost(id)], use_skill.bind(i), 15)
		b.focus_mode = Control.FOCUS_NONE
		b.alignment = HORIZONTAL_ALIGNMENT_LEFT
		b.disabled = sim.en < sim.skill_cost(id)
		b.tooltip_text = Rules.ability_text(id, level, sim.weak("power_toll"))
		_side.add_child(b)
	var passive: PackedStringArray = []
	for a: Dictionary in sim.hero["abilities"]:
		if not a["effect"] in skills:
			passive.append("%s Lv%d" % [Rules.effect_name(a["effect"]), a["level"]])
	if not passive.is_empty():
		_side.add_child(UiKit.para("常時　" + "、".join(passive), 15, UiKit.GOOD))
	var weak: PackedStringArray = []
	for a: Dictionary in sim.hero["weaknesses"]:
		weak.append(Rules.effect_name(a["effect"]))
	if not weak.is_empty():
		_side.add_child(UiKit.para("弱点　" + "、".join(weak), 15, UiKit.BAD))
	_side.add_child(HSeparator.new())
	_side.add_child(UiKit.label("依頼", 15, UiKit.GOLD, true))
	if sim.quest.is_empty():
		_side.add_child(UiKit.para("受けている依頼はない。", 15, UiKit.DIM))
	else:
		_side.add_child(UiKit.para(sim.quest["title"], 17, UiKit.TEXT, true))
		for i in sim.quest["steps"].size():
			var done: bool = i < sim.step or sim.quest_phase in ["choice", "cleared"]
			var now: bool = i == sim.step and sim.quest_phase == "active"
			var mark := "済" if done else ("▶" if now else "・")
			_side.add_child(UiKit.para("%s %s" % [mark, sim.step_label(sim.quest["steps"][i])], 15, UiKit.DIM if done else (UiKit.TEXT if now else Color("#c2bbcc"))))
		if sim.quest_phase == "cleared":
			_side.add_child(UiKit.para("解決した。結末: %s" % sim.world.label(sim.quest["choices"][sim.quest["chosen"]]["outcome"]), 15, UiKit.GOOD))
	_side.add_child(HSeparator.new())
	_side.add_child(UiKit.label("持ち物", 15, UiKit.GOLD, true))
	var names: PackedStringArray = []
	for id: String in sim.inventory:
		names.append(sim.world.label(id))
	_side.add_child(UiKit.para("、".join(names) if not names.is_empty() else "なし", 15, UiKit.TEXT if not names.is_empty() else UiKit.DIM))
	var space := Control.new()
	space.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_side.add_child(space)
	_side.add_child(HSeparator.new())
	_side.add_child(UiKit.para("矢印 / WASD 歩く　　Space 待つ\nE 話す・拾う・調べる　　1〜3 技\nI 手帳　　H 手がかり　　N 次の依頼\nF5 セーブ　　M 消音　　Esc メニュー", 14, UiKit.DIM))


func _gauge(text: String, value: int, maximum: int, color: Color) -> Control:
	var g := Gauge.new()
	g.text = text
	g.value = value
	g.maximum = maximum
	g.color = color
	g.custom_minimum_size = Vector2(320, 20)
	return g


class Gauge:
	extends Control
	var text := ""
	var value := 0
	var maximum := 1
	var color := Color.WHITE

	func _draw() -> void:
		var font := UiKit.bold()
		draw_string(font, Vector2(0, 15), text, HORIZONTAL_ALIGNMENT_LEFT, -1, 15, UiKit.TEXT)
		for i in maximum:
			var r := Rect2(44 + i * 26, 3, 22, 13)
			draw_rect(r, color if i < value else Color("#17151f"))
			draw_rect(r, UiKit.LINE, false, 1)
		draw_string(font, Vector2(52 + maximum * 26, 15), "%d/%d" % [value, maximum], HORIZONTAL_ALIGNMENT_LEFT, -1, 14, UiKit.DIM)


## 鐘や潮の周期を1本の帯で見せる
class CycleStrip:
	extends Control
	var sim: Sim

	func _init(s: Sim) -> void:
		sim = s

	func _draw() -> void:
		var n := sim.world.period
		var w := size.x / n
		for i in n:
			var color := Color("#2c2838")
			if sim.cycle_active(i):
				color = Color("#2f6c93") if sim.world.cycle.get("high_water", false) else Color("#a9792f")
			if sim.sound_on(i) and sim.weak("sound_freeze") > 0 and sim.is_frozen(sim.world.start, i):
				color = Color("#8c4fc4")
			draw_rect(Rect2(i * w + 1, 5, w - 2, 12), color)
		var x := (sim.phase() + 0.5) * w
		draw_colored_polygon([Vector2(x - 6, 0), Vector2(x + 6, 0), Vector2(x, 7)], UiKit.GOLD)
		draw_rect(Rect2(x - 1, 4, 2, 16), UiKit.GOLD)
