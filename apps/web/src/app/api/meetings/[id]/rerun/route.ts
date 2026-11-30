import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { rerunMeeting } from "@pm-collab/core/meetings/service";

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const b = ((await req.json().catch(() => ({}))) || {}) as Record<string, unknown>;
  const r = await rerunMeeting(session, (await props.params).id, String(b.step || "analyze"));
  return NextResponse.json(r.body, r.init);
}
