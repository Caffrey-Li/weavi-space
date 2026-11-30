import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { inspectDocUrl } from "@pm-collab/core/cloud-docs/service";

export const dynamic = "force-dynamic";

/** 添加云文档第 1 步：读一次飞书链接，确认应用能读到，返回文档数和前几篇标题 */
export async function POST(req: Request) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const r = await inspectDocUrl(s, (await req.json().catch(() => ({}))) as Record<string, unknown>);
  return NextResponse.json(r.body, r.init);
}
