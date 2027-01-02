class_name Generator
extends Node
## 主人公とクエストの生成。生成 → ゲーム側の確認 → 理由を添えて再生成、を有限回くり返す。

signal progress(text: String)

const LOG_DIR := "user://generations"
const LOG_KEEP := 60
## 手順の種類ごとの、候補の一覧の名前
const LISTS := {"obtain": "items", "inspect": "features", "reach": "locations", "talk": "npcs", "persuade": "persuade", "treat": "treat"}

var client: OllamaClient
var fixed_seed := -1     ## テストで結果をそろえたいときだけ使う
var _cancelled := false
var _run_id := 0


func _ready() -> void:
	client = OllamaClient.new()
	add_child(client)


func cancel() -> void:
	_cancelled = true
	client.cancel()


func _options(attempt: int, predict: int) -> Dictionary:
	var v := Settings.values()
	return {
		"temperature": float(v["temperature"]), "top_p": 0.9, "num_ctx": int(v["num_ctx"]), "num_predict": predict,
		"seed": (fixed_seed + attempt) if fixed_seed >= 0 else randi() % 1000000,
	}


func _cancel_result() -> Dictionary:
	return {"ok": false, "kind": "cancelled", "message": "取り消しました。", "attempts": []}


## {ok, hero, kind, message, attempts}
func make_hero(world: WorldData, text: String) -> Dictionary:
	_cancelled = false
	progress.emit("Ollama を確かめています")
	var ready: Dictionary = await client.check(Settings.model())
	if not ready["ok"]:
		ready["attempts"] = []
		return ready
	var tries := int(Settings.values()["max_attempts"])
	var feedback: PackedStringArray = []
	var attempts: Array = []
	for k in tries:
		progress.emit("主人公の特性を読み取っています（%d / %d回目）" % [k + 1, tries])
		var messages := Prompts.hero_messages(world, text, feedback)
		var r: Dictionary = await client.chat_json(Settings.model(), messages, Prompts.hero_schema(world), _options(k, 1400), float(Settings.values()["timeout_sec"]))
		if _cancelled:
			return _cancel_result()
		if not r["ok"] and r["kind"] != "bad_json":
			r["attempts"] = attempts
			return r
		var errors: PackedStringArray = [String(r["message"])]
		if r["ok"]:
			var built := HeroBuilder.build(world, r["data"], text)
			errors = built["errors"]
			_log("hero", k, messages, r, errors)
			if built["ok"]:
				return {"ok": true, "hero": built["hero"], "raw": r["data"], "attempts": attempts, "stats": r["stats"]}
		else:
			_log("hero", k, messages, r, errors)
		attempts.append({"errors": Array(errors), "stats": r.get("stats", {})})
		feedback = errors
	return {"ok": false, "kind": "rejected", "attempts": attempts, "message": "%d回試しましたが、遊べる主人公になりませんでした。\n文章を少し変えるか、もう一度試してください。" % tries}


## 次のクエストを作る。{ok, quest, kind, message, attempts}
func make_quest(sim: Sim) -> Dictionary:
	_cancelled = false
	progress.emit("Ollama を確かめています")
	var ready: Dictionary = await client.check(Settings.model())
	if not ready["ok"]:
		ready["attempts"] = []
		return ready
	progress.emit("いまの世界で行ける場所と、能力が効く対象を調べています")
	var survey: Dictionary = await _survey_async(sim)
	if _cancelled:
		return _cancel_result()
	var tries := int(Settings.values()["max_attempts"])
	var feedback: PackedStringArray = []
	var attempts: Array = []
	for k in tries:
		progress.emit("依頼を考えています（%d / %d回目）" % [k + 1, tries])
		var messages := Prompts.quest_messages(sim, survey, feedback)
		var r: Dictionary = await client.chat_json(Settings.model(), messages, Prompts.quest_schema(sim, survey), _options(k, 1600), float(Settings.values()["timeout_sec"]))
		if _cancelled:
			return _cancel_result()
		if not r["ok"] and r["kind"] != "bad_json":
			r["attempts"] = attempts
			return r
		var errors: PackedStringArray = [String(r["message"])]
		if r["ok"]:
			Prompts.join_steps(r["data"])
			progress.emit("達成できる道があるか、歩いて確かめています")
			# 最後の1回だけは、能力や動機とのつながりが弱くても、達成できるなら採用する
			var checked: Dictionary = await run_async(func() -> Dictionary: return QuestChecker.check(sim, r["data"], k < tries - 1))
			if _cancelled:
				return _cancel_result()
			errors = checked["errors"]
			_log("quest", k, messages, r, errors)
			if checked["ok"]:
				return {"ok": true, "quest": checked["quest"], "raw": r["data"], "solution": checked["solution"], "attempts": attempts, "stats": r["stats"]}
		else:
			_log("quest", k, messages, r, errors)
		attempts.append({"errors": Array(errors), "stats": r.get("stats", {})})
		feedback = errors
	return {"ok": false, "kind": "rejected", "attempts": attempts, "message": "%d回試しましたが、達成できる依頼になりませんでした。\nもう一度試すか、主人公の文章を直してください。" % tries}


## 重い計算を別スレッドで行い、そのあいだも画面を動かす
func run_async(job: Callable) -> Variant:
	var box: Array = [null]
	var id := WorkerThreadPool.add_task(func() -> void: box[0] = job.call())
	while not WorkerThreadPool.is_task_completed(id):
		await get_tree().process_frame
	WorkerThreadPool.wait_for_task_completion(id)
	return box[0]


func _survey_async(sim: Sim) -> Dictionary:
	var survey: Dictionary = await run_async(func() -> Dictionary: return Solver.survey(sim))
	# いまいる場所へ「行く」手順は、始めた瞬間に終わってしまうので候補から外す
	survey["locations"].erase(sim.world.zone_at(sim.pos).get("id", ""))
	# 対象ごとに、単独で達成できるかと、主人公の能力が経路に効くかを、並列で確かめる
	var targets: Array = []
	for id: String in Prompts._open_items(sim, survey):
		targets.append({"type": "obtain", "item": id})
	for id: String in survey["features"]:
		targets.append({"type": "inspect", "feature": id})
	for id: String in survey["locations"]:
		targets.append({"type": "reach", "location": id})
	for type: String in ["talk", "persuade", "treat"]:
		for id: String in survey["npcs" if type == "talk" else type]:
			targets.append({"type": type, "npc": id})
	var results: Array = []
	results.resize(targets.size())
	var lock := Mutex.new()
	var job := func(i: int) -> void:
		var found: Variant = power_for(sim, targets[i])
		lock.lock()
		results[i] = found
		lock.unlock()
	var group := WorkerThreadPool.add_group_task(job, targets.size())
	while not WorkerThreadPool.is_group_task_completed(group):
		await get_tree().process_frame
	WorkerThreadPool.wait_for_group_task_completion(group)
	var powers := {}
	for i in targets.size():
		var t: Dictionary = targets[i]
		var id: String = t.get("item", t.get("feature", t.get("location", t.get("npc", ""))))
		if results[i] == null:
			survey[LISTS[t["type"]]].erase(id)   # おおまかな調べでは行けても、実際には届かないもの
		elif not results[i].is_empty():
			powers["%s:%s" % [t["type"], id]] = results[i]
	survey["powers"] = powers
	return survey


## その対象ひとつだけを目指したとき、確認済みの経路で効く能力。達成できなければ null。
static func power_for(sim: Sim, target: Dictionary) -> Variant:
	var trial := sim.clone()
	trial.start_quest({"title": "-", "steps": [target], "choices": []})
	if trial.quest_phase != "active":
		return null
	var solution := Solver.solve(trial)
	return Solver.powers_in(solution["usage"]) if solution["ok"] else null


func _log(kind: String, attempt: int, messages: Array, reply: Dictionary, errors: PackedStringArray) -> void:
	DirAccess.make_dir_recursive_absolute(LOG_DIR)
	var files := Array(DirAccess.get_files_at(LOG_DIR))
	files.sort()
	while files.size() >= LOG_KEEP:
		DirAccess.remove_absolute(LOG_DIR.path_join(files.pop_front()))
	_run_id += 1
	var stamp := Time.get_datetime_string_from_system().replace(":", "").replace("-", "")
	var f := FileAccess.open(LOG_DIR.path_join("%s_%03d_%s_%d.json" % [stamp, _run_id, kind, attempt + 1]), FileAccess.WRITE)
	if f != null:
		f.store_string(JSON.stringify({"kind": kind, "model": Settings.model(), "accepted": errors.is_empty(), "errors": Array(errors), "stats": reply.get("stats", {}), "content": reply.get("content", ""), "messages": messages}, "  ", false))
