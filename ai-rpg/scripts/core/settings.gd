class_name Settings
extends RefCounted
## 設定。優先順: user://settings.json ＞ 実行ファイルの隣の config.json ＞ res://config.json
## 接続先は設定に含めない（ローカルの Ollama に固定）。

const USER_PATH := "user://settings.json"
const DEFAULTS := {
	"model": "qwen3.5:4b",
	"timeout_sec": 180,
	"max_attempts": 4,
	"num_ctx": 8192,
	"temperature": 0.7,
}

static var _values: Dictionary = {}


static func values() -> Dictionary:
	if _values.is_empty():
		_values = DEFAULTS.duplicate()
		_merge(Rules.read_json("res://config.json"))
		if not OS.has_feature("editor"):
			var beside := OS.get_executable_path().get_base_dir().path_join("config.json")
			if FileAccess.file_exists(beside):
				_merge(Rules.read_json(beside))
		if FileAccess.file_exists(USER_PATH):
			_merge(Rules.read_json(USER_PATH))
	return _values


static func _merge(d: Dictionary) -> void:
	for key: String in DEFAULTS:
		if d.has(key) and (typeof(d[key]) == typeof(DEFAULTS[key]) or (d[key] is float and DEFAULTS[key] is int)):
			_values[key] = d[key]


static func model() -> String:
	return String(values()["model"])


static func save_model(model_name: String) -> void:
	values()["model"] = model_name
	var saved := Rules.read_json(USER_PATH) if FileAccess.file_exists(USER_PATH) else {}
	saved["model"] = model_name
	var f := FileAccess.open(USER_PATH, FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify(saved, "  "))
