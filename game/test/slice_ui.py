# 画面の部品（art/ui_*.png）を、CSS で伸ばして使えるように1個ずつ切り分け、4倍の大きさで art/ui/ に書き出す。
# 部品の絵を描き直したら、もう一度これを回す:  python game/test/slice_ui.py   （Pillow が要る）
import os
from PIL import Image

ART = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'art')
OUT = os.path.join(ART, 'ui')
SCALE = 4
# 元のファイル: (書き出す名前, 1個の幅, 高さ)。何個か並ぶ物は、左上から順に 1, 2, 3… を付ける
PARTS = {
    'ui_wood.png': ('wood', 48, 48), 'ui_paper.png': ('paper', 48, 48), 'ui_card.png': ('card', 64, 64), 'ui_button.png': ('btn', 48, 24),
    'ui_slot.png': ('slot', 24, 24), 'ui_bar.png': ('bar', 48, 12), 'ui_fill.png': ('fill', 16, 8), 'ui_bossbar.png': ('boss', 96, 24),
    'ui_plate.png': ('plate', 64, 20), 'ui_ground.png': ('ground', 64, 64), 'ui_book.png': ('book', 72, 72), 'ui_spine.png': ('spine', 24, 32), 'ui_bag.png': ('bag', 72, 72), 'ui_skill.png': ('skill', 36, 40),
}


def main():
    os.makedirs(OUT, exist_ok=True)
    for src, (name, w, h) in PARTS.items():
        im = Image.open(os.path.join(ART, src)).convert('RGBA')
        boxes = [(x, y) for y in range(0, im.height, h) for x in range(0, im.width, w)]
        for i, (x, y) in enumerate(boxes):
            out = name + (str(i + 1) if len(boxes) > 1 else '') + '.png'
            im.crop((x, y, x + w, y + h)).resize((w * SCALE, h * SCALE), Image.NEAREST).save(os.path.join(OUT, out), optimize=True)


if __name__ == '__main__':
    main()
