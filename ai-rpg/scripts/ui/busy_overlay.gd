class_name BusyOverlay
extends Control
## 生成中の表示。何をしているか・経過時間・取り消しボタンを出す。

signal cancel_pressed

var _text: Label
var _time_label: Label
var _started := 0
var _bar: Control


func _ready() -> void:
	set_anchors_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_STOP
	var shade := ColorRect.new()
	shade.color = Color(0.05, 0.04, 0.08, 0.72)
	shade.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(shade)
	var p := UiKit.panel(UiKit.PANEL, UiKit.GOLD, 24)
	UiKit.place(p, 370, 250, 540, 200)
	add_child(p)
	var v := UiKit.vbox(14)
	p.add_child(v)
	_text = UiKit.para("準備しています", 18, UiKit.TEXT, true)
	_text.custom_minimum_size.y = 52
	v.add_child(_text)
	_bar = Sweep.new()
	_bar.custom_minimum_size = Vector2(480, 6)
	v.add_child(_bar)
	_time_label = UiKit.label("", 15, UiKit.DIM)
	v.add_child(_time_label)
	var b := UiKit.button("取り消す（Esc）", func() -> void: cancel_pressed.emit())
	b.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	v.add_child(b)
	b.grab_focus()
	_started = Time.get_ticks_msec()


func set_text(text: String) -> void:
	_text.text = text


func _process(_delta: float) -> void:
	_time_label.text = "経過 %d 秒（はじめの1回は、モデルの読み込みで長くかかります）" % int((Time.get_ticks_msec() - _started) / 1000.0)


func _input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and event.keycode == KEY_ESCAPE:
		get_viewport().set_input_as_handled()
		cancel_pressed.emit()


class Sweep:
	extends Control
	func _process(_d: float) -> void:
		queue_redraw()
	func _draw() -> void:
		draw_rect(Rect2(Vector2.ZERO, size), UiKit.PANEL_2)
		var t := fmod(Time.get_ticks_msec() / 1400.0, 1.0)
		var w := size.x * 0.3
		var x := lerpf(-w, size.x, t)
		draw_rect(Rect2(maxf(x, 0), 0, minf(x + w, size.x) - maxf(x, 0), size.y), UiKit.GOLD)
