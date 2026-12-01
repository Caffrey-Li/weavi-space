import { NextResponse } from "next/server";
import { cookieSecure } from "@/lib/auth";
import { safeRedirectPath } from "@/lib/safe-path";
import { SSO_KINDS, providerConfig, complete, type SsoKind } from "@pm-collab/core/login/providers";
import { authorizeUrl, ssoRedirectUri } from "@pm-collab/core/login/sso";
import { scopeFromOrgCode } from "@pm-collab/core/login/service";
import { MINUTES_USER_SCOPES } from "@pm-collab/core/meetings/feishu-user-token";
import { getSession } from "@/lib/auth";

export const dynamic = "force-dynamic";
const SSO_COOKIE = "pm_sso_state";

/**
 * 跳到飞书 / 企业微信 / 钉钉授权页：?org=<企业编码>&from=&link=<邀请或重置链接令牌>
 * 12-01 ?purpose=minutes（只限飞书、已登录）：不是登录，是让当前登录人授权读取自己的飞书妙记（系统级飞书应用）
 */
export async function GET(req: Request, props: { params: Promise<{ kind: string }> }) {
  const { kind } = await props.params;
  const url = new URL(req.url);
  const org = url.searchParams.get("org");
  const back = (reason: string) => NextResponse.redirect(new URL(`/login?sso_error=${reason}${org ? `&org=${encodeURIComponent(org)}` : ""}`, req.url));
  if (!(SSO_KINDS as readonly string[]).includes(kind)) return back("unconfigured");
  const minutes = kind === "feishu" && url.searchParams.get("purpose") === "minutes";
  if (minutes && !(await getSession())) return NextResponse.redirect(new URL(`/login?from=${encodeURIComponent(safeRedirectPath(url.searchParams.get("from")))}`, req.url));
  const { scope } = minutes ? { scope: "" } : await scopeFromOrgCode(org);
  const p = await providerConfig(scope, kind as SsoKind);
  if (!p?.enabled || !complete(kind as SsoKind, p.config)) return back("unconfigured");
  const state = crypto.randomUUID();
  const payload = JSON.stringify({ state, kind, scope, org: org || "", from: safeRedirectPath(url.searchParams.get("from")), link: (url.searchParams.get("link") || "").slice(0, 100), purpose: minutes ? "minutes" : "" });
  const res = NextResponse.redirect(authorizeUrl(kind as SsoKind, p.config, state, ssoRedirectUri(req, kind as SsoKind), minutes ? MINUTES_USER_SCOPES : undefined));
  res.cookies.set(SSO_COOKIE, Buffer.from(payload).toString("base64url"), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 600, secure: await cookieSecure() });
  return res;
}
