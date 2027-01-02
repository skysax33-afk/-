class_name HeroCards
extends RefCounted
## 主人公と依頼の中身を、読みやすいカードにする。入力画面と手帳で共用する。


static func hero_into(v: VBoxContainer, world: WorldData, hero: Dictionary) -> void:
	var sim := Sim.create(world, hero)
	var head := UiKit.hbox(12)
	v.add_child(head)
	head.add_child(UiKit.label(hero["name"], 26, UiKit.TEXT, true))
	var t := UiKit.label(hero["title"], 16, UiKit.GOLD)
	t.size_flags_vertical = Control.SIZE_SHRINK_END
	head.add_child(t)
	v.add_child(UiKit.label("体力 %d　気力 %d　人あたり %d" % [hero["hp_max"], hero["en_max"], hero["influence"]], 17, UiKit.TEXT, true))
	v.add_child(UiKit.para(TextTools.paragraph([hero["looks"], hero["past"], hero["nature"]]), 15, UiKit.DIM))
	_head(v, "能力")
	for a: Dictionary in hero["abilities"]:
		var name := "%s　%s Lv%d" % [a["name"], Rules.effect_name(a["effect"]), a["level"]] if a["name"] != Rules.effect_name(a["effect"]) else "%s Lv%d" % [a["name"], a["level"]]
		_entry(v, name, Rules.ability_text(a["effect"], a["level"], sim.weak("power_toll")), a["quote"], UiKit.GOOD)
	if not hero["weaknesses"].is_empty():
		_head(v, "弱点")
	for a: Dictionary in hero["weaknesses"]:
		var heavy := "（重い）" if int(a["level"]) >= 2 else "（軽い）"
		_entry(v, (a["name"] + "　" if a["name"] != Rules.effect_name(a["effect"]) else "") + Rules.effect_name(a["effect"]) + heavy, Rules.weakness_text(a["effect"], a["level"], world.sound_label()), a["quote"], UiKit.BAD)
	if not hero["on_hold"].is_empty():
		_head(v, "保留した設定")
	for a: Dictionary in hero["on_hold"]:
		var extra := "「%s」に置き換えました。" % Rules.effect_name(a["nearest"]) if a["nearest"] != "" else "今回は効果を持ちません。"
		v.add_child(UiKit.para("「%s」 %s%s" % [a["quote"], a["reason"], extra], 14, UiKit.DIM))
	_head(v, "本人の目的")
	v.add_child(UiKit.para(hero["motive"]["text"], 16))
	v.add_child(UiKit.para("%s ／ %s" % [Rules.motives()[hero["motive"]["kind"]]["name"], world.label(hero["motive"]["about"])], 14, UiKit.DIM))
	for n: String in hero["notes"]:
		v.add_child(UiKit.para("※ " + n, 13, UiKit.DIM))


static func quest_into(v: VBoxContainer, sim: Sim, quest: Dictionary) -> void:
	var w := sim.world
	v.add_child(UiKit.para(quest["title"], 22, UiKit.GOLD, true))
	v.add_child(UiKit.para("依頼主 %s ／ 事件「%s」" % [w.label(quest["giver"]), w.label(quest["incident"])], 14, UiKit.DIM))
	v.add_child(UiKit.para("「%s」" % quest["request"].trim_prefix("「").trim_suffix("」"), 16))
	v.add_child(UiKit.para(quest["link"], 15, UiKit.DIM))
	if quest.get("follows", "") != "":
		for e: Dictionary in sim.events:
			if e["id"] == quest["follows"]:
				v.add_child(UiKit.para("きっかけ　" + String(e["text"]), 14, UiKit.DIM))
	_head(v, "やること")
	for i in quest["steps"].size():
		v.add_child(UiKit.para("%d. %s" % [i + 1, sim.step_label(quest["steps"][i])], 16))
	_head(v, "使えそうな手段")
	for a: Dictionary in quest["approaches"]:
		v.add_child(UiKit.para("%s　%s" % [Rules.effect_name(a["means"]), a["text"]], 15))
	var route: Dictionary = quest["route"]
	v.add_child(UiKit.para("達成できる道を確認済み（およそ%dターン）。鍵になるもの: %s" % [route["turns"], route["hint"] if route["hint"] != "" else "時機を待つこと"], 14, UiKit.GOOD))


static func _head(v: VBoxContainer, text: String) -> void:
	var space := Control.new()
	space.custom_minimum_size.y = 2
	v.add_child(space)
	v.add_child(UiKit.label(text, 16, UiKit.GOLD, true))


static func _entry(v: VBoxContainer, title: String, text: String, quote: String, color: Color) -> void:
	v.add_child(UiKit.para(title, 16, color, true))
	v.add_child(UiKit.para(text, 15))
	v.add_child(UiKit.para("根拠「%s」" % quote, 13, UiKit.DIM))
