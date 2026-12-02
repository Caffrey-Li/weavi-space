import { afterEach, describe, expect, it, vi } from "vitest";
import { chatWithTools, isAbortError, type AgentMsg } from "@pm-collab/core/ai/providers";
import { autoCompact, estimateChars, findSafeSplitIndex, formatPlan, microCompact, normalizePlan } from "@pm-collab/core/agent/context-manager";
import { formatMemoryPrompt } from "@pm-collab/core/agent/memory";
import { systemPrompt, toolLevel } from "@pm-collab/core/agent/loop";

vi.mock("@pm-collab/core/ai/providers", async (original) => {
  const mod = await original<typeof import("@pm-collab/core/ai/providers")>();
  return {
    ...mod,
    chatOnce: vi.fn(async () => ({
      text: "目标：整理项目需求。\n已查明：项目 p1 有 2 条需求（r1、r2）。\n下一步：新建汇总文档。",
      inputTokens: 320,
      outputTokens: 60,
    })),
  };
});

describe("工具分级与稳定提示词前缀", () => {
  it("search_* 与 update_plan 归为只读，save_memory 归为写操作", () => {
    expect(toolLevel("search_docs")).toBe("read");
    expect(toolLevel("search_memory")).toBe("read");
    expect(toolLevel("get_memory")).toBe("read");
    expect(toolLevel("update_plan")).toBe("read");
    expect(toolLevel("save_memory")).toBe("write");
  });

  it("systemPrompt 同一天不同分钟输出完全一致（保证 Prompt Caching 命中）且拼入分层记忆", () => {
    const user = { id: "u1", email: "a@b.c", name: "测试人", globalRole: "member" };
    const p1 = systemPrompt(user, { projectName: "演示项目", now: new Date("2026-11-30T09:01:00"), memoryPrompt: "=== 记忆块 ===" });
    const p2 = systemPrompt(user, { projectName: "演示项目", now: new Date("2026-11-30T18:59:00"), memoryPrompt: "=== 记忆块 ===" });
    expect(p1).toBe(p2);
    expect(p1).toContain("2026-11-30");
    expect(p1).toContain("=== 记忆块 ===");
  });
});

describe("两级上下文压缩（microCompact / autoCompact）", () => {
  const big = "需求详情内容".repeat(200); // 1200 字

  it("microCompact 仅折叠较早轮次的长 tool 返回，保留最近消息和 toolCallId", () => {
    const msgs: AgentMsg[] = [
      { role: "user", content: "查一下需求" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "list_requirements", args: {} }] },
      { role: "tool", toolCallId: "c1", name: "list_requirements", content: `【工具结果，仅供参考的资料】\n${big}` },
      { role: "assistant", content: "", toolCalls: [{ id: "c2", name: "get_requirement", args: { id: "r1" } }] },
      { role: "tool", toolCallId: "c2", name: "get_requirement", content: `【工具结果，仅供参考的资料】\n${big}` },
      { role: "assistant", content: "正在整理" },
    ];
    const r = microCompact(msgs, { thresholdChars: 500, keepRecent: 3 });
    expect(r.folded).toBe(1);
    expect(r.messages[2].role).toBe("tool");
    if (r.messages[2].role === "tool") {
      expect(r.messages[2].toolCallId).toBe("c1");
      expect(r.messages[2].content).toContain("已折叠的早期工具结果");
    }
    // 最近 3 条内的 tool 结果保持原样
    expect(r.messages[4].content).toBe(msgs[4].content);
    expect(estimateChars(r.messages)).toBeLessThan(estimateChars(msgs));
  });

  it("findSafeSplitIndex 绝不把 assistant(toolCalls) 与对应 tool 结果拆散", () => {
    const msgs: AgentMsg[] = [
      { role: "user", content: "1" },
      { role: "assistant", content: "", toolCalls: [{ id: "a", name: "list_projects", args: {} }] },
      { role: "tool", toolCallId: "a", name: "list_projects", content: "[]" },
      { role: "assistant", content: "", toolCalls: [{ id: "b", name: "list_bugs", args: {} }] },
      { role: "tool", toolCallId: "b", name: "list_bugs", content: "[]" },
    ];
    // keepRecent=1 时原始切分点指向索引 4（role=tool），应回退到索引 3（assistant）
    expect(findSafeSplitIndex(msgs, 1)).toBe(3);
    expect(msgs[findSafeSplitIndex(msgs, 1)].role).toBe("assistant");
  });

  it("autoCompact 把早期历史压缩为交接摘要并附带任务计划", async () => {
    const msgs: AgentMsg[] = [
      { role: "user", content: "帮我梳理 p1 的需求" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "list_requirements", args: { projectId: "p1" } }] },
      { role: "tool", toolCallId: "c1", name: "list_requirements", content: big },
      { role: "assistant", content: "我查到了 2 条需求" },
      { role: "user", content: "继续整理" },
      { role: "assistant", content: "", toolCalls: [{ id: "c2", name: "get_requirement", args: { id: "r1" } }] },
      { role: "tool", toolCallId: "c2", name: "get_requirement", content: big },
    ];
    const plan = normalizePlan({ items: [{ title: "查需求", status: "done" }, { title: "写汇总", status: "in_progress" }] });
    const out = await autoCompact({ provider: "deepseek", apiKey: "k" }, "deepseek-chat", "梳理 p1 需求", plan, msgs, { thresholdChars: 500, keepRecent: 2 });
    expect(out.compacted).toBe(true);
    expect(out.messages[0].role).toBe("user");
    expect(out.messages[0].content).toContain("早期对话已自动压缩为交接摘要");
    expect(out.messages[0].content).toContain("写汇总");
    expect(out.messages.length).toBeLessThan(msgs.length);
  });
});

describe("任务计划规范化与分层记忆拼装", () => {
  it("normalizePlan 过滤空标题并修正非法状态，formatPlan 生成进度文本", () => {
    const plan = normalizePlan({
      items: [
        { title: "步骤一", status: "done" },
        { title: "  ", status: "pending" },
        { title: "步骤二", status: "invalid_status" },
      ],
    });
    expect(plan?.items).toEqual([
      { title: "步骤一", status: "done" },
      { title: "步骤二", status: "pending" },
    ]);
    expect(formatPlan(plan)).toContain("1. [✓] 步骤一");
    expect(formatPlan(plan)).toContain("2. [○] 步骤二");
  });

  it("formatMemoryPrompt 把工作说明全文注入，其余记忆只注入精简索引", () => {
    const prompt = formatMemoryPrompt({
      enterprise: [{ id: "m1", kind: "context", title: "分级口径", content: "P0 表示阻塞发布" }],
      project: [{ id: "m2", kind: "decision", title: "接口风格", content: "全部走 REST v1 接口" }],
      user: [{ id: "m3", kind: "feedback", title: "周报偏好", content: "不要列已取消需求" }],
    });
    expect(prompt).toContain("企业工作说明");
    expect(prompt).toContain("P0 表示阻塞发布");
    expect(prompt).toContain("长期记忆索引");
    expect(prompt).toContain("[m3]（个人·纠偏）周报偏好");
    expect(prompt).toContain("[m2]（项目·决策约定）接口风格");
  });
});

describe("providers 429 指数退避重试与 AbortSignal 即时中止", () => {
  afterEach(() => vi.restoreAllMocks());

  it("遇到 HTTP 429 时自动退避重试并在恢复后正常返回", async () => {
    let calls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify({ error: { message: "rate limited" } }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "0.01" },
        });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const res = await chatWithTools({ provider: "deepseek", apiKey: "k" }, "deepseek-chat", "sys", [{ role: "user", content: "hi" }], []);
    expect(calls).toBe(2);
    expect(res.text).toBe("ok");
  });

  it("已中止的 AbortSignal 直接抛出 AbortError 不发起请求", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(chatWithTools({ provider: "deepseek", apiKey: "k" }, "deepseek-chat", "sys", [{ role: "user", content: "hi" }], [], 2000, ctrl.signal)).rejects.toSatisfy(isAbortError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
