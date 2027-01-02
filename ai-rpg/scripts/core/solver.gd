class_name Solver
extends RefCounted
## クエストが達成できるかを、プレイと同じルールで確かめる。
## 見張りの巡回・鐘や潮の周期・気力まで含めて幅優先探索し、見つけた手順を Sim の複製で実際に実行する。
## つまり ok が返ったときは「その手順で最後まで行けた」ことが確認済み。

const MAX_ROUNDS := 60
## 行き詰まったとき、ひとつ前の手順への出発を遅らせて試し直す回数と、1回ごとに延ばす待ち時間
const MAX_DELAYS := 5
const DELAY_TURNS := 4


## 到達範囲の探索結果
class Nav:
	extends RefCounted
	var tile := PackedInt32Array()     ## ノード -> マス
	var parent := PackedInt32Array()
	var code := PackedInt32Array()     ## 0 待つ / 1-4 移動 / 5-8 疾走 / 9 影渡り
	var first := PackedInt32Array()    ## マス -> そこに最初に「動ける状態で」着いたノード（-1 は未到達）
	var goal := -1


## いまの状態から歩いて行ける範囲を調べる。goal（1 のマス）に着いたら打ち切る。
static func explore(sim: Sim, goal: PackedByteArray) -> Nav:
	var w := sim.world
	var n := w.size
	var t_len := w.period
	var width := w.width
	var nav := Nav.new()
	nav.first.resize(n)
	nav.first.fill(-1)

	# 位相によらない性質をマスごとに前計算する
	var water_varies: bool = w.cycle.get("high_water", false) and not sim.cycle_off()
	var ph_low := -1
	var ph_high := -1
	for ph in t_len:
		if sim.high_water(ph):
			ph_high = ph
		else:
			ph_low = ph
	if ph_low == -1:
		ph_low = ph_high
	var open_low := PackedByteArray()
	var open_high := PackedByteArray()
	var swim_low := PackedByteArray()
	var swim_high := PackedByteArray()
	var climb := PackedByteArray()
	var bright := PackedByteArray()
	var zone_bad := PackedByteArray()
	var loud := PackedByteArray()
	var wash := PackedByteArray()
	for arr: PackedByteArray in [open_low, open_high, swim_low, swim_high, climb, bright, zone_bad, loud, wash]:
		arr.resize(n)
	var can_swim := not sim.effect_source("swim").is_empty()
	for i in n:
		var c := w.cell(i)
		var t := w.tiles[i]
		open_low[i] = 1 if sim.block_reason(c, ph_low) == "" else 0
		open_high[i] = (1 if sim.block_reason(c, ph_high) == "" else 0) if water_varies else open_low[i]
		swim_low[i] = 1 if t == "water" else 0
		swim_high[i] = 1 if t == "water" or t == "tidal" else 0
		climb[i] = 1 if t == "climb" else 0
		bright[i] = 1 if t == "bright" else 0
		wash[i] = 1 if t == "tidal" and not can_swim else 0
		zone_bad[i] = 1 if sim.offence(c, ph_low, false)["why"] != "" else 0
		loud[i] = 0 if w.is_silent(c) else 1
	var high := PackedByteArray()
	var halt := PackedByteArray()
	var frozen := PackedByteArray()
	high.resize(t_len)
	halt.resize(t_len)
	frozen.resize(t_len)
	var loud_cell := Vector2i(-1, -1)
	for i in n:
		if loud[i] == 1:
			loud_cell = w.cell(i)
			break
	for ph in t_len:
		high[ph] = 1 if sim.high_water(ph) else 0
		halt[ph] = 1 if w.cycle.get("halt_law", false) and sim.cycle_active(ph) else 0
		frozen[ph] = 1 if loud_cell.x >= 0 and sim.is_frozen(loud_cell, ph) else 0
	var seen := sim.seen_table()
	var swim_cost := Rules.ability_value("swim", int(sim.effect_source("swim").get("level", 0)), "enter")
	var climb_cost := Rules.ability_value("climb", int(sim.effect_source("climb").get("level", 0)), "enter") + (1 if sim.weak("slow") > 0 else 0)
	var bright_cost := sim.weak("light_averse")
	var ticks := sim.move_ticks()
	var dash_range := sim.dash_range()
	var dash_cost := sim.skill_cost("dash")
	var step_range := Rules.ability_value("shadow_step", sim.own_level("shadow_step"), "range")
	var step_cost := sim.skill_cost("shadow_step")
	var jumps: Dictionary = {}
	if step_range > 0:
		for i in n:
			if w.tiles[i] == "shadow":
				var list := PackedInt32Array()
				for c in sim.shadow_targets(w.cell(i)):
					list.append(w.index(c))
				jumps[i] = list
	var deltas: PackedInt32Array = [-width, 1, width, -1]
	var en_cap := sim.en_max()

	var node_en := PackedInt32Array()
	var best := PackedInt32Array()
	best.resize(t_len * n)
	best.fill(-1)
	var start_i := w.index(sim.pos)
	nav.tile.append(start_i)
	nav.parent.append(-1)
	nav.code.append(0)
	node_en.append(sim.en)
	best[(sim.turn % t_len) * n + start_i] = sim.en
	var layer := PackedInt32Array([0])
	var later := PackedInt32Array()     # 2ターンかかる移動の着地点
	var turn := sim.turn
	while not layer.is_empty() or not later.is_empty():
		var ph := turn % t_len
		for node in layer:
			var i := nav.tile[node]
			if nav.first[i] == -1 and not (frozen[ph] == 1 and loud[i] == 1):
				nav.first[i] = node
				if goal[i] == 1:
					nav.goal = node
					return nav
		var ph1 := (turn + 1) % t_len
		var ph2 := (turn + 2) % t_len
		var regen1 := 1 if (turn + 1) % Rules.REGEN_EVERY == 0 else 0
		var regen2 := 1 if (turn + 2) % Rules.REGEN_EVERY == 0 else 0
		var next := later
		later = PackedInt32Array()
		for node in layer:
			var i := nav.tile[node]
			var e := node_en[node]
			# 気力の多い到着が同じ位相にあれば、こちらは調べなくてよい
			if best[ph * n + i] > e:
				continue
			# その場で1ターン過ごせるか（待つ／遅い移動の前半）
			var stay_ok := not (seen[ph1 * n + i] == 1 and zone_bad[i] == 1) and not (wash[i] == 1 and high[ph1] == 1)
			if stay_ok:
				var e1 := mini(e + regen1, en_cap)
				var key := ph1 * n + i
				if best[key] < e1:
					best[key] = e1
					next.append(nav.tile.size())
					nav.tile.append(i)
					nav.parent.append(node)
					nav.code.append(0)
					node_en.append(e1)
			if frozen[ph] == 1 and loud[i] == 1:
				continue
			if ticks == 1 or stay_ok:
				var php := ph1 if ticks == 1 else ph2
				var open := open_high if high[php] == 1 else open_low
				var swim := swim_high if high[php] == 1 else swim_low
				for d in 4:
					var j := i + deltas[d]
					if j < 0 or j >= n or open[j] == 0:
						continue
					var cost := 0
					if swim[j] == 1:
						if swim[i] == 0:
							cost = swim_cost
					elif climb[j] == 1:
						if climb[i] == 0:
							cost = climb_cost
					elif bright[j] == 1:
						cost = bright_cost
					if cost > e:
						continue
					if seen[php * n + j] == 1 and (zone_bad[j] == 1 or (halt[php] == 1 and loud[j] == 1)):
						continue
					var e2 := mini(e - cost + regen1, en_cap)
					if ticks == 2:
						e2 = mini(e2 + regen2, en_cap)
					var key := php * n + j
					if best[key] >= e2:
						continue
					best[key] = e2
					var id := nav.tile.size()
					nav.tile.append(j)
					nav.parent.append(node)
					nav.code.append(1 + d)
					node_en.append(e2)
					if ticks == 1:
						next.append(id)
					else:
						later.append(id)
			if bright_cost > 0 and bright[i] == 1:
				continue   # 光が苦手なら、明るいマスでは技を使えない
			if dash_range > 0 and e >= dash_cost:
				var open := open_high if high[ph1] == 1 else open_low
				var swim := swim_high if high[ph1] == 1 else swim_low
				for d in 4:
					# Sim.dash_target と同じ規則（気力を払うマスの手前で止まる）
					var j := i
					for k in dash_range:
						var q := j + deltas[d]
						if q < 0 or q >= n or open[q] == 0:
							break
						if (swim[q] == 1 and swim[j] == 0 and swim_cost > 0) or (swim[q] == 0 and climb[q] == 1 and climb[j] == 0 and climb_cost > 0) or (bright[q] == 1 and bright_cost > 0):
							break
						j = q
					if j != i:
						_jump(nav, node_en, best, next, node, j, 5 + d, mini(e - dash_cost + regen1, en_cap), ph1, n, seen, zone_bad, halt, loud, wash, high)
			if step_range > 0 and e >= step_cost and jumps.has(i):
				for j: int in jumps[i]:
					_jump(nav, node_en, best, next, node, j, 9, mini(e - step_cost + regen1, en_cap), ph1, n, seen, zone_bad, halt, loud, wash, high)
		layer = next
		turn += 1
	return nav


static func _jump(nav: Nav, node_en: PackedInt32Array, best: PackedInt32Array, next: PackedInt32Array, node: int, j: int, code: int, e: int, ph: int, n: int, seen: PackedByteArray, zone_bad: PackedByteArray, halt: PackedByteArray, loud: PackedByteArray, wash: PackedByteArray, high: PackedByteArray) -> void:
	if seen[ph * n + j] == 1 and (zone_bad[j] == 1 or (halt[ph] == 1 and loud[j] == 1)):
		return
	if wash[j] == 1 and high[ph] == 1:
		return
	var key := ph * n + j
	if best[key] >= e:
		return
	best[key] = e
	next.append(nav.tile.size())
	nav.tile.append(j)
	nav.parent.append(node)
	nav.code.append(code)
	node_en.append(e)


static func path_to(sim: Sim, nav: Nav, node: int) -> Array[Dictionary]:
	var list: Array[Dictionary] = []
	while nav.parent[node] != -1:
		var code := nav.code[node]
		if code == 0:
			list.append({"a": "wait"})
		elif code <= 4:
			var d := Sim.DIRS[code - 1]
			list.append({"a": "move", "d": [d.x, d.y]})
		elif code <= 8:
			var d := Sim.DIRS[code - 5]
			list.append({"a": "dash", "d": [d.x, d.y]})
		else:
			var c := sim.world.cell(nav.tile[node])
			list.append({"a": "shadow", "to": [c.x, c.y]})
		node = nav.parent[node]
	list.reverse()
	return list


## 行動が届くマスに印をつける
static func _mark_reach(sim: Sim, action: Dictionary, mask: PackedByteArray) -> void:
	var w := sim.world
	if action["a"] == "reach":
		for i in w.size:
			if w.zone_at(w.cell(i)).get("id", "") == action["id"]:
				mask[i] = 1
		return
	var centers: Array = w.gate_by_id(action["id"])["cells"] if action["a"] == "open" else [sim.target_cell(action)]
	for c: Vector2i in centers:
		if action["a"] == "pick":
			mask[w.index(c)] = 1
		for d in Sim.DIRS:
			if w.inside(c + d):
				mask[w.index(c + d)] = 1


## 手順を達成する行動。アイテムは、落ちているか誰かが持っているかで変わる。
static func step_action(sim: Sim, s: Dictionary) -> Dictionary:
	match s["type"]:
		"reach":
			return {"a": "reach", "id": s["location"]}
		"obtain":
			return {"a": "pick" if sim.item_state[s["item"]] == "map" else "ask", "id": s["item"]}
		"deliver":
			return {"a": "give", "id": s["item"], "npc": s["npc"]}
		"inspect":
			return {"a": "inspect", "id": s["feature"]}
	return {"a": s["type"], "id": s["npc"]}


## 直接の目的ではないが、道や信頼を開く行動。allowed が空でなければその中だけに絞り、banned は使わない。
static func enabling(sim: Sim, allowed: Dictionary, banned: Dictionary = {}) -> Array[Dictionary]:
	var list: Array[Dictionary] = []
	var w := sim.world
	for gate in w.gates:
		list.append({"a": "open", "id": gate["id"], "need": "gate:" + String(gate["id"])})
	for item_id: String in w.items:
		if sim.item_state[item_id] == "map":
			list.append({"a": "pick", "id": item_id, "need": "item:" + item_id})
		elif sim.item_state[item_id] == "npc":
			list.append({"a": "ask", "id": item_id, "need": "item:" + item_id})
	for npc_id: String in w.npcs:
		var st: Dictionary = sim.npc_state[npc_id]
		if not st["talked"]:
			list.append({"a": "talk", "id": npc_id, "need": "trust:" + npc_id})
		if not st["persuaded"]:
			list.append({"a": "persuade", "id": npc_id, "need": "trust:" + npc_id})
		# 薬は減るので、能力で治せるときだけ
		if int(st["ill"]) > 0 and Rules.ability_value("heal", sim.own_level("heal"), "power") >= int(st["ill"]) and sim.en >= sim.skill_cost("heal"):
			list.append({"a": "treat", "id": npc_id, "need": "trust:" + npc_id})
	return list.filter(func(a: Dictionary) -> bool:
		if not allowed.is_empty() and not allowed.has(a["need"]):
			return false
		return not banned.has(a["need"]) and sim.act_block(a) == "")


## クエストの残りを最後まで解く。{ok, plan, turns, usage, why, at_step} を返す。
## 道具だけで済む道が先に見つかったときは、主人公の能力を使う道も探し、大回りでなければそちらを返す。
static func solve(from: Sim) -> Dictionary:
	var best := _refined(from, {})
	if not best["ok"] or powers_in(best["usage"]).size() > 0 or from.hero.get("abilities", []).is_empty():
		return best
	var banned := {}
	for key: String in best["usage"]:
		if key.begins_with("item:") and from.world.items[key.get_slice(":", 1)]["kind"] in ["tool", "key", "permit", "disguise"]:
			banned[key] = true
	if banned.is_empty():
		return best
	var other := _refined(from, banned)
	if other["ok"] and powers_in(other["usage"]).size() > 0 and other["turns"] <= best["turns"] * 1.5:
		return other
	return best


## 使った手段のうち、主人公自身の能力
static func powers_in(used: Dictionary) -> Array:
	var list: Array = []
	for key: String in used:
		if key.begins_with("effect:"):
			list.append(key.get_slice(":", 1))
	return list


static func _refined(from: Sim, banned: Dictionary) -> Dictionary:
	var first := _attempt(from, {}, banned)
	if not first["ok"]:
		return first
	# 寄り道を除くため、実際に効いた手段だけに絞ってもう一度解く
	var allowed: Dictionary = {"-": true}
	for key: String in first["usage"]:
		allowed[key] = true
	var second := _attempt(from, allowed, banned)
	return second if second["ok"] and second["turns"] <= first["turns"] else first


static func _attempt(from: Sim, allowed: Dictionary, banned: Dictionary) -> Dictionary:
	var sim := from.clone()
	var plan: Array[Dictionary] = []
	var start_turn := sim.turn
	var caught_before := sim.caught_count
	var depart := {}       # ひとつ前の手順へ出発した時点の {step, sim, plan}
	var delays := 0
	for round_no in MAX_ROUNDS:
		if sim.quest_phase != "active":
			break
		var target := step_action(sim, sim.current_step())
		var mask := PackedByteArray()
		mask.resize(sim.world.size)
		var ready: bool = target["a"] == "reach" or sim.act_block(target) == ""
		if ready:
			_mark_reach(sim, target, mask)
		var nav := explore(sim, mask)
		var node := nav.goal
		var action := target
		if node == -1:
			# 目的に手が届かない。道を開く行動のうち、いちばん早く着けるものを選ぶ
			for option in enabling(sim, allowed, banned):
				var reach := PackedByteArray()
				reach.resize(sim.world.size)
				_mark_reach(sim, option, reach)
				for i in sim.world.size:
					if reach[i] == 1 and nav.first[i] != -1 and (node == -1 or nav.first[i] < node):
						node = nav.first[i]
						action = option
		if node == -1:
			# 着いた時刻が悪く、見張りに挟まれただけかもしれない。出発を遅らせて着く時刻をずらす
			delays += 1
			if depart.is_empty() or delays > MAX_DELAYS:
				return _failed(sim, plan, _explain(sim, target, ready))
			var retry: Sim = depart["sim"].clone()
			var retry_plan: Array[Dictionary] = depart["plan"].duplicate()
			for k in DELAY_TURNS * delays:
				retry.act({"a": "wait"})
				retry_plan.append({"a": "wait"})
			if retry.caught_count != caught_before:
				return _failed(sim, plan, _explain(sim, target, ready))
			sim = retry
			plan = retry_plan
			continue
		var leg := {"step": sim.step, "sim": sim.clone(), "plan": plan.duplicate()}
		var todo := path_to(sim, nav, node)
		if action["a"] != "reach":
			var clean := action.duplicate()
			clean.erase("need")
			todo.append(clean)
		for a in todo:
			var result := sim.act(a)
			if not result["ok"] or sim.caught_count != caught_before:
				return _failed(sim, plan, "経路の再現に失敗: %s %s" % [a, result["why"]])
			plan.append(a)
		if sim.step != leg["step"] and depart.get("step", -1) != leg["step"]:
			depart = leg
			delays = 0
	if sim.quest_phase != "choice":
		return _failed(sim, plan, "手順が多すぎて確かめきれません")
	return {"ok": true, "plan": plan, "turns": sim.turn - start_turn, "usage": sim.usage, "at_step": sim.step, "why": ""}


static func _failed(sim: Sim, plan: Array[Dictionary], why: String) -> Dictionary:
	return {"ok": false, "plan": plan, "turns": 0, "usage": sim.usage, "at_step": sim.step, "why": why}


static func _explain(sim: Sim, target: Dictionary, ready: bool) -> String:
	var label := sim.step_label(sim.current_step())
	if not ready:
		return "「%s」ができない: %s" % [label, sim.act_block(target)]
	return "「%s」の場所まで行ける経路がない" % label


## いまの主人公が使える場所・人・物を調べる。生成AIに渡す候補を絞るために使う。
static func survey(from: Sim) -> Dictionary:
	var sim := from.clone()
	sim.quest_phase = "none"
	var nothing := PackedByteArray()
	nothing.resize(sim.world.size)
	var nav: Nav
	for round_no in 12:
		nav = explore(sim, nothing)
		var changed := false
		for option in enabling(sim, {}):
			var reach := PackedByteArray()
			reach.resize(sim.world.size)
			_mark_reach(sim, option, reach)
			for i in sim.world.size:
				if reach[i] == 1 and nav.first[i] != -1:
					# 候補調べなので歩かずに適用する。確実な判定は solve() が行う
					var home := sim.pos
					sim.pos = sim.world.cell(i)
					var turn := sim.turn
					while sim.is_frozen(sim.pos, sim.phase()):
						sim.turn += 1
					if sim.act(option)["ok"]:
						changed = true
					sim.turn = turn
					sim.pos = home
					break
		if not changed:
			break
	var out := {"locations": [], "npcs": [], "items": [], "features": [], "persuade": [], "treat": []}
	var can := func(action: Dictionary) -> bool:
		if action["a"] != "reach" and sim.act_block(action) != "":
			return false
		var reach := PackedByteArray()
		reach.resize(sim.world.size)
		_mark_reach(sim, action, reach)
		for i in sim.world.size:
			if reach[i] == 1 and nav.first[i] != -1:
				return true
		return false
	for z in sim.world.zones:
		if can.call({"a": "reach", "id": z["id"]}):
			out["locations"].append(z["id"])
	for npc_id: String in sim.world.npcs:
		if can.call({"a": "talk", "id": npc_id}):
			out["npcs"].append(npc_id)
		if can.call({"a": "persuade", "id": npc_id}):
			out["persuade"].append(npc_id)
		if int(from.npc_state[npc_id]["ill"]) > 0 and (int(sim.npc_state[npc_id]["ill"]) == 0 or can.call({"a": "treat", "id": npc_id})):
			out["treat"].append(npc_id)
	for item_id: String in sim.world.items:
		if sim.item_state[item_id] == "hero":
			out["items"].append(item_id)
	for feature_id: String in sim.world.features:
		if can.call({"a": "inspect", "id": feature_id}):
			out["features"].append(feature_id)
	return out
