"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { FeishuSetupGuide, isFeishuSetupError } from "./FeishuSetupGuide";
import { LinkModal, type FieldDef, type LinkView } from "./LinkModal";

type Target = "requirement" | "bug";
type Meta = { fields: FieldDef[]; bugFields: FieldDef[]; links: (LinkView & { id: string })[] };

/**
 * 需求池 / Bug 列表功能区的「同步云表格」：直接打开「新建表格连接」（引导式：先贴链接读通，再展开导入设置和字段对应），
 * 保存后立即从飞书拉取，结果刷新在当前页面。粘贴的表格已经连接过时直接同步那个连接。
 * 读取时报「没有配置飞书应用」才弹配置指引。已有连接的回写、自动同步在「设置 › 云表格」里管理。
 */
export function BatchSyncButton({ target, projectId, className = "btn-secondary nv-head-btn" }: { target: Target; projectId?: string; className?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [loading, setLoading] = useState(false);
  const [guide, setGuide] = useState(false);
  const [syncing, setSyncing] = useState(false);

  async function open() {
    if (loading) return;
    setLoading(true);
    const r = await fetch("/api/feishu-tables", { cache: "no-store" }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    setLoading(false);
    if (!r?.ok) return toast.error(d.error || "读取失败");
    setMeta({ fields: d.fields || [], bugFields: d.bugFields || [], links: d.links || [] });
  }

  async function pull(id: string, name: string) {
    setMeta(null);
    setSyncing(true);
    toast.success(`正在从飞书拉取「${name}」…`);
    const res = await fetch(`/api/feishu-tables/${id}/sync`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ direction: "pull", apply: true }) });
    const d = await res.json().catch(() => ({}));
    setSyncing(false);
    if (!res.ok) {
      if (isFeishuSetupError(d.error)) return setGuide(true);
      return toast.error(d.error || "同步失败");
    }
    toast.success(d.message || "同步完成");
    router.refresh();
  }

  return (
    <>
      <button type="button" className={className} onClick={() => void open()} disabled={loading || syncing} aria-busy={loading || syncing || undefined}>
        <RefreshCw size={14} aria-hidden="true" />
        {syncing ? "同步中…" : "同步云表格"}
      </button>
      {meta ? (
        <LinkModal
          fieldsByTarget={{ requirement: meta.fields, bug: meta.bugFields }}
          link={null}
          preset={{ target, projectId }}
          existing={meta.links}
          onClose={() => setMeta(null)}
          onNeedSetup={() => (setMeta(null), setGuide(true))}
          onSyncExisting={(id, name) => void pull(id, name)}
          onSaved={(name, id) => {
            if (id) void pull(id, name);
            else setMeta(null);
          }}
        />
      ) : null}
      <FeishuSetupGuide open={guide} onClose={() => setGuide(false)} reason="还没有配置飞书应用，暂时不能同步飞书云表格。" />
    </>
  );
}
