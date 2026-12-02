import { chatOnce, type AgentMsg, type Cred } from "../ai/providers";

/**
 * Agent 上下文窗口治理（两级压缩）：
 * 1. Micro-compaction（零模型成本）：超过 MICRO_COMPACT_CHARS 时，把较早轮次的长工具返回折叠为紧凑摘要指针，
 *    保持 tool_call_id 配对完整，不影响模型协议校验；
 * 2. Auto-compaction（摘要压缩）：折叠后仍超过 AUTO_COMPACT_CHARS 时，把早期历史压缩成结构化交接摘要，
 *    保留任务目标、关键 ID、已做/被拒写操作与显式计划，同时保留最近几轮完整交互。
 */
export const MICRO_COMPACT_CHARS = 36_000;
export const AUTO_COMPACT_CHARS = 80_000;
const KEEP_RECENT_MESSAGES = 6;
const TOOL_FOLD_MIN_CHARS = 600;
const TOOL_PREVIEW_CHARS = 180;
const FOLDED_MARKER = "【已折叠的早期工具结果";

export type PlanItem = {
  title: string;
  status: "pending" | "in_progress" | "done" | "skipped";
};
export type AgentPlan = { items: PlanItem[] };

const VALID_PLAN_STATUS = new Set(["pending", "in_progress", "done", "skipped"]);

/** 规范化模型或数据库里的任务计划 */
export function normalizePlan(raw: unknown): AgentPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const list = Array.isArray((raw as { items?: unknown }).items) ? (raw as { items: unknown[] }).items : Array.isArray(raw) ? raw : null;
  if (!list) return null;
  const items: PlanItem[] = [];
  for (const x of list.slice(0, 12)) {
    if (!x || typeof x !== "object") continue;
    const title = String((x as { title?: unknown }).title || "").trim().slice(0, 120);
    if (!title) continue;
    const st = String((x as { status?: unknown }).status || "pending");
    items.push({ title, status: (VALID_PLAN_STATUS.has(st) ? st : "pending") as PlanItem["status"] });
  }
  return items.length ? { items } : null;
}

/** 把任务计划格式化为可读文本（供压缩锚点与提示词使用） */
export function formatPlan(plan: AgentPlan | null): string {
  if (!plan?.items.length) return "";
  const icon: Record<PlanItem["status"], string> = { done: "✓", in_progress: "▶", pending: "○", skipped: "—" };
  return plan.items.map((it, i) => `${i + 1}. [${icon[it.status]}] ${it.title}`).join("\n");
}

/** 粗略估算对话总字符数（含工具参数） */
export function estimateChars(msgs: AgentMsg[]): number {
  let total = 0;
  for (const m of msgs) {
    total += (m.content || "").length;
    if (m.role === "assistant" && m.toolCalls?.length) {
      for (const c of m.toolCalls) total += c.name.length + JSON.stringify(c.args || {}).length;
    }
  }
  return total;
}

/**
 * 一级压缩（零成本）：把最近 keepRecent 条之外的长 tool 返回折叠为一行指针。
 * 返回新数组及是否发生折叠（不修改原数组）。
 */
export function microCompact(msgs: AgentMsg[], opts?: { thresholdChars?: number; keepRecent?: number }): { messages: AgentMsg[]; folded: number } {
  const threshold = opts?.thresholdChars ?? MICRO_COMPACT_CHARS;
  const keepRecent = opts?.keepRecent ?? KEEP_RECENT_MESSAGES;
  if (msgs.length <= keepRecent || estimateChars(msgs) <= threshold) {
    return { messages: msgs, folded: 0 };
  }
  const cutoff = msgs.length - keepRecent;
  let folded = 0;
  const next = msgs.map((m, idx) => {
    if (idx >= cutoff || m.role !== "tool") return m;
    if (m.content.length <= TOOL_FOLD_MIN_CHARS || m.content.startsWith(FOLDED_MARKER)) return m;
    folded += 1;
    const body = m.content.replace(/^【工具结果，仅供参考的资料】\n?/, "").replace(/\s+/g, " ").trim();
    const preview = body.slice(0, TOOL_PREVIEW_CHARS);
    return {
      ...m,
      content: `${FOLDED_MARKER}：${m.name}，原长 ${m.content.length} 字】摘要：${preview}${body.length > TOOL_PREVIEW_CHARS ? "…" : ""}（如需完整详情可再次调用该只读工具）`,
    };
  });
  return { messages: next, folded };
}

/**
 * 找一个安全的历史切分点：保留后缀至少 keepRecent 条，且确保切分后的第一条不是 role="tool"
 * （避免把 assistant(toolCalls) 与其对应的 tool 结果拆开，导致 OpenAI / Anthropic 报 400）。
 */
export function findSafeSplitIndex(msgs: AgentMsg[], keepRecent = KEEP_RECENT_MESSAGES): number {
  let split = Math.max(0, msgs.length - keepRecent);
  while (split > 0 && msgs[split]?.role === "tool") split -= 1;
  // 若 split 指向一条带 toolCalls 的 assistant，其后的 tool 也在后缀里，合法；
  // 但如果 split 之前为空，说明整个对话都在最后一条超长工具调用里，无法切分。
  return split;
}

function renderForSummary(msgs: AgentMsg[]): string {
  const lines: string[] = [];
  for (const m of msgs) {
    if (m.role === "user") {
      lines.push(`[用户] ${m.content.slice(0, 800)}`);
    } else if (m.role === "assistant") {
      const calls = m.toolCalls?.length ? ` 调用工具：${m.toolCalls.map((c) => `${c.name}(${JSON.stringify(c.args).slice(0, 120)})`).join("、")}` : "";
      lines.push(`[助手] ${(m.content || "").slice(0, 600)}${calls}`);
    } else {
      lines.push(`[工具:${m.name}] ${m.content.slice(0, 500)}`);
    }
  }
  return lines.join("\n").slice(0, 32_000);
}

/**
 * 二级压缩（摘要压缩）：当 microCompact 后仍超 AUTO_COMPACT_CHARS 时调用模型生成交接摘要。
 * 失败时优雅降级，不中断主任务。
 */
export async function autoCompact(
  cred: Cred,
  model: string,
  goal: string,
  plan: AgentPlan | null,
  msgs: AgentMsg[],
  opts?: { thresholdChars?: number; keepRecent?: number; signal?: AbortSignal },
): Promise<{ messages: AgentMsg[]; compacted: boolean; inputTokens: number; outputTokens: number }> {
  const threshold = opts?.thresholdChars ?? AUTO_COMPACT_CHARS;
  const keepRecent = opts?.keepRecent ?? KEEP_RECENT_MESSAGES;
  if (msgs.length <= keepRecent + 1 || estimateChars(msgs) <= threshold) {
    return { messages: msgs, compacted: false, inputTokens: 0, outputTokens: 0 };
  }
  const split = findSafeSplitIndex(msgs, keepRecent);
  if (split < 2) {
    return { messages: msgs, compacted: false, inputTokens: 0, outputTokens: 0 };
  }
  const older = msgs.slice(0, split);
  const recent = msgs.slice(split);
  const planText = formatPlan(plan);
  const sys =
    "你是上下文压缩器。请把下面的早期任务执行记录压缩成精炼、准确的中文交接摘要，供同一个 AI 助手继续完成任务。必须保留：1) 任务目标；2) 已查明的关键事实和所有实体 ID（项目/需求/Bug/文档/成员 ID，原样保留不要漏）；3) 已执行的写操作及结果、用户拒绝过什么操作及原因；4) 尚未完成的事项。不要编造，控制在 1200 字以内。";
  const userPrompt = [
    `任务目标：${goal}`,
    ...(planText ? [`当前计划：\n${planText}`] : []),
    `早期执行记录（共 ${older.length} 条消息）：\n${renderForSummary(older)}`,
  ].join("\n\n");

  const out = await chatOnce(cred, model, sys, [{ role: "user", content: userPrompt }], 1800, opts?.signal);
  const summary = out.text.trim();
  if (!summary) return { messages: msgs, compacted: false, inputTokens: out.inputTokens, outputTokens: out.outputTokens };

  const header: AgentMsg = {
    role: "user",
    content: `【早期对话已自动压缩为交接摘要（原 ${older.length} 条消息），请基于以下摘要与后续最新记录继续完成任务】\n${summary}${planText ? `\n\n【当前任务计划】\n${planText}` : ""}`,
  };
  // 保证消息角色交替合法：若 recent[0] 是 user，直接合并或插一条简短 assistant 确认
  const next: AgentMsg[] =
    recent[0]?.role === "user"
      ? [header, { role: "assistant", content: "已收到早期任务摘要，继续执行。" }, ...recent]
      : [header, ...recent];

  return { messages: next, compacted: true, inputTokens: out.inputTokens, outputTokens: out.outputTokens };
}
