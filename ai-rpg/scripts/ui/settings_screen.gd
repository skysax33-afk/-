class_name SettingsScreen
extends Control

var main: Main
var _name_edit: LineEdit
var _status: Label
var _models: VBoxContainer


func _init(m: Main) -> void:
	main = m


func _ready() -> void:
	var v := UiKit.vbox(14)
	UiKit.place(v, 80, 50, 860, 600)
	add_child(v)
	v.add_child(UiKit.label("設定", 32, UiKit.TEXT, true))
	v.add_child(UiKit.para("生成には、このPCで動く Ollama（%s）だけを使います。インターネット上のAIには接続しません。" % main.generator.client.base_url(), 16, UiKit.DIM))
	v.add_child(UiKit.label("使うモデル", 18, UiKit.GOLD, true))
	var row := UiKit.hbox(10)
	v.add_child(row)
	_name_edit = LineEdit.new()
	_name_edit.text = Settings.model()
	_name_edit.custom_minimum_size = Vector2(380, 40)
	row.add_child(_name_edit)
	row.add_child(UiKit.main_button("保存する", _save, 16))
	row.add_child(UiKit.button("接続を確かめる", _check))
	_status = UiKit.para("", 16)
	v.add_child(_status)
	_models = UiKit.vbox(6)
	v.add_child(_models)
	var back := UiKit.button("タイトルへ戻る", main.show_title)
	back.position = Vector2(80, 650)
	add_child(back)
	_name_edit.grab_focus()
	_check()


func _save() -> void:
	var text := _name_edit.text.strip_edges()
	if text == "":
		_status.text = "モデル名を入れてください。"
		return
	Settings.save_model(text)
	_check()


func _check() -> void:
	_status.text = "確かめています…"
	_status.add_theme_color_override("font_color", UiKit.DIM)
	var r: Dictionary = await main.generator.client.check(_name_edit.text.strip_edges())
	if not is_inside_tree():
		return
	_status.text = "使えます。モデル「%s」が入っています。" % _name_edit.text if r["ok"] else r["message"]
	_status.add_theme_color_override("font_color", UiKit.GOOD if r["ok"] else UiKit.BAD)
	UiKit.clear(_models)
	for m: String in r.get("models", []):
		_models.add_child(UiKit.button("%s を選ぶ" % m, func() -> void:
			_name_edit.text = m
			_save()))
