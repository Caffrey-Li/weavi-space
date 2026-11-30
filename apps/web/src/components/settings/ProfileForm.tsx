"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/Avatar";
import { useToast } from "@/components/ui/Toast";
import { SettingRow } from "@/components/ui/SettingRow";

const ACCEPT = "image/jpeg,image/png,image/webp,image/gif";
const MAX_BYTES = 2 * 1024 * 1024;

/** 设置 · 账号 · 资料：一行一项（11-28 参考 ChatGPT 设置）。头像选图即上传、姓名可改；账号 / 岗位 / 角色只读 */
export function ProfileForm({
  name: initialName,
  avatarUrl,
  account,
  jobRole,
  globalRole,
}: {
  name: string;
  avatarUrl?: string | null;
  account: string;
  jobRole: string;
  globalRole: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState<"" | "avatar" | "remove" | "save">("");
  const [error, setError] = useState("");

  async function upload(f: File) {
    setError("");
    if (!ACCEPT.split(",").includes(f.type)) return setError("仅支持 JPG、PNG、WebP、GIF 格式");
    if (f.size > MAX_BYTES) return setError("图片不能超过 2MB");
    setBusy("avatar");
    try {
      const fd = new FormData();
      fd.append("file", f);
      const res = await fetch("/api/auth/avatar", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setError(data.error || "上传失败");
      toast.success("头像已更新");
      router.refresh();
    } catch {
      setError("网络错误，请稍后重试");
    } finally {
      setBusy("");
      if (file.current) file.current.value = "";
    }
  }

  async function remove() {
    setError("");
    setBusy("remove");
    try {
      const res = await fetch("/api/auth/avatar", { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setError(data.error || "移除失败");
      toast.success("已移除头像");
      router.refresh();
    } catch {
      setError("网络错误，请稍后重试");
    } finally {
      setBusy("");
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim() === initialName) return;
    if (!name.trim()) return setError("姓名不能为空");
    setError("");
    setBusy("save");
    try {
      const res = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setError(data.error || "保存失败");
      toast.success("资料已保存");
      router.refresh();
    } catch {
      setError("网络错误，请稍后重试");
    } finally {
      setBusy("");
    }
  }

  const dirty = name.trim() !== initialName;
  return (
    <>
      <SettingRow label="头像" hint="JPG、PNG、WebP、GIF，不超过 2MB">
        <Avatar name={initialName} src={avatarUrl} size={36} />
        <input ref={file} type="file" accept={ACCEPT} hidden onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
        {avatarUrl ? (
          <button type="button" className="btn-ghost nv-head-btn" disabled={Boolean(busy)} onClick={() => void remove()}>
            {busy === "remove" ? "移除中…" : "移除"}
          </button>
        ) : null}
        <button type="button" className="btn-secondary nv-head-btn" disabled={Boolean(busy)} onClick={() => file.current?.click()}>
          {busy === "avatar" ? "上传中…" : "更换"}
        </button>
      </SettingRow>
      <SettingRow label="姓名" htmlFor={`${id}-name`}>
        <form className="nv-srow-inline" onSubmit={save}>
          <input id={`${id}-name`} className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          {dirty ? (
            <button type="submit" className="btn-primary nv-head-btn" disabled={Boolean(busy)}>
              {busy === "save" ? "保存中…" : "保存"}
            </button>
          ) : null}
        </form>
      </SettingRow>
      {error ? (
        <p className="nv-srow-err" role="alert">
          {error}
        </p>
      ) : null}
      <SettingRow label="账号">
        <span className="nv-srow-val">{account}</span>
      </SettingRow>
      <SettingRow label="岗位">
        <span className="nv-srow-val">{jobRole}</span>
      </SettingRow>
      <SettingRow label="角色">
        <span className="nv-srow-val">{globalRole}</span>
      </SettingRow>
    </>
  );
}
