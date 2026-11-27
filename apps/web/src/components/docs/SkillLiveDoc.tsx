"use client";

import { memo, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { DocContent } from "./DocContent";

type Live = { active: boolean; status?: string; error?: string | null; title?: string; chars?: number; html?: string; startedAt?: string };

function topBlocks(html: string): string[] {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const out: string[] = [];
  doc.body.childNodes.forEach((x) => {
    if (x.nodeType === 1) out.push((x as Element).outerHTML);
    else if (x.nodeType === 3 && x.textContent?.trim()) out.push(x.textContent.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!));
  });
  return out;
}

const DoneBlock = memo(function DoneBlock({ html }: { html: string }) {
  return <DocContent html={html} className="doc-content nv-live-block nv-live-in" />;
});

const dur = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
};

/**
 * 11-26 用个人能力（skill）生成中的文档：和需求交付生成 PRD 一样，正文直接在文档里逐段出现，不显示思考等中间过程；
 * 写完自动刷新成正式页面（第 1 版）。
 */
export function SkillLiveDoc({ pageId }: { pageId: string }) {
  const router = useRouter();
  const [data, setData] = useState<Live | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const tick = async () => {
      try {
        const r = await fetch(`/api/docs/pages/${encodeURIComponent(pageId)}/live`, { cache: "no-store" });
        const j = (await r.json()) as Live;
        if (!alive) return;
        if (r.ok && !j.active) {
          // 写完（或失败）：刷新成正式页面
          setData((prev) => (prev ? { ...prev, active: false } : j));
          router.refresh();
          return;
        }
        if (r.ok) setData(j);
      } catch {
        /* 下次再取 */
      }
      if (alive) {
        setNow(Date.now());
        timer = window.setTimeout(() => void tick(), 800);
      }
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [pageId, router]);

  const html = data?.html || "";
  const blocks = useMemo(() => (html ? topBlocks(html) : []), [html]);
  const last = blocks.length - 1;
  const writing = data?.active !== false;
  const elapsed = data?.startedAt && now ? now - new Date(data.startedAt).getTime() : 0;
  const status = !writing ? "已写完，正在打开…" : data?.chars ? `小围正在写 · 已写 ${data.chars.toLocaleString("zh-CN")} 字${elapsed ? ` · 用时 ${dur(elapsed)}` : ""}` : "小围正在准备…";

  return (
    <div className="nv-live nv-skill-live">
      <div className="nv-live-bar" role="status" aria-live="polite">
        <span className="nv-live-status">
          <span className="nv-live-dot" aria-hidden="true" />
          {status}
        </span>
      </div>
      {blocks.length ? (
        <div className="nv-live-body">
          {blocks.map((b, i) =>
            i === last && writing ? (
              <div key={`w${i}`} className="doc-content nv-live-block is-writing nv-live-in" dangerouslySetInnerHTML={{ __html: b }} />
            ) : (
              <DoneBlock key={`d${i}`} html={b} />
            ),
          )}
        </div>
      ) : (
        <div className="nv-live-skeleton" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      )}
    </div>
  );
}
