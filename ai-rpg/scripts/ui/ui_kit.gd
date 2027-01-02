class_name UiKit
extends RefCounted
## 画面部品の共通の見た目。

const INK := Color("#14121b")
const PANEL := Color("#211e2b")
const PANEL_2 := Color("#2c2838")
const LINE := Color("#4b4560")
const TEXT := Color("#ece7dc")
const DIM := Color("#a9a2b5")
const GOLD := Color("#e0b25a")
const GOOD := Color("#8fc9a3")
const BAD := Color("#e58a7b")
const BOLD_PATH := "res://assets/fonts/BIZUDPGothic-Bold.ttf"

static var _bold: Font


static func bold() -> Font:
	if _bold == null:
		_bold = load(BOLD_PATH)
	return _bold


static func make_theme() -> Theme:
	var t := Theme.new()
	t.default_font_size = 16
	t.set_color("font_color", "Label", TEXT)
	for state: String in ["normal", "hover", "pressed", "focus", "disabled"]:
		t.set_stylebox(state, "Button", _button_style(state))
	t.set_color("font_color", "Button", TEXT)
	t.set_color("font_hover_color", "Button", Color.WHITE)
	t.set_color("font_focus_color", "Button", Color.WHITE)
	t.set_color("font_pressed_color", "Button", GOLD)
	t.set_color("font_disabled_color", "Button", Color("#837c91"))
	t.set_stylebox("panel", "PanelContainer", box(PANEL, LINE, 14))
	var edit := box(Color("#17151f"), LINE, 12)
	var edit_focus := box(Color("#17151f"), GOLD, 12)
	for cls: String in ["TextEdit", "LineEdit"]:
		t.set_stylebox("normal", cls, edit)
		t.set_stylebox("focus", cls, edit_focus)
		t.set_color("font_color", cls, TEXT)
		t.set_color("font_placeholder_color", cls, Color("#8a8399"))
		t.set_color("caret_color", cls, GOLD)
	t.set_constant("line_spacing", "TextEdit", 8)
	t.set_constant("line_spacing", "Label", 5)
	return t


static func _button_style(state: String) -> StyleBoxFlat:
	match state:
		"hover":
			return box(Color("#3a3449"), Color("#77709a"), 10)
		"pressed":
			return box(Color("#19161f"), GOLD, 10)
		"focus":
			var s := box(Color(0, 0, 0, 0), GOLD, 10)
			s.draw_center = false
			s.set_border_width_all(2)
			return s
		"disabled":
			return box(Color("#1d1a25"), Color("#35303f"), 10)
	return box(PANEL_2, LINE, 10)


static func box(fill: Color, border: Color, margin: int) -> StyleBoxFlat:
	var s := StyleBoxFlat.new()
	s.bg_color = fill
	s.border_color = border
	s.set_border_width_all(1)
	s.set_corner_radius_all(3)
	s.content_margin_left = margin
	s.content_margin_right = margin
	s.content_margin_top = margin * 0.6
	s.content_margin_bottom = margin * 0.6
	return s


static func label(text: String, size: int = 16, color: Color = TEXT, is_bold: bool = false) -> Label:
	var l := Label.new()
	l.text = text
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", color)
	if is_bold:
		l.add_theme_font_override("font", bold())
	return l


## 折り返す文章
static func para(text: String, size: int = 16, color: Color = TEXT, is_bold: bool = false) -> Label:
	var l := label(text, size, color, is_bold)
	l.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	l.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return l


static func button(text: String, action: Callable, size: int = 16) -> Button:
	var b := Button.new()
	b.text = text
	b.add_theme_font_size_override("font_size", size)
	b.pressed.connect(action)
	return b


static func main_button(text: String, action: Callable, size: int = 18) -> Button:
	var b := button(text, action, size)
	b.add_theme_stylebox_override("normal", box(Color("#5a4423"), GOLD, 14))
	b.add_theme_stylebox_override("hover", box(Color("#74582d"), Color("#f2cf86"), 14))
	b.add_theme_font_override("font", bold())
	return b


static func vbox(gap: int = 8) -> VBoxContainer:
	var v := VBoxContainer.new()
	v.add_theme_constant_override("separation", gap)
	return v


static func hbox(gap: int = 8) -> HBoxContainer:
	var h := HBoxContainer.new()
	h.add_theme_constant_override("separation", gap)
	return h


static func panel(fill: Color = PANEL, border: Color = LINE, margin: int = 14) -> PanelContainer:
	var p := PanelContainer.new()
	p.add_theme_stylebox_override("panel", box(fill, border, margin))
	return p


static func clear(node: Node) -> void:
	for c in node.get_children():
		node.remove_child(c)
		c.queue_free()


static func place(c: Control, x: float, y: float, w: float, h: float) -> void:
	c.position = Vector2(x, y)
	c.size = Vector2(w, h)
	c.custom_minimum_size = Vector2(w, h)
