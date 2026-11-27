import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { runSkill } from "@pm-collab/core/skills/service";
import { startSkillDoc } from "@pm-collab/core/skills/doc-gen";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  // 11-26：存到文档空间时先建文档并立刻返回，正文在后台生成、实时显示在文档里（和需求交付生成 PRD 一致）
  if (body.spaceId) {
    const st = await startSkillDoc(s, body);
    if ("error" in st) return NextResponse.json({ error: st.error }, { status: st.status });
    st.done.catch(() => undefined);
    return NextResponse.json({ generating: true, pageId: st.pageId, spaceId: st.spaceId, title: st.title, href: st.href });
  }
  const r = await runSkill(s, body);
  return NextResponse.json(r.body, r.init);
}
