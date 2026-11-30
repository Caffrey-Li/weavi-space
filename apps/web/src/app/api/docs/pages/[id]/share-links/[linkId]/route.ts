import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { revokeDocShareLink } from "@pm-collab/core/share/doc";

export const dynamic = "force-dynamic";

/** 作废文档对外分享链接 */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string; linkId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const { id, linkId } = await ctx.params;
  const r = await revokeDocShareLink(session, id, linkId);
  return NextResponse.json(r.body, r.init);
}
