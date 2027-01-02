class_name TextTools
extends RefCounted
## AI やプレイヤーの文章を、ただのデータとして扱うための小道具。


## 全体を囲むかぎかっこを外す。画面では、表示する側がかっこを付ける。
static func unquoted(text: String) -> String:
	return text.trim_prefix("「").trim_suffix("」") if text.begins_with("「") and text.ends_with("」") else text


static func clean(value: Variant, max_length: int) -> String:
	if not (value is String or value is StringName):
		return ""
	var out := ""
	for ch in String(value).strip_edges():
		var code := ch.unicode_at(0)
		if code == 10 or code == 13 or code == 9:
			if not out.ends_with(" "):
				out += " "
		elif code >= 32 and code != 127:
			out += ch
	if out.length() > max_length:
		out = out.left(max_length - 1) + "…"
	return out


## AI の文章を整える。外側のかぎ括弧を外し、字数の上限で途中まで書かれた文は、最後の句点までに切る。
static func sentence(value: Variant, max_length: int) -> String:
	var text := _join_japanese(clean(value, 1000))
	while text.length() > 2 and text.begins_with("「") and text.ends_with("」") and not "」" in text.substr(1, text.length() - 2).trim_prefix("「").trim_suffix("」"):
		text = text.substr(1, text.length() - 2)
	var cut := -1
	for i in mini(text.length(), max_length):
		if text[i] in "。！？!?" and (i + 1 >= text.length() or not text[i + 1] in "」』"):
			cut = i
	if text.length() > max_length or (text != "" and not text[-1] in "。！？!?…」』）"):
		if cut >= 7:
			return text.left(cut + 1)
		if text.length() > max_length:
			return text.left(max_length - 1) + "…"
	return text


## 文をつないで、ひとつの段落にする。句点のない文には句点を足す。
static func paragraph(parts: Array) -> String:
	var out := ""
	for part: String in parts:
		out += part if part == "" or part[-1] in "。！？!?…" else part + "。"
	return out


## 日本語の文字にはさまれた余分な空白を詰める
static func _join_japanese(text: String) -> String:
	var out := ""
	for i in text.length():
		if text[i] == " " and i > 0 and i + 1 < text.length() and text.unicode_at(i - 1) >= 0x3001 and text.unicode_at(i + 1) >= 0x3001:
			continue
		out += text[i]
	return out


## 名前や見出しとして使えるか。英字の ID がそのまま入ったものをはじく。
static func label_or(value: Variant, max_length: int, fallback: String) -> String:
	var text := clean(value, max_length)
	var latin := 0
	var japanese := false
	for ch in text:
		var code := ch.to_lower().unicode_at(0)
		if code >= 0x61 and code <= 0x7A or ch == "_":
			latin += 1
		elif code >= 0x3041 and code <= 0x9FFF:
			japanese = true
	return text if japanese and latin < 3 else fallback


## かなを含む文か。中国語や英語だけの出力をはじく。
static func is_japanese(text: String) -> bool:
	if text.length() < 2:
		return false
	var kana := 0
	for ch in text:
		var code := ch.unicode_at(0)
		if code >= 0x3041 and code <= 0x30FF:
			kana += 1
		elif code >= 0xAC00 and code <= 0xD7A3 or code >= 0x0400 and code <= 0x04FF:
			return false
	return kana >= maxi(1, int(text.length() * 0.12))


static func normalize(text: String) -> String:
	var out := ""
	for ch in text:
		if not ch in " 　、。，．,.「」『』・…！？!?\n\r\t\"'":
			out += ch
	return out


## 引用がもとの文章に基づくか。活用の違いなどを許すため、2文字の並びの一致率で見る。
static func is_grounded(quote: String, source: String) -> bool:
	var q := normalize(quote)
	var s := normalize(source)
	if q.length() < 2:
		return false
	if s.contains(q):
		return true
	var hit := 0
	for i in q.length() - 1:
		if s.contains(q.substr(i, 2)):
			hit += 1
	return hit / float(q.length() - 1) >= 0.6


## 2つの文に共通する、2文字の並びの数。似た話題かどうかの目安。
static func shared_pairs(a: String, b: String) -> int:
	var x := normalize(a)
	var y := normalize(b)
	var seen := {}
	for i in x.length() - 1:
		var pair := x.substr(i, 2)
		if y.contains(pair):
			seen[pair] = true
	return seen.size()


## RichTextLabel に AI の文章を入れるときの無害化
static func bb(text: String) -> String:
	return text.replace("[", "[lb]")
