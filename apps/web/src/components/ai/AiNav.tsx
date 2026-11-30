"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, ChevronRight, ListChecks, MessageSquare, Plus, Workflow } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ProjectIcon } from "@/components/projects/ProjectIcon";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Modal, ModalCancelButton } from "@/components/ui/Modal";
import { useConfirm } from "@/components/ui/Confirm";
import { useToast } from "@/components/ui/Toast";

export const AI_CHATS_CHANGED = "pm-ai-chats-changed";
/** 任务状态变了（确认、停止）时通知侧栏刷新「等我确认」的数字 */
export const AI_TASKS_CHANGED = "pm-ai-tasks-changed";

type Chat = { id: string; title: string; scope: string; projectId: string | null; updatedAt: string };
type NavProject = { id: string; name: string; iconUrl?: string | null };

const OPEN_KEY = "pm-ai-open-projects";
/** 项目下默认显示几条对话，多的点「更多」 */
const PER_PROJECT = 5;

/**
 * AI 侧栏，按常规对话产品的样子：任务 / 自动化规则，「项目」（每个项目下是在该项目里的对话，点项目名 = 在项目里开新对话），
 * 「对话」（没有关联项目的对话）。对话可重命名、删除。
 */
export function AiNav({ onNavigate, projects = [] }: { onNavigate: () => void; projects?: NavProject[] }) {
  const [chats, setChats] = useState<Chat[]>([]);
  const pathname = usePathname();
  const sp = useSearchParams();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const onAi = pathname === "/ai";
  const current = onAi ? sp.get("c") : null;
  const currentProject = onAi && !current ? sp.get("p") : null;
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [chatsOpen, setChatsOpen] = useState(true);
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set());
  const [more, setMore] = useState<Set<string>>(() => new Set());
  const [waiting, setWaiting] = useState(0);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [renameError, setRenameError] = useState("");
  const tab = pathname.startsWith("/ai/tasks") ? (sp.get("tab") === "rules" ? "rules" : "tasks") : null;

  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(OPEN_KEY) || "[]");
      if (Array.isArray(v)) setOpenIds(new Set(v.map(String)));
    } catch {
      /* 读不到就全收起 */
    }
  }, []);
  function setOpen(id: string, open: boolean) {
    setOpenIds((s) => {
      const n = new Set(s);
      if (open) n.add(id);
      else n.delete(id);
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify([...n]));
      } catch {
        /* 忽略 */
      }
      return n;
    });
  }

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/ai/agent/waiting", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { waiting: 0 }))
        .then((d) => alive && setWaiting(Number(d.waiting) || 0))
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(load, 60_000);
    window.addEventListener(AI_TASKS_CHANGED, load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener(AI_TASKS_CHANGED, load);
    };
  }, []);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/ai/conversations", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { conversations: [] }))
        .then((d) => alive && setChats(d.conversations || []))
        .catch(() => undefined);
    void load();
    window.addEventListener(AI_CHATS_CHANGED, load);
    return () => {
      alive = false;
      window.removeEventListener(AI_CHATS_CHANGED, load);
    };
  }, []);

  const known = useMemo(() => new Set(projects.map((p) => p.id)), [projects]);
  const byProject = useMemo(() => {
    const m = new Map<string, Chat[]>();
    for (const c of chats) {
      if (c.scope !== "project" || !c.projectId || !known.has(c.projectId)) continue;
      m.set(c.projectId, [...(m.get(c.projectId) || []), c]);
    }
    return m;
  }, [chats, known]);
  // 不在「我的项目」里的项目对话也放进「对话」，免得找不到
  const loose = useMemo(() => chats.filter((c) => !(c.scope === "project" && c.projectId && known.has(c.projectId))), [chats, known]);
  // 当前对话所在的项目自动展开
  const currentChatProject = chats.find((c) => c.id === current)?.projectId || null;
  const activeProject = currentProject || (currentChatProject && known.has(currentChatProject) ? currentChatProject : null);
  // 有对话的项目排在前面（按最近对话时间），其余保持原顺序
  const orderedProjects = useMemo(() => {
    const last = (id: string) => byProject.get(id)?.[0]?.updatedAt || "";
    return [...projects].sort((a, b) => (last(b.id) > last(a.id) ? 1 : last(b.id) < last(a.id) ? -1 : 0));
  }, [projects, byProject]);

  async function remove(c: Chat) {
    if (!(await confirm({ title: `删除对话「${c.title}」？`, body: "删除后不能恢复。", confirmLabel: "删除", tone: "danger" }))) return;
    const res = await fetch(`/api/ai/conversations/${encodeURIComponent(c.id)}`, { method: "DELETE" });
    if (!res.ok) return toast.error("删除失败");
    setChats((l) => l.filter((x) => x.id !== c.id));
    window.dispatchEvent(new Event(AI_CHATS_CHANGED));
    if (c.id === current) router.push(c.scope === "project" && c.projectId ? `/ai?p=${c.projectId}` : "/ai");
  }
  async function saveRename() {
    if (!renaming) return;
    const title = renaming.title.trim();
    if (!title) return setRenameError("请输入名称");
    const res = await fetch(`/api/ai/conversations/${encodeURIComponent(renaming.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return setRenameError(d.error || "保存失败");
    setRenaming(null);
    window.dispatchEvent(new Event(AI_CHATS_CHANGED));
  }

  function chatRow(c: Chat, nested: boolean) {
    const active = c.id === current;
    return (
      <div key={c.id} className={`doc-space-row ai-chat-row${nested ? " is-nested" : ""}${active ? " is-active" : ""}`}>
        <Link href={`/ai?c=${c.id}`} className="doc-space-link" aria-current={active ? "page" : undefined} onClick={onNavigate} title={c.title}>
          {nested ? null : <MessageSquare size={16} aria-hidden="true" />}
          <span className="nv-nav-label">{c.title}</span>
        </Link>
        <span className="doc-row-acts">
          <ActionMenu
            label={`对话「${c.title}」更多操作`}
            items={[
              { label: "重命名", onSelect: () => (setRenameError(""), setRenaming({ id: c.id, title: c.title })) },
              { label: "删除", tone: "danger", onSelect: () => void remove(c) },
            ]}
          />
        </span>
      </div>
    );
  }

  return (
    <>
      <div className="nv-nav-group">
        <div className="nv-nav-list">
          <Link href="/ai/tasks" className={`nv-nav-item${tab === "tasks" ? " is-active" : ""}`} aria-current={tab === "tasks" ? "page" : undefined} onClick={onNavigate}>
            <ListChecks size={16} aria-hidden="true" />
            <span className="nv-nav-label">任务</span>
            {waiting ? (
              <span className="nv-nav-count" aria-label={`${waiting} 个等我确认`}>
                {waiting}
              </span>
            ) : null}
          </Link>
          <Link href="/ai/tasks?tab=rules" className={`nv-nav-item${tab === "rules" ? " is-active" : ""}`} aria-current={tab === "rules" ? "page" : undefined} onClick={onNavigate}>
            <Workflow size={16} aria-hidden="true" />
            <span className="nv-nav-label">自动化规则</span>
          </Link>
        </div>
      </div>

      {projects.length ? (
        <div className="nv-nav-group">
          <div className="nv-nav-group-head">
            <button type="button" className="nv-nav-group-label" aria-expanded={projectsOpen} onClick={() => setProjectsOpen((v) => !v)}>
              项目
              <ChevronDown size={12} aria-hidden="true" className="nv-caret" />
            </button>
          </div>
          {projectsOpen ? (
            <div className="nv-nav-list">
              {orderedProjects.map((p) => {
                const list = byProject.get(p.id) || [];
                const open = openIds.has(p.id) || activeProject === p.id;
                const shown = more.has(p.id) ? list : list.slice(0, PER_PROJECT);
                const here = currentProject === p.id;
                return (
                  <div key={p.id}>
                    <div className={`doc-space-row ai-project-row${here ? " is-active" : ""}`}>
                      <button
                        type="button"
                        className="doc-space-caret"
                        aria-expanded={open}
                        aria-label={`${open ? "收起" : "展开"}「${p.name}」的对话`}
                        disabled={!list.length}
                        onClick={() => setOpen(p.id, !open)}
                      >
                        {list.length ? open ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" /> : null}
                      </button>
                      <Link href={`/ai?p=${p.id}`} className="doc-space-link" aria-current={here ? "page" : undefined} onClick={() => (setOpen(p.id, true), onNavigate())} title={`在「${p.name}」里对话`}>
                        <ProjectIcon name={p.name} src={p.iconUrl} size={16} />
                        <span className="nv-nav-label">{p.name}</span>
                      </Link>
                      {list.length ? <span className="doc-space-count">{list.length}</span> : null}
                      <span className="doc-row-acts">
                        <Link href={`/ai?p=${p.id}`} className="icon-button doc-tree-root-add" aria-label={`在「${p.name}」新建对话`} title="新建对话" onClick={onNavigate}>
                          <Plus size={14} aria-hidden="true" />
                        </Link>
                      </span>
                    </div>
                    {open && list.length ? (
                      <div className="ai-project-chats">
                        {shown.map((c) => chatRow(c, true))}
                        {list.length > PER_PROJECT ? (
                          <button
                            type="button"
                            className="ai-more"
                            onClick={() =>
                              setMore((s) => {
                                const n = new Set(s);
                                if (n.has(p.id)) n.delete(p.id);
                                else n.add(p.id);
                                return n;
                              })
                            }
                          >
                            {more.has(p.id) ? "收起" : `更多（${list.length - PER_PROJECT}）`}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="nv-nav-group">
        <div className="nv-nav-group-head">
          <button type="button" className="nv-nav-group-label" aria-expanded={chatsOpen} onClick={() => setChatsOpen((v) => !v)}>
            对话
            <ChevronDown size={12} aria-hidden="true" className="nv-caret" />
          </button>
        </div>
        {chatsOpen ? (
          loose.length ? (
            <div className="nv-nav-list">{loose.map((c) => chatRow(c, false))}</div>
          ) : (
            <p className="ai-nav-empty">还没有对话</p>
          )
        ) : null}
      </div>

      <Modal open={Boolean(renaming)} onClose={() => setRenaming(null)} title="重命名对话">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void saveRename();
          }}
        >
          <input
            className="input w-full"
            value={renaming?.title || ""}
            maxLength={60}
            autoFocus
            aria-label="对话名称"
            onChange={(e) => (setRenameError(""), setRenaming((r) => (r ? { ...r, title: e.target.value } : r)))}
          />
          {renameError ? <p className="text-sm text-nv-danger-fg">{renameError}</p> : null}
          <div className="flex justify-end gap-2">
            <ModalCancelButton>取消</ModalCancelButton>
            <button type="submit" className="btn-primary">
              保存
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}
