class_name Sprites
extends RefCounted
## 文字で描いたドット絵からテクスチャを作る。画像素材は使わない。

const FRONT: PackedStringArray = [
	"....HHHH....", "...HHHHHH...", "..HHHHHHHH..", "..HHSSSSHH..", "..HSESSESH..", "...SSSSSS...",
	"....SSSS....", "...CCCCCC...", "..CCCDDCCC..", "..CCCDDCCC..", "..SCCCCCCS..", "...CCCCCC...", "...DD..DD...", "...BB..BB..."]
const BACK: PackedStringArray = [
	"....HHHH....", "...HHHHHH...", "..HHHHHHHH..", "..HHHHHHHH..", "..HHHHHHHH..", "...HHHHHH...",
	"....HHHH....", "...CCCCCC...", "..CCCCCCCC..", "..CCDDDDCC..", "..SCCCCCCS..", "...CCCCCC...", "...DD..DD...", "...BB..BB..."]
const SIDE: PackedStringArray = [
	"....HHHH....", "...HHHHHH...", "..HHHHHHH...", "..HHHSSSS...", "..HHSSSES...", "...HSSSSS...",
	"....SSSS....", "....CCCC....", "...CCDCCC...", "...CCDCCC...", "...CCDSCC...", "....CCCC....", "....DDDD....", "....BB.BB..."]
const GUARD: PackedStringArray = [
	"....MMMM....", "...MMMMMM...", "..MMMMMMMM..", "..MMMMMMMM..", "..MSESSESM..", "...SSSSSS...",
	"....SSSS....", "..MCCCCCCM..", "..CCCMMCCC..", "..CCCMMCCC..", "..SCCCCCCS..", "...CCCCCC...", "...DD..DD...", "...BB..BB..."]
const ICONS := {
	"bell": [".....GG.....", "....GGGG....", "...GGYYGG...", "...GYYGGG...", "..GGYGGGGG..", "..GYYGGGGG..", "..GYGGGGGG..", "..GYGGGGGG..", ".GGGGGGGGGG.", ".KKKKKKKKKK.", ".....GG.....", ".....KK....."],
	"shelf": ["WWWWWWWWWWWW", "WRRBGRRBGBRW", "WRRBGRRBGBRW", "WRRBGRRBGBRW", "WWWWWWWWWWWW", "WBGRRBRGGBBW", "WBGRRBRGGBBW", "WBGRRBRGGBBW", "WWWWWWWWWWWW", "WGBBRRGBRRGW", "WGBBRRGBRRGW", "WWWWWWWWWWWW"],
	"board": ["............", ".WWWWWWWWWW.", ".WPPPWPPPPW.", ".WPKPWPKKPW.", ".WPPPWPPPPW.", ".WWWWWPKKPW.", ".WPPPWPPPPW.", ".WWWWWWWWWW.", "...WW..WW...", "...WW..WW...", "...WW..WW...", "............"],
	"stone": ["............", "....LLLL....", "...LLLLLL...", "..LLLMMLLL..", "..LLMLLMLL..", "..LLMLLMLL..", "..LLLMMLLL..", "..LLLMMLLL..", "..LLLLLLLL..", ".KLLLLLLLLK.", ".KKKKKKKKKK.", "............"],
	"mold": ["............", "............", "..WWWWWWWW..", "..WKKKKKKW..", "..WKGGGGKW..", "..WKGYYGKW..", "..WKGYYGKW..", "..WKGGGGKW..", "..WKKGGKKW..", "..WWWWWWWW..", "..W......W..", "............"],
	"valve": ["....RRRR....", "..RR.RR.RR..", ".R...RR...R.", ".R...RR...R.", "R.RRRLLRRR.R", "R.RRRLLRRR.R", ".R...RR...R.", ".R...RR...R.", "..RR.RR.RR..", "....RRRR....", ".....LL.....", "....LLLL...."],
	"permit": ["............", "............", "..PPPPPPPP..", "..PKKKKPPP..", "..PPPPPPPP..", "..PKKKPRRP..", "..PPPPPRRP..", "..PPPPPPPP..", "............"],
	"disguise": ["............", "....BBBB....", "..BBBKKBBB..", "..BBBBBBBB..", "..BBBYYBBB..", "...BBBBBB...", "...BBBBBB...", "..BBBBBBBB..", "............"],
	"tool": ["............", "...LL..LL...", "...LLLLLL...", "....LLLL....", ".....WW.....", ".....WW.....", ".....WW.....", ".....WW.....", "............"],
	"key": ["............", "...YYY......", "..Y...Y.....", "..Y...YYYYY.", "..Y...Y.Y.Y.", "...YYY......", "............"],
	"medicine": ["............", ".....WW.....", "....LLLL....", "....LRRL....", "...LRRRRL...", "...LRRRRL...", "...LLLLLL...", "............"],
	"evidence": ["............", "..PPPPPPP...", "..PKKKKPP...", "..PPPPPPP...", "..PKKKPPP...", "..PPPPPPR...", "..PKKPPRRR..", "..PPPPPPR...", "............"],
	"keepsake": ["............", "....YYYY....", "...Y....Y...", "....YYYY....", "....GGGG....", "...GGYYGG...", "....GGGG....", "............"],
	"material": ["............", "...N...N....", "..NNN.NNN...", "...N.N.N....", "....NNN.....", ".....N......", "....WWW.....", "............"],
}
const COLORS := {
	"G": "#b98a3c", "Y": "#f0cf7a", "K": "#2a2432", "W": "#7a5738", "R": "#b5564c", "B": "#4f6fa8",
	"P": "#e9dfc6", "L": "#aab0bd", "M": "#5f6779", "N": "#7fb36c",
}

static var _cache: Dictionary = {}


## 人物の絵。facing の向きに合わせる。
static func person(cloak: Color, hair: Color, facing: Vector2i, guard: bool = false) -> Texture2D:
	var key := "%s%s%s%s" % [cloak.to_html(), hair.to_html(), facing, guard]
	if not _cache.has(key):
		var rows := FRONT
		if facing == Vector2i.UP:
			rows = BACK
		elif facing.x != 0:
			rows = SIDE
		if guard and facing != Vector2i.UP:
			rows = GUARD
		_cache[key] = _build(rows, {"H": hair, "S": Color("#e6b894"), "E": Color("#221b2a"), "C": cloak, "D": cloak.darkened(0.35), "B": Color("#3a2c28"), "M": Color("#8b93a8")}, facing == Vector2i.LEFT and not guard)
	return _cache[key]


static func icon(id: String) -> Texture2D:
	if not _cache.has(id):
		var colors := {}
		for k: String in COLORS:
			colors[k] = Color(String(COLORS[k]))
		_cache[id] = _build(PackedStringArray(ICONS.get(id, ICONS["evidence"])), colors, false)
	return _cache[id]


## 1マスぶんの余白に暗い縁取りを付けて、背景から浮かせる
static func _build(rows: PackedStringArray, colors: Dictionary, flip: bool) -> Texture2D:
	var w := rows[0].length()
	var h := rows.size()
	var img := Image.create_empty(w + 2, h + 2, false, Image.FORMAT_RGBA8)
	for y in h:
		for x in w:
			var ch := rows[y][w - 1 - x if flip else x]
			if colors.has(ch):
				img.set_pixel(x + 1, y + 1, colors[ch])
	var outline := Color("#0e0c14")
	var src := img.duplicate() as Image
	for y in h + 2:
		for x in w + 2:
			if src.get_pixel(x, y).a > 0:
				continue
			for d in Sim.DIRS:
				var p := Vector2i(x, y) + d
				if p.x >= 0 and p.y >= 0 and p.x < w + 2 and p.y < h + 2 and src.get_pixelv(p).a > 0:
					img.set_pixel(x, y, outline)
					break
	return ImageTexture.create_from_image(img)
