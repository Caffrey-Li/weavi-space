"use client";

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal, ModalCancelButton } from "@/components/ui/Modal";
import { useConfirm } from "@/components/ui/Confirm";
import { useToast } from "@/components/ui/Toast";
import { StrengthTags, StrengthsToggle } from "@/components/ai/ModelStrengths";

type ModelTest = { ok: boolean; at: string; ttftMs: number | null; totalMs: number; tokensPerSec: number | null; thinking: boolean; reply: string; error: string | null };
type Cred = { id: string; ownerType: string; provider: string; providerLabel: string; name: string; baseUrl: string; keyMasked: string; needsKey?: boolean; models: string[]; enabled: boolean; testResults?: Record<string, ModelTest>; remoteModels?: string[] };
type ConnectResult = { ok: boolean; ms: number; models: number; error: string | null };
const sec = (ms: number | null) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)} 秒`);
type Data = {
  providers: readonly { key: string; label: string; baseUrl: string }[];
  personal: Cred[];
  enterprise: null | { id: string; name: string; list: { id: string; name: string }[]; credentials: Cred[]; defaultQuota: { period: string; limit: number } | null; members: unknown[] };
  periods: Record<string, string>;
};

/**
 * 设置 · AI 能力 · 我的模型：
 * - 我的模型：填厂商和 API Key，系统用 Key 拉取可用模型，勾选后在 AI 助手里可选；
 * - 企业模型（企业超管）：企业成员共用；成员 token 定额、小围动手预算 11-29（八）拆到「系统 · 成员定额」（MemberQuotas）。
 * Key 加密保存，保存后只显示掩码。
 */
/** scope=personal 只有「我的模型」（设置）；scope=enterprise 只有企业模型卡片和「复制到其他企业」（系统） */
export function ModelManagement({ initial, scope = "personal" }: { initial: Data; scope?: "personal" | "enterprise" }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const id = useId();
  const [data, setData] = useState(initial);
  useEffect(() => setData(initial), [initial]);
  // 11-29（八）成员定额 / 动手预算拆到独立页：旧链接 /system/models#quota 之类跳过去（? 参数的旧链接由页面服务端跳转）
  useEffect(() => {
    if (scope === "enterprise" && /^#(quotas?|budget|agent-budget)$/.test(window.location.hash)) {
      const ent = new URLSearchParams(window.location.search).get("enterprise");
      router.replace(`/system/quotas${ent ? `?enterprise=${encodeURIComponent(ent)}` : ""}`);
    }
  }, [scope, router]);
  const [adding, setAdding] = useState<null | "user" | "enterprise">(null);
  const [form, setForm] = useState({ provider: "anthropic", name: "", baseUrl: "", apiKey: "" });
  const [picking, setPicking] = useState<Cred | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // 连接测试：正在测的凭据 id，以及最近一次的连接结果
  const [testing, setTesting] = useState<string | null>(null);
  const [connect, setConnect] = useState<Record<string, ConnectResult>>({});
  // 复制到其他企业（只有系统超管能看到多个企业）：null = 没打开，数组 = 已勾选的目标企业
  const [copyTo, setCopyTo] = useState<string[] | null>(null);
  // 填写 / 更换 API Key（复制过来的企业模型没有 Key，要在本企业补填）
  const [keyFor, setKeyFor] = useState<Cred | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [keyError, setKeyError] = useState("");

  async function runTest(c: Cred, model?: string) {
    setTesting(c.id);
    try {
      const res = await fetch(`/api/ai/credentials/${encodeURIComponent(c.id)}/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(model ? { model } : {}) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return toast.error(d.error || "测试失败");
      setConnect((m) => ({ ...m, [c.id]: d.connect }));
      const results = Object.values(d.results || {}) as ModelTest[];
      const bad = results.filter((r) => !r.ok).length;
      if (!d.connect.ok) toast.error(`连不上：${d.connect.error}`);
      else if (bad) toast.error(`${bad} 个模型不可用，原因见列表`);
      else toast.success(`连接正常，${results.length} 个模型都能用`);
      router.refresh();
    } finally {
      setTesting(null);
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !adding) return;
    setBusy(true);
    setError("");
    const res = await fetch("/api/ai/credentials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, ownerType: adding, enterpriseId: adding === "enterprise" ? data.enterprise?.id : undefined }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(d.error || "保存失败");
    setAdding(null);
    setForm({ provider: "anthropic", name: "", baseUrl: "", apiKey: "" });
    toast.success(`已拉取 ${d.credential.models.length} 个模型，请勾选要用的`);
    setPicking(d.credential);
    setChosen(d.credential.models);
    router.refresh();
  }

  async function patch(c: Cred, body: Record<string, unknown>, okMsg: string) {
    const res = await fetch(`/api/ai/credentials/${encodeURIComponent(c.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(d.error || "保存失败");
      return null;
    }
    toast.success(okMsg);
    router.refresh();
    return d.credential as Cred;
  }

  async function openPick(c: Cred) {
    // 重新拉一次，列出这个 Key 现在能用的全部模型
    const fresh = await patch(c, { refresh: true, models: c.models }, "已刷新模型列表");
    if (!fresh) return;
    setPicking({ ...fresh, remoteModels: fresh.remoteModels || c.models });
    setChosen(c.models);
  }

  async function remove(c: Cred) {
    if (!(await confirm({ title: `删除「${c.name}」？`, body: "删除后 AI 助手里不能再选它的模型。", confirmLabel: "删除", tone: "danger" }))) return;
    const res = await fetch(`/api/ai/credentials/${encodeURIComponent(c.id)}`, { method: "DELETE" });
    if (res.ok) {
      toast.success("已删除");
      router.refresh();
    } else toast.error("删除失败");
  }

  async function copyConfig(targets: string[]) {
    const ent = data.enterprise;
    if (!ent || !targets.length) return;
    const names = ent.list.filter((e) => targets.includes(e.id)).map((e) => e.name);
    setCopyTo(null);
    const ok = await confirm({
      title: `把「${ent.name}」的配置复制到 ${names.length} 个企业？`,
      body: (
        <>
          <p>将覆盖：{names.join("、")}。</p>
          <p className="mt-2">这些企业的企业模型名单会替换成这里的 {ent.credentials.length} 个（服务商、接口地址、模型），成员默认 token 定额、小围动手预算也改成和这里一样；成员单独设置的定额不动。</p>
          <p className="mt-2">
            <b>API Key 不复制</b>：目标企业原来有同服务商、同接口地址的模型时沿用它自己的 Key，其余显示「待填 Key」，要到目标企业补填后才能用，费用记在各企业自己的 Key 上。
          </p>
          <p className="mt-2">覆盖后不能撤销。</p>
        </>
      ),
      confirmLabel: "复制并覆盖",
      tone: "danger",
    });
    if (!ok) return setCopyTo(targets);
    setBusy(true);
    const res = await fetch("/api/ai/enterprise-copy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from: ent.id, to: targets }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return toast.error(d.error || "复制失败");
    const need = Number(d.needKey) || 0;
    if (need) toast.success(`已复制到 ${names.join("、")}；${need} 个模型待填 Key，请到目标企业补填`);
    else toast.success(`已复制到 ${names.join("、")}${d.credentials ? "，Key 都沿用了目标企业原来的" : ""}`);
  }

  async function saveKey(e: React.FormEvent) {
    e.preventDefault();
    if (!keyFor || busy || !keyInput.trim()) return;
    setBusy(true);
    setKeyError("");
    const res = await fetch(`/api/ai/credentials/${encodeURIComponent(keyFor.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey: keyInput.trim() }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setKeyError(d.error || "保存失败");
    setKeyFor(null);
    setKeyInput("");
    toast.success("已保存 Key，正在测试连接…");
    router.refresh();
    void runTest(d.credential as Cred);
  }

  const meta = data.providers.find((p) => p.key === form.provider);

  // 11-29 每个模型配置一张卡片：厂家、名称、Key，可使用的模型逐个列出测试结果（首字、速度、思考、测试时间），操作按钮在卡片底部
  const list = (items: Cred[], owner: "user" | "enterprise") => (
    <ul className="nv-mcards" aria-label={owner === "user" ? "我的模型" : "企业模型"}>
      {items.length === 0 ? <li className="nv-mcard is-empty">还没有配置模型。</li> : null}
      {items.map((c) => {
        const tested = c.models.filter((m) => c.testResults?.[m]);
        const bad = tested.filter((m) => !c.testResults![m].ok).length;
        return (
          <li key={c.id} className={`nv-mcard${c.enabled ? "" : " is-off"}`}>
            <div className="nv-mcard-head">
              <span className="nv-mcard-logo" aria-hidden="true">
                {(c.providerLabel || c.name).slice(0, 1)}
              </span>
              <div className="nv-mcard-title">
                <div className="nv-mcard-name">
                  <b>{c.name}</b>
                  {c.needsKey ? <span className="nv-tag is-danger">待填 Key</span> : null}
                  {c.enabled ? null : <span className="nv-tag is-warning">已停用</span>}
                </div>
                <dl className="nv-mcard-meta">
                  <div>
                    <dt>厂家</dt>
                    <dd>{c.providerLabel}</dd>
                  </div>
                  <div>
                    <dt>Key</dt>
                    <dd>{c.needsKey ? "未填写，填写前成员选不到这个模型" : c.keyMasked}</dd>
                  </div>
                  {c.baseUrl ? (
                    <div>
                      <dt>接口</dt>
                      <dd title={c.baseUrl}>{c.baseUrl}</dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            </div>
            {connect[c.id] ? (
              <p className={connect[c.id].ok ? "nv-models-conn is-ok" : "nv-models-conn is-bad"}>
                {connect[c.id].ok ? `✓ 能连上，Key 有效：${sec(connect[c.id].ms)}，这个 Key 有 ${connect[c.id].models} 个模型` : `✕ 连不上：${connect[c.id].error}`}
              </p>
            ) : null}
            <div className="nv-mcard-models">
              <div className="nv-mcard-sub">
                <span>可使用的模型 · {c.models.length}</span>
                <span>{c.needsKey ? "" : testing === c.id ? "测试中…" : !tested.length ? "还没测试" : bad ? `${bad} 个不可用` : "全部可用"}</span>
              </div>
              <div className="nv-mtest" role="table" aria-label={`${c.name} 的模型测试结果`}>
                <div className="nv-mtest-row is-head" role="row">
                  <span role="columnheader">模型</span>
                  <span role="columnheader">连接</span>
                  <span role="columnheader">首字</span>
                  <span role="columnheader">速度</span>
                  <span role="columnheader">思考</span>
                  <span role="columnheader">测试时间</span>
                </div>
                {c.models.map((m) => {
                  const t = c.testResults?.[m];
                  const state = c.needsKey ? "填写 Key 后可用" : testing === c.id ? "测试中…" : !t ? "还没测试" : t.ok ? "正常" : "不可用";
                  return (
                    <div key={m} className={`nv-mtest-row${t && testing !== c.id ? (t.ok ? " is-ok" : " is-bad") : ""}`} role="row">
                      <span role="cell" className="nv-mtest-name" title={m}>
                        {m}
                        <StrengthTags model={m} />
                      </span>
                      <span role="cell" className="nv-mtest-state">
                        <i aria-hidden="true" />
                        {state}
                      </span>
                      {t && !t.ok && testing !== c.id ? (
                        <span role="cell" className="nv-mtest-err" title={t.error || ""}>
                          {t.error || "不可用"}
                        </span>
                      ) : (
                        <>
                          <span role="cell">{t?.ok ? sec(t.ttftMs) : "—"}</span>
                          <span role="cell">{t?.ok && t.tokensPerSec ? `${t.tokensPerSec} token/秒` : "—"}</span>
                          <span role="cell">{t?.ok ? (t.thinking ? "会先思考" : "直接回答") : "—"}</span>
                        </>
                      )}
                      <span role="cell" className="nv-mtest-at" suppressHydrationWarning>
                        {t ? new Date(t.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="nv-mcard-foot">
              <div className="nv-mcard-ops">
                {c.needsKey ? (
                  <button type="button" className="btn-primary nv-head-btn" onClick={() => { setKeyError(""); setKeyInput(""); setKeyFor(c); }}>
                    填写 Key
                  </button>
                ) : (
                  <>
                    <button type="button" className="btn-secondary nv-head-btn" disabled={testing === c.id} onClick={() => void runTest(c)}>
                      {testing === c.id ? "测试中…" : "测试连接"}
                    </button>
                    <button type="button" className="btn-secondary nv-head-btn" onClick={() => void openPick(c)}>
                      选择模型
                    </button>
                    <button type="button" className="btn-secondary nv-head-btn" onClick={() => { setKeyError(""); setKeyInput(""); setKeyFor(c); }}>
                      更换 Key
                    </button>
                  </>
                )}
              </div>
              <div className="nv-mcard-ops">
                <button type="button" className="btn-secondary nv-head-btn" onClick={() => void patch(c, { enabled: !c.enabled }, c.enabled ? "已停用" : "已启用")}>
                  {c.enabled ? "停用" : "启用"}
                </button>
                <button type="button" className="btn-secondary nv-head-btn is-danger" onClick={() => void remove(c)}>
                  删除
                </button>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="nv-set">
      <StrengthsToggle />
      {scope === "personal" ? (
        <section className="nv-set-section" aria-label="我的模型">
          {list(data.personal, "user")}
          <button type="button" className="btn-primary nv-head-btn mt-4" onClick={() => { setError(""); setAdding("user"); }}>
            添加模型
          </button>
        </section>
      ) : null}

      {scope === "enterprise" && !data.enterprise ? <p className="empty-inline">你不是企业超管，没有可管理的企业模型。</p> : null}
      {scope === "enterprise" && data.enterprise ? (
        <section className="nv-set-section" aria-labelledby={`${id}-ent`}>
          <h2 id={`${id}-ent`} className="sr-only">
            企业模型 · {data.enterprise.name}
          </h2>
          {data.enterprise.list.length > 1 ? (
            <div className="nv-loginmgr-scope">
              <label className="flex items-center gap-3">
                <span className="whitespace-nowrap">企业</span>
                <select className="input" value={data.enterprise.id} onChange={(e) => router.push(`/system/models?enterprise=${encodeURIComponent(e.target.value)}`)}>
                  {data.enterprise.list.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="btn-secondary nv-head-btn" disabled={busy} onClick={() => setCopyTo([])}>
                复制到其他企业
              </button>
            </div>
          ) : null}
          {data.enterprise.credentials.some((c) => c.needsKey) ? (
            <div role="status" className="banner-warning mb-3">
              {data.enterprise.credentials.filter((c) => c.needsKey).length} 个模型待填 Key：从其他企业复制过来，没有带 API Key，填写本企业的 Key 前成员选不到。
            </div>
          ) : null}
          {list(data.enterprise.credentials, "enterprise")}
          <button type="button" className="btn-primary nv-head-btn mt-4" onClick={() => { setError(""); setAdding("enterprise"); }}>
            添加企业模型
          </button>

        </section>
      ) : null}

      {data.enterprise && data.enterprise.list.length > 1 ? (
        <Modal open={copyTo !== null} onClose={() => setCopyTo(null)} title={`复制到其他企业 · ${data.enterprise.name}`} panelClassName="nv-prod-modal nv-sm-modal">
          <div className="nv-pform">
            <div className="nv-pform-body">
              <p className="nv-pform-intro">把这个企业的企业模型名单、成员默认 token 定额和小围动手预算复制过去，覆盖目标企业的同类配置。API Key 不复制，各企业用自己的 Key。</p>
              <div className="nv-models-pick" role="group" aria-label="目标企业">
                {data.enterprise.list
                  .filter((e) => e.id !== data.enterprise!.id)
                  .map((e) => (
                    <label key={e.id} title={e.name}>
                      <input type="checkbox" checked={Boolean(copyTo?.includes(e.id))} onChange={(ev) => setCopyTo((cur) => (ev.target.checked ? [...(cur || []), e.id] : (cur || []).filter((x) => x !== e.id)))} />
                      <span>{e.name}</span>
                    </label>
                  ))}
              </div>
            </div>
            <div className="nv-pform-foot">
              <span className="nv-pform-note">已选 {copyTo?.length || 0} 个</span>
              <ModalCancelButton className="btn-secondary nv-head-btn" />
              <button type="button" className="btn-primary nv-head-btn" disabled={!copyTo?.length} onClick={() => void copyConfig(copyTo || [])}>
                下一步
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      <Modal open={Boolean(adding)} onClose={() => setAdding(null)} title={adding === "enterprise" ? "添加企业模型" : "添加模型"} busy={busy} dirty={Boolean(form.apiKey || form.name)} panelClassName="nv-prod-modal nv-sm-modal">
        <form onSubmit={add} className="nv-pform" noValidate>
          <div className="nv-pform-body">
            {error ? (
              <div role="alert" className="banner-error" tabIndex={-1}>
                {error}
              </div>
            ) : null}
            <label className="nv-pfield" htmlFor={`${id}-prov`}>
              <span className="nv-pfield-label">厂商</span>
              <select id={`${id}-prov`} className="input" value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
                {data.providers.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="nv-pfield" htmlFor={`${id}-name`}>
              <span className="nv-pfield-label">名称</span>
              <input id={`${id}-name`} className="input" value={form.name} maxLength={40} placeholder={meta?.label} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="nv-pfield" htmlFor={`${id}-url`}>
              <span className="nv-pfield-label">接口地址{form.provider === "openai_compat" ? "" : "（选填）"}</span>
              <input id={`${id}-url`} className="input" value={form.baseUrl} placeholder={meta?.baseUrl || "https://your-gateway.example.com/v1"} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
            </label>
            <label className="nv-pfield" htmlFor={`${id}-key`}>
              <span className="nv-pfield-label">API Key</span>
              <input id={`${id}-key`} className="input" type="password" autoComplete="new-password" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} />
            </label>
          </div>
          <div className="nv-pform-foot">
            <span className="nv-pform-note">保存时会用 Key 拉取模型列表</span>
            <ModalCancelButton className="btn-secondary nv-head-btn" />
            <button type="submit" className="btn-primary nv-head-btn" disabled={busy || !form.apiKey.trim()} aria-busy={busy || undefined}>
              {busy ? "拉取中…" : "保存"}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(keyFor)} onClose={() => setKeyFor(null)} title={keyFor ? `${keyFor.needsKey ? "填写" : "更换"} API Key · ${keyFor.name}` : ""} busy={busy} dirty={Boolean(keyInput)} panelClassName="nv-prod-modal nv-sm-modal">
        {keyFor ? (
          <form onSubmit={saveKey} className="nv-pform" noValidate>
            <div className="nv-pform-body">
              {keyError ? (
                <div role="alert" className="banner-error" tabIndex={-1}>
                  {keyError}
                </div>
              ) : null}
              <p className="nv-pform-intro">
                {keyFor.providerLabel}
                {keyFor.baseUrl ? ` · ${keyFor.baseUrl}` : ""}。保存后保留这个 Key 能用的已选模型，并测试连接{keyFor.needsKey ? "" : "；旧 Key 立即停用"}。
              </p>
              <label className="nv-pfield" htmlFor={`${id}-newkey`}>
                <span className="nv-pfield-label">API Key</span>
                <input id={`${id}-newkey`} className="input" type="password" autoComplete="new-password" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} />
              </label>
            </div>
            <div className="nv-pform-foot">
              <span className="nv-pform-note">保存时会用 Key 拉取模型列表</span>
              <ModalCancelButton className="btn-secondary nv-head-btn" />
              <button type="submit" className="btn-primary nv-head-btn" disabled={busy || !keyInput.trim()} aria-busy={busy || undefined}>
                {busy ? "拉取中…" : "保存"}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal open={Boolean(picking)} onClose={() => setPicking(null)} title={picking ? `选择模型 · ${picking.name}` : ""} panelClassName="nv-prod-modal">
        {picking ? (
          <div className="nv-pform">
            <div className="nv-pform-body">
              <p className="nv-pform-intro">勾选的模型会出现在 AI 助手的模型列表里。</p>
              <div className="nv-models-pick">
                {(picking.remoteModels || picking.models).map((m) => (
                  <label key={m} title={m}>
                    <input type="checkbox" checked={chosen.includes(m)} onChange={(e) => setChosen(e.target.checked ? [...chosen, m] : chosen.filter((x) => x !== m))} />
                    <span>{m}</span>
                    <StrengthTags model={m} compact />
                  </label>
                ))}
              </div>
            </div>
            <div className="nv-pform-foot">
              <span className="nv-pform-note">已选 {chosen.length} 个</span>
              <ModalCancelButton className="btn-secondary nv-head-btn" />
              <button
                type="button"
                className="btn-primary nv-head-btn"
                disabled={!chosen.length}
                onClick={async () => {
                  const saved = await patch(picking, { models: chosen }, "已保存，正在测试连接…");
                  if (saved) {
                    setPicking(null);
                    void runTest(saved);
                  }
                }}
              >
                保存
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

    </div>
  );
}
