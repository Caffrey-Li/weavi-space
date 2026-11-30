import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@pm-collab/db/prisma", () => ({
  prisma: {
    aiQuota: { findMany: vi.fn(), upsert: vi.fn((a: unknown) => a), deleteMany: vi.fn() },
    aiCredential: { findMany: vi.fn() },
    aiUsage: { aggregate: vi.fn() },
    user: { findUnique: vi.fn(), findMany: vi.fn() },
    organization: { findMany: vi.fn(), findUnique: vi.fn() },
    $transaction: vi.fn(async (ops: unknown[]) => ops),
  },
}));
vi.mock("@pm-collab/core/shared/org", async (original) => ({ ...(await original<typeof import("@pm-collab/core/shared/org")>()), listOrgs: vi.fn() }));

import { prisma } from "@pm-collab/db/prisma";
import { listOrgs } from "@pm-collab/core/shared/org";
import { setQuota, settingsGET } from "@pm-collab/core/ai/credentials";

const ORGS = [
  { id: "org_nova_collab", name: "Nova", type: "system", parentId: null, sortOrder: 0 },
  { id: "ent-a", name: "甲", type: "enterprise", parentId: "org_nova_collab", sortOrder: 0 },
  { id: "ent-b", name: "乙", type: "enterprise", parentId: "org_nova_collab", sortOrder: 1 },
];
const admin = { id: "root", email: "root@x.test", name: "Root", globalRole: "admin" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listOrgs).mockResolvedValue(ORGS as never);
  vi.mocked(prisma.organization.findMany).mockResolvedValue([
    { id: "ent-a", name: "甲" },
    { id: "ent-b", name: "乙" },
  ] as never);
});

describe("成员定额 · 批量设置（11-29 八）", () => {
  it("给多个本企业成员设同一个定额，一个事务里逐个 upsert", async () => {
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: "u1", orgId: "ent-a" },
      { id: "u2", orgId: "ent-a" },
    ] as never);
    const r = await setQuota(admin, { enterpriseId: "ent-a", userIds: ["u1", "u2", "u1"], period: "week", tokenLimit: 5000 });
    expect(r.init?.status ?? 200).toBe(200);
    expect(r.body).toMatchObject({ ok: true, count: 2 });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.aiQuota.upsert).toHaveBeenCalledTimes(2);
    expect(vi.mocked(prisma.aiQuota.upsert).mock.calls[0][0]).toMatchObject({ create: { enterpriseId: "ent-a", userId: "u1", period: "week", tokenLimit: 5000 } });
  });

  it("批量恢复默认 = 删除这些成员的单独定额，不动企业默认", async () => {
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: "u1", orgId: "ent-a" },
      { id: "u2", orgId: "ent-a" },
    ] as never);
    await setQuota(admin, { enterpriseId: "ent-a", userIds: ["u1", "u2"], tokenLimit: null });
    expect(prisma.aiQuota.deleteMany).toHaveBeenCalledWith({ where: { enterpriseId: "ent-a", userId: { in: ["u1", "u2"] } } });
    expect(prisma.aiQuota.upsert).not.toHaveBeenCalled();
  });

  it("混进别的企业或不存在的账号：整批拒绝，什么都不写", async () => {
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: "u1", orgId: "ent-a" },
      { id: "x", orgId: "ent-b" },
    ] as never);
    expect((await setQuota(admin, { enterpriseId: "ent-a", userIds: ["u1", "x"], period: "month", tokenLimit: 1 })).init?.status).toBe(400);
    vi.mocked(prisma.user.findMany).mockResolvedValue([{ id: "u1", orgId: "ent-a" }] as never);
    expect((await setQuota(admin, { enterpriseId: "ent-a", userIds: ["u1", "gone"], period: "month", tokenLimit: 1 })).init?.status).toBe(400);
    expect(prisma.aiQuota.upsert).not.toHaveBeenCalled();
    expect(prisma.aiQuota.deleteMany).not.toHaveBeenCalled();
  });

  it("空列表、超过 500 人返回 400", async () => {
    expect((await setQuota(admin, { enterpriseId: "ent-a", userIds: [], tokenLimit: 1 })).init?.status).toBe(400);
    const many = Array.from({ length: 501 }, (_, i) => `u${i}`);
    expect((await setQuota(admin, { enterpriseId: "ent-a", userIds: many, tokenLimit: 1 })).init?.status).toBe(400);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it("企业默认（userId 为空）仍按原来的方式设置", async () => {
    await setQuota(admin, { enterpriseId: "ent-a", userId: "", period: "month", tokenLimit: 100 });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(vi.mocked(prisma.aiQuota.upsert).mock.calls[0][0]).toMatchObject({ where: { enterpriseId_userId: { enterpriseId: "ent-a", userId: "" } } });
  });
});

describe("企业模型页不查成员定额", () => {
  it("members: false 时不查成员、不统计用量", async () => {
    vi.mocked(prisma.aiCredential.findMany).mockResolvedValue([] as never);
    vi.mocked(prisma.aiQuota.findMany).mockResolvedValue([] as never);
    const r = await settingsGET(admin, "ent-a", { members: false });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect((r.body as { enterprise: { members: unknown[] } }).enterprise.members).toEqual([]);
  });
});
