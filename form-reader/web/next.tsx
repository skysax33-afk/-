// next/link と next/navigation の代わり。サーバーがないので、画面の切り替えと読み直しをページの中で行う。
import type { AnchorHTMLAttributes, MouseEvent } from "react";

type Listener = (path: string) => void;
let listener: Listener = () => {};
let current = "/";

export function onNavigate(next: Listener): void {
  listener = next;
}

function push(path: string): void {
  current = path;
  listener(path);
}

const router = { push, refresh: () => listener(current) };
export const useRouter = () => router;

export default function Link(props: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; onNavigate?: (event: { preventDefault(): void }) => void }) {
  const { href, onNavigate: beforeNavigate, ...rest } = props;
  const follow = (event: MouseEvent) => {
    event.preventDefault();
    let stopped = false;
    beforeNavigate?.({ preventDefault: () => (stopped = true) });
    if (!stopped) push(href);
  };
  return <a {...rest} href="#" onClick={follow} />;
}
