"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useId, useRef, useState } from "react";
import { ChevronDown, ExternalLink, FileAudio, FileText, Link2, Loader2, Mic, RefreshCw, Trash2, Type, X } from "lucide-react";
import { Modal, ModalCancelButton } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { useConfirm } from "@/components/ui/Confirm";
import { MEETING_SOURCE_LABEL, MEETING_STATUS_LABEL, fmtDuration, type MeetingAnalysis } from "@pm-collab/core/meetings/shared";

/**
 * 11-29 原始需求下面的「会议纪要 · 录音 · 飞书妙记」。
 * 新建需求：加进来立即取文字（录音转写、文档取文字、妙记拉文字记录），AI 整理成原始需求填进编辑器；创建需求时一起保存，不重复转写。
 * 需求详情：列出这条需求的纪要（转写 / 同步在后台，自动刷新），每份有 AI 摘要、结论、待办、风险和文字记录。
 */

const AUDIO_ACCEPT = "audio/*,.m4a,.mp3,.wav,.aac,.ogg,.webm,.flac,.amr";
const DOC_ACCEPT = ".docx,.txt,.md,.csv";
const MINUTES_OK = /^https:\/\/[^/]+\/(minutes|docx|wiki)\/[A-Za-z0-9]{8,}/;
/** 12-01 应用读不到妙记时：让本人授权飞书（用户身份）再读 */
const needAuth = (msg?: string | null) => Boolean(msg && msg.includes("授权飞书"));
function authHref(newTab: boolean) {
  const here = typeof window === "undefined" ? "/" : `${window.location.pathname}${window.location.search.replace(/[?&]feishu_auth=[^&]*/, "")}`;
  return `/api/auth/sso/feishu?purpose=minutes&from=${encodeURIComponent(newTab ? `${here}${here.includes("?") ? "&" : "?"}feishu_auth_tab=1` : here)}`;
}
function AuthButton({ newTab }: { newTab?: boolean }) {
  return (
    <a className="rqm-auth" href={authHref(Boolean(newTab))} target={newTab ? "_blank" : undefined} rel="noreferrer">
      授权飞书
    </a>
  );
}
const isAudio = (f: File) => f.type.startsWith("audio/") || /\.(mp3|m4a|wav|aac|ogg|webm|flac|amr|mp4|mpeg|mpga)$/i.test(f.name);

type DraftItem = { key: string; source: "audio" | "doc" | "minutes"; file?: File; url?: string; title: string; state: "parsing" | "done" | "error"; text?: string; msg?: string };
export type MeetingsDraftHandle = { commit: (requirementId: string) => Promise<void>; parsing: () => boolean };

type Note = {
  id: string;
  title: string;
  source: string;
  url: string | null;
  status: string;
  error: string | null;
  durationSec: number | null;
  transcript: string;
  analysis: MeetingAnalysis | null;
  attachment: { id: string; name: string; size: number } | null;
  creator: string;
  createdAt: string;
  canEdit: boolean;
};

function AddButtons({ onFiles, onMinutes, onText, disabled }: { onFiles: (files: File[], source?: "audio" | "doc") => void; onMinutes: () => void; onText?: () => void; disabled?: boolean }) {
  const audio = useRef<HTMLInputElement>(null);
  const doc = useRef<HTMLInputElement>(null);
  return (
    <div className="rqm-adds">
      <button type="button" className="rq-act" disabled={disabled} onClick={() => audio.current?.click()}>
        <Mic size={14} aria-hidden="true" />
        上传录音
      </button>
      <button type="button" className="rq-act" disabled={disabled} onClick={() => doc.current?.click()}>
        <FileText size={14} aria-hidden="true" />
        上传纪要文档
      </button>
      <button type="button" className="rq-act" disabled={disabled} onClick={onMinutes}>
        <Link2 size={14} aria-hidden="true" />
        关联飞书妙记
      </button>
      {onText ? (
        <button type="button" className="rq-act" disabled={disabled} onClick={onText}>
          <Type size={14} aria-hidden="true" />
          粘贴文字
        </button>
      ) : null}
      <input ref={audio} type="file" accept={AUDIO_ACCEPT} multiple hidden onChange={(e) => (onFiles(Array.from(e.target.files || []), "audio"), (e.target.value = ""))} />
      <input ref={doc} type="file" accept={DOC_ACCEPT} multiple hidden onChange={(e) => (onFiles(Array.from(e.target.files || []), "doc"), (e.target.value = ""))} />
    </div>
  );
}

function MinutesModal({ onClose, onAdd }: { onClose: () => void; onAdd: (url: string, title: string) => void }) {
  const uid = useId();
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const ok = MINUTES_OK.test(url.trim());
  return (
    <Modal open onClose={onClose} title="关联飞书妙记" dirty={Boolean(url)}>
      <form
        className="nv-pform"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onAdd(url.trim(), title.trim());
        }}
      >
        <div className="nv-pform-body">
          <label className="nv-pfield" htmlFor={`${uid}-u`}>
            <span className="nv-pfield-label">
              妙记或飞书文档链接<em>*</em>
            </span>
            <input id={`${uid}-u`} className="input" autoFocus value={url} placeholder="妙记 …/minutes/…，或智能纪要等飞书文档 …/docx/…、…/wiki/…" onChange={(e) => setUrl(e.target.value)} />
            {url.trim() && !ok ? <span className="rqm-err">请粘贴飞书妙记链接（…/minutes/…）或飞书文档链接（…/docx/…、…/wiki/…）</span> : null}
          </label>
          <label className="nv-pfield" htmlFor={`${uid}-t`}>
            <span className="nv-pfield-label">标题</span>
            <input id={`${uid}-t`} className="input" value={title} maxLength={200} placeholder="留空用妙记 / 文档标题" onChange={(e) => setTitle(e.target.value)} />
          </label>
          <p className="nv-pfield-empty">妙记会读取文字记录（带发言人和时间），飞书文档（如会议的智能纪要）读取正文，再让 AI 整理。飞书应用要对妙记 / 文档有阅读权限。</p>
        </div>
        <div className="nv-pform-foot">
          <span className="nv-pform-note" />
          <ModalCancelButton />
          <button type="submit" className="btn-primary" disabled={!ok}>
            添加
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ———————————————————— 新建需求 ————————————————————

export const RequirementMeetingsDraft = forwardRef<MeetingsDraftHandle, { onFill: (r: { title: string; original: string; from: string }) => void }>(function RequirementMeetingsDraft({ onFill }, ref) {
  const toast = useToast();
  const [items, setItems] = useState<DraftItem[]>([]);
  const [minutes, setMinutes] = useState(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const seq = useRef(0);

  const patch = (key: string, p: Partial<DraftItem>) => setItems((list) => list.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const parse = useCallback(
    async (it: DraftItem) => {
      patch(it.key, { state: "parsing", msg: undefined });
      let res: Response | null;
      if (it.source === "minutes") {
        res = await fetch("/api/meetings/parse", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: it.url }) }).catch(() => null);
      } else {
        const fd = new FormData();
        fd.set("file", it.file!);
        res = await fetch("/api/meetings/parse", { method: "POST", body: fd }).catch(() => null);
      }
      const d = (res ? await res.json().catch(() => ({})) : {}) as { text?: string; title?: string; original?: string; sourceTitle?: string; warning?: string; error?: string };
      if (!res?.ok || !d.text) {
        patch(it.key, { state: "error", msg: d.error || (res?.status === 413 ? "文件太大（最大 30MB）" : "网络异常，请重试") });
        return;
      }
      const name = it.title || d.sourceTitle || MEETING_SOURCE_LABEL[it.source];
      patch(it.key, { state: "done", text: d.text, title: it.title || d.sourceTitle || it.title });
      onFill({ title: d.title || "", original: d.original || d.text, from: name });
      toast.success(d.warning ? `已把「${name}」的文字填进原始需求（AI 整理没成功：${d.warning}）` : `已整理「${name}」，结果填进了原始需求`);
    },
    [onFill, toast],
  );

  function add(list: DraftItem[]) {
    setItems((x) => [...x, ...list]);
    for (const it of list) void parse(it);
  }
  function addFiles(files: File[], source?: "audio" | "doc") {
    add(files.map((file) => ({ key: `d${++seq.current}`, source: source || (isAudio(file) ? "audio" : "doc"), file, title: file.name.replace(/\.[^.]+$/, ""), state: "parsing" as const })));
  }

  useImperativeHandle(ref, () => ({
    parsing: () => itemsRef.current.some((x) => x.state === "parsing"),
    async commit(requirementId: string) {
      for (const it of itemsRef.current) {
        const transcript = it.state === "done" ? it.text || "" : "";
        if (it.source === "minutes") {
          await fetch("/api/meetings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requirementId, source: "minutes", url: it.url, title: it.title, transcript }) }).catch(() => null);
        } else {
          const fd = new FormData();
          fd.set("requirementId", requirementId);
          fd.set("source", it.source);
          fd.set("title", it.title);
          fd.set("file", it.file!);
          if (transcript) fd.set("transcript", transcript);
          await fetch("/api/meetings", { method: "POST", body: fd }).catch(() => null);
        }
      }
    },
  }));

  return (
    <section
      className="rqm"
      aria-labelledby="rqm-title"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer.files || []);
        if (!files.length) return;
        e.preventDefault();
        addFiles(files);
      }}
    >
      <div className="nv-ra-head">
        <h2 id="rqm-title">会议纪要 · 录音 · 飞书妙记</h2>
        <span className="nv-flow-meta">加进来后自动转成文字，AI 整理成【现状】【问题】【期望】填进原始需求；创建后在需求详情里保留原文和摘要待办</span>
      </div>
      <AddButtons onFiles={addFiles} onMinutes={() => setMinutes(true)} />
      {items.length ? (
        <ul className="rqm-chips">
          {items.map((it) => (
            <li key={it.key} className={`rqm-chip is-${it.state}`}>
              {it.source === "audio" ? <FileAudio size={13} aria-hidden="true" /> : it.source === "minutes" ? <Link2 size={13} aria-hidden="true" /> : <FileText size={13} aria-hidden="true" />}
              <span className="rqm-chip-name">{it.title || MEETING_SOURCE_LABEL[it.source]}</span>
              {it.file ? <small>{(it.file.size / 1024 / 1024).toFixed(1)} MB</small> : null}
              {it.state === "parsing" ? (
                <span className="rqm-tag is-run">
                  <Loader2 size={11} className="rqm-spin" aria-hidden="true" />
                  {it.source === "audio" ? "转写中" : it.source === "minutes" ? "读取中" : "解析中"}
                </span>
              ) : it.state === "done" ? (
                <span className="rqm-tag is-ok">已整理</span>
              ) : (
                <button type="button" className="rqm-tag is-bad" title={it.msg} onClick={() => void parse(it)}>
                  失败 · 重试
                </button>
              )}
              <button type="button" className="rqm-x" aria-label="移除" onClick={() => setItems((l) => l.filter((x) => x.key !== it.key))}>
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {items
        .filter((x) => x.state === "error")
        .map((x) => (
          <p key={x.key} className="rqm-err">
            「{x.title || MEETING_SOURCE_LABEL[x.source]}」{x.source === "minutes" ? "没读到文字，创建后仍会关联，可在详情里重新同步" : "没解析成功，创建后文件仍会保存"}：{x.msg}
            {needAuth(x.msg) ? (
              <>
                {" "}
                <AuthButton newTab />（授权完回到这里点「失败 · 重试」）
              </>
            ) : null}
          </p>
        ))}
      {minutes ? (
        <MinutesModal
          onClose={() => setMinutes(false)}
          onAdd={(url, title) => {
            setMinutes(false);
            add([{ key: `d${++seq.current}`, source: "minutes", url, title, state: "parsing" }]);
          }}
        />
      ) : null}
    </section>
  );
});

// ———————————————————— 需求详情 ————————————————————

const RUNNING = ["queued", "transcribing", "analyzing"];

export function RequirementMeetings({ requirementId, canEdit }: { requirementId: string; canEdit: boolean }) {
  const toast = useToast();
  const [items, setItems] = useState<Note[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [minutes, setMinutes] = useState(false);
  const [paste, setPaste] = useState<{ id: string | null; title: string; text: string } | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch(`/api/meetings?requirementId=${requirementId}`, { cache: "no-store" }).catch(() => null);
    if (r?.ok) setItems(((await r.json()) as { items: Note[] }).items);
  }, [requirementId]);
  useEffect(() => {
    void load();
  }, [load]);
  // 授权飞书回来：自动重新同步因为没权限失败的妙记
  const authDone = useRef(false);
  useEffect(() => {
    if (!items || authDone.current) return;
    const sp = new URLSearchParams(window.location.search);
    const r = sp.get("feishu_auth");
    if (!r) return;
    authDone.current = true;
    sp.delete("feishu_auth");
    window.history.replaceState(null, "", `${window.location.pathname}${sp.toString() ? `?${sp}` : ""}`);
    if (r !== "ok") {
      toast.error(r === "denied" ? "已取消飞书授权" : "飞书授权没有成功，请重试；如果一直失败，请管理员确认飞书应用已开通妙记的用户身份权限和 offline_access");
      return;
    }
    const todo = items.filter((x) => x.source === "minutes" && x.status === "failed" && needAuth(x.error));
    toast.success(todo.length ? "已授权飞书，正在用你的账号重新同步妙记" : "已授权飞书，之后关联的妙记会用你的账号读取");
    void Promise.all(todo.map((x) => fetch(`/api/meetings/${x.id}/rerun`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step: "sync" }) }))).then(() => load());
  }, [items, load, toast]);
  const running = items?.some((x) => RUNNING.includes(x.status));
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(t);
  }, [running, load]);

  async function post(body: FormData | Record<string, unknown>) {
    setAdding(true);
    const r = await fetch("/api/meetings", body instanceof FormData ? { method: "POST", body } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const d = (r ? await r.json().catch(() => ({})) : {}) as { id?: string; error?: string };
    setAdding(false);
    if (!r?.ok) return toast.error(d.error || (r?.status === 413 ? "文件太大（最大 30MB）" : "添加失败"));
    if (d.id) setOpen(d.id);
    await load();
  }
  async function addFiles(files: File[], source?: "audio" | "doc") {
    for (const f of files) {
      const fd = new FormData();
      fd.set("requirementId", requirementId);
      fd.set("source", source || (isAudio(f) ? "audio" : "doc"));
      fd.set("file", f);
      await post(fd);
    }
  }

  return (
    <section className="rqm" aria-labelledby="rqm-title">
      <div className="nv-ra-head">
        <h2 id="rqm-title">
          会议纪要 · 录音 · 飞书妙记 <span className="rq-count">{items?.length ?? ""}</span>
        </h2>
        <span className="nv-flow-meta">录音自动转写、妙记自动同步文字记录，AI 整理摘要、结论、待办和风险</span>
      </div>
      {canEdit ? <AddButtons disabled={adding} onFiles={(f, s) => void addFiles(f, s)} onMinutes={() => setMinutes(true)} onText={() => setPaste({ id: null, title: "", text: "" })} /> : null}
      {items?.length ? (
        <ul className="rqm-list">
          {items.map((m) => (
            <MeetingItem key={m.id} m={m} open={open === m.id} onToggle={() => setOpen(open === m.id ? null : m.id)} onChanged={load} onPaste={() => setPaste({ id: m.id, title: m.title, text: m.transcript })} />
          ))}
        </ul>
      ) : items ? (
        <p className="rqm-empty">还没有会议纪要。上传访谈录音、会议纪要文档，或关联飞书妙记，AI 会整理出摘要和待办。</p>
      ) : null}
      {minutes ? (
        <MinutesModal
          onClose={() => setMinutes(false)}
          onAdd={(url, title) => {
            setMinutes(false);
            void post({ requirementId, source: "minutes", url, title });
          }}
        />
      ) : null}
      {paste ? (
        <PasteModal
          value={paste}
          onClose={() => setPaste(null)}
          onSave={async (title, text) => {
            if (paste.id) {
              const r = await fetch(`/api/meetings/${paste.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ transcript: text }) }).catch(() => null);
              const d = (r ? await r.json().catch(() => ({})) : {}) as { error?: string };
              if (!r?.ok) return toast.error(d.error || "保存失败");
              setPaste(null);
              await load();
            } else {
              setPaste(null);
              await post({ requirementId, source: "text", title, text });
            }
          }}
        />
      ) : null}
    </section>
  );
}

function PasteModal({ value, onClose, onSave }: { value: { id: string | null; title: string; text: string }; onClose: () => void; onSave: (title: string, text: string) => void }) {
  const uid = useId();
  const [title, setTitle] = useState(value.title);
  const [text, setText] = useState(value.text);
  const ok = text.replace(/\s/g, "").length >= 20;
  return (
    <Modal open onClose={onClose} title={value.id ? "编辑文字记录" : "粘贴会议文字"} dirty={text !== value.text} wide>
      <form
        className="nv-pform"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onSave(title, text);
        }}
      >
        <div className="nv-pform-body">
          {!value.id ? (
            <label className="nv-pfield" htmlFor={`${uid}-n`}>
              <span className="nv-pfield-label">标题</span>
              <input id={`${uid}-n`} className="input" value={title} maxLength={200} placeholder="留空用第一行" onChange={(e) => setTitle(e.target.value)} />
            </label>
          ) : null}
          <label className="nv-pfield" htmlFor={`${uid}-t`}>
            <span className="nv-pfield-label">
              文字<em>*</em>
            </span>
            <textarea id={`${uid}-t`} className="input nv-pfield-textarea rqm-textarea" value={text} placeholder="粘贴会议记录、访谈整理，或从飞书妙记里复制的文字记录" onChange={(e) => setText(e.target.value)} />
          </label>
        </div>
        <div className="nv-pform-foot">
          <span className="nv-pform-note">保存后 AI 重新整理摘要和待办</span>
          <ModalCancelButton />
          <button type="submit" className="btn-primary" disabled={!ok}>
            保存
          </button>
        </div>
      </form>
    </Modal>
  );
}

function MeetingItem({ m, open, onToggle, onChanged, onPaste }: { m: Note; open: boolean; onToggle: () => void; onChanged: () => Promise<void>; onPaste: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState<"summary" | "text">("summary");
  const a = m.analysis;
  const running = RUNNING.includes(m.status);
  async function rerun(step: string) {
    const r = await fetch(`/api/meetings/${m.id}/rerun`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step }) }).catch(() => null);
    const d = (r ? await r.json().catch(() => ({})) : {}) as { error?: string };
    if (!r?.ok) toast.error(d.error || "操作失败");
    await onChanged();
  }
  return (
    <li className={`rqm-item${open ? " is-open" : ""}`}>
      <button type="button" className="rqm-row" aria-expanded={open} onClick={onToggle}>
        <span className="rqm-ic" data-kind={m.source} aria-hidden="true">
          {m.source === "audio" ? <Mic size={14} /> : m.source === "minutes" ? <Link2 size={14} /> : m.source === "doc" ? <FileText size={14} /> : <Type size={14} />}
        </span>
        <span className="rqm-main">
          <b>{m.title}</b>
          <small className={m.status === "failed" ? "is-bad" : undefined}>
            {m.status === "failed" ? m.error : a?.summary || `${MEETING_SOURCE_LABEL[m.source] || m.source}${m.durationSec ? ` · ${fmtDuration(m.durationSec)}` : ""} · ${m.creator}`}
          </small>
        </span>
        {m.status === "ready" && a ? <span className="rqm-meta">{a.todos.length} 条待办</span> : null}
        <span className={`rqm-tag is-${m.status === "ready" ? "ok" : m.status === "failed" ? "bad" : "run"}`}>
          {running ? <Loader2 size={11} className="rqm-spin" aria-hidden="true" /> : null}
          {MEETING_STATUS_LABEL[m.status] || m.status}
        </span>
        <ChevronDown size={14} className="rqm-caret" aria-hidden="true" />
      </button>
      {open ? (
        <div className="rqm-body">
          <div className="rqm-tools">
            <div className="nv-pform-seg rqm-seg" role="group" aria-label="查看">
              <button type="button" aria-pressed={tab === "summary"} onClick={() => setTab("summary")}>
                AI 整理
              </button>
              <button type="button" aria-pressed={tab === "text"} onClick={() => setTab("text")}>
                文字记录
              </button>
            </div>
            <span className="rqm-tools-r">
              {m.url ? (
                <a href={m.url} target="_blank" rel="noreferrer" className="text-link">
                  {/\/minutes\//.test(m.url) ? "打开妙记" : "打开飞书文档"} <ExternalLink size={11} aria-hidden="true" />
                </a>
              ) : null}
              {m.canEdit && !running ? (
                <>
                  {m.source === "minutes" ? (
                    <button type="button" className="text-link" onClick={() => void rerun("sync")}>
                      <RefreshCw size={11} aria-hidden="true" /> 重新同步
                    </button>
                  ) : null}
                  {m.attachment ? (
                    <button type="button" className="text-link" onClick={() => void rerun("transcribe")}>
                      <RefreshCw size={11} aria-hidden="true" /> {m.source === "audio" ? "重新转写" : "重新解析"}
                    </button>
                  ) : null}
                  {m.transcript ? (
                    <button type="button" className="text-link" onClick={() => void rerun("analyze")}>
                      <RefreshCw size={11} aria-hidden="true" /> 重新整理
                    </button>
                  ) : null}
                  <button type="button" className="text-link" onClick={onPaste}>
                    {m.transcript ? "编辑文字" : "粘贴文字"}
                  </button>
                  <button
                    type="button"
                    className="text-link rqm-del"
                    aria-label="删除"
                    onClick={async () => {
                      if (!(await confirm({ title: `删除「${m.title}」？`, body: "录音、文字和整理结果都会删除。", confirmLabel: "删除", tone: "danger" }))) return;
                      const r = await fetch(`/api/meetings/${m.id}`, { method: "DELETE" }).catch(() => null);
                      if (!r?.ok) toast.error("删除失败");
                      await onChanged();
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </>
              ) : null}
            </span>
          </div>
          {m.attachment && m.source === "audio" ? <audio className="rqm-audio" controls preload="none" src={`/api/attachments/${m.attachment.id}`} /> : null}
          {tab === "summary" ? (
            a ? (
              <div className="rqm-sum">
                {a.summary ? <p>{a.summary}</p> : null}
                {a.decisions.length ? (
                  <>
                    <h4>结论</h4>
                    <ul>
                      {a.decisions.map((x, i) => (
                        <li key={i}>{x}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {a.todos.length ? (
                  <>
                    <h4>待办</h4>
                    <table className="rqm-table">
                      <tbody>
                        {a.todos.map((t, i) => (
                          <tr key={i}>
                            <td>{t.text}</td>
                            <td>{t.owner || "—"}</td>
                            <td>{t.due || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                ) : null}
                {a.risks.length ? (
                  <>
                    <h4>风险与待确认</h4>
                    <ul>
                      {a.risks.map((x, i) => (
                        <li key={i}>{x}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </div>
            ) : (
              <p className="rqm-empty">
                {running ? (m.status === "analyzing" ? "AI 正在整理…" : m.source === "minutes" ? "正在从飞书同步文字记录…" : "正在转成文字，长录音可能要几分钟…") : m.status === "failed" ? m.error : "还没有整理结果。"}
                {!running && m.status === "failed" && needAuth(m.error) && m.canEdit ? (
                  <>
                    {" "}
                    <AuthButton />
                  </>
                ) : null}
              </p>
            )
          ) : m.transcript ? (
            <div className="rqm-text">
              {m.transcript
                .split("\n")
                .filter((l) => l.trim())
                .map((l, i) => (
                  <p key={i}>{l}</p>
                ))}
            </div>
          ) : (
            <p className="rqm-empty">{running ? "转写中…" : "还没有文字记录。"}</p>
          )}
        </div>
      ) : null}
    </li>
  );
}
