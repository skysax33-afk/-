class_name TextTools
extends RefCounted
## AI やプレイヤーの文章を、ただのデータとして扱うための小道具。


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


## RichTextLabel に AI の文章を入れるときの無害化
static func bb(text: String) -> String:
	return text.replace("[", "[lb]")
