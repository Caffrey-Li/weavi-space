"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowUp, Check, Hand, LoaderCircle, Maximize2, Sparkles, X } from "lucide-react";
import { Markdown } from "./Markdown";
import { XiaoweiAvatar } from "./XiaoweiAvatar";
import type { AgentTaskView } from "./AgentRun";
import { AI_CHATS_CHANGED } from "./AiNav";
import { AgentModeChip, AgentRuns, netMsg, useDeliveryAgent, useDlAgentMode } from "@/components/docs/delivery/DeliveryAgent";

type Option = { credentialId: string; model: string; label: string; disabled: boolean };
type Msg = { id: string; role: "user" | "assistant"; content: string; error?: boolean };
type TaskRow = { id: string; status: string; goal: string; lastStep: string | null };

/** 打开 / 关闭小围面板的全局事件（页面里的「问小围」按钮、快捷键都发这个） */
export const XIAOWEI_TOGGLE = "xiaowei:toggle";
export function toggleXiaowei(open?: boolean) {
  window.dispatchEvent(new CustomEvent(XIAOWEI_TOGGLE, { detail: open }));
}

/** 按当前页面给几条可以直接问的话 */
function suggestionsFor(pathname: string, projectName?: string): string[] {
  const p = projectName ? `「${projectName}」` : "";
  if (/\/board/.test(pathname)) return [`${p}看板上哪些卡片卡住了？`, "帮我把待处理的任务排个优先级"];
  if (/\/requirements/.test(pathname)) return [`总结${p}本周需求变化`, "哪些需求已经逾期？"];
  if (/\/bugs/.test(pathname)) return ["本周新增了哪些 Bug？", "哪些严重 Bug 还没人处理？"];
  if (/\/releases/.test(pathname)) return ["下一次发版还有哪些风险？", "最近一次发版修复了什么？"];
  if (/^\/docs\/[^/]+\/pages\/[^/]+\/edit/.test(pathname)) return ["这篇文档还缺什么？", "帮我把开头改得更清楚", "总结成 3 条要点"];
  if (/^\/docs\/[^/]+\/pages\//.test(pathname)) return ["总结这篇文档的要点", "这篇文档有哪些没说清楚的地方？"];
  if (/^\/docs/.test(pathname)) return ["帮我总结这个空间最近更新的文档", "哪些需求还缺需求文档？"];
  return ["总结本周进展", "谁在等我评审？", "查一下发版计划", "帮我拆分需求"];
}

function greet() {
  const h = new Date().getHours();
  return h < 6 ? "夜深了" : h < 11 ? "早上好" : h < 13 ? "中午好" : h < 18 ? "下午好" : "晚上好";
}

/**
 * 右侧「小围」面板（11-26 按新版界面稿）：全局栏「问小围」或 ⌘J 打开。
 * 上面是问候、正在执行的代理任务（步骤进度）和等你确认的操作，中间是这次的对话，下面是建议问题和输入框。
 * 对话只读问答，走 /api/ai/conversations（范围：在项目里 = 该项目，否则 = 工作区），完整对话在「AI」页继续。
 */
export function XiaoweiPanel({
  open,
  onClose,
  userName,
  project,
}: {
  open: boolean;
  onClose: () => void;
  userName?: string;
  project?: { id: string; name: string } | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [options, setOptions] = useState<Option[] | null>(null);
  const [active, setActive] = useState<AgentTaskView & { goal?: string } | null>(null);
  const [waiting, setWaiting] = useState<(TaskRow & { pending?: AgentTaskView["pending"] })[]>([]);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [resolving, setResolving] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // 12-01：在文档页 / 文档编辑页打开时，关联当前文档（普通问答带上正文，动手模式带上页面 id）
  const docMatch = pathname.match(/^\/docs\/([^/]+)\/pages\/([^/]+)(\/edit)?/);
  const docSpace = docMatch?.[1] && docMatch[1] !== "home" ? docMatch[1] : null;
  const docPageId = docSpace ? docMatch![2] : null;
  const editing = Boolean(docMatch?.[3]);
  const scopeProject = project?.id || docSpace;
  const scopeKey = `${scopeProject || "workspace"}:${docPageId || ""}`;
  const [agentOn, setAgentOn] = useDlAgentMode();
  const agentCtx = docPageId
    ? `【当前位置】用户${editing ? "正在编辑" : "正在看"}文档（id：${docPageId}）。${editing ? "用户正在编辑器里改这篇文档，可能有还没发布的草稿：不要用 update_doc_page 直接发布，把建议的修改写在回复里，由用户自己粘贴到编辑器。" : "要改这篇文档时，先用 get_doc_page 读全文，再用 update_doc_page 提交修改后的完整正文。"}`
    : "";
  const agent = useDeliveryAgent({ projectId: scopeProject || "", context: agentCtx, onDone: () => router.refresh() });

  // 换了项目就开新对话（范围不同）
  useEffect(() => {
    setMessages([]);
    setChatId(null);
  }, [scopeKey]);

  const loadTasks = useCallback(async () => {
    try {
      const [a, w] = await Promise.all([
        fetch("/api/ai/agent/tasks?status=active", { cache: "no-store" }).then((r) => (r.ok ? r.json() : { tasks: [] })),
        fetch("/api/ai/agent/tasks?status=waiting", { cache: "no-store" }).then((r) => (r.ok ? r.json() : { tasks: [] })),
      ]);
      const first: TaskRow | undefined = (a.tasks || [])[0];
      if (first) {
        const d = await fetch(`/api/ai/agent/${encodeURIComponent(first.id)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
        setActive(d?.task ? { ...d.task, goal: first.goal } : null);
      } else setActive(null);
      const rows: TaskRow[] = (w.tasks || []).slice(0, 2);
      const full = await Promise.all(
        rows.map((t) =>
          fetch(`/api/ai/agent/${encodeURIComponent(t.id)}`, { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => ({ ...t, pending: d?.task?.pending ?? null }))
            .catch(() => t),
        ),
      );
      setWaiting(full);
    } catch {
      /* 面板里的任务只是提示，读不到就不显示 */
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadTasks();
    if (options === null) {
      fetch("/api/ai/models", { cache: "no-store" })
        .then((r) => r.json())
        .then((d: { options?: Option[] }) => setOptions(d.options || []))
        .catch(() => setOptions([]));
    }
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [open, loadTasks, options]);

  // 有正在执行的任务时每 3 秒刷新一次
  useEffect(() => {
    if (!open || !active || (active.status !== "running" && active.status !== "queued")) return;
    const t = window.setInterval(() => void loadTasks(), 3000);
    return () => window.clearInterval(t);
  }, [open, active, loadTasks]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  // Esc 关闭（有弹窗时让弹窗先处理）
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || document.querySelector("[aria-modal='true']")) return;
      onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const model = useMemo(() => (options || []).find((o) => !o.disabled), [options]);
  const suggestions = useMemo(() => suggestionsFor(pathname, project?.name), [pathname, project?.name]);

  async function send(text?: string) {
    const q = (text ?? input).trim();
    if (!q || busy) return;
    if (!model) {
      setMessages((m) => [...m, { id: `u-${Date.now()}`, role: "user", content: q }, { id: `e-${Date.now()}`, role: "assistant", content: "还没有可用的模型。请先在「设置 · 我的模型」里添加模型，或请企业管理员开通企业模型。", error: true }]);
      setInput("");
      return;
    }
    if (agentOn) {
      if (!scopeProject) {
        setMessages((m) => [...m, { id: `e-${Date.now()}`, role: "assistant", content: "动手模式需要在项目或文档空间里使用：先进入一个项目或文档，再交代任务。", error: true }]);
        return;
      }
      setInput("");
      if (!(await agent.start(q, model.credentialId, model.model))) setInput(q);
      return;
    }
    setInput("");
    setMessages((m) => [...m, { id: `u-${Date.now()}`, role: "user", content: q }]);
    setBusy(true);
    try {
      const res = await fetch("/api/ai/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: chatId || undefined,
          message: q,
          scope: scopeProject ? "project" : "workspace",
          projectId: scopeProject || undefined,
          pageId: docPageId || undefined,
          credentialId: model.credentialId,
          model: model.model,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || (res.status === 401 ? "登录已过期，请刷新页面重新登录" : res.status >= 500 ? `服务器出错了（${res.status}），请稍后重试` : "暂时无法回答，请重试"));
      setChatId(data.conversationId || chatId);
      setMessages((m) => [...m, { id: data.message?.id || `a-${Date.now()}`, role: "assistant", content: String(data.message?.content || "") }]);
      window.dispatchEvent(new Event(AI_CHATS_CHANGED));
    } catch (e) {
      setMessages((m) => [...m, { id: `e-${Date.now()}`, role: "assistant", content: netMsg(e), error: true }]);
    }
    setBusy(false);
    inputRef.current?.focus();
  }

  async function resolve(id: string, approve: boolean) {
    setResolving(id);
    await fetch(`/api/ai/agent/${encodeURIComponent(id)}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approve }),
    }).catch(() => undefined);
    setResolving(null);
    await loadTasks();
    if (approve) router.refresh();
  }

  if (!open) return null;

  const steps = active?.stepRows?.filter((s) => s.kind === "tool").slice(-4) ?? [];
  const running = active && (active.status === "running" || active.status === "queued");

  return (
    <aside className="xw-panel" aria-label="小围 AI 助手">
      <header className="xw-head">
        <span className="xw-mark" aria-hidden="true">
          <Sparkles size={18} />
        </span>
        <div className="xw-head-text">
          <b>小围</b>
          <span>{project ? `${project.name} · AI 同事` : "你的 AI 同事"}</span>
        </div>
        <Link href={chatId ? `/ai?c=${encodeURIComponent(chatId)}` : "/ai"} className="icon-button" aria-label="在 AI 页面打开" title="在 AI 页面打开">
          <Maximize2 size={15} />
        </Link>
        <button type="button" className="icon-button" aria-label="关闭小围" title="关闭 Esc" onClick={onClose}>
          <X size={16} />
        </button>
      </header>

      <div className="xw-body" ref={listRef}>
        <div className="xw-greet">
          <XiaoweiAvatar state={busy ? "thinking" : "idle"} size={40} decorative />
          <p>
            {greet()}
            {userName ? `，${userName}` : ""}。
            {waiting.length ? `有 ${waiting.length} 个操作在等你确认。` : "我可以读你能看到的需求、Bug 和文档，帮你总结、查找和起草。"}
          </p>
        </div>

        {active ? (
          <section className="xw-card is-run" aria-label="代理执行中">
            <div className="xw-card-title">
              <span className="xw-dots" aria-hidden="true">
                <i />
                <i />
              </span>
              {running ? "代理执行中" : "最近任务"} · <span className="truncate">{active.goal || "任务"}</span>
            </div>
            {steps.length ? (
              <ol className="xw-steps">
                {steps.map((s, i) => {
                  const last = i === steps.length - 1;
                  const spinning = last && running && s.status !== "done";
                  return (
                    <li key={s.id}>
                      {spinning ? <LoaderCircle size={15} className="xw-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
                      <span>{s.summary}</span>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="xw-muted">正在准备…</p>
            )}
            <Link href={`/ai/tasks/${encodeURIComponent(active.id)}`} className="xw-link">
              查看任务详情
            </Link>
          </section>
        ) : null}

        {waiting.map((t) => (
          <section key={t.id} className="xw-card is-wait" aria-label="等待你的确认">
            <div className="xw-card-title">
              <Hand size={15} aria-hidden="true" />
              等待你的确认
            </div>
            <p>{t.lastStep || t.goal}</p>
            <div className="xw-card-actions">
              <button type="button" className="btn-ghost" disabled={resolving === t.id} onClick={() => void resolve(t.id, false)}>
                不执行
              </button>
              <button type="button" className="xw-btn-dark" disabled={resolving === t.id} onClick={() => void resolve(t.id, true)}>
                确认执行
              </button>
            </div>
          </section>
        ))}

        {agent.runs.length ? (
          <div className="xw-msgs xw-agent">
            <AgentRuns agent={agent} />
          </div>
        ) : null}

        {messages.length ? (
          <div className="xw-msgs">
            {messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="xw-msg is-user">
                  {m.content}
                </div>
              ) : (
                <div key={m.id} className={`xw-msg is-ai${m.error ? " is-error" : ""}`}>
                  {m.error ? m.content : <Markdown text={m.content} />}
                </div>
              ),
            )}
            {busy ? (
              <div className="xw-msg is-ai is-typing" aria-live="polite">
                <i />
                <i />
                <i />
                <span className="sr-only">小围正在回答</span>
              </div>
            ) : null}
          </div>
        ) : agent.runs.length ? null : (
          <div className="xw-suggest">
            <span>你也可以问</span>
            {suggestions.map((s) => (
              <button key={s} type="button" onClick={() => void send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="xw-tools">
        <AgentModeChip on={agentOn} onChange={setAgentOn} />
        {docPageId ? <span className="xw-muted">已关联当前文档{editing ? "（编辑中）" : ""}</span> : null}
      </div>
      <form
        className="xw-input"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          ref={inputRef}
          rows={1}
          value={input}
          placeholder={agentOn ? "交代一件事，小围会自己查、自己做，写数据前先问你…" : docPageId ? "问问这篇文档，或让小围帮你改写某一段…" : "给小围发送消息…"}
          aria-label="给小围发送消息"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <button type="submit" className="xw-send" disabled={!input.trim() || busy || (agentOn && agent.busy)} aria-label="发送">
          <ArrowUp size={16} />
        </button>
      </form>
      <p className="xw-foot">小围的回答基于你能看到的数据，可能有误，请核对后使用</p>
    </aside>
  );
}
