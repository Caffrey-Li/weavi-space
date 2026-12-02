"use client";

import { useEffect, useState } from "react";
import { Hand } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { ACTIVE, AgentRun, type AgentTaskView } from "@/components/ai/AgentRun";

/**
 * 12-01：需求交付（PRD / 原型 / 测试用例）和文档页里的「动手模式」。
 * 开启后，对话框里的话交给小围动手（/api/ai/agent，范围 = 这篇文档所在的空间），并把当前页面带进上下文；
 * 读数据直接做，写数据（改文档、建 Bug、改需求…）先在这里请你确认。开关跟随浏览器记住（默认关）。
 * 动手记录同时存在「AI 助手」的对话里，刷新本页后到那里看。
 */
const KEY = "pm-dl-agent";
const EVT = "pm-dl-agent-change";

export function useDlAgentMode(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => {
      try {
        setOn(window.localStorage.getItem(KEY) === "1");
      } catch {
        /* 读不到就保持关 */
      }
    };
    read();
    window.addEventListener(EVT, read);
    return () => window.removeEventListener(EVT, read);
  }, []);
  return [
    on,
    (v: boolean) => {
      try {
        window.localStorage.setItem(KEY, v ? "1" : "0");
      } catch {
        /* 只在本页生效 */
      }
      setOn(v);
      window.dispatchEvent(new Event(EVT));
    },
  ];
}

export function AgentModeChip({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      className={`nv-prop nv-dl-agentchip${on ? " is-set nv-agent-chip" : ""}`}
      aria-pressed={on}
      aria-label={`动手模式：${on ? "开" : "关"}`}
      disabled={disabled}
      title="开启后小围会自己调用工具把事做完：读文档、查需求直接做；改文档、建 Bug 等写操作先请你确认"
      onClick={() => onChange(!on)}
    >
      <Hand size={13} aria-hidden="true" />
      动手模式：{on ? "开" : "关"}
    </button>
  );
}

type Run = { id: string; q: string; taskId: string | null; error?: string };

/** 12-01：把接口 / 网络错误翻成用户看得懂的话 */
function httpMsg(status: number, d: { error?: string }, fallback: string) {
  if (d.error) return d.error;
  if (status === 401) return "登录已过期，请刷新页面重新登录";
  if (status === 403) return "你没有权限做这件事";
  if (status === 404) return "任务不存在或已被删除";
  if (status === 429) return "操作太频繁，请稍等一会儿再试";
  if (status >= 500) return `服务器出错了（${status}），请稍后重试；一直这样请联系管理员`;
  return fallback;
}
export function netMsg(e: unknown) {
  const m = e instanceof Error ? e.message : String(e || "");
  return e instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(m) ? "网络连接失败，请检查网络后重试" : m || "操作失败，请重试";
}

/** 一段动手对话：发起、实时刷新（SSE，断了改轮询）、确认 / 拒绝、停止 */
export function useDeliveryAgent({ projectId, context, onDone }: { projectId: string; context: string; onDone?: () => void }) {
  const toast = useToast();
  const [runs, setRuns] = useState<Run[]>([]);
  const [tasks, setTasks] = useState<Record<string, AgentTaskView>>({});
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const activeIds = Object.values(tasks)
    .filter((t) => t.status === "queued" || t.status === "running")
    .map((t) => t.id)
    .join(",");
  useEffect(() => {
    if (!activeIds) return;
    const sources: EventSource[] = [];
    const timers: number[] = [];
    const apply = (id: string, t: AgentTaskView) => {
      setTasks((m) => ({ ...m, [id]: t }));
      if (t.status === "done") onDone?.();
    };
    const poll = (id: string) => {
      timers.push(
        window.setInterval(() => {
          fetch(`/api/ai/agent/${encodeURIComponent(id)}`, { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => d?.task && apply(id, d.task))
            .catch(() => undefined);
        }, 1500),
      );
    };
    for (const id of activeIds.split(",")) {
      if (typeof EventSource === "undefined") {
        poll(id);
        continue;
      }
      const es = new EventSource(`/api/ai/agent/${encodeURIComponent(id)}/stream`);
      es.onmessage = (ev) => {
        try {
          const d = JSON.parse(ev.data) as { task?: AgentTaskView };
          if (!d.task) return;
          apply(id, d.task);
          if (!["queued", "running"].includes(d.task.status)) es.close();
        } catch {
          /* 心跳 */
        }
      };
      es.onerror = () => {
        es.close();
        poll(id);
      };
      sources.push(es);
    }
    return () => {
      sources.forEach((s) => s.close());
      timers.forEach((t) => window.clearInterval(t));
    };
    // onDone 只在任务结束时调用，不作为依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIds]);

  async function start(q: string, credentialId: string, model: string) {
    const text = q.trim();
    if (!text || starting) return false;
    if (!credentialId || !model) {
      toast.error("请先选择模型（设置 · 我的模型里添加）");
      return false;
    }
    const local = `r-${Date.now()}`;
    setRuns((r) => [...r, { id: local, q: text, taskId: null }]);
    setStarting(true);
    try {
      const res = await fetch("/api/ai/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: conversationId || undefined, message: text, context, scope: "project", projectId, credentialId, model }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(httpMsg(res.status, d, "暂时无法开始，请重试"));
      setConversationId(d.conversationId);
      setTasks((m) => ({ ...m, [d.task.id]: d.task }));
      setRuns((r) => r.map((x) => (x.id === local ? { ...x, taskId: d.task.id } : x)));
      return true;
    } catch (e) {
      const msg = netMsg(e);
      setRuns((r) => r.map((x) => (x.id === local ? { ...x, error: msg } : x)));
      toast.error(msg);
      return false;
    } finally {
      setStarting(false);
    }
  }
  async function resolve(id: string, approve: boolean, note: string) {
    try {
      const res = await fetch(`/api/ai/agent/${encodeURIComponent(id)}/resolve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approve, note }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(httpMsg(res.status, d, approve ? "确认失败，请重试" : "操作失败，请重试"));
      if (d.task) setTasks((m) => ({ ...m, [id]: d.task }));
    } catch (e) {
      toast.error(netMsg(e));
    }
  }
  async function stop(id: string) {
    try {
      const res = await fetch(`/api/ai/agent/${encodeURIComponent(id)}/stop`, { method: "POST" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) toast.error(httpMsg(res.status, d, "停止失败，请重试"));
      if (d.task) setTasks((m) => ({ ...m, [id]: d.task }));
    } catch (e) {
      toast.error(netMsg(e));
    }
  }
  const busy = starting || Object.values(tasks).some((t) => ACTIVE.includes(t.status));
  return { runs, tasks, start, resolve, stop, busy, conversationId };
}

/** 动手记录：问题 + 任务卡片 */
export function AgentRuns({ agent }: { agent: ReturnType<typeof useDeliveryAgent> }) {
  if (!agent.runs.length) return null;
  return (
    <>
      {agent.runs.map((r) => {
        const t = r.taskId ? agent.tasks[r.taskId] : null;
        return (
          <div key={r.id} className="nv-dl-agentrun">
            <div className="nv-dl-msg is-me">
              <p>{r.q}</p>
            </div>
            <div className="nv-dl-msg is-ai">
              <span className="nv-dl-who">小围 · 动手</span>
              {r.error ? <p className="nv-dl-err">{r.error}</p> : t ? <AgentRun task={t} projects={[]} onResolve={(a, n) => agent.resolve(t.id, a, n)} onStop={() => agent.stop(t.id)} /> : <p className="nv-dl-typing">正在开始…</p>}
              {/* 失败原因 AgentRun 卡片里已经显示，这里只补结果正文 */}
              {t && t.status === "done" && t.result ? <p className="nv-dl-agentres">{t.result}</p> : null}
            </div>
          </div>
        );
      })}
      {agent.conversationId ? (
        <p className="nv-dl-hint is-small">
          动手记录也保存在{" "}
          <a className="text-link" href={`/ai?c=${agent.conversationId}`} target="_blank" rel="noreferrer">
            AI 助手的对话
          </a>
          里。
        </p>
      ) : null}
    </>
  );
}
