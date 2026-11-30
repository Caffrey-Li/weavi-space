"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileText } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { CloudDocFormModal } from "./CloudDocFormModal";
import { FeishuSetupGuide, isFeishuSetupError } from "./FeishuSetupGuide";

type Target = "requirement" | "bug";

/**
 * 需求池 / Bug 列表功能区的「同步云文档」：直接打开「添加云文档」表单（导入方式预选建成需求 / Bug，在项目里预选本项目空间），
 * 保存后立即同步一次。没配置飞书应用时（保存时检查，或同步时接口报错）弹出配置指引。已有连接在「设置 › 云表格 › 云文档」里管理。
 */
export function CloudDocSyncButton({ target, projectId, className = "btn-secondary nv-head-btn" }: { target: Target; projectId?: string; className?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [existing, setExisting] = useState<{ id: string; name: string; url: string }[]>([]);
  const [guide, setGuide] = useState(false);

  async function openForm() {
    setOpen(true);
    const r = await fetch("/api/cloud-docs", { cache: "no-store" }).catch(() => null);
    const d = r?.ok ? await r.json().catch(() => ({})) : {};
    setExisting(d.links || []);
  }

  async function syncNew(id: string) {
    const res = await fetch(`/api/cloud-docs/${id}/sync`, { method: "POST" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (isFeishuSetupError(d.error)) return setGuide(true);
      return toast.error(`已添加，但同步失败：${d.error || "未知错误"}`);
    }
    const made = target === "bug" ? `建 Bug ${d.bugs || 0} 个` : `建需求 ${d.requirements || 0} 条`;
    toast.success(`同步完成：导入 ${d.created + d.updated} 篇，${made}`);
    router.refresh();
  }

  return (
    <>
      <button type="button" className={className} onClick={() => void openForm()}>
        <FileText size={14} aria-hidden="true" />
        同步云文档
      </button>
      {open ? (
        <CloudDocFormModal
          editing={null}
          preset={{ importAs: target, spaceId: projectId }}
          onClose={() => setOpen(false)}
          onSaved={(d) => {
            setOpen(false);
            if (d?.id) {
              toast.success("已添加，正在同步…");
              void syncNew(d.id);
            }
          }}
          onNeedSetup={() => (setOpen(false), setGuide(true))}
          existing={existing}
          onSyncExisting={(id, name) => {
            setOpen(false);
            toast.success(`正在同步「${name}」…`);
            void syncNew(id);
          }}
        />
      ) : null}
      <FeishuSetupGuide open={guide} onClose={() => setGuide(false)} reason="还没有配置飞书应用，暂时不能同步飞书云文档。" />
    </>
  );
}
