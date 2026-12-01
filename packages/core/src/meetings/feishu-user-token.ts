import { prisma } from "@pm-collab/db/prisma";

/**
 * 12-01 本人飞书授权（用户身份）：读妙记时先用本人的授权，应用身份读不到的（妙记没有分享给应用）也能读。
 * 授权走系统级飞书应用（登录管理里 scope = "" 的飞书配置），复用 /api/auth/sso/feishu/callback 这个已经登记的回调地址。
 * 令牌加密存库，access_token 过期前用 refresh_token 续期；续不了就当作没授权。
 */
export const MINUTES_USER_SCOPES = "minutes:minutes:readonly minutes:minutes.basic:read minutes:minutes.transcript:export offline_access";
const BASE = "https://open.feishu.cn/open-apis";

type TokenResp = { code?: number; access_token?: string; refresh_token?: string; expires_in?: number; refresh_token_expires_in?: number; scope?: string; error_description?: string; msg?: string };

async function systemApp() {
  const { providerConfig, complete } = await import("../login/providers");
  const p = await providerConfig("", "feishu");
  if (p?.enabled && complete("feishu", p.config)) return { appId: String(p.config.appId), appSecret: String(p.config.appSecret) };
  const { feishuSettings } = await import("../shared/feishu-auth");
  const s = await feishuSettings();
  return s ? { appId: s.appId, appSecret: s.appSecret } : null;
}

async function save(userId: string, t: TokenResp, openId?: string) {
  const { sealText } = await import("../shared/secure-config");
  const now = Date.now();
  const data = {
    accessTokenEnc: sealText(String(t.access_token)),
    accessExpiresAt: new Date(now + (Number(t.expires_in) || 7200) * 1000),
    ...(t.refresh_token ? { refreshTokenEnc: sealText(t.refresh_token), refreshExpiresAt: new Date(now + (Number(t.refresh_token_expires_in) || 30 * 86400) * 1000) } : {}),
    ...(t.scope ? { scope: t.scope.slice(0, 1000) } : {}),
  };
  await prisma.feishuUserToken.upsert({ where: { userId }, update: { ...data, ...(openId ? { openId } : {}) }, create: { userId, openId: openId || "", ...data } });
}

/** 授权回调：用授权码换令牌并存给当前登录人 */
export async function saveFeishuUserAuth(userId: string, code: string, redirectUri: string) {
  const app = await systemApp();
  if (!app) throw new Error("还没有配置飞书应用");
  const res = await fetch(`${BASE}/authen/v2/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ grant_type: "authorization_code", client_id: app.appId, client_secret: app.appSecret, code, redirect_uri: redirectUri }),
    cache: "no-store",
  });
  const t = (await res.json().catch(() => ({}))) as TokenResp;
  if (t.code !== 0 || !t.access_token) throw new Error(`换取飞书令牌失败：${t.error_description || t.msg || res.status}`);
  const u = (await (await fetch(`${BASE}/authen/v1/user_info`, { headers: { Authorization: `Bearer ${t.access_token}` }, cache: "no-store" })).json().catch(() => ({}))) as { data?: { open_id?: string } };
  await save(userId, t, u.data?.open_id);
}

/** 当前可用的本人 access_token；没有授权或续期失败返回 null */
export async function feishuUserToken(userId: string): Promise<string | null> {
  const row = await prisma.feishuUserToken.findUnique({ where: { userId } });
  if (!row) return null;
  const { openText } = await import("../shared/secure-config");
  if (row.accessExpiresAt.getTime() > Date.now() + 60_000) return openText(row.accessTokenEnc);
  const refresh = openText(row.refreshTokenEnc);
  if (!refresh || (row.refreshExpiresAt && row.refreshExpiresAt.getTime() < Date.now())) return null;
  const app = await systemApp();
  if (!app) return null;
  const res = await fetch(`${BASE}/authen/v2/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ grant_type: "refresh_token", client_id: app.appId, client_secret: app.appSecret, refresh_token: refresh }),
    cache: "no-store",
  }).catch(() => null);
  const t = (res ? await res.json().catch(() => ({})) : {}) as TokenResp;
  if (t.code !== 0 || !t.access_token) {
    await prisma.feishuUserToken.delete({ where: { userId } }).catch(() => undefined);
    return null;
  }
  await save(userId, t);
  return t.access_token;
}

export async function hasFeishuUserAuth(userId: string) {
  const row = await prisma.feishuUserToken.findUnique({ where: { userId }, select: { accessExpiresAt: true, refreshExpiresAt: true, refreshTokenEnc: true } });
  if (!row) return false;
  return row.accessExpiresAt.getTime() > Date.now() || Boolean(row.refreshTokenEnc && (!row.refreshExpiresAt || row.refreshExpiresAt.getTime() > Date.now()));
}

/** 用本人令牌调飞书接口；raw=true 返回字节（导出文字记录），否则返回 data */
export async function feishuUserFetch<T>(accessToken: string, path: string, query: Record<string, string> = {}, raw = false): Promise<T> {
  const q = new URLSearchParams(query).toString();
  const res = await fetch(`${BASE}${path}${q ? `?${q}` : ""}`, { headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" });
  const type = res.headers.get("content-type") || "";
  const buf = Buffer.from(await res.arrayBuffer());
  if (type.includes("application/json")) {
    const d = JSON.parse(buf.toString("utf8") || "{}") as { code?: number; msg?: string; data?: T };
    if (d.code !== 0) {
      const { FeishuApiError } = await import("../shared/feishu-api");
      throw new FeishuApiError(`用你的飞书账号读取失败：${d.msg || "未知错误"}（${d.code}）`, d.code);
    }
    return (raw ? buf : d.data) as T;
  }
  if (!res.ok) throw new Error(`用你的飞书账号读取失败：HTTP ${res.status}`);
  return buf as unknown as T;
}
