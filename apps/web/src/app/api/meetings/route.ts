import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { createMeeting, listMeetings } from "@pm-collab/core/meetings/service";

export const maxDuration = 120;

async function fileOf(v: FormDataEntryValue | null) {
  return v && typeof v !== "string" ? { name: v.name, mime: (v.type || "").toLowerCase(), data: Buffer.from(await v.arrayBuffer()) } : null;
}

/** 需求的会议纪要列表（?requirementId=） */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const id = new URL(req.url).searchParams.get("requirementId") || "";
  if (!id) return NextResponse.json({ error: "缺少需求" }, { status: 400 });
  const r = await listMeetings(session, id);
  return NextResponse.json(r.body, r.init);
}

/** 给需求加纪要：multipart（录音 / 纪要文档 file，可带已解析的 transcript）或 JSON（minutes 妙记链接 / text 粘贴文字）；转写和整理在后台进行 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const type = req.headers.get("content-type") || "";
  let r;
  if (type.includes("multipart/form-data")) {
    const form = await req.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: "上传失败，文件可能太大（最大 30MB）" }, { status: 400 });
    r = await createMeeting(session, { requirementId: String(form.get("requirementId") || ""), source: String(form.get("source") || "audio"), title: String(form.get("title") || ""), transcript: String(form.get("transcript") || ""), file: await fileOf(form.get("file")) });
  } else {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    r = await createMeeting(session, { requirementId: String(b.requirementId || ""), source: String(b.source || ""), title: String(b.title || ""), url: String(b.url || ""), text: String(b.text || ""), transcript: String(b.transcript || "") });
  }
  return NextResponse.json(r.body, r.init);
}
