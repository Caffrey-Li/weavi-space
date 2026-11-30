import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { isFeishuConfigured } from "@/lib/feishu-auth";

export const dynamic = "force-dynamic";

/**
 * 飞书应用（系统级，「登录管理 › 飞书」）是否可用：云表格、云文档、同步文档按钮在操作前先查一次，
 * 没配置时直接弹出配置指引。只回布尔值，不回任何凭据。canConfigure = 系统超管（能去登录管理填写系统级飞书）。
 */
export async function GET() {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "未登录" }, { status: 401 });
  return NextResponse.json({ ready: await isFeishuConfigured(), canConfigure: s.globalRole === "admin" });
}
