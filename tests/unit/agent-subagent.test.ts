import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@pm-collab/core/ai/credentials", () => ({
  credentialForUse: vi.fn(async () => ({ cred: { provider: "deepseek", apiKey: "k" }, billedTo: "user", enterpriseId: null, credentialId: "c1" })),
}));
vi.mock("@pm-collab/core/ai/quota", () => ({ recordUsage: vi.fn(async () => undefined) }));
vi.mock("@pm-collab/core/ai/providers", async (original) => ({
  ...(await original<typeof import("@pm-collab/core/ai/providers")>()),
  chatWithTools: vi.fn(),
}));

import { chatWithTools } from "@pm-collab/core/ai/providers";
import { runInAgentContext } from "@pm-collab/core/agent/context";
import { toolLevel } from "@pm-collab/core/agent/loop";
import { runResearchSubagent } from "@pm-collab/core/agent/subagent";

const llm = vi.mocked(chatWithTools);
const user = { id: "u1", email: "a@b.c", name: "测试人", globalRole: "member" };
const allTools = [
  { name: "list_requirements", description: "查需求", parameters: { type: "object", properties: {} }, level: "read", label: "查询需求" },
  { name: "list_bugs", description: "查 Bug", parameters: { type: "object", properties: {} }, level: "read", label: "查询 Bug" },
  { name: "create_requirement", description: "建需求", parameters: { type: "object", properties: {} }, level: "write", label: "新建需求" },
  { name: "delegate_research", description: "子代理", parameters: { type: "object", properties: {} }, level: "read", label: "子代理" },
  { name: "update_plan", description: "计划", parameters: { type: "object", properties: {} }, level: "read", label: "计划" },
];

beforeEach(() => {
  llm.mockReset();
});

describe("只读研究型 Subagent（delegate_research）", () => {
  it("delegate_research 归为只读免确认工具，子代理只暴露纯只读工具并并行检索", async () => {
    expect(toolLevel("delegate_research")).toBe("read");
    const exec = vi.fn(async (_u, name: string) => ({ ok: true, data: { items: [name] } }));
    llm
      .mockResolvedValueOnce({
        text: "",
        toolCalls: [
          { id: "r1", name: "list_requirements", args: {} },
          { id: "r2", name: "list_bugs", args: {} },
        ],
        inputTokens: 100,
        outputTokens: 30,
      })
      .mockResolvedValueOnce({
        text: "结论：项目 p1 共 1 条需求、1 个 Bug。",
        toolCalls: [],
        inputTokens: 120,
        outputTokens: 40,
      });

    const res = await runInAgentContext({ taskId: "t1", hops: 0, credentialId: "c1", model: "deepseek-chat", depth: 0 }, () =>
      runResearchSubagent({ user, goal: "调研项目 p1 的需求和 Bug", focus: "p1", tools: allTools, exec }),
    );
    expect(res.ok).toBe(true);
    const data = res.data as { summary: string; steps: number; tokens: number; toolsUsed: string[] };
    expect(data.summary).toContain("项目 p1");
    expect(data.steps).toBe(2);
    expect(data.tokens).toBe(290);
    expect(data.toolsUsed).toEqual(["list_requirements", "list_bugs"]);
    // 传给子代理模型的工具列表不含写工具、delegate_research 和 update_plan
    const passedSpecs = llm.mock.calls[0][4].map((s) => s.name);
    expect(passedSpecs).toEqual(["list_requirements", "list_bugs"]);
  });

  it("禁止嵌套调用 delegate_research（depth >= 1）与无上下文调用", async () => {
    const exec = vi.fn();
    const noCtx = await runResearchSubagent({ user, goal: "调研", tools: allTools, exec });
    expect(noCtx.ok).toBe(false);

    const nested = await runInAgentContext({ taskId: "t1", hops: 0, credentialId: "c1", model: "deepseek-chat", depth: 1 }, () =>
      runResearchSubagent({ user, goal: "再嵌套", tools: allTools, exec }),
    );
    expect(nested.ok).toBe(false);
    expect(JSON.stringify(nested.data)).toContain("不能再次调用");
  });

  it("父任务 AbortSignal 中止时子代理立即停止", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const exec = vi.fn();
    const res = await runInAgentContext({ taskId: "t1", hops: 0, credentialId: "c1", model: "deepseek-chat", signal: ctrl.signal, depth: 0 }, () =>
      runResearchSubagent({ user, goal: "调研", tools: allTools, exec }),
    );
    expect(res.ok).toBe(false);
    expect(llm).not.toHaveBeenCalled();
  });

  it("子代理 Token 消耗回传累加到主任务，且剩余预算耗尽时立即熔断", async () => {
    let parentTokens = 0;
    const exec = vi.fn();
    llm.mockResolvedValueOnce({ text: "完成", toolCalls: [], inputTokens: 150, outputTokens: 50 });

    const r1 = await runInAgentContext(
      {
        taskId: "t1",
        hops: 0,
        credentialId: "c1",
        model: "deepseek-chat",
        depth: 0,
        remainingTokens: () => Math.max(0, 1000 - parentTokens),
        addTokens: (i, o) => {
          parentTokens += i + o;
        },
      },
      () => runResearchSubagent({ user, goal: "调研", tools: allTools, exec }),
    );
    expect(r1.ok).toBe(true);
    expect(parentTokens).toBe(200);

    // 剩余预算为 0 时不再调模型，直接熔断返回
    llm.mockClear();
    const r2 = await runInAgentContext(
      { taskId: "t1", hops: 0, credentialId: "c1", model: "deepseek-chat", depth: 0, remainingTokens: () => 0 },
      () => runResearchSubagent({ user, goal: "继续调研", tools: allTools, exec }),
    );
    expect(r2.ok).toBe(true);
    expect((r2.data as { truncated?: boolean }).truncated).toBe(true);
    expect(llm).not.toHaveBeenCalled();
  });
});
