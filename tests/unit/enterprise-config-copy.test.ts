import { beforeEach, describe, expect, it, vi } from "vitest";

/** 系统 · 企业模型「复制到其他企业」：权限、入参、覆盖规则、事务 */

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ orgs: [] as Row[], creds: [] as Row[], quotas: [] as Row[], settings: [] as Row[], seq: 0, txCalls: 0, failOnCreate: false }));
const hit = (r: Row, where: Record<string, unknown>) =>
  Object.entries(where).every(([k, v]) => (v && typeof v === "object" && "in" in (v as object) ? (v as { in: unknown[] }).in.includes(r[k]) : r[k] === v));

vi.mock("@pm-collab/db/prisma", () => {
  const table = (rows: () => Row[], set: (r: Row[]) => void) => ({
    findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => rows().filter((r) => hit(r, where))),
    deleteMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const keep = rows().filter((r) => !hit(r, where));
      const count = rows().length - keep.length;
      set(keep);
      return { count };
    }),
    create: vi.fn(async ({ data }: { data: Row }) => {
      if (db.failOnCreate) throw new Error("boom");
      const r = { id: `n${++db.seq}`, ...data };
      rows().push(r);
      return r;
    }),
  });
  const creds = table(() => db.creds, (r) => (db.creds = r));
  const quotas = {
    ...table(() => db.quotas, (r) => (db.quotas = r)),
    findUnique: vi.fn(async ({ where }: { where: { enterpriseId_userId: Row } }) => db.quotas.find((q) => hit(q, where.enterpriseId_userId)) ?? null),
  };
  const settings = {
    ...table(() => db.settings, (r) => (db.settings = r)),
    findUnique: vi.fn(async ({ where }: { where: { enterpriseId_key: Row } }) => db.settings.find((q) => hit(q, where.enterpriseId_key)) ?? null),
  };
  const client = {
    organization: { findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => db.orgs.filter((o) => hit(o, where))) },
    aiCredential: creds,
    aiQuota: quotas,
    enterpriseSetting: settings,
    // 事务：失败时回滚到开始前的快照
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      db.txCalls++;
      const snap = { creds: db.creds.map((r) => ({ ...r })), quotas: db.quotas.map((r) => ({ ...r })), settings: db.settings.map((r) => ({ ...r })) };
      try {
        return await fn(client);
      } catch (e) {
        Object.assign(db, snap);
        throw e;
      }
    }),
  };
  return { prisma: client };
});

import { copyEnterpriseConfig, matchKeptKeys, normBaseUrl, parseCopyInput } from "@pm-collab/core/ai/copy-config";

const admin = { id: "sa", email: "sa@x", name: "超管", globalRole: "admin" };
const manager = { id: "m1", email: "m@x", name: "企业超管", globalRole: "manager" };

beforeEach(() => {
  db.orgs = [
    { id: "A", name: "企业甲", type: "enterprise" },
    { id: "B", name: "企业乙", type: "enterprise" },
    { id: "C", name: "企业丙", type: "enterprise" },
    { id: "D1", name: "研发部", type: "department" },
  ];
  db.creds = [
    { id: "a1", ownerType: "enterprise", ownerId: "A", provider: "anthropic", name: "Claude", baseUrl: null, apiKeyEnc: "enc:k1", models: ["m-1"], enabled: true, testResults: { "m-1": { ok: true } }, createdAt: new Date(1) },
    { id: "a2", ownerType: "enterprise", ownerId: "A", provider: "deepseek", name: "DS", baseUrl: "https://x", apiKeyEnc: "enc:k2", models: ["d"], enabled: false, testResults: null, createdAt: new Date(2) },
    { id: "b1", ownerType: "enterprise", ownerId: "B", provider: "qwen", name: "旧的", baseUrl: null, apiKeyEnc: "enc:old", models: [], enabled: true, testResults: null, createdAt: new Date(0) },
    { id: "u1", ownerType: "user", ownerId: "B", provider: "qwen", name: "个人", baseUrl: null, apiKeyEnc: "enc:u", models: [], enabled: true, testResults: null, createdAt: new Date(0) },
  ];
  db.quotas = [
    { id: "qa", enterpriseId: "A", userId: "", period: "week", tokenLimit: 5000 },
    { id: "qb", enterpriseId: "B", userId: "", period: "day", tokenLimit: 10 },
    { id: "qbu", enterpriseId: "B", userId: "bob", period: "month", tokenLimit: 99 },
  ];
  db.settings = [{ enterpriseId: "C", key: "agent_budget", valueEnc: "enc:budget-c" }, { enterpriseId: "B", key: "ai_image", valueEnc: "enc:img" }];
  db.txCalls = 0;
  db.failOnCreate = false;
});

describe("parseCopyInput", () => {
  it("去重、去掉来源自己和空值", () => {
    expect(parseCopyInput({ from: "A", to: ["B", "B", "A", "", 3, " C "] })).toEqual({ from: "A", to: ["B", "C"] });
  });
  it("缺来源或目标报错", () => {
    expect(parseCopyInput({ to: ["B"] })).toHaveProperty("error");
    expect(parseCopyInput({ from: "A", to: ["A"] })).toHaveProperty("error");
    expect(parseCopyInput({ from: "A", to: "B" })).toHaveProperty("error");
  });
  it("目标太多报错", () => {
    expect(parseCopyInput({ from: "A", to: Array.from({ length: 51 }, (_, i) => `e${i}`) })).toHaveProperty("error");
  });
});

describe("copyEnterpriseConfig", () => {
  it("只有系统超管能复制", async () => {
    const r = await copyEnterpriseConfig(manager, { from: "A", to: ["B"] });
    expect(r.init?.status).toBe(403);
    expect(db.txCalls).toBe(0);
  });

  it("目标不是企业（部门 / 不存在）按 404，不写库", async () => {
    expect((await copyEnterpriseConfig(admin, { from: "A", to: ["D1"] })).init?.status).toBe(404);
    expect((await copyEnterpriseConfig(admin, { from: "X", to: ["B"] })).init?.status).toBe(404);
    expect(db.txCalls).toBe(0);
  });

  it("覆盖目标企业的企业模型、默认定额、动手预算；个人模型、成员单独定额、其他设置不动", async () => {
    const r = await copyEnterpriseConfig(admin, { from: "A", to: ["B", "C"] });
    expect(r.init).toBeUndefined();
    expect(r.body).toMatchObject({ ok: true, credentials: 2, defaultQuota: true, budget: false, needKey: 4 });
    expect((r.body as { targets: unknown[] }).targets).toMatchObject([{ id: "B", name: "企业乙", keptKeys: 0, needKey: 2 }, { id: "C", name: "企业丙", keptKeys: 0, needKey: 2 }]);
    // 来源的 Key 不会出现在任何目标企业
    expect(db.creds.filter((c) => c.ownerId !== "A" && (c.apiKeyEnc === "enc:k1" || c.apiKeyEnc === "enc:k2"))).toHaveLength(0);
    expect(db.txCalls).toBe(1);
    for (const to of ["B", "C"]) {
      const list = db.creds.filter((c) => c.ownerType === "enterprise" && c.ownerId === to);
      // API Key 不复制：目标原来没有同服务商同地址的模型 → 待填 Key（空）；连接测试结果也不带过去
      expect(list.map((c) => [c.name, c.provider, c.baseUrl, c.models, c.apiKeyEnc, c.enabled])).toEqual([["Claude", "anthropic", null, ["m-1"], "", true], ["DS", "deepseek", "https://x", ["d"], "", false]]);
      expect(list.every((c) => c.testResults === undefined)).toBe(true);
      expect(list[0].createdById).toBe("sa");
      expect(db.quotas.find((q) => q.enterpriseId === to && q.userId === "")).toMatchObject({ period: "week", tokenLimit: 5000 });
      // 来源没设动手预算 → 目标也回到默认（删掉记录）
      expect(db.settings.find((s) => s.enterpriseId === to && s.key === "agent_budget")).toBeUndefined();
    }
    expect(db.creds.find((c) => c.id === "b1")).toBeUndefined();
    expect(db.creds.find((c) => c.id === "u1")).toBeTruthy();
    expect(db.quotas.find((q) => q.id === "qbu")).toBeTruthy();
    expect(db.settings.find((s) => s.key === "ai_image")).toBeTruthy();
    // 来源本身不变
    expect(db.creds.filter((c) => c.ownerId === "A")).toHaveLength(2);
  });

  it("来源没有默认定额 = 目标也清掉；来源的动手预算原样复制", async () => {
    await copyEnterpriseConfig(admin, { from: "C", to: ["B"] });
    expect(db.creds.filter((c) => c.ownerType === "enterprise" && c.ownerId === "B")).toHaveLength(0);
    expect(db.quotas.find((q) => q.enterpriseId === "B" && q.userId === "")).toBeUndefined();
    expect(db.settings.find((s) => s.enterpriseId === "B" && s.key === "agent_budget")).toMatchObject({ valueEnc: "enc:budget-c" });
  });

  it("目标原来有同服务商、同接口地址的模型时沿用它自己的 Key 和测试结果，其余待填", async () => {
    db.creds.push(
      // 同服务商，地址写的是官方默认地址（等同没填）、名称不同 → 沿用
      { id: "b2", ownerType: "enterprise", ownerId: "B", provider: "anthropic", name: "企业乙 Claude", baseUrl: "https://api.anthropic.com/v1/", apiKeyEnc: "enc:b-claude", models: ["m-1"], enabled: true, testResults: { "m-1": { ok: false } }, createdAt: new Date(0) },
      // 同服务商但接口地址不同 → 不沿用（Key 不一定能在别的网关用）
      { id: "b3", ownerType: "enterprise", ownerId: "B", provider: "deepseek", name: "DS", baseUrl: "https://other", apiKeyEnc: "enc:b-ds", models: ["d"], enabled: true, testResults: null, createdAt: new Date(0) },
    );
    const r = await copyEnterpriseConfig(admin, { from: "A", to: ["B"] });
    expect(r.body).toMatchObject({ needKey: 1, targets: [{ id: "B", keptKeys: 1, needKey: 1 }] });
    const list = db.creds.filter((c) => c.ownerType === "enterprise" && c.ownerId === "B");
    // 名单、名称、地址按来源；Key 只沿用目标自己的
    expect(list.map((c) => [c.name, c.baseUrl, c.apiKeyEnc])).toEqual([["Claude", null, "enc:b-claude"], ["DS", "https://x", ""]]);
    expect(list[0].testResults).toEqual({ "m-1": { ok: false } });
    // 旧记录都被替换掉
    expect(db.creds.find((c) => c.id === "b2" || c.id === "b3")).toBeUndefined();
  });

  it("中途失败整体回滚", async () => {
    db.failOnCreate = true;
    await expect(copyEnterpriseConfig(admin, { from: "A", to: ["B"] })).rejects.toThrow("boom");
    expect(db.creds.find((c) => c.id === "b1")).toBeTruthy();
    expect(db.quotas.find((q) => q.id === "qb")).toBeTruthy();
  });
});

describe("matchKeptKeys", () => {
  const c = (id: string, provider: string, name: string, baseUrl: string | null, apiKeyEnc: string, models: string[] = []) => ({ id, provider, name, baseUrl, apiKeyEnc, models });
  it("名称相同的优先，其次模型重合多的；每个旧 Key 只用一次；没有 Key 的旧记录不算", () => {
    const src = [c("s1", "openai", "通用", null, "x", ["a"]), c("s2", "openai", "长文", null, "x", ["b"]), c("s3", "openai", "第三个", null, "x")];
    const tgt = [c("t1", "openai", "随便", null, "k1", ["b"]), c("t2", "openai", "通用", null, "k2"), c("t3", "openai", "空", null, "")];
    const m = matchKeptKeys(src, tgt);
    expect(m.get("s1")?.id).toBe("t2");
    expect(m.get("s2")?.id).toBe("t1");
    expect(m.has("s3")).toBe(false);
  });
  it("服务商不同、接口地址不同都不沿用", () => {
    const m = matchKeptKeys([c("s1", "qwen", "Q", "https://a/v1", "x")], [c("t1", "deepseek", "Q", "https://a/v1", "k"), c("t2", "qwen", "Q", "https://b/v1", "k")]);
    expect(m.size).toBe(0);
    expect(normBaseUrl("qwen", " HTTPS://A/v1/ ")).toBe("https://a/v1");
    expect(normBaseUrl("openai", "https://api.openai.com/v1")).toBe("");
  });
});
