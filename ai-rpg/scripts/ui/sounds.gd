class_name Sounds
extends Node
## 効果音はその場で合成する（素材ファイルなし）。M キーで消音。

const RATE := 22050
var muted := false
var _players: Dictionary = {}


func _ready() -> void:
	_add("bell", [[220.0, 0.5, 2.2], [440.0, 0.3, 1.6], [587.0, 0.22, 1.2], [1046.0, 0.1, 0.7]], 2.4, -10)
	_add("horn", [[110.0, 0.5, 9.0], [165.0, 0.3, 9.0], [220.0, 0.15, 9.0]], 1.1, -14)
	_add("get", [[660.0, 0.4, 0.25], [990.0, 0.3, 0.3]], 0.35, -14)
	_add("bad", [[130.0, 0.5, 0.25], [98.0, 0.4, 0.3]], 0.4, -10)
	_add("step", [[330.0, 0.3, 0.3], [247.0, 0.3, 0.5]], 0.5, -12)
	_add("done", [[523.0, 0.3, 0.5], [659.0, 0.25, 0.6], [784.0, 0.25, 0.8]], 0.9, -12)


func play(sound: String) -> void:
	if not muted and _players.has(sound):
		_players[sound].play()


## parts は [周波数, 音量, 減衰時間] の一覧
func _add(sound: String, parts: Array, seconds: float, db: float) -> void:
	var n := int(RATE * seconds)
	var bytes := PackedByteArray()
	bytes.resize(n * 2)
	for i in n:
		var t := i / float(RATE)
		var v := 0.0
		for p: Array in parts:
			v += sin(TAU * p[0] * t) * p[1] * exp(-t / p[2] * 3.0)
		v *= minf(t * 200.0, 1.0) * minf((seconds - t) * 20.0, 1.0)
		bytes.encode_s16(i * 2, int(clampf(v, -1, 1) * 30000))
	var wav := AudioStreamWAV.new()
	wav.format = AudioStreamWAV.FORMAT_16_BITS
	wav.mix_rate = RATE
	wav.data = bytes
	var player := AudioStreamPlayer.new()
	player.stream = wav
	player.volume_db = db
	add_child(player)
	_players[sound] = player
