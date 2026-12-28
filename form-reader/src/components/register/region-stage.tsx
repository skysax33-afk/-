"use client";

import { useRef, useState } from "react";
import { containsPoint, type Corner, isLargeEnough, moveRect, type Point, type Rect, rectBetween, resizeRect } from "@/registration/rect";

export interface StageBox {
  key: string;
  rect: Rect;
  kind: "mark" | "field" | "options";
  /** 枠の左上に出す短い文字 */
  tag: string;
  /** 枠の中に文字が印刷されているか */
  printed: boolean;
  invalid: boolean;
}

interface Drag {
  mode: "draw" | "move" | Corner;
  start: Point;
  /** 動かし始めた位置（画面のpx）。触れただけかを、表示倍率に左右されずに見分ける */
  startPixel: Point;
  moved: boolean;
  /** 動かす前の範囲 */
  origin: Rect;
  rect: Rect;
}

const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];

/** 見本の画像。ドラッグすると囲み、押して選んだ枠は動かしたり角で大きさを変えたりできる。 */
export function RegionStage(props: {
  imageUrl: string;
  boxes: StageBox[];
  selected: string | null;
  /**
   * 選んだ枠を動かせるようにするか。囲んだ直後は false にして、表のすぐ下の行を続けて囲んだときに、
   * 前の枠を動かす操作と取り違えないようにする
   */
  adjustable: boolean;
  zoom: number;
  /** true の間は囲まず、拡大した見本を指で動かせるようにする */
  panning: boolean;
  onSelect: (key: string | null) => void;
  onDraw: (rect: Rect) => void;
  onChange: (key: string, rect: Rect) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState(210 / 297);
  const [drag, setDrag] = useState<Drag | null>(null);
  const adjusted = props.adjustable ? props.boxes.find((box) => box.key === props.selected) : undefined;

  const pointAt = (event: React.PointerEvent): Point => {
    const bounds = stageRef.current!.getBoundingClientRect();
    return { x: (event.clientX - bounds.x) / bounds.width, y: (event.clientY - bounds.y) / bounds.height };
  };

  const begin = (event: React.PointerEvent<HTMLDivElement>) => {
    if (props.panning || !event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = pointAt(event);
    const corner = (event.target as HTMLElement).dataset.corner as Corner | undefined;
    const base = { start, startPixel: { x: event.clientX, y: event.clientY }, moved: false };
    if (adjusted && (corner || containsPoint(adjusted.rect, start))) {
      setDrag({ ...base, mode: corner ?? "move", origin: adjusted.rect, rect: adjusted.rect });
    } else {
      const rect = rectBetween(start, start);
      setDrag({ ...base, mode: "draw", origin: rect, rect });
    }
  };

  const track = (event: React.PointerEvent) => {
    if (!drag) return;
    const point = pointAt(event);
    const moved = drag.moved || Math.hypot(event.clientX - drag.startPixel.x, event.clientY - drag.startPixel.y) > 4;
    let rect = rectBetween(drag.start, point);
    if (drag.mode === "move") rect = moveRect(drag.origin, point.x - drag.start.x, point.y - drag.start.y);
    else if (drag.mode !== "draw") rect = resizeRect(drag.origin, drag.mode, point);
    setDrag({ ...drag, moved, rect });
  };

  const end = () => {
    if (!drag) return;
    setDrag(null);
    if (!drag.moved) {
      // 触れただけなら、その場所の枠を選ぶ。重なっていれば小さいほう
      const hits = props.boxes.filter((box) => containsPoint(box.rect, drag.start));
      const area = ({ rect }: StageBox) => rect.width * rect.height;
      props.onSelect(hits.sort((a, b) => area(a) - area(b))[0]?.key ?? null);
    } else if (isLargeEnough(drag.rect)) {
      if (drag.mode === "draw") props.onDraw(drag.rect);
      else props.onChange(props.selected!, drag.rect);
    }
  };

  const nudge = (event: React.KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step || !adjusted) return;
    event.preventDefault();
    const [dx, dy] = step.map((value) => value * 0.002);
    const { rect } = adjusted;
    const corner = { x: rect.x + rect.width + dx, y: rect.y + rect.height + dy };
    const next = event.shiftKey ? resizeRect(rect, "se", corner) : moveRect(rect, dx, dy);
    if (isLargeEnough(next)) props.onChange(adjusted.key, next);
  };

  return (
    <div className="stage-scroll">
      <div
        ref={stageRef}
        className={`stage${props.panning ? " panning" : ""}`}
        style={{ "--ratio": ratio, "--zoom": props.zoom } as React.CSSProperties}
        role="group"
        tabIndex={0}
        aria-label="未記入の見本。ドラッグで囲みます。選んだ枠は矢印キーで動かせ、Shift と矢印キーで大きさを変えられます"
        data-testid="stage"
        onPointerDown={begin}
        onPointerMove={track}
        onPointerUp={end}
        onPointerCancel={() => setDrag(null)}
        onKeyDown={nudge}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- 端末内の画像（blob URL）か登録済みの見本なので最適化の対象外 */}
        <img
          src={props.imageUrl}
          alt="登録する帳票の見本"
          draggable={false}
          onLoad={({ currentTarget }) => setRatio(currentTarget.naturalWidth / currentTarget.naturalHeight)}
        />
        {props.boxes.map((box) => {
          const isSelected = box.key === props.selected;
          const rect = isSelected && drag && drag.mode !== "draw" ? drag.rect : box.rect;
          return (
            <div
              key={box.key}
              className={`region for-${box.kind}${box.printed ? " printed" : ""}${isSelected ? " selected" : ""}${box === adjusted ? " adjustable" : ""}${box.invalid ? " invalid" : ""}`}
              style={toStyle(rect)}
              data-region={box.key}
            >
              <span className="region-tag">{box.tag}</span>
              {box === adjusted && CORNERS.map((corner) => <i key={corner} data-corner={corner} />)}
            </div>
          );
        })}
        {drag?.mode === "draw" && drag.moved && <div className="region drawing" style={toStyle(drag.rect)} />}
      </div>
    </div>
  );
}

function toStyle(rect: Rect): React.CSSProperties {
  return { left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` };
}
