class_name ErrorText
extends RefCounted
## 生成の失敗を、原因と次の手が分かる形で見せる


static func into(v: VBoxContainer, title: String, r: Dictionary) -> void:
	v.add_child(UiKit.para(title, 20, UiKit.BAD, true))
	v.add_child(UiKit.para(r["message"], 16))
	var attempts: Array = r.get("attempts", [])
	if r.get("kind", "") != "rejected" or attempts.is_empty():
		return
	v.add_child(UiKit.label("見送った理由", 16, UiKit.GOLD, true))
	for i in attempts.size():
		v.add_child(UiKit.para("%d回目　%s" % [i + 1, " ".join(PackedStringArray(attempts[i]["errors"]))], 14, UiKit.DIM))
