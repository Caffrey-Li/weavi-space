import Link from "next/link";
import { Bug, Inbox, ListTodo, type LucideIcon } from "lucide-react";
import type { SessionUser } from "@/lib/auth";
import { loadWorkbenchQuick, type QuickCard as Data } from "@pm-collab/core/workbench/quick-cards";
import { ReqStatusBadge, SeverityBadge } from "@/components/ui/StatusBadge";

/**
 * 工作台「我的待办 / 我的 Bug / 需求池」三张入口卡（11-29）：服务端组件，页面里包在 Suspense 里流式渲染，
 * 加载时先显示 QuickCardsSkeleton。数据在 packages/core/src/workbench/quick-cards.ts。
 */

type Kind = "todo" | "bugs" | "pool";
const META: Record<Kind, { title: string; Icon: LucideIcon; empty: string }> = {
  todo: { title: "我的待办", Icon: ListTodo, empty: "没有待办需求" },
  bugs: { title: "我的 Bug", Icon: Bug, empty: "没有分派给你的未关闭 Bug" },
  pool: { title: "需求池", Icon: Inbox, empty: "需求池里没有待梳理的需求" },
};
const TONE: Record<string, string> = { danger: "is-danger", warning: "is-warning", info: "is-info", neutral: "is-neutral" };

function Card({ kind, d }: { kind: Kind; d: Data }) {
  const m = META[kind];
  const id = `wb-quick-${kind}`;
  return (
    <section className="nv-wb-card nv-wb-quick-card" aria-labelledby={id} data-kind={kind}>
      <div className="nv-wb-card-head">
        <span className="nv-wb-quick-icon" aria-hidden="true">
          <m.Icon size={14} />
        </span>
        <h2 id={id}>
          <Link href={d.href} className="nv-wb-quick-title">
            {m.title}
          </Link>
        </h2>
        <span className="section-count">{d.count}</span>
        <Link href={d.href} className="text-link nv-wb-more" aria-label={`查看全部${m.title}`}>
          查看全部 →
        </Link>
      </div>
      <ul className="nv-wb-quick-stats" aria-label={`${m.title}分布`}>
        {d.stats.map((s) => (
          <li key={s.label} className={s.tone ? `is-${s.tone}` : undefined}>
            <span className="nv-wb-quick-stat-value">{s.value}</span>
            <span className="nv-wb-quick-stat-label">{s.label}</span>
          </li>
        ))}
      </ul>
      {d.rows.length ? (
        <ul className="nv-wb-quick-rows">
          {d.rows.map((r) => (
            <li key={r.id}>
              <Link href={r.href} className="nv-wb-quick-row">
                <span className="nv-wb-quick-row-line">
                  <span className="nv-wb-quick-code">{r.code}</span>
                  <span className="nv-wb-quick-row-title" title={r.title}>
                    {r.title}
                  </span>
                </span>
                <span className="nv-wb-quick-row-line is-meta">
                  {kind === "bugs" ? <SeverityBadge severity={r.status} /> : <ReqStatusBadge status={r.status} size="small" />}
                  {r.tag ? <span className={`nv-tag ${TONE[r.tag.tone]}`}>{r.tag.label}</span> : null}
                  {r.meta ? <span className="nv-wb-row-meta">{r.meta}</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="nv-wb-empty nv-wb-quick-empty">{m.empty}</p>
      )}
    </section>
  );
}

export async function QuickCards({ user }: { user: SessionUser }) {
  const d = await loadWorkbenchQuick(user);
  return (
    <div className="nv-wb-quick">
      <Card kind="todo" d={d.todo} />
      <Card kind="bugs" d={d.bugs} />
      <Card kind="pool" d={d.pool} />
    </div>
  );
}

function SkelIcon({ kind }: { kind: Kind }) {
  const m = META[kind];
  return <m.Icon size={14} />;
}

export function QuickCardsSkeleton() {
  return (
    <div className="nv-wb-quick" aria-busy="true" aria-label="正在加载待办、Bug 和需求池">
      {(Object.keys(META) as Kind[]).map((k) => (
        <section key={k} className="nv-wb-card nv-wb-quick-card is-loading" data-kind={k}>
          <div className="nv-wb-card-head">
            <span className="nv-wb-quick-icon" aria-hidden="true">
              <SkelIcon kind={k} />
            </span>
            <h2>{META[k].title}</h2>
          </div>
          <div className="nv-wb-skel is-stats" />
          <div className="nv-wb-skel" />
          <div className="nv-wb-skel" />
          <div className="nv-wb-skel is-short" />
        </section>
      ))}
    </div>
  );
}
