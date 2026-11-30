"use client";

import { useEffect, useId, useState } from "react";
import { SettingRow } from "@/components/ui/SettingRow";
import { useToast } from "@/components/ui/Toast";

type Budget = {
  enterpriseId: string;
  enterpriseName: string;
  maxSteps: number;
  maxTokens: number;
  maxActive: number;
  ruleRunsPerDay: number;
  allowRules: boolean;
  runsToday: number;
  monthTokens: number;
  range: Record<"maxSteps" | "maxTokens" | "maxActive" | "ruleRunsPerDay", [number, number]>;
};
type Form = { maxSteps: string; maxTokens: string; maxActive: string; ruleRunsPerDay: string; allowRules: boolean };
const FIELDS: { key: "maxSteps" | "maxTokens" | "maxActive" | "ruleRunsPerDay"; label: string }[] = [
  { key: "maxSteps", label: "每个任务最多步数" },
  { key: "maxTokens", label: "每个任务最多 token" },
  { key: "maxActive", label: "每人同时进行的任务" },
  { key: "ruleRunsPerDay", label: "自动化规则每天最多运行（全企业）" },
];
const toForm = (b: Budget): Form => ({ maxSteps: String(b.maxSteps), maxTokens: String(b.maxTokens), maxActive: String(b.maxActive), ruleRunsPerDay: String(b.ruleRunsPerDay), allowRules: b.allowRules });

/** 模型管理 · 小围动手预算（T27 二期，Figma「81」105）：企业超管调整本企业的 Agent 上限 */
export function AgentBudgetCard({ enterpriseId }: { enterpriseId: string }) {
  const toast = useToast();
  const id = useId();
  const [b, setB] = useState<Budget | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`/api/ai/agent-budget?enterprise=${encodeURIComponent(enterpriseId)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d?.budget) return;
        setB(d.budget);
        setF(toForm(d.budget));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [enterpriseId]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!f || !b || busy || JSON.stringify(f) === JSON.stringify(toForm(b))) return;
    setBusy(true);
    try {
      const r = await fetch("/api/ai/agent-budget", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enterpriseId, ...Object.fromEntries(FIELDS.map((x) => [x.key, Number(f[x.key])])), allowRules: f.allowRules }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return toast.error(d.error || "保存失败");
      setB(d.budget);
      setF(toForm(d.budget));
      toast.success("已保存，新发起的任务按新预算执行");
    } finally {
      setBusy(false);
    }
  }

  if (!b || !f) return null;
  const dirty = JSON.stringify(f) !== JSON.stringify(toForm(b));
  return (
    <section className="nv-set-section" aria-labelledby={`${id}-h`}>
      <header>
        <h2 id={`${id}-h`}>小围动手预算 · {b.enterpriseName}</h2>
        <p>
          今天自动化规则已运行 {b.runsToday} / {b.ruleRunsPerDay} 次，本月动手用了 {b.monthTokens.toLocaleString()} token
        </p>
      </header>
      <form onSubmit={save} noValidate>
        <div className="nv-srows">
          {FIELDS.map((x) => (
            <SettingRow key={x.key} label={x.label} hint={`${b.range[x.key][0].toLocaleString()}～${b.range[x.key][1].toLocaleString()}`} htmlFor={`${id}-${x.key}`}>
              <input
                id={`${id}-${x.key}`}
                className="input nv-srow-num"
                type="number"
                inputMode="numeric"
                min={b.range[x.key][0]}
                max={b.range[x.key][1]}
                value={f[x.key]}
                onChange={(e) => setF({ ...f, [x.key]: e.target.value })}
              />
            </SettingRow>
          ))}
          <SettingRow label="允许成员建自动化规则">
            <label className="nv-switch">
              <input type="checkbox" checked={f.allowRules} aria-label="允许成员建自动化规则" onChange={(e) => setF({ ...f, allowRules: e.target.checked })} />
              <span aria-hidden="true" />
            </label>
          </SettingRow>
        </div>
        <div className="nv-srow-foot">
          <button type="submit" className="btn-primary nv-head-btn" disabled={!dirty || busy} aria-busy={busy || undefined}>
            {busy ? "保存中…" : "保存"}
          </button>
          {dirty ? (
            <button type="button" className="btn-ghost nv-head-btn" disabled={busy} onClick={() => setF(toForm(b))}>
              还原
            </button>
          ) : null}
        </div>
      </form>
    </section>
  );
}
