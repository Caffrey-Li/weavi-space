"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { DOC_SECRET_LEVELS } from "@pm-collab/core/shared/constants";
import { useToast } from "@/components/ui/Toast";

/** 11-29 文档密级标签：L1 个人 / L2 组织 / L3 保密 / L4 绝密；能编辑的人点开改（只能选自己看得到的级别，创建人四级都能选） */
export function DocSecretChip({ pageId, level, canEdit, allowed }: { pageId: string; level: number; canEdit: boolean; allowed: number[] }) {
  const router = useRouter();
  const toast = useToast();
  const [cur, setCur] = useState(level);
  const [busy, setBusy] = useState(false);
  const lv = DOC_SECRET_LEVELS.find((x) => x.level === cur) || DOC_SECRET_LEVELS[1];
  const chip = (
    <>
      {cur >= 3 ? <Lock size={11} aria-hidden="true" /> : null}
      {lv.code} {lv.label}
    </>
  );
  if (!canEdit)
    return (
      <span className={`doc-chip doc-secret lv-${cur}`} title={lv.hint}>
        {chip}
      </span>
    );
  return (
    <label className={`doc-chip doc-secret is-edit lv-${cur}`} title={`密级：${lv.hint}（点击修改）`}>
      {chip}
      <select
        aria-label="文档密级"
        value={cur}
        disabled={busy}
        onChange={async (e) => {
          const v = Number(e.target.value);
          const prev = cur;
          setCur(v);
          setBusy(true);
          const r = await fetch(`/api/docs/pages/${pageId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secretLevel: v }) });
          const j = (await r.json().catch(() => ({}))) as { error?: string };
          setBusy(false);
          if (!r.ok) {
            setCur(prev);
            toast.error(j.error || "修改失败");
            return;
          }
          toast.success(`密级已改为 ${DOC_SECRET_LEVELS.find((x) => x.level === v)?.code}`);
          router.refresh();
        }}
      >
        {DOC_SECRET_LEVELS.map((x) => (
          <option key={x.level} value={x.level} disabled={!allowed.includes(x.level)}>
            {x.code} {x.label} · {x.level >= 3 ? (x.level === 3 ? "创建人 + 有保密权限的人" : "创建人 + 有绝密权限的人") : "空间成员可见"}
          </option>
        ))}
      </select>
    </label>
  );
}
