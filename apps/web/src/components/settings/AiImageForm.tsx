"use client";

import { SettingGroup, SettingRow } from "@/components/ui/SettingRow";
import { FormEvent, useEffect, useId, useState } from "react";
import { useConfirm } from "@/components/ui/Confirm";
import { useToast } from "@/components/ui/Toast";

type View = {
  scopes: { id: string; name: string }[];
  scope: string;
  configured: boolean;
  baseUrl: string;
  model: string;
  size: string;
  price: string;
  keyMasked: string;
  updatedAt: string | null;
  updatedBy: string | null;
  usage: { userId: string; name: string; images: number; costCents: number }[];
};

/**
 * 常用的图片生成服务（都是 OpenAI 兼容的 /images/generations）。选服务商自动填地址、模型和推荐尺寸（Figma「82」41b）。
 * 背景图要横长（项目卡片 4:1 左右），各家支持的尺寸不同，这里给的是各家允许的最接近的尺寸。
 */
const PRESETS = [
  { key: "doubao", label: "火山方舟 · 豆包 Seedream", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", models: ["doubao-seedream-4-0-250828", "doubao-seedream-3-0-t2i-250415"], size: "2048x512", hint: "在火山方舟控制台开通 Seedream 模型并创建 API Key" },
  { key: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", models: ["gpt-image-1", "dall-e-3"], size: "1536x1024", hint: "gpt-image-1 支持 1536x1024，dall-e-3 用 1792x1024" },
  { key: "zhipu", label: "智谱 · CogView", baseUrl: "https://open.bigmodel.cn/api/paas/v4", models: ["cogview-4-250304", "cogview-3-flash"], size: "1440x720", hint: "在智谱开放平台创建 API Key；cogview-3-flash 免费" },
] as const;
const CUSTOM = "custom";
const presetOf = (url: string) => PRESETS.find((p) => url.replace(/\/+$/, "") === p.baseUrl)?.key || CUSTOM;

/** Figma 41：按企业配置（接口地址、模型、尺寸、单价、API Key 只写不读），下方是本月按成员的张数和费用 */
export function AiImageForm() {
  const toast = useToast();
  const confirm = useConfirm();
  const id = useId();
  const [view, setView] = useState<View | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [size, setSize] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [price, setPrice] = useState("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [provider, setProvider] = useState<string>(CUSTOM);
  const [customModel, setCustomModel] = useState(false);

  function apply(v: View) {
    setView(v);
    setBaseUrl(v.baseUrl);
    setModel(v.model);
    const p = presetOf(v.baseUrl);
    setProvider(p);
    setCustomModel(p === CUSTOM || !PRESETS.find((x) => x.key === p)!.models.some((m) => m === v.model));
    setSize(v.size);
    setPrice(v.price);
    setApiKey("");
  }
  const load = (scope?: string) =>
    fetch(`/api/system/ai-image${scope !== undefined ? `?scope=${encodeURIComponent(scope)}` : ""}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => (d.error ? setError(d.error) : apply(d as View)))
      .catch(() => setError("读取失败"));
  useEffect(() => {
    void load();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !view || (baseUrl === view.baseUrl && model === view.model && size === view.size && price === view.price && !apiKey)) return;
    setBusy(true);
    setError("");
    const res = await fetch("/api/system/ai-image", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scope: view?.scope ?? "", baseUrl, model, size, apiKey, price }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(d.error || "保存失败");
    apply(d as View);
    toast.success("已加密保存 AI 生图配置");
  }

  async function clear() {
    const ok = await confirm({ title: "清除 AI 生图配置？", body: "清除后编辑项目时的「AI 生成」不可用，已生成的图片不受影响。", confirmLabel: "清除", tone: "danger" });
    if (!ok) return;
    const res = await fetch(`/api/system/ai-image?scope=${encodeURIComponent(view?.scope ?? "")}`, { method: "DELETE" });
    if (res.ok) {
      apply((await res.json()) as View);
      toast.success("已清除");
    }
  }

  if (!view) return error ? <p className="nv-set-error">{error}</p> : <p className="nv-set-hint">正在读取…</p>;

  const host = (() => {
    const p = PRESETS.find((x) => x.key === presetOf(view.baseUrl));
    if (p) return p.label;
    try {
      return new URL(view.baseUrl).hostname;
    } catch {
      return "";
    }
  })();
  const preset = PRESETS.find((x) => x.key === provider);
  // 没改动时保存置灰（11-29 与其他设置页统一）；只换服务商没改地址 / 模型不算改动
  const dirty = baseUrl !== view.baseUrl || model !== view.model || size !== view.size || price !== view.price || apiKey !== "";
  function chooseProvider(key: string) {
    setProvider(key);
    const p = PRESETS.find((x) => x.key === key);
    if (!p) {
      setCustomModel(true);
      return;
    }
    setBaseUrl(p.baseUrl);
    setModel(p.models[0]);
    setSize(p.size);
    setCustomModel(false);
  }

  const total = view.usage.reduce((n, u) => ({ images: n.images + u.images, cost: n.cost + u.costCents }), { images: 0, cost: 0 });
  return (
    <>
      {view.scopes.length > 1 ? (
        <label className="nv-loginmgr-scope" htmlFor={`${id}-scope`}>
          <span>配置范围</span>
          <select id={`${id}-scope`} className="input" value={view.scope} onChange={(e) => void load(e.target.value)}>
            {view.scopes.map((s) => (
              <option key={s.id || "system"} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <form onSubmit={submit} noValidate>
        <SettingGroup title="图片生成接口" action={<span className={`nv-tag is-dot ${view.configured ? "is-success" : "is-neutral"}`}>{view.configured ? `已配置 · ${host}` : "未配置"}</span>}>
          <SettingRow label="服务商" hint={preset?.hint} htmlFor={`${id}-prov`}>
            <select id={`${id}-prov`} className="input" value={provider} onChange={(e) => chooseProvider(e.target.value)}>
              {PRESETS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
              <option value={CUSTOM}>其他 OpenAI 兼容接口</option>
            </select>
          </SettingRow>
          <SettingRow label="服务地址" hint="末尾不带 /images/generations" htmlFor={`${id}-url`}>
            <input id={`${id}-url`} className="input" value={baseUrl} spellCheck={false} readOnly={Boolean(preset)} title={preset ? "要改地址请选「其他 OpenAI 兼容接口」" : undefined} onChange={(e) => setBaseUrl(e.target.value)} />
          </SettingRow>
          <SettingRow label="模型" htmlFor={`${id}-model`}>
            {preset && !customModel ? (
              <select
                id={`${id}-model`}
                className="input"
                value={model}
                onChange={(e) => {
                  if (e.target.value === CUSTOM) {
                    setCustomModel(true);
                    setModel("");
                  } else setModel(e.target.value);
                }}
              >
                {preset.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
                <option value={CUSTOM}>其他模型（手动填写）…</option>
              </select>
            ) : (
              <input id={`${id}-model`} className="input" value={model} spellCheck={false} placeholder="服务商的模型名称" onChange={(e) => setModel(e.target.value)} />
            )}
          </SettingRow>
          <SettingRow label="背景图尺寸" hint="图标固定 1024x1024" htmlFor={`${id}-size`}>
            <input id={`${id}-size`} className="input" value={size} spellCheck={false} onChange={(e) => setSize(e.target.value)} />
          </SettingRow>
          <SettingRow label="单价（元 / 张）" hint="按服务商实际价格填写，用于核算费用" htmlFor={`${id}-price`}>
            <input id={`${id}-price`} className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ""))} />
          </SettingRow>
          <SettingRow label="API Key" htmlFor={`${id}-key`}>
            <input
              id={`${id}-key`}
              className="input"
              type="password"
              autoComplete="new-password"
              value={apiKey}
              placeholder={view.configured ? "已加密保存，留空不变" : "服务商控制台里的 API Key"}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </SettingRow>
        </SettingGroup>
        {error ? (
          <p className="nv-set-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="nv-srow-foot nv-bot-ops">
          <button type="submit" className="btn-primary nv-head-btn" disabled={!dirty || busy} aria-busy={busy || undefined}>
            {busy ? "保存中…" : "保存"}
          </button>
          {dirty ? (
            <button type="button" className="btn-ghost nv-head-btn" disabled={busy} onClick={() => apply(view)}>
              还原
            </button>
          ) : null}
          {view.configured ? (
            <button type="button" className="btn-secondary nv-head-btn" onClick={() => void clear()}>
              清除配置
            </button>
          ) : null}
        </div>
      </form>
      <SettingGroup title={`本月用量 · ${total.images} 张 · ¥${(total.cost / 100).toFixed(2)}`}>
        {view.usage.length ? (
          view.usage.map((u) => (
            <SettingRow key={u.userId} label={u.name}>
              <span className="nv-srow-val">
                {u.images} 张 · ¥{(u.costCents / 100).toFixed(2)}
              </span>
            </SettingRow>
          ))
        ) : (
          <SettingRow hint="本月还没有生成过图片" />
        )}
      </SettingGroup>
    </>
  );
}
