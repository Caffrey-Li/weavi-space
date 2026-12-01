"use client";

import { useEffect } from "react";

/**
 * 本页目录高亮（11-30，参照飞书云文档）：正文滚动时，把目录里当前所在的标题标成 aria-current，
 * 点击目录平滑滚动。只读目录链接的 href（#id），不改服务端渲染的结构。
 */
export function DocTocSpy({ navId }: { navId: string }) {
  useEffect(() => {
    const nav = document.getElementById(navId);
    if (!nav) return;
    const links = Array.from(nav.querySelectorAll<HTMLAnchorElement>('a[href^="#"]'));
    const items = links
      .map((a) => ({ a, el: document.getElementById(decodeURIComponent(a.hash.slice(1))) }))
      .filter((x): x is { a: HTMLAnchorElement; el: HTMLElement } => Boolean(x.el));
    if (!items.length) return;
    const visible = new Set<Element>();
    const mark = () => {
      // 视口里最靠上的标题；都不在视口时，取已经滚过去的最后一个
      let cur = items.find((x) => visible.has(x.el));
      if (!cur) {
        const passed = items.filter((x) => x.el.getBoundingClientRect().top < 120);
        cur = passed[passed.length - 1] || items[0];
      }
      for (const x of items) {
        if (x === cur) x.a.setAttribute("aria-current", "true");
        else x.a.removeAttribute("aria-current");
      }
    };
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) (e.isIntersecting ? visible.add(e.target) : visible.delete(e.target));
        mark();
      },
      { rootMargin: "-56px 0px -60% 0px" },
    );
    for (const x of items) io.observe(x.el);
    const onClick = (ev: MouseEvent) => {
      const a = (ev.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
      const it = a && items.find((x) => x.a === a);
      if (!it) return;
      ev.preventDefault();
      it.el.scrollIntoView({ behavior: "smooth", block: "start" });
      history.replaceState(null, "", a!.hash);
    };
    nav.addEventListener("click", onClick);
    mark();
    return () => {
      io.disconnect();
      nav.removeEventListener("click", onClick);
    };
  }, [navId]);
  return null;
}
