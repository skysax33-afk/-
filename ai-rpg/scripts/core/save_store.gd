class_name SaveStore
extends RefCounted
## セーブデータ。生成済みの主人公とクエストもそのまま入れるので、再開に AI は要らない。

static var dir := "user://saves"     ## テストでは別の場所に差し替える
const VERSION := 1
const SLOTS := 3


static func path(slot: int) -> String:
	return dir.path_join("slot%d.json" % slot)


static func save(slot: int, sim: Sim) -> Error:
	DirAccess.make_dir_recursive_absolute(dir)
	var data := {"version": VERSION, "saved_at": Time.get_datetime_string_from_system(false, true), "state": sim.to_dict()}
	# 書きかけで壊れないよう、別名で書いてから置き換える
	var temp := path(slot) + ".tmp"
	var f := FileAccess.open(temp, FileAccess.WRITE)
	if f == null:
		return FileAccess.get_open_error()
	f.store_string(JSON.stringify(data, "  ", false))
	f.close()
	if FileAccess.file_exists(path(slot)):
		DirAccess.remove_absolute(path(slot))
	return DirAccess.rename_absolute(temp, path(slot))


## {ok, sim, why, saved_at}
static func load_slot(slot: int) -> Dictionary:
	if not FileAccess.file_exists(path(slot)):
		return {"ok": false, "why": "空き"}
	var data := Rules.read_json(path(slot))
	if int(data.get("version", 0)) != VERSION or not data.get("state") is Dictionary:
		return {"ok": false, "why": "セーブデータを読めません"}
	var state: Dictionary = data["state"]
	var world := WorldData.load_by_id(String(state.get("world_id", "")))
	if world == null:
		return {"ok": false, "why": "世界データ「%s」が見つかりません" % state.get("world_id", "")}
	return {"ok": true, "sim": Sim.from_dict(world, state), "why": "", "saved_at": String(data["saved_at"])}


static func erase(slot: int) -> void:
	if FileAccess.file_exists(path(slot)):
		DirAccess.remove_absolute(path(slot))


static func first_free() -> int:
	for slot in range(1, SLOTS + 1):
		if not FileAccess.file_exists(path(slot)):
			return slot
	return 0
