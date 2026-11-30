"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink, History, Link2, Lock, Pencil, Sparkles, Trash2, Upload } from "lucide-react";
import { REQ_SECTION_KEYS, REQ_SECTION_LABEL, type ReqSection, type ReqSectionKey, type ReqSectionPreview, type ReqSectionVersion } from "@pm-collab/core/shared/req-sections-shared";
import { useToast } from "@/components/ui/Toast";
import { useConfirm } from "@/components/ui/Confirm";
import { SECTION_ICON } from "./RequirementSections";

export type SectionPageData = {
  requirement: { id: string; code: string; title: string; projectId: string | null };
  section: ReqSection;
  versions: ReqSectionVersion[];
  preview: ReqSectionPreview;
  tabs: ReqSection[];
  doc: { id: string; projectId: string; title: string } | null;
  canEdit: boolean;
  canEditDocs: boolean;
};

const ARTIFACT_KIND: Partial<Record<ReqSectionKey, string>> = { prototype: "prototype", design: "ui" };
const HINT: Record<ReqSectionKey, string> = {
  doc: "需求文档在文档空间里编辑，每次「发布」生成一个新版本；可以看历史版本、逐段对比和恢复。确认后用「需求交付」生成 PRD、原型和测试用例。",
  prototype: "每上传一次（文件或线上地址）记为一个新版本。HTML 原型只在沙箱里打开，读不到登录信息；Figma 地址可以直接预览。",
  cases: "测试用例按需求文档生成（需求交付里先出 PRD，再生成用例），每次保存记一个新版本。需求文档是唯一的前提。",
  design: "UI 设计稿、视觉稿：每上传一次（图片、PDF 或 Figma 等线上地址）记为一个新版本。",
};
const time = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

async function call(url: string, body?: unknown, method = "POST") {
  const r = await fetch(url, { method, headers: body instanceof FormData || body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "操作失败，请重试");
  return d;
}

/** 11-29 需求资料的编辑页：一类资料一个页面，顶部切换四类，记录版本号和修订日期 */
export function RequirementSectionPage({ data, docEmpty }: { data: SectionPageData; docEmpty?: React.ReactNode }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const { requirement: r, section: s, versions, canEdit } = data;
  const [busy, setBusy] = useState("");
  const kind = ARTIFACT_KIND[s.key];
  const next = (s.current?.version ?? 0) + 1;
  const deliveryHref = data.doc ? `/docs/${data.doc.projectId}/pages/${data.doc.id}?delivery=1` : null;

  const manualCases = async () => {
    const pid = data.doc?.projectId || r.projectId;
    if (!pid) return toast.error("需求还没有所属项目");
    setBusy("manual");
    try {
      const x = await call(`/api/projects/${pid}/tests`, { title: `测试用例 · ${r.title}`.slice(0, 200), requirementId: r.id });
      router.push(x.href);
    } catch (e) {
      toast.error((e as Error).message);
      setBusy("");
    }
  };
  const remove = async (v: ReqSectionVersion) => {
    if (!(await confirm({ title: `删除第 ${v.version} 版？`, body: `「${v.title}」会从版本记录里删除，上传的文件一起删除，不能恢复。`, confirmLabel: "删除", tone: "danger" }))) return;
    try {
      await call(`/api/requirements/${r.id}/artifacts/${v.id}`, undefined, "DELETE");
      toast.success(`已删除第 ${v.version} 版`);
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className="page nv-secp">
      <div className="nv-secp-head">
        {s.current ? <span className="nv-rsec-ver is-lg">v{s.current.version}</span> : <span className="nv-rsec-ver is-lg is-none">未创建</span>}
        <span className="nv-secp-meta" suppressHydrationWarning>
          {s.current ? `修订于 ${time(s.current.at)}${s.current.by !== "—" ? ` · ${s.current.by}` : ""}${s.count > 1 ? ` · 共 ${s.count} 版` : ""}` : "还没有版本"}
        </span>
        <span className="nv-secp-req">
          {r.code} · {r.title}
        </span>
        <span className="flex-1" />
        <Link href={`/requirements/${r.id}`} className="btn-secondary nv-head-btn">
          返回需求
        </Link>
      </div>

      <nav className="nv-secp-tabs" aria-label="需求资料">
        <Link href={`/requirements/${r.id}`} className="is-raw">
          原始需求
        </Link>
        {REQ_SECTION_KEYS.map((k) => {
          const t = data.tabs.find((x) => x.key === k);
          return (
            <Link key={k} href={`/requirements/${r.id}/files/${k}`} className={k === s.key ? "is-on" : ""} aria-current={k === s.key ? "page" : undefined}>
              {SECTION_ICON[k]}
              {REQ_SECTION_LABEL[k]}
              {t?.current ? <em>v{t.current.version}</em> : t?.blocked ? <Lock size={11} aria-label="需要先有需求文档" /> : <i>未创建</i>}
            </Link>
          );
        })}
      </nav>

      <div className="nv-secp-body">
        <div className="nv-secp-main">
          <section className="nv-secp-card">
            {s.key === "doc" || s.key === "cases" ? (
              s.current && s.openHref ? (
                <div className="nv-secp-cur">
                  <div>
                    <b>{s.current.title}</b>
                    <small suppressHydrationWarning>
                      第 {s.current.version} 版 · 修订于 {time(s.current.at)}
                      {s.badge ? ` · ${s.badge}` : ""}
                    </small>
                  </div>
                  <span className="flex-1" />
                  {data.canEditDocs ? (
                    <Link href={`${s.openHref}/edit`} className="btn-secondary nv-head-btn">
                      <Pencil size={14} aria-hidden="true" />
                      编辑
                    </Link>
                  ) : null}
                  <Link href={`${s.openHref}/history`} className="btn-secondary nv-head-btn">
                    <History size={14} aria-hidden="true" />
                    历史与对比
                  </Link>
                  {canEdit && deliveryHref ? (
                    <Link href={deliveryHref} className="btn-secondary nv-head-btn">
                      <Sparkles size={14} aria-hidden="true" />
                      需求交付
                    </Link>
                  ) : null}
                  <Link href={s.openHref} className="btn-primary nv-head-btn">
                    打开{s.key === "doc" ? "文档" : "用例"}
                  </Link>
                </div>
              ) : s.blocked ? (
                <div className="nv-secp-empty">
                  <Lock size={20} aria-hidden="true" />
                  <b>{s.blocked}</b>
                  <p>测试用例按需求文档生成。先在「需求文档」里转化或关联一篇需求文档，再回来生成测试用例。</p>
                  <Link href={`/requirements/${r.id}/files/doc`} className="btn-primary nv-head-btn">
                    去需求文档
                  </Link>
                </div>
              ) : s.key === "doc" ? (
                docEmpty
              ) : (
                <div className="nv-secp-empty">
                  <b>还没有测试用例</b>
                  <p>在需求交付里按需求文档生成 PRD 和测试用例；也可以先手动新建一个用例页。</p>
                  {canEdit ? (
                    <div className="nv-secp-ops">
                      {data.canEditDocs ? (
                        <button type="button" className="btn-secondary nv-head-btn" disabled={!!busy} onClick={() => void manualCases()}>
                          {busy === "manual" ? "正在新建…" : "手动新建用例页"}
                        </button>
                      ) : null}
                      {deliveryHref ? (
                        <Link href={deliveryHref} className="btn-primary nv-head-btn">
                          <Sparkles size={14} aria-hidden="true" />
                          生成测试用例
                        </Link>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            ) : canEdit && kind ? (
              <UploadForm reqId={r.id} kind={kind} next={next} label={s.label} onDone={() => router.refresh()} />
            ) : !s.current ? (
              <div className="nv-secp-empty">
                <b>还没有{s.label}</b>
                <p>有编辑权限的人可以上传文件或贴线上地址。</p>
              </div>
            ) : (
              <p className="nv-flow-meta">你没有编辑这条需求的权限，只能查看。</p>
            )}
          </section>

          {data.preview ? (
            <section className="nv-secp-card" aria-label="当前版本预览">
              <div className="nv-ra-head">
                <h2>当前版本{s.current ? ` · v${s.current.version}` : ""}</h2>
                {data.preview.kind === "cases" ? <span className="nv-flow-meta">共 {data.preview.total} 条{data.preview.total > data.preview.items.length ? `，这里列前 ${data.preview.items.length} 条` : ""}</span> : null}
                <span className="nv-ra-spacer" />
                {s.current ? (
                  <a className="text-link nv-secp-open" href={s.openHref || s.current.href} target={s.current.external ? "_blank" : undefined} rel={s.current.external ? "noopener noreferrer" : undefined}>
                    {s.key === "doc" || s.key === "cases" ? "打开编辑" : "新标签页打开"}
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                ) : null}
              </div>
              {data.preview.kind === "html" ? (
                data.preview.html.trim() ? <div className="doc-content nv-secp-doc" dangerouslySetInnerHTML={{ __html: data.preview.html }} /> : <p className="nv-flow-meta">文档还没有正文。</p>
              ) : data.preview.kind === "cases" ? (
                data.preview.items.length ? (
                  <ul className="nv-secp-cases">
                    {data.preview.items.map((c) => (
                      <li key={c.code}>
                        <span className="code">{c.code}</span>
                        <span className="t">{c.title}</span>
                        <span className="nv-dl-tag">{c.priority.toUpperCase()}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="nv-flow-meta">用例页还是空的，打开后添加或在需求交付里生成。</p>
                )
              ) : data.preview.kind === "frame" ? (
                <iframe className="nv-secp-frame" src={data.preview.src} title={s.current?.title || s.label} sandbox={data.preview.src.startsWith("/api/") ? "allow-scripts allow-modals allow-popups" : undefined} allowFullScreen referrerPolicy="no-referrer" />
              ) : data.preview.kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="nv-secp-img" src={data.preview.src} alt={s.current?.title || s.label} />
              ) : (
                <a className="text-link" href={data.preview.url} target="_blank" rel="noopener noreferrer">
                  {data.preview.url}
                </a>
              )}
            </section>
          ) : null}

          <section className="nv-secp-card" aria-labelledby="secp-vers">
            <div className="nv-ra-head">
              <h2 id="secp-vers">版本记录</h2>
              <span className="nv-flow-meta">{s.count ? `共 ${s.count} 版，最新的在前` : "还没有版本"}</span>
            </div>
            {versions.length ? (
              <table className="nv-secp-vers">
                <thead>
                  <tr>
                    <th scope="col">版本</th>
                    <th scope="col">标题 / 说明</th>
                    <th scope="col">修订日期</th>
                    <th scope="col">修订人</th>
                    <th scope="col">
                      <span className="sr-only">操作</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {versions.map((v, i) => (
                    <tr key={v.id} className={i === 0 ? "is-cur" : undefined}>
                      <td>
                        <span className="nv-rsec-ver">v{v.version}</span>
                        {i === 0 ? <span className="nv-dl-tag tone-success">当前</span> : null}
                      </td>
                      <td className="t" title={v.title}>
                        {v.title}
                        {v.note ? <small>{v.note}</small> : null}
                      </td>
                      <td suppressHydrationWarning>{time(v.at)}</td>
                      <td>{v.by}</td>
                      <td className="ops">
                        <a className="text-link" href={v.href} target={v.external ? "_blank" : undefined} rel={v.external ? "noopener noreferrer" : undefined}>
                          {kind ? "打开" : i === 0 ? "查看" : "看这一版"}
                        </a>
                        {canEdit && kind && v.removable ? (
                          <button type="button" className="icon-button" onClick={() => void remove(v)} aria-label={`删除第 ${v.version} 版`} title="删除这一版">
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="nv-flow-meta">上传或生成后，每个版本都会记在这里。</p>
            )}
          </section>
        </div>
        <aside className="nv-secp-side">
          <h2>说明</h2>
          <p>{HINT[s.key]}</p>
        </aside>
      </div>
    </div>
  );
}

/** 上传新版本：文件或线上地址 + 版本说明 */
function UploadForm({ reqId, kind, next, label, onDone }: { reqId: string; kind: string; next: number; label: string; onDone: () => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<"file" | "link">("file");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const ok = mode === "file" ? !!file : /^https?:\/\/\S+/i.test(url.trim());
  const submit = async () => {
    if (!ok || busy) return;
    setBusy(true);
    try {
      if (mode === "file" && file) {
        const fd = new FormData();
        fd.set("file", file);
        fd.set("kind", kind);
        fd.set("title", title);
        fd.set("note", note);
        await call(`/api/requirements/${reqId}/artifacts`, fd);
      } else await call(`/api/requirements/${reqId}/artifacts`, { kind, source: "link", url: url.trim(), title, note });
      toast.success(`已上传${label}第 ${next} 版`);
      setFile(null);
      setUrl("");
      setTitle("");
      setNote("");
      onDone();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="nv-secp-up">
      <div className="nv-ra-head">
        <h2>上传新版本</h2>
        <span className="nv-rsec-ver">将记为 v{next}</span>
        <span className="nv-ra-spacer" />
        <div className="nv-ra-seg" role="radiogroup" aria-label="方式">
          <button type="button" role="radio" aria-checked={mode === "file"} className={mode === "file" ? "is-on" : ""} onClick={() => setMode("file")}>
            <Upload size={13} aria-hidden="true" />
            上传文件
          </button>
          <button type="button" role="radio" aria-checked={mode === "link"} className={mode === "link" ? "is-on" : ""} onClick={() => setMode("link")}>
            <Link2 size={13} aria-hidden="true" />
            线上地址
          </button>
        </div>
      </div>
      {mode === "file" ? (
        <div className="nv-ra-file">
          <button type="button" className="btn-secondary nv-head-btn" onClick={() => ref.current?.click()}>
            选择文件
          </button>
          <span>{file ? `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} KB` : kind === "prototype" ? "单个 HTML、图片、PDF 或 ZIP，不超过 5 MB" : "图片、PDF、ZIP 或 Office 文件，不超过 5 MB"}</span>
          <input
            ref={ref}
            type="file"
            hidden
            accept={kind === "prototype" ? ".html,.htm,image/*,.pdf,.zip" : "image/*,.pdf,.zip,.ppt,.pptx,.doc,.docx"}
            onChange={(e) => {
              const f = e.target.files?.[0] || null;
              setFile(f);
              if (f && !title) setTitle(f.name.slice(0, 120));
              e.target.value = "";
            }}
          />
        </div>
      ) : (
        <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.figma.com/design/…（Figma、MasterGo、墨刀、蓝湖等）" aria-label="线上地址" />
      )}
      <div className="nv-secp-upline">
        <input className="input" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="标题（默认用文件名 / 地址）" aria-label="标题" />
        <input className="input" value={note} maxLength={40} onChange={(e) => setNote(e.target.value)} placeholder="版本说明，如「评审后修改」" aria-label="版本说明" />
        <button type="button" className="btn-primary nv-head-btn" disabled={!ok || busy} onClick={() => void submit()}>
          {busy ? "上传中…" : `上传为 v${next}`}
        </button>
      </div>
    </div>
  );
}
