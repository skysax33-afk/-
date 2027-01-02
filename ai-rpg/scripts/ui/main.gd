class_name Main
extends Control
## 画面の切り替えと、画面をまたいで使うもの（生成係・セーブ枠）を持つ。

var generator: Generator
var screen: Control
var slot := 0
var sounds: Sounds


func _ready() -> void:
	theme = UiKit.make_theme()
	set_anchors_preset(Control.PRESET_FULL_RECT)
	RenderingServer.set_default_clear_color(UiKit.INK)
	randomize()
	Rules.data()   # 別スレッドから使う前に読み込んでおく
	generator = Generator.new()
	add_child(generator)
	sounds = Sounds.new()
	add_child(sounds)
	show_title()


func _switch(next: Control) -> void:
	if screen != null:
		screen.queue_free()
	screen = next
	next.set_anchors_preset(Control.PRESET_FULL_RECT)
	add_child(next)


func show_title() -> void:
	_switch(TitleScreen.new(self))


func show_worlds() -> void:
	_switch(WorldScreen.new(self))


func show_hero(world: WorldData, text: String = "") -> void:
	_switch(HeroScreen.new(self, world, text))


func show_settings() -> void:
	_switch(SettingsScreen.new(self))


func start_play(sim: Sim, save_slot: int) -> void:
	slot = save_slot
	_switch(PlayScreen.new(self, sim))


func save(sim: Sim) -> bool:
	return slot > 0 and SaveStore.save(slot, sim) == OK
