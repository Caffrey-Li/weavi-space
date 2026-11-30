"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal, ModalCancelButton } from "@/components/ui/Modal";
import { SettingRow } from "@/components/ui/SettingRow";
import { useConfirm } from "@/components/ui/Confirm";
import { useToast } from "@/components/ui/Toast";
import { AgentBudgetCard } from "./AgentBudgetCard";

type Member = { id: string; name: string; email: string; custom: boolean; period: string | null; limit: number | null; used: number };
type Data = {
  enterprise: null | { id: string; name: string; list: { id: string; name: string }[]; defaultQuota: { period: string; limit: number } | null; members: Member[] };
  periods: Record<string, string>;
};
/** 正在编辑的定额：default = 企业默认；one = 某个成员；batch = 勾选的多个成员 */
type Editing = { kind: "default" | "one" | "batch"; userIds: string[]; title: string; period: string; limit: string };
type Filter = "all" | "custom" | "used-up";

/**
 * 系统 · 成员定额（11-29 八，从企业模型页拆出）：
 * 企业默认 token 定额 + 成员列表（搜索、筛选、单独设置 / 恢复默认、勾选后批量设置 / 恢复默认），小围动手预算在下面。
 * 只统计企业模型的用量；系统组织下的账号不用企业模型，不在列表里。「复制到其他企业」在企业模型页，行为不变。
 */
export function MemberQuotas({ initial }: { initial: Data }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const id = useId();
  const [data, setData] = useState(initial);
  useEffect(() => setData(initial), [initial]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [picked, setPicked] = useState<string[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const ent = data.enterprise;
  // 换企业时清空勾选
  const entId = ent?.id;
  useEffect(() => setPicked([]), [entId]);

  const rows = useMemo(() => {
    if (!ent) return [];
    const kw = q.trim().toLowerCase();
    return ent.members.filter((m) => {
      if (kw && !m.name.toLowerCase().includes(kw) && !m.email.toLowerCase().includes(kw)) return false;
      if (filter === "custom") return m.custom;
      if (filter === "used-up") return m.limit !== null && m.used >= m.limit;
      return true;
    });
  }, [ent, q, filter]);

  if (!ent) return <p className="empty-inline">你不是企业超管，没有可管理的成员定额。</p>;

  const fmtQuota = (period: string | null, limit: number | null) => (limit === null ? "不限" : `${period ? data.periods[period] : ""} ${limit.toLocaleString()} tokens`.trim());
  const allPicked = rows.length > 0 && rows.every((m) => picked.includes(m.id));
  const pickedRows = ent.members.filter((m) => picked.includes(m.id));

  async function put(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch("/api/ai/quotas", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enterpriseId: ent!.id, ...body }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error || "保存失败");
        return false;
      }
      router.refresh();
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || busy) return;
    const tokenLimit = editing.limit === "" ? null : Number(editing.limit);
    const who = editing.kind === "batch" ? { userIds: editing.userIds } : { userId: editing.userIds[0] || "" };
    if (!(await put({ ...who, period: editing.period, tokenLimit }))) return;
    if (editing.kind === "batch") {
      toast.success(tokenLimit === null ? `已把 ${editing.userIds.length} 人恢复为企业默认` : `已给 ${editing.userIds.length} 人设置定额`);
      setPicked([]);
    } else toast.success(editing.kind === "one" && tokenLimit === null ? "已恢复为企业默认" : "已保存定额");
    setEditing(null);
  }

  async function restore(ids: string[], label: string) {
    const ok = await confirm({ title: `把${label}恢复为企业默认？`, body: `删除单独设置的定额，之后按企业默认（${fmtQuota(ent!.defaultQuota?.period ?? null, ent!.defaultQuota?.limit ?? null)}）计算。`, confirmLabel: "恢复默认" });
    if (!ok) return;
    if (await put({ userIds: ids, tokenLimit: null })) {
      toast.success(ids.length > 1 ? `已把 ${ids.length} 人恢复为企业默认` : "已恢复为企业默认");
      setPicked((cur) => cur.filter((x) => !ids.includes(x)));
    }
  }

  const def = ent.defaultQuota;
  return (
    <div className="nv-set">
      {ent.list.length > 1 ? (
        <div className="nv-loginmgr-scope">
          <label className="flex items-center gap-3">
            <span className="whitespace-nowrap">企业</span>
            <select className="input" value={ent.id} onChange={(e) => router.push(`/system/quotas?enterprise=${encodeURIComponent(e.target.value)}`)}>
              {ent.list.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}

      <section className="nv-set-section" aria-labelledby={`${id}-h`}>
        <header>
          <h2 id={`${id}-h`}>成员 token 定额 · {ent.name}</h2>
          <p>只统计企业模型的用量，定额用完后该成员不能再选企业模型。只列属于本企业（含下级部门）的成员；系统组织下的账号不用企业模型。</p>
        </header>
        <div className="nv-srows nv-mquota-default">
          <SettingRow label="企业默认" hint="没有单独设置的成员都按这个；留空表示不限">
            <span className="nv-srow-val">{fmtQuota(def?.period ?? null, def?.limit ?? null)}</span>
            <button type="button" className="btn-secondary nv-head-btn" onClick={() => setEditing({ kind: "default", userIds: [], title: "企业默认", period: def?.period || "month", limit: def ? String(def.limit) : "" })}>
              设置
            </button>
          </SettingRow>
        </div>

        <div className="nv-mquota-bar">
          <input className="input nv-mquota-search" type="search" value={q} placeholder="搜索成员姓名或邮箱" aria-label="搜索成员" onChange={(e) => setQ(e.target.value)} />
          <select className="input nv-mquota-filter" value={filter} aria-label="筛选" onChange={(e) => setFilter(e.target.value as Filter)}>
            <option value="all">全部成员 · {ent.members.length}</option>
            <option value="custom">单独设置 · {ent.members.filter((m) => m.custom).length}</option>
            <option value="used-up">本期已用完 · {ent.members.filter((m) => m.limit !== null && m.used >= m.limit).length}</option>
          </select>
          {picked.length ? (
            <div className="nv-mquota-batch" role="group" aria-label="批量操作">
              <span>已选 {picked.length} 人</span>
              <button type="button" className="btn-primary nv-head-btn" disabled={busy} onClick={() => setEditing({ kind: "batch", userIds: picked, title: `批量设置 · ${picked.length} 人`, period: def?.period || "month", limit: "" })}>
                批量设置
              </button>
              <button type="button" className="btn-secondary nv-head-btn" disabled={busy || !pickedRows.some((m) => m.custom)} onClick={() => void restore(pickedRows.filter((m) => m.custom).map((m) => m.id), `选中的 ${pickedRows.filter((m) => m.custom).length} 人`)}>
                恢复默认
              </button>
              <button type="button" className="btn-ghost nv-head-btn" onClick={() => setPicked([])}>
                取消选择
              </button>
            </div>
          ) : null}
        </div>

        <div className="nv-models-list nv-mquota-list" role="table" aria-label="成员 token 定额">
          <div className="nv-mquota-row is-head" role="row">
            <span role="columnheader">
              <input type="checkbox" aria-label="全选当前列表" checked={allPicked} disabled={!rows.length} onChange={(e) => setPicked((cur) => (e.target.checked ? [...new Set([...cur, ...rows.map((m) => m.id)])] : cur.filter((x) => !rows.some((m) => m.id === x))))} />
            </span>
            <span role="columnheader">成员</span>
            <span role="columnheader">定额</span>
            <span role="columnheader">本期已用</span>
            <span role="columnheader" className="sr-only">
              操作
            </span>
          </div>
          {rows.length === 0 ? <div className="nv-mquota-empty">{ent.members.length ? "没有符合条件的成员。" : "本企业还没有成员。"}</div> : null}
          {rows.map((m) => {
            const out = m.limit !== null && m.used >= m.limit;
            return (
              <div key={m.id} className="nv-mquota-row" role="row">
                <span role="cell">
                  <input type="checkbox" aria-label={`选择 ${m.name}`} checked={picked.includes(m.id)} onChange={(e) => setPicked((cur) => (e.target.checked ? [...cur, m.id] : cur.filter((x) => x !== m.id)))} />
                </span>
                <span role="cell" className="nv-mquota-name" title={m.email}>
                  {m.name}
                  {m.custom ? <span className="nv-tag is-info">单独设置</span> : <span className="nv-mquota-dim">企业默认</span>}
                </span>
                <span role="cell">{fmtQuota(m.period, m.limit)}</span>
                <span role="cell" className={out ? "text-nv-danger-fg" : undefined}>
                  {m.used.toLocaleString()}
                  {out ? "（已用完）" : ""}
                </span>
                <span role="cell" className="nv-mquota-ops">
                  <button type="button" className="text-link" onClick={() => setEditing({ kind: "one", userIds: [m.id], title: m.name, period: m.period || def?.period || "month", limit: m.custom && m.limit !== null ? String(m.limit) : "" })}>
                    设置
                  </button>
                  {m.custom ? (
                    <button type="button" className="text-link" disabled={busy} onClick={() => void restore([m.id], `「${m.name}」`)}>
                      恢复默认
                    </button>
                  ) : null}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      <AgentBudgetCard key={ent.id} enterpriseId={ent.id} />

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={editing ? `token 定额 · ${editing.title}` : ""} busy={busy} panelClassName="nv-prod-modal nv-sm-modal">
        {editing ? (
          <form onSubmit={save} className="nv-pform" noValidate>
            <div className="nv-pform-body">
              <p className="nv-pform-intro">
                {editing.kind === "default" ? "没有单独设置的成员都按这个默认值；留空表示不限。" : editing.kind === "batch" ? `给选中的 ${editing.userIds.length} 人设置同一个定额，覆盖他们原来的单独设置；留空表示恢复为企业默认。` : "留空表示恢复为企业默认。"}
                只统计企业模型的用量。
              </p>
              <label className="nv-pfield" htmlFor={`${id}-period`}>
                <span className="nv-pfield-label">周期</span>
                <select id={`${id}-period`} className="input" value={editing.period} onChange={(e) => setEditing({ ...editing, period: e.target.value })}>
                  {Object.entries(data.periods).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="nv-pfield" htmlFor={`${id}-limit`}>
                <span className="nv-pfield-label">定额（tokens）</span>
                <input id={`${id}-limit`} className="input" inputMode="numeric" value={editing.limit} placeholder={editing.kind === "default" ? "不限" : "跟随企业默认"} onChange={(e) => setEditing({ ...editing, limit: e.target.value.replace(/\D/g, "") })} />
              </label>
            </div>
            <div className="nv-pform-foot">
              <span className="nv-pform-note" />
              <ModalCancelButton className="btn-secondary nv-head-btn" />
              <button type="submit" className="btn-primary nv-head-btn" disabled={busy} aria-busy={busy || undefined}>
                保存
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  );
}
