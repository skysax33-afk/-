class_name Driver
extends RefCounted
## 実際のキー入力イベントを送って遊ぶ操作役。ゲームの内部関数は呼ばず、状態を見るだけにする。

var tree: SceneTree
var main: Main
var shots := ""
var keys_sent := 0
var _shot_no := 0


func _init(t: SceneTree, m: Main) -> void:
	tree = t
	main = m


func frames(n: int) -> void:
	for i in n:
		await tree.process_frame


func key(code: Key, ctrl: bool = false, unicode: int = 0) -> void:
	for down: bool in [true, false]:
		var e := InputEventKey.new()
		e.keycode = code
		e.physical_keycode = code
		e.pressed = down
		e.ctrl_pressed = ctrl
		e.unicode = unicode if down else 0
		Input.parse_input_event(e)
		Input.flush_buffered_events()
	keys_sent += 1
	await tree.process_frame


func type_text(text: String) -> void:
	for ch in text:
		await key(KEY_NONE, false, ch.unicode_at(0))


func shot(name: String) -> void:
	if shots == "" or DisplayServer.get_name() == "headless":
		return
	# 撮影の直前だけ描画する（GPUのない環境で速く回すため。--fixed-fps 60 と組で使う）
	await frames(12)
	RenderingServer.render_loop_enabled = true
	await frames(4)
	await RenderingServer.frame_post_draw
	_shot_no += 1
	tree.root.get_texture().get_image().save_png(shots.path_join("%02d_%s.png" % [_shot_no, name]))
	RenderingServer.render_loop_enabled = false


## 生成待ち。空回りで CPU を使い切らないよう、少しずつ眠る。
func idle_until(done: Callable) -> void:
	while not done.call():
		OS.delay_msec(15)
		await tree.process_frame


## Tab で目当てのボタンまで移り、Enter で押す
func press_button(text: String) -> bool:
	for i in 40:
		var f := main.get_viewport().gui_get_focus_owner()
		if f is Button and (f as Button).text.contains(text):
			await key(KEY_ENTER)
			await frames(2)
			return true
		await key(KEY_TAB)
	return false


func play() -> PlayScreen:
	return main.screen as PlayScreen


## 選択肢を番号キーで選ぶ
func choose(tag: String) -> bool:
	var p := play()
	for i in p.options.size():
		if p.options[i].get("tag", "") == tag and not p.options[i].get("disabled", false):
			await key((KEY_1 + i) as Key)
			await frames(1)
			return true
	return false


const DIR_KEYS := {Vector2i.UP: KEY_UP, Vector2i.RIGHT: KEY_RIGHT, Vector2i.DOWN: KEY_DOWN, Vector2i.LEFT: KEY_LEFT}


## Sim の行動1つ分を、キー操作に置き換えて行う。成功したら空文字。
func perform(a: Dictionary) -> String:
	var p := play()
	if p.mode != "walk":
		return "歩ける状態ではない（%s）" % p.mode
	match a["a"]:
		"move":
			await key(DIR_KEYS[WorldData.to_cell(a["d"])])
		"wait":
			await key(KEY_SPACE)
		"dash":
			await key((KEY_1 + p.active_skills().find("dash")) as Key)
			await key(DIR_KEYS[WorldData.to_cell(a["d"])])
		"shadow":
			await key((KEY_1 + p.active_skills().find("shadow_step")) as Key)
			var d := WorldData.to_cell(a["to"]) - p.sim.pos
			for k in absi(d.x):
				await key(KEY_RIGHT if d.x > 0 else KEY_LEFT)
			for k in absi(d.y):
				await key(KEY_DOWN if d.y > 0 else KEY_UP)
			await key(KEY_ENTER)
		_:
			return await _touch(a)
	return ""


func _touch(a: Dictionary) -> String:
	var p := play()
	var target: String = a["id"]
	if a["a"] == "give":
		target = a["npc"]
	elif a["a"] == "ask":
		target = p.sim.world.items[a["id"]]["held_by"]
	var phase_before := p.sim.quest_phase
	await key(KEY_E)
	await choose("touch:" + target)
	match a["a"]:
		"pick":
			await choose("take")
		"ask", "persuade", "treat", "give":
			if not await choose("%s:%s" % [a["a"], a["id"]]):
				return "選択肢がない: %s" % a
	# 結末の選択が開いたら、そこで止める
	if p.sim.quest_phase == "choice" and phase_before == "active":
		return ""
	if p.mode == "modal":
		await key(KEY_ESCAPE)
	return ""


## 依頼の手順を、キー操作だけで最後（結末の選択）まで進める
func finish_steps(on_progress: Callable = Callable()) -> String:
	var p := play()
	var plan: Dictionary = Solver.solve(p.sim.clone())
	if not plan["ok"]:
		return "道が見つからない: %s" % plan["why"]
	var step := p.sim.step
	for a: Dictionary in plan["plan"]:
		var turn := p.sim.turn
		var err := await perform(a)
		if err != "":
			return err
		if a["a"] in ["move", "wait", "dash", "shadow"] and p.sim.turn == turn:
			return "行動が通らなかった: %s（%s）" % [a, p._log.back()]
		if p.sim.step != step and on_progress.is_valid():
			step = p.sim.step
			await on_progress.call(a)
	return "" if p.sim.quest_phase == "choice" else "最後まで進まなかった"
