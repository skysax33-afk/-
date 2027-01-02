class_name MockOllama
extends Node
## テスト用の模擬 Ollama。決めた返答を順に返す。実モデルの代わりではなく、異常系の再現に使う。

var port := 11999
var models: Array = ["qwen3.5:4b"]
## 返答の待ち行列。{content: Dictionary/String, code, error, delay, hang, drop}
var queue: Array = []
var requests: Array = []      ## 受け取った /api/chat の本文
var closed_early := 0         ## 返答前に切断された回数（取り消しの確認用）
var _server := TCPServer.new()
var _open: Array = []


func start() -> Error:
	return _server.listen(port, "127.0.0.1")


func stop() -> void:
	_server.stop()
	for c: Dictionary in _open:
		c["peer"].disconnect_from_host()
	_open.clear()


func _process(_delta: float) -> void:
	while _server.is_listening() and _server.is_connection_available():
		_open.append({"peer": _server.take_connection(), "buf": PackedByteArray(), "due": -1.0, "reply": {}})
	for c: Dictionary in _open.duplicate():
		var peer: StreamPeerTCP = c["peer"]
		peer.poll()
		if peer.get_status() != StreamPeerTCP.STATUS_CONNECTED:
			if c["due"] >= 0 or c["reply"].get("hang", false):
				closed_early += 1
			_open.erase(c)
			continue
		var n := peer.get_available_bytes()
		if n > 0:
			c["buf"].append_array(peer.get_data(n)[1])
			_try_parse(c)
		if c["due"] >= 0 and Time.get_ticks_msec() / 1000.0 >= c["due"]:
			_respond(c)


func _try_parse(c: Dictionary) -> void:
	var text: String = c["buf"].get_string_from_utf8()
	var head := text.find("\r\n\r\n")
	if head == -1:
		return
	var length := 0
	for line in text.left(head).split("\r\n"):
		if line.to_lower().begins_with("content-length:"):
			length = int(line.get_slice(":", 1))
	if c["buf"].size() < text.left(head + 4).to_utf8_buffer().size() + length:
		return
	var now := Time.get_ticks_msec() / 1000.0
	if text.begins_with("GET /api/tags"):
		c["reply"] = {"json": {"models": models.map(func(m: Variant) -> Dictionary: return m if m is Dictionary else {"name": m})}}
		c["due"] = now
		return
	requests.append(JSON.parse_string(text.substr(head + 4)))
	var r: Dictionary = queue.pop_front() if not queue.is_empty() else {"code": 500, "error": "mock queue is empty"}
	c["reply"] = r
	if not r.get("hang", false):
		c["due"] = now + float(r.get("delay", 0.0))


## 依頼の見本を、実モデルが返すのと同じ opening・key_step・closing の形に分ける
static func _split_steps(content: Variant) -> Variant:
	if not content is Dictionary or not content.get("steps") is Array or content["steps"].size() < 2:
		return content
	var out: Dictionary = content.duplicate(true)
	var steps: Array = out["steps"]
	out.erase("steps")
	var at := 1 if steps.size() < 4 else 2
	out["opening"] = steps.slice(0, at)
	out["key_step"] = steps[at]
	out["closing"] = steps.slice(at + 1)
	return out


func _respond(c: Dictionary) -> void:
	var r: Dictionary = c["reply"]
	var peer: StreamPeerTCP = c["peer"]
	if not r.get("drop", false):
		var body: Dictionary = r.get("json", {})
		if r.has("error"):
			body = {"error": r["error"]}
		elif r.has("content"):
			var content: Variant = _split_steps(r["content"])
			body = {"message": {"role": "assistant", "content": content if content is String else JSON.stringify(content, "", false)}, "done": true, "done_reason": r.get("done_reason", "stop"), "eval_count": 1, "total_duration": 1000000}
		var bytes := JSON.stringify(body).to_utf8_buffer()
		peer.put_data(("HTTP/1.1 %d X\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: %d\r\nConnection: close\r\n\r\n" % [int(r.get("code", 200)), bytes.size()]).to_utf8_buffer())
		peer.put_data(bytes)
	c["due"] = -1.0
	c["reply"] = {}
	_open.erase(c)
	# 送り終わるまで少し残してから閉じる
	get_tree().create_timer(0.2).timeout.connect(peer.disconnect_from_host)
