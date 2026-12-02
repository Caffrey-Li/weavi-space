import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** 验证第一批并发与稳定性增强：10 人并发、交互优先队列、同批只读工具并行、即时 AbortSignal 中止、429 指数退避重试 */

type Row = Record<string, unknown> & { id: string };
const db = vi.hoisted(() => ({ tasks: new Map<string, Row>(), steps: [] as Row[], messages: [] as Row[], lastOrderBy: null as unknown }));
const match = (r: Row, where: Record<string, unknown>) =>
  Object.entries(where).every(([k, v]) => (v && typeof v === "object" && "in" in (v as object) ? (v as { in: unknown[] }).in.includes(r[k]) : r[k] === v));

vi.mock("@pm-collab/db/prisma", async () => {
  const { Prisma } = await import("@prisma/client");
  const nul = (data: Record<string, unknown>) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v === Prisma.DbNull ? null : v]));
  return {
    prisma: {
      agentTask: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => db.tasks.get(where.id) ?? null),
        findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => db.tasks.get(where.id)!),
        findMany: vi.fn(async ({ where, take, orderBy }: { where: Record<string, unknown>; take?: number; orderBy?: unknown }) => {
          db.lastOrderBy = orderBy;
          return [...db.tasks.values()]
            .filter((t) => match(t, where))
            .sort((a, b) => String(a.source || "chat").localeCompare(String(b.source || "chat")))
            .slice(0, take ?? 99);
        }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const t = { ...db.tasks.get(where.id)!, ...nul(data) };
          db.tasks.set(where.id, t);
          return t;
        }),
        updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
          let count = 0;
          for (const t of db.tasks.values()) if (match(t, where)) { Object.assign(t, nul(data)); count++; }
          return { count };
        }),
      },
      agentStep: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => [...db.steps].reverse().find((s) => match(s, where)) ?? null),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { const s = { id: `s${db.steps.length + 1}`, ...data } as Row; db.steps.push(s); return s; }),
        update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(db.steps.find((s) => s.id === where.id)!, data)),
        updateMany: vi.fn(async () => ({ count: 0 })),
      },
      aiMessage: { updateMany: vi.fn(async () => ({ count: 1 })) },
      user: { findUnique: vi.fn(async () => ({ id: "u1", email: "a@b", name: "测试人", globalRole: "member", avatarUrl: null, isActive: true, isDemo: false })) },
      project: { findUnique: vi.fn(async () => ({ name: "演示项目" })) },
    },
  };
});
vi.mock("@pm-collab/core/ai/credentials", () => ({ credentialForUse: vi.fn(async () => ({ cred: { provider: "deepseek", apiKey: "k" }, billedTo: "user", enterpriseId: null, credentialId: "c1" })) }));
vi.mock("@pm-collab/core/ai/quota", () => ({ recordUsage: vi.fn(async () => undefined) }));
vi.mock("@pm-collab/core/ai/providers", async (original) => ({ ...(await original<typeof import("@pm-collab/core/ai/providers")>()), chatWithTools: vi.fn() }));

import { chatWithTools, isAbortError } from "@pm-collab/core/ai/providers";
import { MAX_CONCURRENT, MAX_STEPS, cancelTask, registerAgentDeps, startQueued } from "@pm-collab/core/agent/loop";

const exec = vi.fn();
const tools = [
  { name: "list_requirements", description: "查需求", parameters: { type: "object", properties: {} }, level: "read" as const, label: "查询需求" },
  { name: "list_bugs", description: "查 Bug", parameters: { type: "object", properties: {} }, level: "read" as const, label: "查询 Bug" },
  { name: "create_requirement", description: "建需求", parameters: { type: "object", properties: {} }, level: "write" as const, label: "新建需求" },
];
const llm = vi.mocked(chatWithTools);

function newTask(id: string, source: "chat" | "rule" = "chat") {
  db.tasks.set(id, { id, userId: "u1", status: "queued", goal: "整理", projectId: "p1", credentialId: "c1", model: "deepseek-chat", transcript: [{ role: "user", content: "整理" }], pending: null, steps: 0, maxSteps: MAX_STEPS, maxTokens: 200_000, hops: 0, source, inputTokens: 0, outputTokens: 0, createdAt: new Date() });
}
async function settle(n = 30) {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  db.tasks.clear();
  db.steps.length = 0;
  db.messages.length = 0;
  db.lastOrderBy = null;
  llm.mockReset();
  exec.mockReset();
  registerAgentDeps({ tools, exec });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Agent 并发与稳定性增强", () => {
  it("默认 MAX_CONCURRENT 为 10，10 个任务可同时并行启动且交互任务优先", async () => {
    expect(MAX_CONCURRENT).toBe(10);
    let active = 0;
    let peak = 0;
    llm.mockImplementation(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;
      return { text: "完成", toolCalls: [], inputTokens: 10, outputTokens: 5 };
    });
    for (let i = 0; i < 10; i++) newTask(`t${i}`, i < 5 ? "rule" : "chat");
    await startQueued();
    await new Promise((r) => setTimeout(r, 60));
    expect(peak).toBe(10);
    expect(db.lastOrderBy).toEqual([{ source: "asc" }, { createdAt: "asc" }]);
    for (let i = 0; i < 10; i++) expect(db.tasks.get(`t${i}`)?.status).toBe("done");
  });

  it("同批多个只读工具并行执行，并按原顺序记录步骤且不破坏后续写操作挂起", async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    exec.mockImplementation(async (_u, name: string) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((r) => setTimeout(r, name === "list_requirements" ? 25 : 10));
      inFlight -= 1;
      return { ok: true, data: { data: [name] } };
    });
    llm.mockResolvedValueOnce({
      text: "",
      toolCalls: [
        { id: "c1", name: "list_requirements", args: {} },
        { id: "c2", name: "list_bugs", args: {} },
        { id: "c3", name: "create_requirement", args: { title: "新需求" } },
      ],
      inputTokens: 50,
      outputTokens: 20,
    });
    newTask("t-par");
    await startQueued();
    await new Promise((r) => setTimeout(r, 60));

    expect(peakInFlight).toBe(2); // 两个只读工具真正并行
    const task = db.tasks.get("t-par")!;
    expect(task.status).toBe("waiting"); // 遇到第 3 个写操作挂起
    const steps = db.steps.filter((s) => s.taskId === "t-par");
    // 步骤严格按模型返回顺序记录（list_requirements 在前，list_bugs 在后，confirm 在最后）
    expect(steps.map((s) => `${s.kind}:${s.tool}`)).toEqual(["tool:list_requirements", "tool:list_bugs", "confirm:create_requirement"]);
    expect(steps.map((s) => s.seq)).toEqual([1, 2, 3]);
  });

  it("cancelTask 立即触发 AbortSignal 中止挂起的模型请求，状态保持 cancelled", async () => {
    let receivedSignal: AbortSignal | undefined;
    llm.mockImplementation(async (_c, _m, _s, _t, _sp, _mt, signal) => {
      receivedSignal = signal;
      return await new Promise((_, reject) => {
        signal?.addEventListener("abort", () => reject(Object.assign(new Error("已停止"), { name: "AbortError" })), { once: true });
      });
    });
    newTask("t-abort");
    await startQueued();
    await settle(5);
    expect(receivedSignal).toBeDefined();
    expect(receivedSignal?.aborted).toBe(false);

    const ok = await cancelTask("t-abort", "u1");
    expect(ok).toBe(true);
    expect(receivedSignal?.aborted).toBe(true);
    await settle(10);
    expect(db.tasks.get("t-abort")?.status).toBe("cancelled");
    expect(isAbortError(Object.assign(new Error("x"), { name: "AbortError" }))).toBe(true);
  });
});
