extends SceneTree
## 全スクリプトを読み込み、構文エラーがないか確かめる
func _init() -> void:
	var bad := 0
	var todo: Array[String] = ["res://scripts", "res://tests"]
	while not todo.is_empty():
		var dir: String = todo.pop_back()
		for d in DirAccess.get_directories_at(dir):
			todo.append(dir.path_join(d))
		for f in DirAccess.get_files_at(dir):
			if f.ends_with(".gd"):
				var s: Variant = load(dir.path_join(f))
				if s == null or not s.can_instantiate():
					bad += 1
					print("NG ", dir.path_join(f))
	print("構文チェック: ", "OK" if bad == 0 else "NG %d 件" % bad)
	quit(1 if bad else 0)
