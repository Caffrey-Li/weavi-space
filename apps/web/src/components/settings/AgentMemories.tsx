"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, Pencil, Plus, Power, Trash2, X } from "lucide-react";

type MemoryScope = "user" | "project" | "enterprise";
type MemoryKind = "context" | "preference" | "feedback" | "decision" | "pointer";

type MemoryItem = {
  id: string;
  scope: MemoryScope;
  scopeLabel: string;
  projectId: string | null;
  projectName: string | null;
  enterpriseId: string | null;
  kind: MemoryKind;
  kindLabel: string;
  title: string;
  content: string;
  enabled: boolean;
  sourceTaskId: string | null;
  updatedAt: string;
};

type KindMeta = { key: MemoryKind; label: string; desc: string };
type ProjectOpt = { id: string; name: string };
type EnterpriseMeta = { id: string; name: string; canEdit: boolean } | null;

const SCOPE_TABS: { key: MemoryScope; label: string; hint: string }[] = [
  { key: "user", label: "个人记忆", hint: "仅对你本人生效：输出风格、汇报习惯、常用纠偏规则等。" },
  { key: "project", label: "项目上下文与记忆", hint: "对项目内所有可见成员生效：项目背景、模块分工、已确认口径与资料指针。" },
  { key: "enterprise", label: "企业工作说明与记忆", hint: "对本企业全体成员生效：公司术语、需求/Bug 分级标准与通用规范（管理员维护）。" },
];

export function AgentMemories() {
  const [scope, setScope] = useState<MemoryScope>("user");
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [kinds, setKinds] = useState<KindMeta[]>([]);
  const [projects, setProjects] = useState<ProjectOpt[]>([]);
  const [enterprise, setEnterprise] = useState<EnterpriseMeta>(null);
  const [projectFilter, setProjectFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [editing, setEditing] = useState<MemoryItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [formKind, setFormKind] = useState<MemoryKind>("preference");
  const [formProjectId, setFormProjectId] = useState("");
  const [formTitle, setFormTitle] = useState("");
  const [formContent, setFormContent] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/ai/memories", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "加载失败");
      setMemories(data.memories || []);
      setKinds(data.kinds || []);
      setProjects(data.projects || []);
      setEnterprise(data.enterprise || null);
    } catch (e) {
      setError((e as Error).message || "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const canCreateInScope = useMemo(() => {
    if (scope === "user") return true;
    if (scope === "project") return projects.length > 0;
    return !!enterprise?.canEdit;
  }, [scope, projects.length, enterprise]);

  const visibleList = useMemo(() => {
    return memories.filter((m) => {
      if (m.scope !== scope) return false;
      if (scope === "project" && projectFilter && m.projectId !== projectFilter) return false;
      return true;
    });
  }, [memories, scope, projectFilter]);

  const contextItems = visibleList.filter((m) => m.kind === "context");
  const memoryItems = visibleList.filter((m) => m.kind !== "context");

  function openCreate(defaultKind: MemoryKind) {
    setEditing(null);
    setCreating(true);
    setFormKind(defaultKind);
    setFormProjectId(projectFilter || projects[0]?.id || "");
    setFormTitle("");
    setFormContent("");
    setError("");
  }

  function openEdit(item: MemoryItem) {
    setCreating(false);
    setEditing(item);
    setFormKind(item.kind);
    setFormProjectId(item.projectId || "");
    setFormTitle(item.title);
    setFormContent(item.content);
    setError("");
  }

  function closeForm() {
    setCreating(false);
    setEditing(null);
  }

  async function saveForm(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const url = editing ? `/api/ai/memories/${editing.id}` : "/api/ai/memories";
      const method = editing ? "PATCH" : "POST";
      const payload = editing
        ? { kind: formKind, title: formTitle, content: formContent }
        : {
            scope,
            projectId: scope === "project" ? formProjectId : undefined,
            enterpriseId: scope === "enterprise" ? enterprise?.id : undefined,
            kind: formKind,
            title: formTitle,
            content: formContent,
          };
      const res = await fetch(url, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存失败");
      closeForm();
      await load();
    } catch (e) {
      setError((e as Error).message || "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled(item: MemoryItem) {
    setBusyId(item.id);
    setError("");
    try {
      const res = await fetch(`/api/ai/memories/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !item.enabled }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "更新失败");
      await load();
    } catch (e) {
      setError((e as Error).message || "更新失败");
    } finally {
      setBusyId(null);
    }
  }

  async function removeItem(item: MemoryItem) {
    if (!window.confirm(`确定删除「${item.title}」？删除后小围不再参考这条内容。`)) return;
    setBusyId(item.id);
    setError("");
    try {
      const res = await fetch(`/api/ai/memories/${item.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "删除失败");
      await load();
    } catch (e) {
      setError((e as Error).message || "删除失败");
    } finally {
      setBusyId(null);
    }
  }

  const activeTab = SCOPE_TABS.find((t) => t.key === scope)!;
  const canEditScope = scope !== "enterprise" || !!enterprise?.canEdit;

  function renderCard(item: MemoryItem) {
    const isBusy = busyId === item.id;
    return (
      <div key={item.id} className={`nv-mem-item${item.enabled ? "" : " is-off"}`}>
        <div className="nv-mem-item-head">
          <div className="nv-mem-item-title">
            <span className={`nv-mem-badge is-${item.kind}`}>{item.kindLabel}</span>
            {item.projectName ? <span className="nv-mem-proj">{item.projectName}</span> : null}
            <strong>{item.title}</strong>
            {!item.enabled ? <span className="nv-mem-off">已停用</span> : null}
          </div>
          {canEditScope ? (
            <div className="nv-mem-actions">
              <button type="button" className="btn-ghost nv-head-btn" disabled={isBusy} onClick={() => openEdit(item)} title="编辑">
                <Pencil size={13} aria-hidden="true" />
                编辑
              </button>
              <button type="button" className="btn-ghost nv-head-btn" disabled={isBusy} onClick={() => void toggleEnabled(item)} title={item.enabled ? "停用" : "启用"}>
                <Power size={13} aria-hidden="true" />
                {item.enabled ? "停用" : "启用"}
              </button>
              <button type="button" className="btn-ghost nv-head-btn" disabled={isBusy} onClick={() => void removeItem(item)} title="删除">
                <Trash2 size={13} aria-hidden="true" />
                删除
              </button>
            </div>
          ) : null}
        </div>
        <p className="nv-mem-content">{item.content}</p>
        <div className="nv-mem-meta">
          <span>更新于 {new Date(item.updatedAt).toLocaleString("zh-CN", { hour12: false })}</span>
          {item.sourceTaskId ? <span> · 来自小围任务沉淀</span> : null}
        </div>
      </div>
    );
  }

  return (
    <div className="nv-mem-page">
      <div className="nv-mem-bar">
        <div className="nv-mem-tabs" role="tablist" aria-label="记忆范围">
          {SCOPE_TABS.map((t) => {
            const count = memories.filter((m) => m.scope === t.key).length;
            return (
              <button key={t.key} type="button" role="tab" aria-selected={scope === t.key} className={`nv-mem-tab${scope === t.key ? " is-active" : ""}`} onClick={() => { setScope(t.key); closeForm(); }}>
                <span>{t.label}</span>
                <span className="nv-mem-count">{count}</span>
              </button>
            );
          })}
        </div>
        <div className="nv-mem-bar-right">
          {scope === "project" && projects.length > 0 ? (
            <select className="input nv-mem-select" aria-label="按项目筛选" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)}>
              <option value="">全部项目</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          ) : null}
          {canCreateInScope ? (
            <button type="button" className="btn-primary nv-head-btn" onClick={() => openCreate(scope === "enterprise" ? "context" : "preference")}>
              <Plus size={14} aria-hidden="true" />
              新增{scope === "enterprise" ? "说明 / 记忆" : "记忆"}
            </button>
          ) : null}
        </div>
      </div>

      <p className="nv-mem-hint">{activeTab.hint}</p>
      {error ? <div className="nv-mem-error">{error}</div> : null}

      {creating || editing ? (
        <form className="nv-mem-form" onSubmit={(e) => void saveForm(e)}>
          <div className="nv-mem-form-head">
            <strong>{editing ? "编辑记忆" : `新增${activeTab.label}`}</strong>
            <button type="button" className="btn-ghost nv-head-btn" onClick={closeForm}>
              <X size={14} aria-hidden="true" />
              取消
            </button>
          </div>
          <div className="nv-mem-form-row">
            <label className="nv-mem-field">
              <span>类型</span>
              <select className="input nv-mem-select" value={formKind} onChange={(e) => setFormKind(e.target.value as MemoryKind)}>
                {kinds.map((k) => (
                  <option key={k.key} value={k.key}>
                    {k.label} — {k.desc}
                  </option>
                ))}
              </select>
            </label>
            {!editing && scope === "project" ? (
              <label className="nv-mem-field">
                <span>所属项目</span>
                <select className="input nv-mem-select" value={formProjectId} onChange={(e) => setFormProjectId(e.target.value)} required>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
          <label className="nv-mem-field">
            <span>标题（用于索引展示，≤ 80 字）</span>
            <input className="input" maxLength={80} value={formTitle} onChange={(e) => setFormTitle(e.target.value)} placeholder="例如：周报输出格式偏好 / 需求分级口径" required />
          </label>
          <label className="nv-mem-field">
            <span>正文内容（≤ 4000 字；「工作说明」将自动全文带入对话，其余类型按索引按需读取）</span>
            <textarea className="input nv-mem-textarea" rows={5} maxLength={4000} value={formContent} onChange={(e) => setFormContent(e.target.value)} placeholder="写清楚希望小围长期记住的规则、背景、口径或习惯…" required />
          </label>
          <div className="nv-mem-form-foot">
            <button type="submit" className="btn-primary nv-head-btn" disabled={saving}>
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </form>
      ) : null}

      {loading ? (
        <div className="nv-mem-empty">加载中…</div>
      ) : (
        <div className="nv-mem-groups">
          <section className="nv-mem-card">
            <header className="nv-mem-card-head">
              <div>
                <BookOpen size={15} aria-hidden="true" />
                <h3>工作说明（自动全文注入）</h3>
                <span>对齐项目级规则文档，对话与动手模式每次自动带入</span>
              </div>
              {canCreateInScope ? (
                <button type="button" className="btn-secondary nv-head-btn" onClick={() => openCreate("context")}>
                  <Plus size={13} aria-hidden="true" />
                  添加工作说明
                </button>
              ) : null}
            </header>
            {contextItems.length ? <div className="nv-mem-list">{contextItems.map(renderCard)}</div> : <div className="nv-mem-empty">还没有工作说明。可写团队术语、模块分工或常用文档空间说明。</div>}
          </section>

          <section className="nv-mem-card">
            <header className="nv-mem-card-head">
              <div>
                <h3>长期记忆条目（索引注入 · 按需读取）</h3>
                <span>偏好、纠偏、决策约定与资料指针，避免过多内容占满上下文窗口</span>
              </div>
            </header>
            {memoryItems.length ? <div className="nv-mem-list">{memoryItems.map(renderCard)}</div> : <div className="nv-mem-empty">还没有记忆条目。可在对话中对小围说「记住……」，或在审批拒绝时勾选「记为纠偏记忆」。</div>}
          </section>
        </div>
      )}
    </div>
  );
}
