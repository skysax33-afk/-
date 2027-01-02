class_name Samples
extends RefCounted
## 模擬サーバーが返す見本（AI が返す形と同じ JSON）


static func shadow_text() -> String:
	return "名はカゲリ。影から影に渡れるけど、鐘を聞くと動けなくなる。妹の行方の真相を探している。痩せた黒髪の若者で、人と話すのは苦手。"


static func shadow_hero() -> Dictionary:
	return {
		"name": "カゲリ", "title": "影渡りの若者", "looks": "痩せた黒髪の若者。", "past": "幼いころに妹と引き離され、行方を追ってきた。", "nature": "口数は少ないが、約束は必ず守る。",
		"abilities": [{"quote": "影から影に渡れる", "effect": "shadow_step", "level": 2, "name": "影渡り", "how": "影に沈み、別の影から抜け出す。"}],
		"weaknesses": [
			{"quote": "鐘を聞くと動けなくなる", "effect": "sound_freeze", "level": 2, "name": "鐘すくみ", "how": "鐘の音で体が固まる。"},
			{"quote": "人と話すのは苦手", "effect": "poor_speech", "level": 1, "name": "口下手", "how": "言葉がうまく出ない。"}],
		"on_hold": [], "body": 2, "mind": 5, "social": 1,
		"motive": {"kind": "truth", "about": "silent_ringer", "text": "消えた鐘撞きの裁きを調べ、妹が連れていかれた真相にたどり着きたい。"},
	}


static func shadow_quest() -> Dictionary:
	return {
		"incident": "silent_ringer", "title": "抜かれた裁きの一枚", "giver": "mina",
		"request": "ねえ、あんた影みたいに動けるんだって？　記録庫の台帳に、オドの裁きの秘密があるらしいんだ。見てきてくれない？",
		"link": "オドを裁いた記録には、妹を連れ去った夜番の名も残っているかもしれない。",
		"steps": [
			{"type": "obtain", "item": "bell_ledger", "text": "記録庫で台帳を手に入れる"},
			{"type": "inspect", "feature": "court_shelf", "text": "裁きの棚を調べる"},
			{"type": "talk", "npc": "mina", "text": "ミナに知らせる"}],
		"approaches": [{"means": "shadow_step", "text": "検問の脇の影から、中庭の影へ渡れば門を通らずに済む。"}],
		"lines": [{"npc": "mina", "line": "しっ、声が大きいよ。……で、何が書いてあったの？"}, {"npc": "iselle", "line": "その棚は……いえ、私は何も見ていません。"}],
		"choices": [{"outcome": "publish_truth", "text": "台帳の写しを広場に貼り出す"}, {"outcome": "silence_bell", "text": "証拠を盾に、大鐘を止めさせる"}],
	}


static func next_quest(event_id: String) -> Dictionary:
	return {
		"incident": "silent_ringer", "follows": event_id, "title": "牢の奥の声", "giver": "toma",
		"request": "台帳の件は聞いた。オドの爺さんは石牢で熱を出してる。薬を届けて、話を聞いてきてくれ。",
		"link": "オドは、妹が連れていかれた夜に鐘を打っていた。",
		"steps": [{"type": "treat", "npc": "odo", "text": "オドの熱をさます"}, {"type": "obtain", "item": "prisoner_letter", "text": "壁の隙間の手紙を探す"}],
		"approaches": [{"means": "shadow_step", "text": "影を継いで中庭を抜ける。"}],
		"lines": [{"npc": "odo", "line": "あの夜の鐘は……わしでは、ない。"}, {"npc": "toma", "line": "縄なら貸す。落とすなよ。"}],
		"choices": [{"outcome": "free_prisoner", "text": "オドを牢から連れ出す"}, {"outcome": "deal_with_watch", "text": "夜警長に手紙を渡して手を打つ"}],
	}


static func guard_text() -> String:
	return "元夜警の副長バルド。四十過ぎの大男で、今も夜警に顔が利く。腕力は誰にも負けないが、古傷で足が悪い。奪われた名誉を取り戻したい。"


static func guard_hero() -> Dictionary:
	return {
		"name": "バルド", "title": "元夜警の副長", "looks": "肩幅の広い大男。", "past": "夜警隊の副長だったが、罪を着せられて追われた。", "nature": "頑固だが面倒見がよい。",
		"abilities": [
			{"quote": "今も夜警に顔が利く", "effect": "authority", "level": 2, "name": "副長の顔", "how": "昔の部下が道をあける。"},
			{"quote": "腕力は誰にも負けない", "effect": "force", "level": 3, "name": "剛腕", "how": "格子もこじ開ける。"}],
		"weaknesses": [{"quote": "古傷で足が悪い", "effect": "slow", "level": 2, "name": "古傷の足", "how": "一歩が重い。"}],
		"on_hold": [], "body": 5, "mind": 2, "social": 3,
		"motive": {"kind": "reclaim", "about": "rook", "text": "夜警長ルークの前で潔白を示し、副長としての名誉を取り戻したい。"},
	}


static func guard_quest() -> Dictionary:
	return {
		"incident": "extra_toll", "title": "副長の名にかけて", "giver": "toma",
		"request": "副長、あんたの罪は濡れ衣だ。鐘の舌の欠片を取ってきてくれ。職人の目で見れば、すり替えの証になる。",
		"link": "欠片は、バルドに罪を着せた者が鐘をすり替えた証拠になる。",
		"steps": [{"type": "obtain", "item": "clapper_shard", "text": "大鐘楼で欠片を拾う"}, {"type": "deliver", "item": "clapper_shard", "npc": "toma", "text": "トマに欠片を見せる"}],
		"approaches": [{"means": "authority", "text": "顔なじみの検問を正面から通る。"}],
		"lines": [{"npc": "rook", "line": "副長……その欠片を、どこで。"}, {"npc": "toma", "line": "頼んだぜ、副長。"}],
		"choices": [{"outcome": "deal_with_watch", "text": "ルークと手を組み、内々に正す"}, {"outcome": "publish_truth", "text": "広場で濡れ衣を晴らす"}],
	}
