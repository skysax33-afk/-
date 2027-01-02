class_name OllamaClient
extends Node
## ローカルの Ollama とだけ話す小さなクライアント。
## 接続先は 127.0.0.1 に固定し、リダイレクトも追わない。

const HOST := "127.0.0.1"
const DEFAULT_PORT := 11434

signal _finished(result: Dictionary)

var port := DEFAULT_PORT   ## テスト用の模擬サーバーに向けるときだけ変える
var _http: HTTPRequest
var _busy := false


func _ready() -> void:
	_http = HTTPRequest.new()
	_http.use_threads = false
	_http.max_redirects = 0
	add_child(_http)
	_http.request_completed.connect(_on_completed)


func base_url() -> String:
	return "http://%s:%d" % [HOST, port]


func is_busy() -> bool:
	return _busy


## 通信中の要求を止める。待っている側には kind="cancelled" が返る。
## 接続を切るので、Ollama 側の生成も止まる。
func cancel() -> void:
	if _busy:
		_http.cancel_request()
		_finish({"ok": false, "kind": "cancelled", "message": "取り消しました。"})


## サービスとモデルの有無を確かめる。{ok, kind, message, models}
func check(model: String) -> Dictionary:
	var r: Dictionary = await _request("/api/tags", HTTPClient.METHOD_GET, "", 5.0)
	if not r["ok"]:
		return r
	var models: Array[String] = []
	for row: Variant in r["data"].get("models", []):
		# クラウドで動くモデルは、Ollama の一覧にあっても候補に入れない
		if row is Dictionary and not is_cloud(String(row.get("name", ""))) and not row.has("remote_host"):
			models.append(String(row.get("name", "")))
	if is_cloud(model):
		return {"ok": false, "kind": "cloud", "message": "「%s」はインターネット上で動くモデルです。このゲームは、PCの中で動くモデルだけを使います。" % model, "models": models}
	var wanted := model if model.contains(":") else model + ":latest"
	if not wanted in models:
		return {"ok": false, "kind": "no_model", "message": "モデル「%s」がまだ入っていません。\nsetup.ps1 を実行するか、次のコマンドで取得してください。\n  ollama pull %s" % [model, model], "models": models}
	return {"ok": true, "kind": "", "message": "", "models": models}


## Ollama のクラウドモデル（例: xxx:cloud、xxx:120b-cloud）か
static func is_cloud(model: String) -> bool:
	return model.ends_with(":cloud") or model.ends_with("-cloud")


## JSON Schema を指定して1回だけ応答をもらう。{ok, kind, message, data, stats}
func chat_json(model: String, messages: Array, schema: Dictionary, options: Dictionary, timeout_sec: float) -> Dictionary:
	var body := {
		"model": model,
		"messages": messages,
		"stream": false,
		"think": false,
		"format": schema,
		"keep_alive": "10m",
		"options": options,
	}
	# 手順の順番に意味があるので、キーは並べ替えない
	var r: Dictionary = await _request("/api/chat", HTTPClient.METHOD_POST, JSON.stringify(body, "", false), timeout_sec)
	if not r["ok"]:
		return r
	var reply: Dictionary = r["data"]
	var message: Variant = reply.get("message", {})
	var content := String(message.get("content", "")) if message is Dictionary else ""
	var stats := {
		"total_sec": snappedf(float(reply.get("total_duration", 0)) / 1e9, 0.1),
		"prompt_tokens": int(reply.get("prompt_eval_count", 0)),
		"output_tokens": int(reply.get("eval_count", 0)),
		"done_reason": String(reply.get("done_reason", "")),
	}
	var parsed: Variant = parse_json_text(content)
	if not parsed is Dictionary:
		var why := "途中で切れました" if stats["done_reason"] == "length" else "JSONとして読めません"
		return {"ok": false, "kind": "bad_json", "message": "AIの返答が%s。" % why, "content": content, "stats": stats}
	return {"ok": true, "kind": "", "message": "", "data": parsed, "content": content, "stats": stats}


## 余計な文や ``` が付いていても、最初の { から最後の } までを読む
static func parse_json_text(text: String) -> Variant:
	var from := text.find("{")
	var to := text.rfind("}")
	if from == -1 or to <= from:
		return null
	var json := JSON.new()
	if json.parse(text.substr(from, to - from + 1)) != OK:
		return null
	return json.data


func _request(path: String, method: HTTPClient.Method, body: String, timeout_sec: float) -> Dictionary:
	if _busy:
		return {"ok": false, "kind": "busy", "message": "ほかの生成が終わっていません。"}
	_busy = true
	_http.timeout = timeout_sec
	var err := _http.request(base_url() + path, ["Content-Type: application/json"], method, body)
	if err != OK:
		_busy = false
		return {"ok": false, "kind": "offline", "message": offline_text()}
	return await _finished


func _finish(result: Dictionary) -> void:
	_busy = false
	# 待つ側が await に入ってから知らせる
	_finished.emit.call_deferred(result)


func _on_completed(result: int, code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	if not _busy:
		return
	if result == HTTPRequest.RESULT_TIMEOUT:
		_finish({"ok": false, "kind": "timeout", "message": "時間内に返答がありませんでした（%d秒）。\nもう一度試すか、config.json の timeout_sec を延ばしてください。" % int(_http.timeout)})
		return
	if result in [HTTPRequest.RESULT_CANT_CONNECT, HTTPRequest.RESULT_CANT_RESOLVE]:
		_finish({"ok": false, "kind": "offline", "message": offline_text()})
		return
	if result != HTTPRequest.RESULT_SUCCESS:
		_finish({"ok": false, "kind": "lost", "message": "Ollama との通信が途中で切れました。\nOllama が動いているか確かめて、もう一度試してください。"})
		return
	var data: Variant = JSON.parse_string(body.get_string_from_utf8())
	if code != 200:
		var detail := TextTools.clean(data.get("error", ""), 200) if data is Dictionary else ""
		if code == 404 and detail.contains("model"):
			_finish({"ok": false, "kind": "no_model", "message": "モデルがまだ入っていません。\nsetup.ps1 を実行するか、ollama pull で取得してください。\n（%s）" % detail})
		else:
			_finish({"ok": false, "kind": "server", "message": "Ollama がエラーを返しました（%d）。\n%s" % [code, detail]})
		return
	if not data is Dictionary:
		_finish({"ok": false, "kind": "bad_json", "message": "Ollama の返答を読めませんでした。"})
		return
	_finish({"ok": true, "kind": "", "message": "", "data": data})


static func offline_text() -> String:
	return "Ollama に接続できません（%s:%d）。\nOllama が起動していないようです。スタートメニューから Ollama を起動するか、play.ps1 から遊びはじめてください。" % [HOST, DEFAULT_PORT]
