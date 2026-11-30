import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { deleteMeeting, updateMeeting } from "@pm-collab/core/meetings/service";

type P = { params: Promise<{ id: string }> };

/** 改标题、文字记录（文字改了会自动重新整理） */
export async function PATCH(req: Request, props: P) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ error: "参数不对" }, { status: 400 });
  const r = await updateMeeting(session, (await props.params).id, b);
  return NextResponse.json(r.body, r.init);
}

export async function DELETE(_req: Request, props: P) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const r = await deleteMeeting(session, (await props.params).id);
  return NextResponse.json(r.body, r.init);
}
