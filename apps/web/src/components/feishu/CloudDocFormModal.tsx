"use client";

import { useEffect, useId, useState } from "react";
import { Modal, ModalCancelButton } from "@/components/ui/Modal";
import { isFeishuSetupError } from "./FeishuSetupGuide";

export type CloudDocLink = {
  id: string;
  name: string;
  url: string;
  kind: string;
  spaceId: string;
  spaceName: string;
  parentTitle: string | null;
  autoSync: string;
  importAs: string;
  lastSyncAt: string | null;
  lastResult: string | null;
  pages: number;
  ownerName: string;
  canEdit: boolean;
};
type Space = { id: string; name: string };
export const IMPORT_AS: Record<string, string> = { doc: "只导入文档", requirement: "同时建成需求", bug: "同时建成 Bug" };
const EMPTY = { name: "", url: "", spaceId: "", parentPageId: "", importAs: "doc", autoSync: "off" };

/**
 * 添加云文档 / 同步设置弹窗：设置 › 云文档和需求池、Bug 的「同步文档」共用。
 * preset 预选导入方式和空间（在项目里打开时默认导入到本项目空间）；接口报「没有配置飞书应用」时交给 onNeedSetup 弹配置指引。
 */
export function CloudDocFormModal({
  editing,
  preset,
  onClose,
  onSaved,
  onNeedSetup,
  existing,
  onSyncExisting,
}: {
  editing: CloudDocLink | null;
  preset?: { importAs?: string; spaceId?: string };
  onClose: () => void;
  onSaved: (link: { id?: string } | null) => void;
  onNeedSetup?: (message: string) => void;
  /** 已有的云文档连接：粘贴的链接已经连接过时直接同步那个连接 */
  existing?: { id: string; name: string; url: string }[];
  onSyncExisting?: (id: string, name: string) => void;
}) {
  const id = useId();
  const [spaces, setSpaces] = useState<Space[]>(editing ? [{ id: editing.spaceId, name: editing.spaceName }] : []);
  const [pages, setPages] = useState<{ id: string; title: string; depth: number }[]>([]);
  const [form, setForm] = useState(
    editing
      ? { ...EMPTY, name: editing.name, url: editing.url, spaceId: editing.spaceId, importAs: editing.importAs || "doc", autoSync: editing.autoSync || "off" }
      : { ...EMPTY, importAs: preset?.importAs || "doc" },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // 引导式：新建时先读链接，读通了再展开空间、目录、导入方式
  const [read, setRead] = useState<{ url: string; kind: string; count: number; titles: string[] } | null>(null);
  const expanded = Boolean(editing || (read && read.url === form.url.trim()));
  const baseUrl = (u: string) => u.trim().split(/[?#]/)[0].replace(/\/+$/, "");
  const dup = !editing && expanded ? existing?.find((l) => baseUrl(l.url) === baseUrl(form.url)) : undefined;

  async function inspect() {
    const url = form.url.trim();
    if (!url || busy) return;
    setBusy(true);
    setError("");
    const r = await fetch("/api/cloud-docs/inspect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    setBusy(false);
    if (!r?.ok) {
      if (onNeedSetup && isFeishuSetupError(d.error)) return onNeedSetup(d.error);
      return setError(d.error || "读取失败");
    }
    setRead({ url, kind: d.kind, count: d.count, titles: d.titles || [] });
    if (!form.name.trim() && d.titles?.[0]) setForm((f) => ({ ...f, name: String(d.titles[0]).slice(0, 60) }));
  }

  useEffect(() => {
    if (editing) return;
    let alive = true;
    void fetch("/api/docs/spaces", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((t) => {
        if (!alive || !t) return;
        const list: Space[] = [
          ...(t.products || []).filter((p: { spaceId?: string }) => p.spaceId).map((p: { spaceId: string; name: string }) => ({ id: p.spaceId, name: `产品 · ${p.name}` })),
          ...(t.products || []).flatMap((p: { projects: Space[] }) => p.projects),
          ...(t.unassigned || []),
        ];
        setSpaces(list);
        if (preset?.spaceId && list.some((s) => s.id === preset.spaceId)) setForm((f) => (f.spaceId ? f : { ...f, spaceId: preset.spaceId! }));
      });
    return () => {
      alive = false;
    };
  }, [editing, preset?.spaceId]);

  useEffect(() => {
    if (!form.spaceId || editing) return setPages([]);
    let alive = true;
    void fetch(`/api/docs/spaces/${form.spaceId}/tree`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { pages?: { id: string; title: string; parentId: string | null }[] } | null) => {
        if (!alive || !d?.pages) return;
        const flat: { id: string; title: string; depth: number }[] = [];
        const walk = (parent: string | null, depth: number) => {
          for (const p of d.pages!.filter((x) => x.parentId === parent)) {
            flat.push({ id: p.id, title: p.title, depth });
            if (depth < 4) walk(p.id, depth + 1);
          }
        };
        walk(null, 0);
        setPages(flat);
      });
    return () => {
      alive = false;
    };
  }, [form.spaceId, editing]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!expanded) return void inspect();
    if (dup) return onSyncExisting?.(dup.id, dup.name);
    setBusy(true);
    setError("");
    const r = editing
      ? await fetch(`/api/cloud-docs/${editing.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: form.name, importAs: form.importAs, autoSync: form.autoSync }) })
      : await fetch("/api/cloud-docs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) {
      if (onNeedSetup && isFeishuSetupError(d.error)) return onNeedSetup(d.error);
      return setError(d.error || "保存失败");
    }
    onSaved(d.link || d || null);
  }

  return (
    <Modal open onClose={onClose} title={editing ? "同步设置" : "添加云文档"} busy={busy} dirty={!editing && Boolean(form.url || form.name)} panelClassName="nv-prod-modal nv-sm-modal">
      <form onSubmit={create} className="nv-pform" noValidate>
        {editing ? null : <p className="nv-pform-intro">{expanded ? "选择导入到哪个空间，保存后立即同步。" : "第 1 步：粘贴飞书文档、知识库或文件夹链接，读取成功后再设置导入位置。"}</p>}
        <div className="nv-pform-body">
          {error ? (
            <div role="alert" className="banner-error" tabIndex={-1}>
              {error}
            </div>
          ) : null}
          <label className="nv-pfield" htmlFor={`${id}-url`}>
            <span className="nv-pfield-label">飞书链接</span>
            <input id={`${id}-url`} className="input" value={form.url} disabled={Boolean(editing) || busy} placeholder="https://xxx.feishu.cn/docx/… 或 /wiki/… 或 /drive/folder/…" data-initial-focus="" onChange={(e) => setForm({ ...form, url: e.target.value })} />
          </label>
          {!editing && expanded && read ? (
            <p className="nv-set-hint" aria-live="polite">
              <span className="nv-tag is-dot is-success">{read.kind === "folder" ? "文件夹" : read.kind === "wiki" ? "知识库节点" : "文档"}</span> 已读取 {read.count} 篇
              {read.titles.length ? `：${read.titles.join("、")}${read.count > read.titles.length ? " 等" : ""}` : ""}
            </p>
          ) : null}
          {dup ? (
            <div className="info-banner tone-info" role="status">
              <p className="info-banner-title">这个链接已经添加为「{dup.name}」，不用重复配置，点「立即同步」直接导入。</p>
            </div>
          ) : null}
          {expanded && !dup ? (
          <>
          <label className="nv-pfield" htmlFor={`${id}-name`}>
            <span className="nv-pfield-label">名称</span>
            <input id={`${id}-name`} className="input" value={form.name} maxLength={60} placeholder="如：产品需求文档" onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="nv-pfield" htmlFor={`${id}-space`}>
            <span className="nv-pfield-label">导入到空间</span>
            <select id={`${id}-space`} className="input" value={form.spaceId} disabled={Boolean(editing)} onChange={(e) => setForm({ ...form, spaceId: e.target.value, parentPageId: "" })}>
              <option value="">请选择</option>
              {spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {editing ? null : (
          <label className="nv-pfield" htmlFor={`${id}-parent`}>
            <span className="nv-pfield-label">目录</span>
            <select id={`${id}-parent`} className="input" value={form.parentPageId} disabled={!form.spaceId} onChange={(e) => setForm({ ...form, parentPageId: e.target.value })}>
              <option value="">空间根下</option>
              {pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {"　".repeat(p.depth)}
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          )}
          <label className="nv-pfield" htmlFor={`${id}-import`}>
            <span className="nv-pfield-label">导入方式</span>
            <select id={`${id}-import`} className="input" value={form.importAs} onChange={(e) => setForm({ ...form, importAs: e.target.value })}>
              {Object.entries(IMPORT_AS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <span className="nv-pfield-hint">建成需求时以导入的页面为主需求文档；建成 Bug 只限项目空间。每篇文档只在第一次导入时建一条，之后同步只更新文档。</span>
          </label>
          <label className="nv-pfield" htmlFor={`${id}-auto`}>
            <span className="nv-pfield-label">自动同步</span>
            <select id={`${id}-auto`} className="input" value={form.autoSync} onChange={(e) => setForm({ ...form, autoSync: e.target.value })}>
              <option value="off">不自动同步</option>
              <option value="daily">每天自动同步一次</option>
            </select>
            <span className="nv-pfield-hint">自动同步以连接创建人的身份和权限执行。</span>
          </label>
          </>
          ) : null}
        </div>
        <div className="nv-pform-foot">
          <span className="nv-pform-note">只从飞书导入到系统，不回写</span>
          <ModalCancelButton className="btn-secondary nv-head-btn" />
          {dup ? (
            <button type="button" className="btn-primary nv-head-btn" onClick={() => onSyncExisting?.(dup.id, dup.name)}>
              立即同步
            </button>
          ) : expanded ? (
            <button type="submit" className="btn-primary nv-head-btn" disabled={busy || (!editing && !form.spaceId)} aria-busy={busy || undefined}>
              {editing ? "保存" : busy ? "保存中…" : "保存并同步"}
            </button>
          ) : (
            <button type="submit" className="btn-primary nv-head-btn" disabled={busy || !form.url.trim()} aria-busy={busy || undefined}>
              {busy ? "读取中…" : "读取链接"}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
