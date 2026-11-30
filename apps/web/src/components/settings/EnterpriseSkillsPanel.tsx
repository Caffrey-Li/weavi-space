"use client";

import { skillBrief } from "./SkillsPanel";
import { useCallback, useEffect, useId, useState } from "react";
import { BookOpen, FileText, FlaskConical, Plus, Sparkles, type LucideIcon } from "lucide-react";
import { Modal, ModalCancelButton } from "@/components/ui/Modal";
import { useConfirm } from "@/components/ui/Confirm";
import { useToast } from "@/components/ui/Toast";
import { SkillFilesInput, type SkillFile } from "./SkillFilesInput";

type Row = { id: string; name: string; description: string; content: string; files: SkillFile[]; overrides: string | null; overrideMode: string | null; category: string; updatedAt: string; editor: string };
type Cat = { key: string; title: string; where: string };
type View = { scopes: { id: string; name: string }[]; scope: string; builtin: { key: string; name: string; description: string; category: string }[]; categories: Cat[]; skills: Row[] };
type Form = { id?: string; kind: "new" | "custom"; overrides: string; overrideMode: "append" | "replace"; category: string; name: string; description: string; content: string; files: SkillFile[] };

/** 分类卡片的图标：和使用节点对应（需求分析与 PRD / 测试 / 文档空间 / 其他） */
const CAT_ICONS: Record<string, LucideIcon> = { prd: FileText, test: FlaskConical, docs: BookOpen, other: Sparkles };

const day = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
};

/**
 * T35 企业 skill 管理：内置能力的定制（补充企业要求 / 整份替换）和企业新增的 skill。
 * 11-29 按使用节点分类（和个人能力一致：需求分析与 PRD / 测试 / 文档空间 / 其他），每类里先列内置能力，再列本企业新增的；新增时选分类。
 * 11-30（九）每个分类显示为一张卡片：卡片头 = 图标、分类名、数量、用在哪里、「新增 skill」；卡片内逐行列出该类的内置能力和企业 skill，行间单线。
 * 系统超管可以切换企业；企业超管只管本企业。
 */
export function EnterpriseSkillsPanel() {
  const toast = useToast();
  const confirm = useConfirm();
  const id = useId();
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");

  const load = useCallback(async (scope?: string) => {
    const r = await fetch(`/api/system/skills${scope !== undefined ? `?scope=${encodeURIComponent(scope)}` : ""}`, { cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return setError(d.error || "读取失败");
    setView(d as View);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!view) return error ? <p className="nv-set-error">{error}</p> : <p className="nv-set-hint">正在读取…</p>;
  const custom = new Map(view.skills.filter((s) => s.overrides).map((s) => [s.overrides!, s]));
  const added = view.skills.filter((s) => !s.overrides);

  const edit = (r: Row) => {
    setFormError("");
    setForm({ id: r.id, kind: r.overrides ? "custom" : "new", overrides: r.overrides || "", overrideMode: r.overrideMode === "replace" ? "replace" : "append", category: r.category || "other", name: r.name, description: r.description, content: r.content, files: r.files });
  };
  const customize = (key: string) => {
    const hit = custom.get(key);
    if (hit) return edit(hit);
    setFormError("");
    setForm({ kind: "custom", overrides: key, overrideMode: "append", category: "", name: "", description: "", content: "", files: [] });
  };
  const addNew = (category: string) => {
    setFormError("");
    setForm({ kind: "new", overrides: "", overrideMode: "append", category, name: "", description: "", content: "", files: [] });
  };

  async function save() {
    if (!form || !view) return;
    setBusy(true);
    setFormError("");
    const r = await fetch("/api/system/skills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: view.scope, id: form.id, name: form.name, description: form.description, content: form.content, files: form.files, overrides: form.kind === "custom" ? form.overrides : null, overrideMode: form.overrideMode, category: form.category }),
    });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) return setFormError(d.error || "保存失败");
    setForm(null);
    toast.success("已保存，本企业成员立即生效");
    void load(view.scope);
  }

  async function remove(r: Row) {
    if (!view) return;
    if (!(await confirm({ title: r.overrides ? `取消对「${r.name}」的定制？` : `删除「${r.name}」？`, body: r.overrides ? "取消后成员用回系统内置的说明。" : "删除后本企业成员不能再用这个 skill；需求交付里已经生成的内容不受影响。", confirmLabel: r.overrides ? "取消定制" : "删除", tone: "danger" }))) return;
    const res = await fetch(`/api/system/skills?scope=${encodeURIComponent(view.scope)}&id=${r.id}`, { method: "DELETE" });
    if (res.ok) {
      toast.success("已处理");
      void load(view.scope);
    } else toast.error("操作失败");
  }

  const builtinName = (key: string) => view.builtin.find((b) => b.key === key)?.name || key;

  return (
    <>
      {view.scopes.length > 1 ? (
        <label className="nv-loginmgr-scope" htmlFor={`${id}-scope`}>
          <span>管理范围</span>
          <select id={`${id}-scope`} className="input" value={view.scope} onChange={(e) => void load(e.target.value)}>
            {view.scopes.map((s) => (
              <option key={s.id || "system"} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <ul className="nv-skcards" aria-label="企业 skill 分类">
        {view.categories.map((cat) => {
          const builtins = view.builtin.filter((b) => b.category === cat.key);
          const mine = added.filter((r) => (r.category || "other") === cat.key);
          const customized = builtins.filter((b) => custom.has(b.key)).length;
          const Icon = CAT_ICONS[cat.key] || Sparkles;
          const stats = [builtins.length ? `内置 ${builtins.length}` : "", mine.length ? `企业 ${mine.length}` : "", customized ? `已定制 ${customized}` : ""].filter(Boolean);
          return (
            <li key={cat.key} className="nv-skcard" aria-labelledby={`${id}-${cat.key}`}>
              <div className="nv-skcard-head">
                <span className="nv-skcard-icon" aria-hidden="true">
                  <Icon size={18} />
                </span>
                <div className="nv-skcard-title">
                  <div className="nv-skcard-name">
                    <b id={`${id}-${cat.key}`}>{cat.title}</b>
                    {stats.length ? <span className="nv-skcard-stats">{stats.join(" · ")}</span> : null}
                  </div>
                  <p title={cat.where}>{cat.where}</p>
                </div>
                <button type="button" className="btn-secondary nv-head-btn" onClick={() => addNew(cat.key)}>
                  <Plus size={14} aria-hidden="true" />
                  新增 skill
                </button>
              </div>
              {builtins.length || mine.length ? (
                <ul className="nv-skcard-list">
                  {builtins.map((b) => {
                    const c = custom.get(b.key);
                    return (
                      <li key={b.key} className="nv-skcard-item">
                        <div className="nv-skcard-text">
                          <div className="nv-skcard-line">
                            <b>{b.name}</b>
                            <span className="nv-tag is-neutral">内置</span>
                            {c ? <span className="nv-tag is-info">{c.overrideMode === "replace" ? "已替换" : "已补充要求"}</span> : null}
                          </div>
                          <p>{c ? `${c.editor} · ${day(c.updatedAt)} 更新${c.files.length ? ` · ${c.files.length} 个参考文件` : ""}` : skillBrief(b.description)}</p>
                        </div>
                        <div className="nv-skcard-ops">
                          {c ? (
                            <button type="button" className="btn-ghost nv-head-btn" onClick={() => void remove(c)}>
                              取消定制
                            </button>
                          ) : null}
                          <button type="button" className="btn-secondary nv-head-btn" onClick={() => customize(b.key)}>
                            {c ? "修改" : "定制"}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                  {mine.map((r) => (
                    <li key={r.id} className="nv-skcard-item">
                      <div className="nv-skcard-text">
                        <div className="nv-skcard-line">
                          <b>{r.name}</b>
                          <span className="nv-tag is-info">企业</span>
                        </div>
                        <p>{[r.description ? skillBrief(r.description) : "", `${r.editor} · ${day(r.updatedAt)} 更新`, r.files.length ? `${r.files.length} 个参考文件` : ""].filter(Boolean).join(" · ")}</p>
                      </div>
                      <div className="nv-skcard-ops">
                        <button type="button" className="btn-ghost nv-head-btn is-danger" onClick={() => void remove(r)}>
                          删除
                        </button>
                        <button type="button" className="btn-secondary nv-head-btn" onClick={() => edit(r)}>
                          修改
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="nv-skcard-empty">还没有这一类的 skill</p>
              )}
            </li>
          );
        })}
      </ul>

      <Modal open={Boolean(form)} onClose={() => setForm(null)} title={form?.kind === "custom" ? `定制内置能力 · ${builtinName(form.overrides)}` : form?.id ? "修改企业 skill" : "新增企业 skill"} busy={busy} dirty={Boolean(form?.content)} wide>
        {form ? (
          <div className="nv-pform">
            <div className="nv-pform-body">
              {formError ? (
                <div role="alert" className="banner-error">
                  {formError}
                </div>
              ) : null}
              {form.kind === "custom" ? (
                <label className="nv-pfield" htmlFor={`${id}-mode`}>
                  <span className="nv-pfield-label">定制方式</span>
                  <select id={`${id}-mode`} className="input" value={form.overrideMode} onChange={(e) => setForm({ ...form, overrideMode: e.target.value as Form["overrideMode"] })}>
                    <option value="append">补充企业要求（保留内置说明，追加在后面，优先级更高）</option>
                    <option value="replace">整份替换（只用下面的说明和参考文件）</option>
                  </select>
                </label>
              ) : (
                <>
                <label className="nv-pfield" htmlFor={`${id}-cat`}>
                  <span className="nv-pfield-label">分类</span>
                  <select id={`${id}-cat`} className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                    {view?.categories.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="nv-set-grid">
                  <label className="nv-pfield" htmlFor={`${id}-name`}>
                    <span className="nv-pfield-label">名称</span>
                    <input id={`${id}-name`} className="input" value={form.name} maxLength={60} placeholder="不填就读 SKILL.md 的 name" onChange={(e) => setForm({ ...form, name: e.target.value })} />
                  </label>
                  <label className="nv-pfield" htmlFor={`${id}-desc`}>
                    <span className="nv-pfield-label">简介</span>
                    <input id={`${id}-desc`} className="input" value={form.description} maxLength={300} placeholder="不填就读 SKILL.md 的 description" onChange={(e) => setForm({ ...form, description: e.target.value })} />
                  </label>
                </div>
                </>
              )}
              <label className="nv-pfield" htmlFor={`${id}-c`}>
                <span className="nv-pfield-label">{form.kind === "custom" && form.overrideMode === "append" ? "企业补充要求" : "SKILL.md 内容"}</span>
                <textarea
                  id={`${id}-c`}
                  className="input nv-set-textarea is-code"
                  rows={12}
                  value={form.content}
                  placeholder={form.kind === "custom" && form.overrideMode === "append" ? "例如：PRD 必须包含「数据埋点」「灰度方案」两章；验收标准按 Given / When / Then 写。" : "---\nname: 企业 PRD 模板\ndescription: …\n---\n# 说明…"}
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                />
              </label>
              <SkillFilesInput files={form.files} onChange={(files) => setForm({ ...form, files })} />
            </div>
            <div className="nv-pform-foot">
              <span className="nv-pform-note">只按说明文字作答，不执行其中的脚本和工具</span>
              <ModalCancelButton className="btn-secondary nv-head-btn" />
              <button type="button" className="btn-primary nv-head-btn" disabled={busy || form.content.trim().length < 10} onClick={() => void save()}>
                {busy ? "保存中…" : "保存"}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
