"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/ui/Toast";
import { SettingRow } from "@/components/ui/SettingRow";
import { TIMEZONES, type SystemSettings } from "@/lib/system-settings-shared";

/** 系统 · 常规：标志、名称、访问地址、时区、每周起始日，一行一项（11-28） */
export function GeneralSettingsForm({ initial, appUrl, canEdit }: { initial: SystemSettings; appUrl: string; canEdit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // 只比较「保存」会提交的字段（标志选好就单独保存了）；没改动时保存按钮置灰（11-29 与研发流程等页面统一）
  const dirty = form.name.trim() !== initial.name || form.timezone !== initial.timezone || form.weekStart !== initial.weekStart;

  async function save(patch: Partial<SystemSettings>, okText: string) {
    setSaving(true);
    setError("");
    const res = await fetch("/api/system/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setSaving(false);
    if (!res?.ok) {
      const msg = (data as { error?: string }).error || "保存失败，请重试";
      setError(msg);
      toast.error(msg);
      return false;
    }
    toast.success(okText);
    router.refresh();
    return true;
  }

  function pickLogo(f: File | undefined) {
    if (!f) return;
    if (!["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(f.type)) return toast.error("标志只支持 PNG、JPG、WebP 或 SVG");
    if (f.size > 200 * 1024) return toast.error("标志图片不能超过 200KB");
    const reader = new FileReader();
    reader.onload = async () => {
      const logo = String(reader.result || "");
      if (await save({ logo }, "已更新系统标志")) setForm((v) => ({ ...v, logo }));
    };
    reader.readAsDataURL(f);
  }

  const letter = (form.name || "N").slice(0, 1).toUpperCase();

  return (
    <form
      className="nv-set"
      onSubmit={(e) => {
        e.preventDefault();
        if (!form.name.trim()) return setError("请填写系统名称");
        if (!dirty || saving) return;
        void save({ name: form.name.trim(), timezone: form.timezone, weekStart: form.weekStart }, "已更新设置");
      }}
    >
      {error ? (
        <div role="alert" className="banner-error">
          {error}
        </div>
      ) : null}
      <div className="nv-srows">
        <SettingRow label="系统标志" hint="PNG、JPG、WebP 或 SVG，不超过 200KB">
          <span className="nv-sys-logo is-sm" aria-hidden="true">
            {form.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={form.logo} alt="" />
            ) : (
              letter
            )}
          </span>
          {canEdit ? (
            <>
              {form.logo ? (
                <button
                  type="button"
                  className="btn-ghost nv-head-btn"
                  disabled={saving}
                  onClick={async () => {
                    if (await save({ logo: "" }, "已恢复默认标志")) setForm((v) => ({ ...v, logo: "" }));
                  }}
                >
                  恢复默认
                </button>
              ) : null}
              <button type="button" className="btn-secondary nv-head-btn" disabled={saving} onClick={() => file.current?.click()}>
                上传
              </button>
              <input
                ref={file}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                hidden
                onChange={(e) => {
                  pickLogo(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </>
          ) : null}
        </SettingRow>
        <SettingRow label="系统名称" hint="显示在左上角和浏览器标签页" htmlFor={`${id}-name`}>
          <input id={`${id}-name`} className="input" value={form.name} maxLength={30} required disabled={!canEdit} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </SettingRow>
        <SettingRow label="访问地址" hint="部署时用环境变量 APP_URL 配置">
          <span className="nv-srow-val">{appUrl || "—"}</span>
        </SettingRow>
        <SettingRow label="默认时区" htmlFor={`${id}-tz`}>
          <select id={`${id}-tz`} className="input" value={form.timezone} disabled={!canEdit} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
            {TIMEZONES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </SettingRow>
        <SettingRow label="每周起始日" hint="影响日期选择器和「本周」统计" htmlFor={`${id}-week`}>
          <select id={`${id}-week`} className="input" value={form.weekStart} disabled={!canEdit} onChange={(e) => setForm({ ...form, weekStart: e.target.value === "0" ? "0" : "1" })}>
            <option value="1">周一</option>
            <option value="0">周日</option>
          </select>
        </SettingRow>
      </div>
      {canEdit ? (
        <div className="nv-srow-foot">
          <button type="submit" className="btn-primary nv-head-btn" disabled={!dirty || saving} aria-busy={saving || undefined}>
            {saving ? "保存中…" : "保存"}
          </button>
          {dirty ? (
            <button type="button" className="btn-ghost nv-head-btn" disabled={saving} onClick={() => setForm((v) => ({ ...initial, logo: v.logo }))}>
              还原
            </button>
          ) : null}
        </div>
      ) : (
        <p className="nv-set-hint nv-srow-foot">只有系统管理员可以修改。</p>
      )}
    </form>
  );
}
