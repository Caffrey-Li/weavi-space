/** 会议纪要：纯函数（客户端也引用，不要引 prisma） */

export type MeetingTodo = { text: string; owner: string; due: string };
export type MeetingReq = { title: string; description: string; priority: string };
export type MeetingAnalysis = {
  title: string;
  summary: string;
  decisions: string[];
  todos: MeetingTodo[];
  risks: string[];
  requirements: MeetingReq[];
  chapters: { title: string; start: string }[];
};

export const MEETING_SOURCE_LABEL: Record<string, string> = { audio: "录音", minutes: "飞书妙记", text: "文字", doc: "纪要文档" };
export const MEETING_STATUS_LABEL: Record<string, string> = { queued: "排队中", transcribing: "转文字中", analyzing: "AI 整理中", ready: "已完成", failed: "失败" };

const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const strs = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.map((x) => str(x, n)).filter(Boolean).slice(0, max) : []);

export function normalizeAnalysis(raw: unknown): MeetingAnalysis | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const arr = (v: unknown) => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Record<string, unknown>[]) : []);
  const a: MeetingAnalysis = {
    title: str(o.title, 60),
    summary: str(o.summary, 2000),
    decisions: strs(o.decisions, 300, 30),
    risks: strs(o.risks, 300, 30),
    todos: arr(o.todos)
      .map((t) => ({ text: str(t.text, 300), owner: str(t.owner, 40), due: str(t.due, 40) }))
      .filter((t) => t.text)
      .slice(0, 40),
    requirements: arr(o.requirements)
      .map((r) => {
        const p = str(r.priority, 4).toLowerCase();
        return { title: str(r.title, 200), description: str(r.description, 2000), priority: ["p0", "p1", "p2", "p3"].includes(p) ? p : "p2" };
      })
      .filter((r) => r.title)
      .slice(0, 20),
    chapters: arr(o.chapters)
      .map((c) => ({ title: str(c.title, 120), start: str(c.start, 12) }))
      .filter((c) => c.title)
      .slice(0, 40),
  };
  return a.summary || a.todos.length || a.decisions.length || a.requirements.length ? a : null;
}

export function fmtDuration(sec: number | null | undefined) {
  if (!sec) return "";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h} 小时 ${m} 分` : m ? `${m} 分 ${s} 秒` : `${s} 秒`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 存成文档时的正文（入库前还会经 sanitizeDocHtml） */
export function meetingDocHtml(m: { title: string; createdAt: Date; url: string | null; analysis: MeetingAnalysis | null; transcript: string }) {
  const a = m.analysis;
  const out: string[] = [];
  out.push(`<p>会议时间：${m.createdAt.toLocaleString("zh-CN", { hour12: false })}${m.url ? `　来源：<a href="${esc(m.url)}">飞书妙记</a>` : ""}</p>`);
  if (a) {
    if (a.summary) out.push(`<h2>摘要</h2><p>${esc(a.summary)}</p>`);
    if (a.decisions.length) out.push(`<h2>结论</h2><ul>${a.decisions.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>`);
    if (a.todos.length) {
      out.push(`<h2>待办</h2><table><thead><tr><th>事项</th><th>负责人</th><th>截止</th></tr></thead><tbody>${a.todos.map((t) => `<tr><td>${esc(t.text)}</td><td>${esc(t.owner)}</td><td>${esc(t.due)}</td></tr>`).join("")}</tbody></table>`);
    }
    if (a.risks.length) out.push(`<h2>风险与待确认</h2><ul>${a.risks.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>`);
    if (a.requirements.length) out.push(`<h2>候选需求</h2><ol>${a.requirements.map((r) => `<li><strong>${esc(r.title)}</strong>（${r.priority.toUpperCase()}）：${esc(r.description)}</li>`).join("")}</ol>`);
  }
  if (m.transcript) {
    out.push(`<h2>文字记录</h2>`);
    for (const para of m.transcript.split(/\n{1,}/).filter((l) => l.trim()).slice(0, 3000)) out.push(`<p>${esc(para)}</p>`);
  }
  return out.join("");
}
