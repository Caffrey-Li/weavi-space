/**
 * 11-25 登录页额外入口（部署时配置，代码里不写死任何名称）：环境变量 LOGIN_ENTRY_LINKS，
 * 每项「名称|地址|说明」，多项用换行或分号分隔；说明可省略。地址只认 http(s) 或站内路径，最多 3 项。
 * 例：LOGIN_ENTRY_LINKS="合作方版本|https://example.com/login|独立部署"
 */
export type LoginEntryLink = { label: string; url: string; note: string };

export function parseLoginLinks(raw: string | undefined | null): LoginEntryLink[] {
  if (!raw) return [];
  const out: LoginEntryLink[] = [];
  for (const part of raw.split(/[;\n]/)) {
    const [label = "", url = "", note = ""] = part.split("|").map((x) => x.trim());
    if (!label || !url) continue;
    let ok = url.startsWith("/") && !url.startsWith("//");
    if (!ok) {
      try {
        const u = new URL(url);
        ok = u.protocol === "https:" || u.protocol === "http:";
      } catch {
        ok = false;
      }
    }
    if (!ok) continue;
    out.push({ label: label.slice(0, 30), url: url.slice(0, 300), note: note.slice(0, 40) });
    if (out.length >= 3) break;
  }
  return out;
}
