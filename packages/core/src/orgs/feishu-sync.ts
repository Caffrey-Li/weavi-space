import { prisma } from "@pm-collab/db/prisma";
import type { SessionUser } from "../auth";
import { result } from "../nova/result";
import { managedEnterprise } from "../ai/credentials";
import { listOrgs, subtreeIds } from "../shared/org";
import { providerConfig, saveProvider } from "../login/providers";
import { mask, openText, sealText } from "../shared/secure-config";
import { normalizePhone, sealPhone } from "../login/phone";

/**
 * T40 飞书组织同步：用企业自己在「登录管理」里配的飞书应用（企业自建应用，需开通通讯录只读权限），
 * 把飞书的部门和成员同步到本企业：
 * - 部门：飞书根部门对应企业本身，其他部门在企业下按层级新建 / 改名（对应关系存 external_orgs）；飞书里删掉的部门只列出来，不删除；
 * - 成员：先按已绑定的飞书身份找，再按企业邮箱 / 邮箱在本企业里找，找到就绑定飞书身份（之后可以直接飞书登录）；
 *   可选：没有账号的新建账号（没有密码，只能飞书登录，角色「成员」）、按飞书部门调整所属部门、飞书离职 / 停用的停用账号；
 * - 只在本企业范围内匹配和修改，不会碰其他企业的账号；系统管理员和企业超管的账号不改组织、不停用。
 * 先预览（dryRun）再执行；每次结果写活动日志。
 */
export type FsDept = { id: string; name: string; parentId: string };
export type FsUser = { id: string; name: string; email: string; mobile: string; deptIds: string[]; resigned: boolean };
export type SyncOptions = { createUsers: boolean; moveUsers: boolean; deactivate: boolean };
type OrgLite = { id: string; name: string; parentId: string | null; type: string };
type UserLite = { id: string; name: string; email: string; orgId: string | null; isActive: boolean; globalRole: string };

export type SyncPlan = {
  deptCreate: { externalId: string; name: string; parentExternal: string }[];
  deptRename: { orgId: string; from: string; to: string }[];
  deptMissing: { orgId: string; name: string }[];
  userBind: { userId: string; name: string; externalId: string }[];
  userCreate: { externalId: string; name: string; email: string; mobile: string; deptExternal: string }[];
  userMove: { userId: string; name: string; deptExternal: string }[];
  userDeactivate: { userId: string; name: string }[];
  skipped: string[];
};

/**
 * 纯函数：根据飞书数据和本系统现状算出要做什么（预览和执行共用）。
 * mapping：飞书部门 id → 本系统组织 id（根部门 "0" 固定对应企业）；identities：飞书 open_id → 账号 id。
 */
export function planSync(input: { enterpriseId: string; depts: FsDept[]; users: FsUser[]; orgs: OrgLite[]; mapping: Map<string, string>; identities: Map<string, string>; members: UserLite[]; protectedIds: Set<string>; options: SyncOptions }): SyncPlan {
  const { depts, users, orgs, mapping, identities, members, options } = input;
  const plan: SyncPlan = { deptCreate: [], deptRename: [], deptMissing: [], userBind: [], userCreate: [], userMove: [], userDeactivate: [], skipped: [] };
  const orgById = new Map(orgs.map((o) => [o.id, o]));
  const seenOrgs = new Set<string>();
  for (const d of depts) {
    const orgId = mapping.get(d.id);
    const org = orgId ? orgById.get(orgId) : undefined;
    if (org) {
      seenOrgs.add(org.id);
      if (org.name !== d.name) plan.deptRename.push({ orgId: org.id, from: org.name, to: d.name });
    } else plan.deptCreate.push({ externalId: d.id, name: d.name.slice(0, 60) || "未命名部门", parentExternal: d.parentId || "0" });
  }
  for (const [ext, orgId] of mapping) {
    if (ext === "0" || seenOrgs.has(orgId)) continue;
    const o = orgById.get(orgId);
    if (o) plan.deptMissing.push({ orgId: o.id, name: o.name });
  }
  const byEmail = new Map(members.filter((m) => m.email).map((m) => [m.email.toLowerCase(), m]));
  const byId = new Map(members.map((m) => [m.id, m]));
  const used = new Set<string>();
  for (const u of users) {
    const dept = u.deptIds.find((x) => x === "0" || depts.some((d) => d.id === x)) || "0";
    let m = identities.get(u.id) ? byId.get(identities.get(u.id)!) : undefined;
    if (!m && u.email) {
      const hit = byEmail.get(u.email.toLowerCase());
      if (hit && !used.has(hit.id) && ![...identities.values()].includes(hit.id)) {
        m = hit;
        plan.userBind.push({ userId: hit.id, name: hit.name, externalId: u.id });
      }
    }
    if (!m) {
      if (u.resigned) continue;
      if (!options.createUsers) plan.skipped.push(`${u.name}：本企业没有同邮箱的账号（打开「新建账号」可自动建）`);
      else if (!u.email) plan.skipped.push(`${u.name}：飞书里没有邮箱，不能新建账号`);
      else if (members.some((x) => x.email.toLowerCase() === u.email.toLowerCase())) plan.skipped.push(`${u.name}：邮箱已被本企业其他账号使用`);
      else plan.userCreate.push({ externalId: u.id, name: u.name.slice(0, 40) || u.email, email: u.email.toLowerCase(), mobile: u.mobile, deptExternal: dept });
      continue;
    }
    used.add(m.id);
    if (input.protectedIds.has(m.id)) continue;
    if (u.resigned) {
      if (options.deactivate && m.isActive) plan.userDeactivate.push({ userId: m.id, name: m.name });
      continue;
    }
    if (options.moveUsers) {
      const target = dept === "0" ? input.enterpriseId : mapping.get(dept);
      if (target !== m.orgId) plan.userMove.push({ userId: m.id, name: m.name, deptExternal: dept });
    }
  }
  return plan;
}

// ———————————————————— 飞书接口（应用身份，企业自己的应用） ————————————————————

class FeishuApiError extends Error {
  code?: number;
  constructor(message: string, code?: number) {
    super(message);
    this.code = code;
  }
}

async function tenantToken(appId: string, appSecret: string) {
  const res = await fetch("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", { method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify({ app_id: appId, app_secret: appSecret }), cache: "no-store" });
  const d = (await res.json().catch(() => ({}))) as { code?: number; msg?: string; tenant_access_token?: string };
  if (d.code !== 0 || !d.tenant_access_token) throw new FeishuApiError(`获取飞书应用令牌失败：${d.msg || res.status}`, d.code);
  return d.tenant_access_token;
}

async function fsGet<T>(token: string, path: string, query: Record<string, string>) {
  const res = await fetch(`https://open.feishu.cn/open-apis${path}?${new URLSearchParams(query)}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  const d = (await res.json().catch(() => ({}))) as { code?: number; msg?: string; data?: T };
  if (d.code === 99991672 || d.code === 99991679) throw new FeishuApiError("飞书应用缺少通讯录权限：请在开发者后台开通「获取通讯录基本信息」「获取部门信息」「获取用户邮箱 / 手机号」等只读权限，并发布应用版本", d.code);
  if (d.code !== 0) throw new FeishuApiError(`飞书接口返回错误：${d.msg || "未知"}（${d.code ?? res.status}）`, d.code);
  return (d.data ?? {}) as T;
}

/** 飞书应用通讯录权限范围不是「全部员工」时，/departments/0/children 会报 40004；改用 /contact/v3/scopes 拉取实际授权的部门和成员 */
async function fetchAuthorizedScopes(token: string): Promise<{ deptIds: string[]; userIds: string[] }> {
  const deptIds = new Set<string>();
  const userIds = new Set<string>();
  let pageToken = "";
  for (let i = 0; i < 40; i++) {
    const d = await fsGet<{ department_ids?: string[]; user_ids?: string[]; has_more?: boolean; page_token?: string }>(token, "/contact/v3/scopes", { department_id_type: "open_department_id", user_id_type: "open_id", page_size: "50", ...(pageToken ? { page_token: pageToken } : {}) });
    for (const id of d.department_ids || []) if (id) deptIds.add(id);
    for (const id of d.user_ids || []) if (id) userIds.add(id);
    if (!d.has_more || !d.page_token) break;
    pageToken = d.page_token;
  }
  return { deptIds: Array.from(deptIds), userIds: Array.from(userIds) };
}

type FsRawUser = { open_id: string; name: string; email?: string; enterprise_email?: string; mobile?: string; department_ids?: string[]; status?: { is_resigned?: boolean; is_frozen?: boolean } };
const toFsUser = (u: FsRawUser, fallbackDept = "0"): FsUser => ({
  id: u.open_id,
  name: u.name,
  email: (u.enterprise_email || u.email || "").trim(),
  mobile: u.mobile || "",
  deptIds: u.department_ids?.length ? u.department_ids : [fallbackDept],
  resigned: Boolean(u.status?.is_resigned || u.status?.is_frozen),
});

/** 拉全部部门和成员（部门最多 2000 个、成员最多 5000 人）；无根部门权限（40004）时自动按授权范围拉取 */
export async function fetchFeishuDirectory(appId: string, appSecret: string): Promise<{ depts: FsDept[]; users: FsUser[] }> {
  const token = await tenantToken(appId, appSecret);
  const depts: FsDept[] = [];
  const deptMap = new Map<string, FsDept>();
  const users = new Map<string, FsUser>();

  const pullChildren = async (rootDeptId: string) => {
    let pageToken = "";
    for (let i = 0; i < 40; i++) {
      const d = await fsGet<{ items?: { open_department_id: string; name: string; parent_department_id: string }[]; has_more?: boolean; page_token?: string }>(token, `/contact/v3/departments/${encodeURIComponent(rootDeptId)}/children`, { fetch_child: "true", page_size: "50", department_id_type: "open_department_id", ...(pageToken ? { page_token: pageToken } : {}) });
      for (const x of d.items || []) {
        if (!deptMap.has(x.open_department_id)) {
          const row = { id: x.open_department_id, name: x.name, parentId: x.parent_department_id || "0" };
          deptMap.set(row.id, row);
          depts.push(row);
        }
      }
      if (!d.has_more || !d.page_token) break;
      pageToken = d.page_token;
    }
  };

  let scopedMode = false;
  let directUserIds: string[] = [];
  try {
    await pullChildren("0");
  } catch (e) {
    if (!(e instanceof FeishuApiError) || e.code !== 40004) throw e;
    scopedMode = true;
    const sc = await fetchAuthorizedScopes(token);
    directUserIds = sc.userIds;
    for (const did of sc.deptIds) {
      if (did === "0") continue;
      if (!deptMap.has(did)) {
        const info = await fsGet<{ department?: { open_department_id?: string; name?: string; parent_department_id?: string } }>(token, `/contact/v3/departments/${encodeURIComponent(did)}`, { department_id_type: "open_department_id" }).catch(() => ({ department: undefined }));
        if (info.department?.open_department_id) {
          const row = { id: info.department.open_department_id, name: info.department.name || "未命名部门", parentId: info.department.parent_department_id || "0" };
          deptMap.set(row.id, row);
          depts.push(row);
        }
      }
      await pullChildren(did).catch(() => undefined);
    }
    // 授权范围模式：父部门不在可见集合里的顶层授权部门，挂到企业根节点 "0"
    for (const d of depts) {
      if (d.parentId !== "0" && !deptMap.has(d.parentId)) d.parentId = "0";
    }
  }

  const deptListToScan = scopedMode ? depts.map((d) => d.id) : ["0", ...depts.map((d) => d.id)];
  for (const dept of deptListToScan) {
    let pt = "";
    for (let i = 0; i < 20; i++) {
      const d = await fsGet<{ items?: FsRawUser[]; has_more?: boolean; page_token?: string }>(token, "/contact/v3/users/find_by_department", { department_id: dept, department_id_type: "open_department_id", user_id_type: "open_id", page_size: "50", ...(pt ? { page_token: pt } : {}) });
      for (const u of d.items || []) {
        if (!users.has(u.open_id)) users.set(u.open_id, toFsUser(u, dept));
      }
      if (!d.has_more || !d.page_token) break;
      pt = d.page_token;
    }
    if (users.size > 5000) break;
  }

  // 直接按成员授权的用户（不在上述部门列表里时补拉）
  for (const uid of directUserIds) {
    if (users.has(uid) || users.size >= 5000) continue;
    const d = await fsGet<{ user?: FsRawUser }>(token, `/contact/v3/users/${encodeURIComponent(uid)}`, { user_id_type: "open_id", department_id_type: "open_department_id" }).catch(() => ({ user: undefined }));
    if (d.user?.open_id) users.set(d.user.open_id, toFsUser(d.user, "0"));
  }

  return { depts, users: Array.from(users.values()) };
}

// ———————————————————— 同步配置（11-29） ————————————————————

/**
 * 企业自己的同步配置，存 enterprise_settings（key = org_sync，密文 JSON），不改表：
 * - options：默认同步选项（页面上的三个勾选，自动同步也按它执行）；
 * - auto：off | daily，hour：每天几点（服务器本机时间）；自动同步直接执行，不经预览。
 * 飞书应用的 App ID / Secret 和「登录管理」共用同一份（login_providers），这里改不影响飞书登录的开关。
 */
export type OrgSyncSettings = { options: SyncOptions; auto: "off" | "daily"; hour: number };
const SETTINGS_KEY = "org_sync";
const DEFAULT_SETTINGS: OrgSyncSettings = { options: { createUsers: false, moveUsers: false, deactivate: false }, auto: "off", hour: 2 };

const cleanOptions = (o: unknown): SyncOptions => {
  const v = (o || {}) as Record<string, unknown>;
  return { createUsers: v.createUsers === true, moveUsers: v.moveUsers === true, deactivate: v.deactivate === true };
};

export function parseOrgSyncSettings(raw: string | null | undefined): OrgSyncSettings {
  if (!raw) return { ...DEFAULT_SETTINGS, options: { ...DEFAULT_SETTINGS.options } };
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    const h = Math.floor(Number(v.hour));
    return { options: cleanOptions(v.options), auto: v.auto === "daily" ? "daily" : "off", hour: h >= 0 && h <= 23 ? h : DEFAULT_SETTINGS.hour };
  } catch {
    return { ...DEFAULT_SETTINGS, options: { ...DEFAULT_SETTINGS.options } };
  }
}

async function readSettings(enterpriseId: string) {
  const row = await prisma.enterpriseSetting.findUnique({ where: { enterpriseId_key: { enterpriseId, key: SETTINGS_KEY } } });
  return { settings: parseOrgSyncSettings(row ? openText(row.valueEnc) : null), updatedById: row?.updatedById ?? null };
}

// ———————————————————— 管理接口 ————————————————————

async function scopeOf(session: SessionUser, raw: unknown) {
  const ent = await managedEnterprise(session, raw ? String(raw) : null);
  return ent.current ? { list: ent.list, current: ent.current } : null;
}

export async function orgSyncInfo(session: SessionUser, scopeRaw: string | null) {
  const s = await scopeOf(session, scopeRaw);
  if (!s) return result({ error: "只有系统超管和企业超管可以同步组织架构" }, { status: 403 });
  const p = await providerConfig(s.current.id, "feishu");
  const last = await prisma.activityLog.findFirst({ where: { entityType: "org_sync", entityId: s.current.id, action: { in: ["synced", "auto_synced"] } }, orderBy: { createdAt: "desc" }, select: { createdAt: true, message: true } });
  const { settings } = await readSettings(s.current.id);
  return result({
    scopes: s.list,
    scope: s.current.id,
    configured: Boolean(p?.config.appId && p?.config.appSecret),
    app: { appId: String(p?.config.appId || ""), secretMasked: mask(String(p?.config.appSecret || "")), loginEnabled: Boolean(p?.enabled) },
    settings,
    last: last ? { at: last.createdAt.toISOString(), message: last.message } : null,
  });
}

/** 保存配置 { scope, appId?, appSecret?(留空 = 沿用), options, auto, hour } */
export async function saveOrgSyncSettings(session: SessionUser, body: Record<string, unknown>) {
  const s = await scopeOf(session, body.scope);
  if (!s || (body.scope && String(body.scope) !== s.current.id)) return result({ error: "没有这个企业的管理权限" }, { status: 403 });
  if (session.isDemo) return result({ error: "体验账号不能修改" }, { status: 403 });
  const enterpriseId = s.current.id;
  if (body.appId !== undefined || body.appSecret) {
    const appId = String(body.appId ?? "").trim();
    if (appId && !/^cli_[A-Za-z0-9]{6,40}$/.test(appId)) return result({ error: "App ID 格式不对，应是 cli_ 开头的一串字母数字" }, { status: 400 });
    const r = await saveProvider(enterpriseId, "feishu", { config: { appId, appSecret: String(body.appSecret || "") } }, session.id);
    if ("error" in r) return result({ error: r.error }, { status: 400 });
  }
  const settings = parseOrgSyncSettings(JSON.stringify({ options: body.options, auto: body.auto, hour: body.hour }));
  if (settings.auto === "daily") {
    const p = await providerConfig(enterpriseId, "feishu");
    if (!p?.config.appId || !p.config.appSecret) return result({ error: "先填好飞书应用的 App ID 和 App Secret，才能开启自动同步" }, { status: 400 });
  }
  const valueEnc = sealText(JSON.stringify(settings));
  await prisma.enterpriseSetting.upsert({
    where: { enterpriseId_key: { enterpriseId, key: SETTINGS_KEY } },
    create: { enterpriseId, key: SETTINGS_KEY, valueEnc, updatedById: session.id },
    update: { valueEnc, updatedById: session.id },
  });
  await prisma.activityLog.create({ data: { entityType: "org_sync", entityId: enterpriseId, action: "settings", actorId: session.id, message: `更新飞书组织同步配置：自动同步${settings.auto === "daily" ? `每天 ${settings.hour}:00` : "关闭"}` } });
  return result({ ok: true, settings });
}

/** 测试连接：支持直接测试刚输入的 appId / appSecret（无需先保存），留空字段沿用已保存的配置；无根部门权限（40004）时自动改查通讯录授权范围 */
export async function testOrgSync(session: SessionUser, input: unknown) {
  const body = (input && typeof input === "object" ? input : { scope: input }) as Record<string, unknown>;
  const s = await scopeOf(session, body.scope);
  if (!s) return result({ error: "没有这个企业的管理权限" }, { status: 403 });
  const p = await providerConfig(s.current.id, "feishu");
  const rawAppId = String(body.appId ?? "").trim();
  const rawAppSecret = String(body.appSecret ?? "").trim();
  const appId = rawAppId || String(p?.config.appId || "").trim();
  const appSecret = rawAppSecret || String(p?.config.appSecret || "").trim();
  if (!appId || !appSecret) return result({ error: "请先填写飞书应用的 App ID 和 App Secret" }, { status: 400 });
  if (!/^cli_[A-Za-z0-9]{6,40}$/.test(appId)) return result({ error: "App ID 格式不对，应是 cli_ 开头的一串字母数字" }, { status: 400 });
  try {
    const token = await tenantToken(appId, appSecret);
    try {
      const d = await fsGet<{ items?: unknown[]; has_more?: boolean }>(token, "/contact/v3/departments/0/children", { page_size: "50", department_id_type: "open_department_id" });
      return result({ ok: true, message: `连接正常，能读到 ${d.items?.length || 0}${d.has_more ? "+" : ""} 个一级部门` });
    } catch (e) {
      if (!(e instanceof FeishuApiError) || e.code !== 40004) throw e;
      const sc = await fetchAuthorizedScopes(token);
      if (!sc.deptIds.length && !sc.userIds.length) {
        return result({ error: "应用凭据有效，但通讯录权限范围为空：请在飞书开发者后台「权限管理 › 通讯录权限范围」添加可访问的部门或成员，或设为全部员工" }, { status: 400 });
      }
      return result({
        ok: true,
        message: `连接正常（按授权范围可见 ${sc.deptIds.length} 个部门、${sc.userIds.length} 位成员；如需同步全公司请在飞书后台把通讯录权限范围设为全部员工）`,
      });
    }
  } catch (e) {
    return result({ error: (e as Error).message }, { status: 400 });
  }
}

/** { scope, apply?: boolean, options } ：apply 为 false 时只预览 */
export async function runOrgSync(session: SessionUser, body: Record<string, unknown>) {
  const s = await scopeOf(session, body.scope);
  if (!s || (body.scope && String(body.scope) !== s.current.id)) return result({ error: "没有这个企业的管理权限" }, { status: 403 });
  const r = await syncEnterprise(s.current.id, session.id, cleanOptions(body.options), body.apply === true);
  return "error" in r ? result({ error: r.error }, { status: 400 }) : result(r);
}

/** 自动同步：每小时看一次，开了「每天」、到了设定的整点、今天还没自动同步过的企业执行（用保存配置的人的身份记日志） */
let autoRunning = false;
export async function runDueOrgSync(now = new Date()) {
  if (autoRunning) return 0;
  autoRunning = true;
  let n = 0;
  try {
    const rows = await prisma.enterpriseSetting.findMany({ where: { key: SETTINGS_KEY } });
    for (const row of rows) {
      const st = parseOrgSyncSettings(openText(row.valueEnc));
      if (st.auto !== "daily" || now.getHours() !== st.hour) continue;
      const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      if (await prisma.activityLog.findFirst({ where: { entityType: "org_sync", entityId: row.enterpriseId, action: "auto_synced", createdAt: { gte: dayStart } }, select: { id: true } })) continue;
      const actor = row.updatedById ? await prisma.user.findUnique({ where: { id: row.updatedById }, select: { id: true, isActive: true } }) : null;
      try {
        const r = await syncEnterprise(row.enterpriseId, actor?.isActive ? actor.id : null, st.options, true, true);
        if ("error" in r) await prisma.activityLog.create({ data: { entityType: "org_sync", entityId: row.enterpriseId, action: "auto_synced", actorId: actor?.id ?? null, message: `飞书组织自动同步失败：${r.error}` } });
        else n++;
      } catch (e) {
        console.error("[组织同步] 自动同步失败", e instanceof Error ? e.message : e);
      }
    }
  } finally {
    autoRunning = false;
  }
  return n;
}

async function syncEnterprise(enterpriseId: string, actorId: string | null, options: SyncOptions, apply: boolean, auto = false) {
  const p = await providerConfig(enterpriseId, "feishu");
  if (!p?.config.appId || !p.config.appSecret) return { error: "本企业还没有配置飞书应用：请先在上方「飞书应用」里填写 App ID 和 App Secret" };
  let dir;
  try {
    dir = await fetchFeishuDirectory(String(p.config.appId), String(p.config.appSecret));
  } catch (e) {
    return { error: (e as Error).message };
  }
  const load = async () => {
    const all = await listOrgs();
    const ids = subtreeIds(all, enterpriseId);
    const orgs = all.filter((o) => ids.includes(o.id));
    const maps = await prisma.externalOrg.findMany({ where: { provider: "feishu", scope: enterpriseId } });
    const mapping = new Map<string, string>([["0", enterpriseId], ...maps.filter((m) => ids.includes(m.orgId)).map((m) => [m.externalId, m.orgId] as [string, string])]);
    const members = await prisma.user.findMany({ where: { orgId: { in: ids } }, select: { id: true, name: true, email: true, orgId: true, isActive: true, globalRole: true } });
    const idRows = await prisma.userIdentity.findMany({ where: { provider: "feishu", scope: enterpriseId, userId: { in: members.map((m) => m.id) } } });
    const ent = await prisma.organization.findUnique({ where: { id: enterpriseId }, select: { adminUserId: true } });
    const protectedIds = new Set(members.filter((m) => m.globalRole === "admin" || m.id === ent?.adminUserId || m.id === actorId).map((m) => m.id));
    return { orgs, mapping, members, identities: new Map(idRows.map((r) => [r.externalId, r.userId])), protectedIds };
  };
  const ctx = await load();
  const plan = planSync({ enterpriseId, depts: dir.depts, users: dir.users, options, ...ctx });
  const summary = { depts: dir.depts.length, users: dir.users.length, deptCreate: plan.deptCreate.length, deptRename: plan.deptRename.length, deptMissing: plan.deptMissing.length, userBind: plan.userBind.length, userCreate: plan.userCreate.length, userMove: plan.userMove.length, userDeactivate: plan.userDeactivate.length, skipped: plan.skipped.length };
  if (!apply) return { preview: true, summary, plan: { ...plan, skipped: plan.skipped.slice(0, 50) } };

  // 执行：先部门（按层级，父部门先建），再成员
  const mapping = new Map(ctx.mapping);
  const pending = [...plan.deptCreate];
  for (let round = 0; pending.length && round < 30; round++) {
    for (let i = 0; i < pending.length; ) {
      const d = pending[i];
      const parent = mapping.get(d.parentExternal);
      if (!parent) {
        i++;
        continue;
      }
      const org = await prisma.organization.create({ data: { name: d.name, type: "department", parentId: parent } });
      await prisma.externalOrg.upsert({ where: { provider_scope_externalId: { provider: "feishu", scope: enterpriseId, externalId: d.externalId } }, create: { provider: "feishu", scope: enterpriseId, externalId: d.externalId, orgId: org.id }, update: { orgId: org.id, syncedAt: new Date() } });
      mapping.set(d.externalId, org.id);
      pending.splice(i, 1);
    }
  }
  for (const r of plan.deptRename) await prisma.organization.update({ where: { id: r.orgId }, data: { name: r.to.slice(0, 60) } });
  for (const b of plan.userBind) await prisma.userIdentity.create({ data: { userId: b.userId, provider: "feishu", scope: enterpriseId, externalId: b.externalId } }).catch(() => undefined);
  const orgFor = (ext: string) => (ext === "0" ? enterpriseId : mapping.get(ext) || enterpriseId);
  let created = 0;
  for (const c of plan.userCreate) {
    if (await prisma.user.findFirst({ where: { email: c.email }, select: { id: true } })) continue; // 邮箱被其他企业占用时不建
    const phone = normalizePhone(c.mobile);
    const sealed = phone && !(await prisma.user.findUnique({ where: { phoneHash: sealPhone(phone).phoneHash }, select: { id: true } })) ? sealPhone(phone) : null;
    const u = await prisma.user.create({ data: { name: c.name, email: c.email, passwordHash: null, globalRole: "member", orgId: orgFor(c.deptExternal), ...(sealed || {}) } });
    await prisma.userIdentity.create({ data: { userId: u.id, provider: "feishu", scope: enterpriseId, externalId: c.externalId } }).catch(() => undefined);
    created++;
  }
  for (const m of plan.userMove) await prisma.user.update({ where: { id: m.userId }, data: { orgId: orgFor(m.deptExternal) } });
  if (plan.userDeactivate.length) {
    const { revokeUserSessions } = await import("../auth");
    await prisma.user.updateMany({ where: { id: { in: plan.userDeactivate.map((d) => d.userId) } }, data: { isActive: false } });
    await revokeUserSessions(plan.userDeactivate.map((d) => d.userId));
  }
  const message = `飞书组织${auto ? "自动" : ""}同步：新建部门 ${plan.deptCreate.length - pending.length}，改名 ${plan.deptRename.length}，绑定成员 ${plan.userBind.length}，新建账号 ${created}，调整部门 ${plan.userMove.length}，停用 ${plan.userDeactivate.length}${plan.skipped.length ? `，跳过 ${plan.skipped.length}` : ""}`;
  await prisma.activityLog.create({ data: { entityType: "org_sync", entityId: enterpriseId, action: auto ? "auto_synced" : "synced", actorId, message, toValue: JSON.stringify({ ...summary, userCreate: created, options }) } });
  return { ok: true, message, summary: { ...summary, userCreate: created } };
}
