"use client";

import { useEffect, useRef } from "react";

/** 画面が切り替わったら見出しに移動し、読み上げでも切り替わりが分かるようにする */
export function ScreenHeading({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, []);
  return <h2 ref={ref} tabIndex={-1}>{children}</h2>;
}
