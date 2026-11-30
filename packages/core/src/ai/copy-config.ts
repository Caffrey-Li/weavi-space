import type { Prisma } from "@prisma/client";
import { prisma } from "@pm-collab/db/prisma";
import type { SessionUser } from "../auth";
import { ADMIN_ROLE } from "../shared/roles-shared";
import { result } from "../nova/result";
import { AGENT_BUDGET_KEY } from "../agent/budget";
import { providerMeta } from "./providers";

/**
 * 系统 · 企业模型「复制到其他企业」（11-29）：只有系统超管能用。
 * 把来源企业按企业存的配置整体覆盖到目标企业：
 * - 企业模型（ai_credentials，ownerType = enterprise）：目标原有的全部删除，按来源逐条复制服务商、名称、地址、模型；
 *   **API Key 不复制**（11-29 第 6 轮，各企业用自己的 Key、费用分开）：目标原来有同服务商、同接口地址的模型时沿用它的 Key
 *   （见 `matchKeptKeys`），没有就留空 = 「待填 Key」，填写前不能用（`availableModels` / `credentialForUse` 都会跳过）；
 * - 成员默认 token 定额（ai_quotas，userId = ""）：来源没设 = 目标也清掉（不限）；
 * - 小围动手预算（enterprise_settings，key = agent_budget）：来源没设 = 目标回到默认值。
 * 成员单独设置的定额跟人走，不复制，也不动目标企业已有的。整个复制在一个事务里。
 */
export const COPY_TARGET_MAX = 50;

export function parseCopyInput(body: Record<string, unknown>): { from: string; to: string[] } | { error: string } {
  const from = typeof body.from === "string" ? body.from.trim() : "";
  const raw = Array.isArray(body.to) ? body.to : [];
  const to = [...new Set(raw.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()))].filter((x) => x !== from);
  if (!from) return { error: "请选择来源企业" };
  if (!to.length) return { error: "请选择要复制到的企业" };
  if (to.length > COPY_TARGET_MAX) return { error: `一次最多复制到 ${COPY_TARGET_MAX} 个企业` };
  return { from, to };
}

type CredLike = { id: string; provider: string; name: string; baseUrl: string | null; apiKeyEnc: string; models: string[] };

/** 接口地址比较用：去空格、去末尾斜杠、小写；和服务商默认地址相同的算「没填」 */
export function normBaseUrl(provider: string, baseUrl: string | null | undefined) {
  const n = (v: string | null | undefined) => (v || "").trim().replace(/\/+$/, "").toLowerCase();
  const v = n(baseUrl);
  return v && v === n(providerMeta(provider)?.baseUrl) ? "" : v;
}

/**
 * 给来源的每个模型找目标企业原来能沿用的 Key：服务商相同、接口地址相同（Key 换了网关不一定能用，所以地址必须一致）；
 * 多个候选时先选名称相同的，再选模型重合最多的，再按原来的先后；每个旧 Key 只沿用一次。
 * 返回：来源 id → 目标旧凭据（没有 = 待填 Key）。
 */
export function matchKeptKeys<S extends CredLike, T extends CredLike>(source: S[], target: T[]): Map<string, T> {
  const out = new Map<string, T>();
  const used = new Set<string>();
  const pool = target.filter((t) => t.apiKeyEnc);
  // 名称也相同的先配，避免被只有地址相同的抢走
  for (const pass of ["name", "any"] as const) {
    for (const s of source) {
      if (out.has(s.id)) continue;
      const url = normBaseUrl(s.provider, s.baseUrl);
      const cands = pool.filter((t) => !used.has(t.id) && t.provider === s.provider && normBaseUrl(t.provider, t.baseUrl) === url && (pass === "any" || t.name === s.name));
      if (!cands.length) continue;
      const overlap = (t: T) => t.models.filter((m) => s.models.includes(m)).length;
      const best = cands.reduce((a, b) => (overlap(b) > overlap(a) ? b : a));
      out.set(s.id, best);
      used.add(best.id);
    }
  }
  return out;
}

export async function copyEnterpriseConfig(session: SessionUser, body: Record<string, unknown>) {
  if (session.globalRole !== ADMIN_ROLE) return result({ error: "只有系统超管可以在企业之间复制配置" }, { status: 403 });
  const input = parseCopyInput(body);
  if ("error" in input) return result({ error: input.error }, { status: 400 });
  const ids = [input.from, ...input.to];
  const ents = await prisma.organization.findMany({ where: { id: { in: ids }, type: "enterprise" }, select: { id: true, name: true } });
  if (!ents.some((e) => e.id === input.from)) return result({ error: "来源企业不存在" }, { status: 404 });
  if (input.to.some((id) => !ents.some((e) => e.id === id))) return result({ error: "有目标企业不存在" }, { status: 404 });

  const out = await prisma.$transaction(async (tx) => {
    const [creds, defQuota, budget] = await Promise.all([
      tx.aiCredential.findMany({ where: { ownerType: "enterprise", ownerId: input.from }, orderBy: { createdAt: "asc" } }),
      tx.aiQuota.findUnique({ where: { enterpriseId_userId: { enterpriseId: input.from, userId: "" } } }),
      tx.enterpriseSetting.findUnique({ where: { enterpriseId_key: { enterpriseId: input.from, key: AGENT_BUDGET_KEY } } }),
    ]);
    const perTarget: { id: string; keptKeys: number; needKey: number }[] = [];
    for (const to of input.to) {
      const old = await tx.aiCredential.findMany({ where: { ownerType: "enterprise", ownerId: to }, orderBy: { createdAt: "asc" } });
      const kept = matchKeptKeys(creds, old);
      await tx.aiCredential.deleteMany({ where: { ownerType: "enterprise", ownerId: to } });
      // 逐条建，保持来源的先后顺序（列表按 createdAt 排）
      for (const c of creds) {
        const k = kept.get(c.id);
        await tx.aiCredential.create({
          data: {
            ownerType: "enterprise",
            ownerId: to,
            provider: c.provider,
            name: c.name,
            baseUrl: c.baseUrl,
            // 不复制来源的 Key：沿用目标原来的，没有就留空（待填 Key）
            apiKeyEnc: k ? k.apiKeyEnc : "",
            models: c.models,
            enabled: c.enabled,
            // 连接测试结果跟着 Key 走：沿用旧 Key 时带上旧的结果，待填 Key 时清空
            testResults: k?.testResults ? (k.testResults as Prisma.InputJsonValue) : undefined,
            createdById: session.id,
          },
        });
      }
      perTarget.push({ id: to, keptKeys: kept.size, needKey: creds.length - kept.size });
      await tx.aiQuota.deleteMany({ where: { enterpriseId: to, userId: "" } });
      if (defQuota) await tx.aiQuota.create({ data: { enterpriseId: to, userId: "", period: defQuota.period, tokenLimit: defQuota.tokenLimit } });
      await tx.enterpriseSetting.deleteMany({ where: { enterpriseId: to, key: AGENT_BUDGET_KEY } });
      if (budget) await tx.enterpriseSetting.create({ data: { enterpriseId: to, key: AGENT_BUDGET_KEY, valueEnc: budget.valueEnc, updatedById: session.id } });
    }
    return { credentials: creds.length, defaultQuota: Boolean(defQuota), budget: Boolean(budget), perTarget };
  });

  const from = ents.find((e) => e.id === input.from)!;
  const targets = out.perTarget.map((t) => ({ ...ents.find((e) => e.id === t.id)!, keptKeys: t.keptKeys, needKey: t.needKey }));
  const needKey = targets.reduce((n, t) => n + t.needKey, 0);
  return result({ ok: true, from, targets, credentials: out.credentials, defaultQuota: out.defaultQuota, budget: out.budget, needKey });
}
