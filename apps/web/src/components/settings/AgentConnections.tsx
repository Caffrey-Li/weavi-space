"use client";

import { READ_SCOPES, SCOPE_LABEL, WRITE_SCOPES } from "@pm-collab/core/api-tokens/scopes";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, ChevronLeft, Copy, ExternalLink, Loader2, Plus, X } from "lucide-react";
import { AGENT_PRESETS, mcpUrlOf, presetOf, type ConnState } from "@pm-collab/core/shared/agent-clients";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { useToast } from "@/components/ui/Toast";
import { useConfirm } from "@/components/ui/Confirm";

/**
 * 设置 · 个人 · 本机 Agent（T28，Figma 77 · 92 / 93）：按 Agent 生成 MCP 配置写法和专用令牌，并做连通测试。
 * 测试 = 服务端检查令牌 / 权限 + 浏览器检查地址能不能打开 + Agent 用测试码真的调一次 weavi_connection_test。
 */
type Conn = {
  id: string;
  name: string;
  kind: string;
  kindLabel: string;
  baseUrl: string;
  state: ConnState;
  stateLabel: string;
  clientName: string | null;
  clientVersion: string | null;
  verifiedAt: string | null;
  lastSeenAt: string | null;
  lastTestAt: string | null;
  testDetail: string | null;
  testPrompt: string | null;
  testExpiresAt: string | null;
  scopes: string[];
  tokenExpiresAt: string | null;
};
type Check = { ok: boolean; label: string };

const READ: string[] = [...READ_SCOPES];
const WRITES: { key: string; label: string }[] = WRITE_SCOPES.map((key) => ({ key, label: key === "docs.edit" ? "编辑文档（领测试、回传结果要用）" : SCOPE_LABEL[key] }));
const TONE: Record<ConnState, string> = { verified: "is-success", testing: "is-info", failed: "is-danger", untested: "is-warning", token_invalid: "is-danger" };

const fmt = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const daysLeft = (iso: string | null) => (iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 864e5)) : null);

function metaLine(c: Conn) {
  const left = daysLeft(c.tokenExpiresAt);
  const exp = left === null ? "" : `令牌 ${left} 天后到期`;
  if (c.state === "verified") return [c.clientName ? `${c.clientName}${c.clientVersion ? ` ${c.clientVersion}` : ""}` : "", c.testDetail || "", c.lastSeenAt ? `最近使用 ${fmt(c.lastSeenAt)}` : "", exp].filter(Boolean).join(" · ");
  if (c.state === "failed") return `${fmt(c.lastTestAt)} 测试后没有收到调用：重启 Agent 会自动重新连上；仍不行再检查配置、地址和令牌`;
  if (c.state === "testing") return "正在等 Agent 调用测试工具";
  if (c.state === "token_invalid") return "令牌已吊销或过期：换一张令牌后重新配置";
  return ["还没测试", exp].filter(Boolean).join(" · ");
}

function CopyBtn({ text, label = "复制" }: { text: string; label?: string }) {
  const toast = useToast();
  return (
    <button
      type="button"
      className="btn-secondary nv-head-btn"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => toast.success("已复制"),
          () => toast.error("复制失败，请手动选中复制"),
        );
      }}
    >
      <Copy size={14} aria-hidden="true" />
      {label}
    </button>
  );
}

export function AgentConnections() {
  const id = useId();
  const toast = useToast();
  const confirm = useConfirm();
  const [list, setList] = useState<Conn[] | null>(null);
  const [view, setView] = useState<{ mode: "list" } | { mode: "new" } | { mode: "setup"; id: string }>({ mode: "list" });
  const [form, setForm] = useState({ kind: "cursor", name: "", baseUrl: "", scopes: [...READ, "requirements.create", "requirements.edit", "bugs.edit", "docs.edit"], days: 90 });
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [method, setMethod] = useState(0);
  // T34：企业「数据开放」允许的范围（没读到前按全部）
  const [allowed, setAllowed] = useState<string[] | null>(null);
  const reads = READ.filter((s) => !allowed || allowed.includes(s));
  const writes = WRITES.filter((w) => !allowed || allowed.includes(w.key));

  const load = useCallback(async () => {
    const d = await fetch("/api/me/agents", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    setList(d?.connections || []);
    if (Array.isArray(d?.scopes)) setAllowed(d.scopes);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const cur = view.mode === "setup" ? list?.find((c) => c.id === view.id) || null : null;

  // 11-29：配置页上没连通就每 3 秒看一次：Agent 读到配置后会自动握手，页面随之变成「已连通」
  // 11-30：已连通但发了测试指令时也继续看，直到 Agent 调用测试工具
  const waiting = view.mode === "setup" && Boolean(cur) && cur?.state !== "token_invalid" && (cur?.state !== "verified" || Boolean(cur?.testPrompt));
  const cid = cur?.id;
  const curRef = useRef(cur);
  useEffect(() => {
    curRef.current = cur;
  }, [cur]);
  useEffect(() => {
    if (!waiting || !cid) return;
    const t = setInterval(async () => {
      const d = await fetch(`/api/me/agents/${cid}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      if (d?.connection) {
        const before = curRef.current;
        setList((l) => (l || []).map((x) => (x.id === cid ? d.connection : x)));
        if (d.connection.state === "verified" && !d.connection.testPrompt && (before?.state !== "verified" || before?.testPrompt)) toast.success(before?.testPrompt ? "测试通过" : "已连通");
      }
    }, 3000);
    return () => clearInterval(t);
  }, [waiting, cid, toast]);

  function openNew() {
    setForm((f) => ({ ...f, name: `${presetOf(f.kind)?.label || "Agent"} · 我的电脑`, baseUrl: window.location.origin }));
    setToken(null);
    setChecks(null);
    setView({ mode: "new" });
  }

  async function create() {
    setBusy(true);
    const r = await fetch("/api/me/agents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, scopes: form.scopes.filter((s) => !allowed || allowed.includes(s)) }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) return toast.error(d.error || "创建失败");
    setList((l) => [d.connection, ...(l || [])]);
    setToken(d.token);
    setView({ mode: "setup", id: d.connection.id });
  }

  async function rotate(c: Conn) {
    if (!(await confirm({ title: `给「${c.name}」换一张令牌？`, body: "旧令牌立即失效，要把新的配置重新写进 Agent，然后再测试一次。", confirmLabel: "换令牌" }))) return;
    const r = await fetch(`/api/me/agents/${c.id}/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return toast.error(d.error || "换令牌失败");
    setList((l) => (l || []).map((x) => (x.id === c.id ? d.connection : x)));
    setToken(d.token);
    setChecks(null);
    setView({ mode: "setup", id: c.id });
  }

  async function remove(c: Conn) {
    if (!(await confirm({ title: `删除「${c.name}」？`, body: "它的令牌会立即吊销，这个 Agent 就不能再访问本系统。", confirmLabel: "删除", tone: "danger" }))) return;
    const r = await fetch(`/api/me/agents/${c.id}`, { method: "DELETE" });
    if (!r.ok) return toast.error("删除失败");
    setList((l) => (l || []).filter((x) => x.id !== c.id));
    if (view.mode === "setup") setView({ mode: "list" });
  }

  async function startTest(c: Conn) {
    setChecks(null);
    const r = await fetch(`/api/me/agents/${c.id}/test`, { method: "POST" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return toast.error(d.error || "测试失败");
    // 地址检查在浏览器里做：浏览器和 Agent 在同一台电脑上，能打开说明 Agent 也能连到
    let reach: Check;
    try {
      await fetch(`${c.baseUrl}/api/healthz`, { method: "GET", mode: "no-cors", cache: "no-store" });
      reach = { ok: true, label: `从这台电脑能打开 ${c.baseUrl}` };
    } catch {
      reach = { ok: false, label: `从这台电脑打不开 ${c.baseUrl}：检查地址、端口，以及电脑和服务器是否在同一网络` };
    }
    setChecks([...(d.checks || []), reach]);
    setList((l) => (l || []).map((x) => (x.id === c.id ? d.connection : x)));
  }

  async function savePatch(c: Conn, patch: Partial<Pick<Conn, "name" | "kind" | "baseUrl">>) {
    const r = await fetch(`/api/me/agents/${c.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return toast.error(d.error || "保存失败");
    setList((l) => (l || []).map((x) => (x.id === c.id ? d.connection : x)));
  }

  const header = (
    <header className="nv-set-title">
      <h1>本机 Agent</h1>
      <p>电脑上的 Agent（Claude Code、Cursor、Codex 等）通过 MCP 访问本系统：选好 Agent，复制一条命令或点一键添加就能用。每个 Agent 一张专用令牌，权限不超过你本人。</p>
    </header>
  );

  if (view.mode === "list") {
    return (
      <div className="nv-set nv-ftab nv-skills nv-agents">
        {header}
        <section className="nv-itr-card" aria-labelledby={`${id}-list`}>
          <div className="nv-agents-head">
            <h2 id={`${id}-list`}>已接入</h2>
            <button type="button" className="btn-primary nv-head-btn" onClick={openNew}>
              <Plus size={14} aria-hidden="true" />
              添加 Agent
            </button>
          </div>
          {list === null ? (
            <p className="nv-skills-empty">加载中…</p>
          ) : list.length ? (
            <ul className="nv-models-list">
              {list.map((c) => (
                <li key={c.id} className="nv-models-item">
                  <div className="nv-models-item-main">
                    <b>
                      {c.name} <span className={`nv-tag ${TONE[c.state]}`}>{c.stateLabel}</span>
                    </b>
                    <p>
                      {c.kindLabel} · {metaLine(c)}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary nv-head-btn"
                    onClick={() => {
                      setToken(null);
                      setChecks(null);
                      setMethod(0);
                      setView({ mode: "setup", id: c.id });
                    }}
                  >
                    {c.state === "verified" ? "查看" : "继续配置"}
                  </button>
                  <ActionMenu
                    label={`${c.name} 的操作`}
                    items={[
                      { label: "测试工具调用", onSelect: () => { setToken(null); setView({ mode: "setup", id: c.id }); void startTest(c); } },
                      { label: "换令牌", onSelect: () => void rotate(c) },
                      { label: "删除", tone: "danger", onSelect: () => void remove(c) },
                    ]}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="nv-skills-empty">还没有接入 Agent</p>
          )}
        </section>
      </div>
    );
  }

  const kind = view.mode === "new" ? form.kind : cur?.kind || "generic_http";
  const preset = presetOf(kind) || AGENT_PRESETS[0];
  const base = view.mode === "new" ? form.baseUrl : cur?.baseUrl || "";
  const mcpUrl = mcpUrlOf(base || "http://localhost:3100");
  const tok = token || "<你的令牌>";
  const m = preset.methods[Math.min(method, preset.methods.length - 1)];
  const snippet = m.build(mcpUrl, tok);
  const back = () => { setView({ mode: "list" }); setToken(null); setChecks(null); void load(); };
  const pick = (key: string) => {
    setMethod(0);
    if (view.mode === "new") setForm((f) => ({ ...f, kind: key, name: f.name.endsWith("· 我的电脑") ? `${presetOf(key)?.label} · 我的电脑` : f.name }));
    // 11-30：换了 Agent 时，默认名称跟着换（以前会出现「Claude Code · 我的电脑」实际是 Antigravity）
    else if (cur) void savePatch(cur, { kind: key, ...(cur.name.endsWith("· 我的电脑") ? { name: `${presetOf(key)?.label} · 我的电脑` } : {}) });
  };

  return (
    <div className="nv-set nv-ftab nv-skills nv-agents">
      <button type="button" className="nv-agents-back" onClick={back}>
        <ChevronLeft size={14} aria-hidden="true" />
        本机 Agent
      </button>

      <section className="nv-itr-card" aria-labelledby={`${id}-s1`}>
        <div className="nv-skills-head">
          <h2 id={`${id}-s1`}>1 选择 Agent</h2>
        </div>
        <div className={`nv-agents-kinds${view.mode === "new" ? " is-tiles" : ""}`} role="radiogroup" aria-label="Agent">
          {AGENT_PRESETS.map((p) => (
            <button key={p.key} type="button" role="radio" aria-checked={p.key === preset.key} onClick={() => pick(p.key)}>
              {view.mode === "new" ? (
                <>
                  <b>{p.label}</b>
                  <small>{p.brief}</small>
                </>
              ) : (
                p.label
              )}
            </button>
          ))}
        </div>
        {view.mode === "new" ? (
          <div className="nv-set-form">
            <details className="nv-agents-more">
              <summary>
                高级设置 <span>{form.name} · 地址 {form.baseUrl} · {form.scopes.filter((s) => !allowed || allowed.includes(s)).length} 项权限 · {form.days} 天</span>
              </summary>
              <div className="nv-set-grid">
                <label className="nv-set-field" htmlFor={`${id}-n`}>
                  名称
                  <input id={`${id}-n`} className="input" value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </label>
                <label className="nv-set-field" htmlFor={`${id}-u`}>
                  系统地址
                  <input id={`${id}-u`} className="input" value={form.baseUrl} maxLength={200} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
                  <small>Agent 从你电脑访问这个地址；默认是你现在打开的地址</small>
                </label>
              </div>
              <div className="nv-set-field">
                权限（不超过你本人的权限，没有的会自动去掉）
                <div className="nv-agents-perms">
                  <label>
                    <input type="checkbox" checked={reads.length > 0 && reads.every((s) => form.scopes.includes(s))} disabled={!reads.length} onChange={(e) => setForm({ ...form, scopes: e.target.checked ? Array.from(new Set([...form.scopes, ...reads])) : form.scopes.filter((s) => !READ.includes(s)) })} />
                    读取全部（{reads.map((s) => SCOPE_LABEL[s as keyof typeof SCOPE_LABEL].replace(/^读 ?/, "")).join("、") || "企业没有开放读取范围"}）
                  </label>
                  {writes.map((w) => (
                    <label key={w.key}>
                      <input type="checkbox" checked={form.scopes.includes(w.key)} onChange={(e) => setForm({ ...form, scopes: e.target.checked ? [...form.scopes, w.key] : form.scopes.filter((s) => s !== w.key) })} />
                      {w.label}
                    </label>
                  ))}
                </div>
              </div>
              <label className="nv-agents-days" htmlFor={`${id}-d`}>
                令牌有效期
                <select id={`${id}-d`} className="input" value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) })}>
                  {[30, 90, 180, 365].map((d) => (
                    <option key={d} value={d}>
                      {d} 天
                    </option>
                  ))}
                </select>
              </label>
            </details>
            <div className="nv-agents-row">
              <span className="nv-agents-note">生成后给出 {preset.label} 的{preset.install ? "一键添加按钮和" : ""}配置，令牌已经填好</span>
              <button type="button" className="btn-primary nv-head-btn" disabled={busy || !form.scopes.length || !form.name.trim()} onClick={() => void create()}>
                {busy ? "生成中…" : `生成 ${preset.label} 配置`}
              </button>
            </div>
          </div>
        ) : cur ? (
          <dl className="nv-skills-kv">
            <div>
              <dt>名称</dt>
              <dd>{cur.name}</dd>
            </div>
            <div>
              <dt>令牌</dt>
              <dd>
                {cur.scopes.length} 项权限 · {cur.tokenExpiresAt ? `${daysLeft(cur.tokenExpiresAt)} 天后到期` : "长期"}
              </dd>
            </div>
          </dl>
        ) : null}
      </section>

      {view.mode === "setup" && cur ? (
        <>
          <section className="nv-itr-card" aria-labelledby={`${id}-s2`}>
            <div className="nv-agents-head">
              <div className="nv-skills-head">
                <h2 id={`${id}-s2`}>2 添加到 {preset.label}</h2>
                <p>{token ? "下面的配置已经填好地址和令牌。令牌只显示这一次，离开页面后看不到。" : "令牌不再显示：Agent 里已经配好就不用改；要重新配置请点「换令牌」。"}</p>
              </div>
              {token ? null : (
                <button type="button" className="btn-secondary nv-head-btn" onClick={() => void rotate(cur)}>
                  换令牌
                </button>
              )}
            </div>
            {token && preset.install ? (
              <div className="nv-agents-install">
                <a className="btn-primary nv-head-btn" href={preset.install.build(mcpUrl, token)}>
                  <ExternalLink size={14} aria-hidden="true" />
                  {preset.install.title}
                </a>
                <span>{preset.install.where}；打不开时用下面的写法。</span>
              </div>
            ) : null}
            {preset.methods.length > 1 ? (
              <div className="nv-agents-methods" role="tablist" aria-label="写法">
                {preset.methods.map((x, i) => (
                  <button key={x.title} type="button" role="tab" aria-selected={x === m} onClick={() => setMethod(i)}>
                    {x.title}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="nv-agents-snippet">
              <div>
                <span>{m.where}</span>
                {token ? <CopyBtn text={snippet} /> : null}
              </div>
              <pre className="nv-agents-code">
                <code>{snippet}</code>
              </pre>
            </div>
            {preset.tips.length ? (
              <ul className="nv-agents-tips">
                {preset.tips.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            ) : null}
            <dl className="nv-agents-conn" aria-label="连接信息">
              <div>
                <dt>MCP 地址</dt>
                <dd>
                  <code>{mcpUrl}</code>
                  <CopyBtn text={mcpUrl} />
                </dd>
              </div>
              <div>
                <dt>请求头</dt>
                <dd>
                  <code>Authorization: Bearer {token || "（令牌只在生成时显示）"}</code>
                  {token ? <CopyBtn text={`Bearer ${token}`} label="复制值" /> : null}
                </dd>
              </div>
            </dl>
          </section>

          <section className="nv-itr-card" aria-labelledby={`${id}-s3`}>
            <div className="nv-agents-head">
              <div className="nv-skills-head">
                <h2 id={`${id}-s3`}>3 确认连通</h2>
                <p>配置好后重开 {preset.label}，它会自动连上本系统，这里随之显示「已连通」；以后每次重开都会自动重新连上。想确认工具真的能调用，可以再发一句测试指令。</p>
              </div>
              <button type="button" className="btn-secondary nv-head-btn" onClick={() => void startTest(cur)}>
                {cur.state === "testing" ? "重新测试" : "发测试指令"}
              </button>
            </div>
            <div className="nv-agents-test">
              {cur.state === "verified" ? (
                <p className="is-ok" role="status">
                  <Check size={14} aria-hidden="true" />
                  已连通{cur.clientName ? `：${cur.clientName}${cur.clientVersion ? ` ${cur.clientVersion}` : ""}` : ""} · {fmt(cur.verifiedAt)}{cur.testDetail ? ` · ${cur.testDetail}` : ""}
                </p>
              ) : cur.state === "token_invalid" ? (
                <p className="is-bad" role="status">
                  <X size={14} aria-hidden="true" />
                  令牌已吊销或过期，请点「换令牌」，把新配置写进 Agent。
                </p>
              ) : (
                <p className="is-wait" role="status">
                  <Loader2 size={14} aria-hidden="true" className="animate-spin" />
                  等 {preset.label} 连上…（保存配置后要重开 {preset.label}）
                </p>
              )}
              {(checks || []).map((c) => (
                <p key={c.label} className={c.ok ? "is-ok" : "is-bad"}>
                  {c.ok ? <Check size={14} aria-hidden="true" /> : <X size={14} aria-hidden="true" />}
                  {c.label}
                </p>
              ))}
              {cur.testPrompt ? (
                <div className="nv-agents-say">
                  <span>{cur.state === "verified" ? `（可选）在 ${preset.label} 里发这句话，确认工具能调用：` : `在 ${preset.label} 里发这句话，或直接重开 ${preset.label}：`}</span>
                  <div>
                    <code>{cur.testPrompt}</code>
                    <CopyBtn text={cur.testPrompt} />
                  </div>
                  {cur.state === "verified" ? null : <p className="nv-agents-wait" role="status">
                    还在等 {preset.label} 调用（{cur.testExpiresAt ? `${fmt(cur.testExpiresAt)} 前有效` : "15 分钟内有效"}）。常见原因：配置没保存或没重启 Agent、地址从你电脑打不开、令牌复制不全。
                  </p>}
                </div>
              ) : null}
              {cur.state === "failed" ? (
                <p className="is-bad" role="status">
                  <X size={14} aria-hidden="true" />
                  {fmt(cur.lastTestAt)} 那次测试后没有收到 {preset.label} 的任何调用。重开 {preset.label}（会自动重新连上）；还不行再检查配置文件、系统地址和令牌。
                </p>
              ) : null}
            </div>
          </section>
          <div className="nv-agents-end">
            <button type="button" className="btn-ghost nv-head-btn" onClick={() => void remove(cur)}>
              删除这个 Agent
            </button>
            <button type="button" className="btn-primary nv-head-btn" onClick={back}>
              完成
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
