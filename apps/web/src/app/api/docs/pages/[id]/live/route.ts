import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { skillDocLive } from "@pm-collab/core/skills/doc-gen";

export const dynamic = "force-dynamic";

/** 11-26 用个人能力生成中的文档：实时正文（文档阅读页轮询） */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const { id } = await ctx.params;
  const r = await skillDocLive(s, id);
  return NextResponse.json(r.body, r.init);
}
