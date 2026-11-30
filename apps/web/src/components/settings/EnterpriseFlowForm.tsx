"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { REQ_STATUS, STAGE_GROUP_LABEL } from "@/lib/constants";
import { useToast } from "@/components/ui/Toast";
import { useConfirm } from "@/components/ui/Confirm";
import { DEFAULT_MODE_OPTIONS, FLOW_LABEL_MAX, FLOW_MODES, GATE_DEFS, GATE_STAGES, WIP_MAX, WIP_STATUSES, flowStatusLabel, labelConflict, type EnterpriseFlow, type GateKey, type ModeOptions } from "@pm-collab/core/shared/flow-config-shared";

type Data = {
  enterpriseId: string | null;
  enterprises: { id: string; name: string }[];
  flow?: EnterpriseFlow;
  systemHidden?: string[];
  locked?: string[];
  counts?: Record<string, number>;
  overrides?: { projectId: string; name: string; hidden: string[]; reviewRequired: boolean | null }[];
  canEdit: boolean;
  error?: string;
};

const ALL = REQ_STATUS.map((s) => s.key as string);

/** T41 企业研发流程：停用状态、改显示名称、是否必须评审、项目能否覆盖。系统超管可切换企业，企业超管只看本企业 */
export function EnterpriseFlowForm() {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [ent, setEnt] = useState<string>("");
  const [data, setData] = useState<Data | null>(null);
  const [v, setV] = useState<EnterpriseFlow | null>(null);
  const [migrate, setMigrate] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [positions, setPositions] = useState<{ key: string; name: string }[]>([]);
  useEffect(() => {
    fetch("/api/positions", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { positions?: { key: string; name: string }[] }) => setPositions(d.positions || []))
      .catch(() => setPositions([]));
  }, []);

  async function load(id: string) {
    setError("");
    const res = await fetch(`/api/flow/enterprise${id ? `?enterpriseId=${encodeURIComponent(id)}` : ""}`, { cache: "no-store" }).catch(() => null);
    const d = res ? ((await res.json().catch(() => null)) as Data | null) : null;
    if (!res?.ok || !d) return setError(d?.error || "读取失败，请刷新重试");
    setData(d);
    setEnt(d.enterpriseId || "");
    setV(d.flow ? { ...d.flow, hidden: [...d.flow.hidden], labels: { ...d.flow.labels } } : null);
    setMigrate({});
  }
  useEffect(() => {
    void load("");
  }, []);

  if (!data) return <div className="nv-set">{error ? <p className="nv-set-error">{error}</p> : <p className="nv-set-hint">正在读取…</p>}</div>;

  const head = (
    <div className="nv-set-title">
      <h1>研发流程</h1>
      <p>项目可以在企业允许的范围内单独调整。</p>
    </div>
  );
  if (!data.enterpriseId || !v || !data.flow) {
    return (
      <div className="nv-set">
        {head}
        <p className="nv-set-hint">{data.enterprises.length ? "请选择企业" : "当前账号不属于任何企业；没有企业的项目使用下方的系统默认阶段，不强制评审。"}</p>
      </div>
    );
  }

  const sys = data.systemHidden || [];
  const enabled = ALL.filter((k) => !sys.includes(k) && !v.hidden.includes(k));
  const needMove = v.hidden.filter((s) => !data.flow!.hidden.includes(s) && (data.counts?.[s] || 0) > 0);
  const target = (s: string) => migrate[s] || ALL.slice(ALL.indexOf(s) + 1).find((k) => enabled.includes(k) && k !== "cancelled") || enabled[0];
  const dirty = JSON.stringify(v) !== JSON.stringify(data.flow);
  const conflict = labelConflict(v.labels);
  const ro = !data.canEdit || busy;

  async function save() {
    if (!v || busy || !dirty || conflict) return;
    const moves = needMove.map((s) => ({ from: s, to: target(s), n: data!.counts?.[s] || 0 }));
    if (moves.length) {
      const ok = await confirm({
        title: "停用状态并迁移需求？",
        body: moves.map((m) => `「${flowStatusLabel(m.from, v.labels)}」的 ${m.n} 条需求会改为「${flowStatusLabel(m.to, v.labels)}」`).join("；") + "。每条都会记一条动态。",
        confirmLabel: "停用并迁移",
      });
      if (!ok) return;
    }
    setBusy(true);
    setError("");
    const res = await fetch("/api/flow/enterprise", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enterpriseId: data!.enterpriseId, ...v, migrate: Object.fromEntries(moves.map((m) => [m.from, m.to])) }),
    }).catch(() => null);
    const d = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) return setError((d as { error?: string }).error || "保存失败，请重试");
    const n = ((d as { migrated?: { count: number }[] }).migrated || []).reduce((a, m) => a + m.count, 0);
    toast.success(n ? `已保存，${n} 条需求已迁移` : "已保存研发流程");
    await load(data!.enterpriseId!);
    router.refresh();
  }

  const set = (patch: Partial<EnterpriseFlow>) => setV((x) => (x ? { ...x, ...patch } : x));

  return (
    <div className="nv-set">
      {head}
      {data.enterprises.length <= 1 ? (
        <p className="mb-4 text-sm text-nv-text-secondary">企业：{data.enterprises.find((e) => e.id === ent)?.name || "本企业"}</p>
      ) : (
        <label className="mb-4 flex items-center gap-2 text-sm">
          企业
          <select className="input w-auto" value={ent} disabled={busy} onChange={(e) => void load(e.target.value)}>
            {data.enterprises.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {error || conflict ? (
        <div role="alert" className="banner-error mb-4" tabIndex={-1}>
          {error || conflict}
        </div>
      ) : null}

      <section className="mb-6 space-y-2" aria-labelledby="ef-mode">
        <h2 id="ef-mode" className="text-base font-medium text-nv-text-primary">研发模式</h2>
        <div className="nv-flow-modes" role="radiogroup" aria-labelledby="ef-mode">
          {FLOW_MODES.map((m) => (
            <button key={m.key} type="button" role="radio" aria-checked={v.mode === m.key} className={v.mode === m.key ? "is-on" : ""} disabled={ro} onClick={() => set({ mode: m.key })}>
              <b>{m.label}</b>
              <span>{m.desc}</span>
            </button>
          ))}
        </div>
        <ModeSettings v={v} ro={ro} set={set} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.allowProjectMode} disabled={ro} onChange={(e) => set({ allowProjectMode: e.target.checked })} />
          允许项目自己选研发模式、开关设计环节
        </label>
      </section>

      <section className="mb-6 space-y-2" aria-labelledby="ef-design">
        <h2 id="ef-design" className="text-base font-medium text-nv-text-primary">设计环节</h2>
        <p className="nv-set-hint">在「{flowStatusLabel("req_done", v.labels)}」和「{flowStatusLabel("dev_todo", v.labels)}」之间多一个状态，没有 UI 设计稿的需求先进入这一步。</p>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={v.designStage} disabled={ro || sys.includes("req_design")} onChange={(e) => set({ designStage: e.target.checked })} />
            启用设计环节
          </label>
          <label className="flex items-center gap-2">
            显示名称
            <input
              className="input w-32"
              value={v.labels.req_design ?? ""}
              placeholder="设计中"
              maxLength={FLOW_LABEL_MAX}
              disabled={ro || !v.designStage}
              onChange={(e) => {
                const labels = { ...v.labels };
                const t = e.target.value;
                if (t.trim() && t.trim() !== "设计中") labels.req_design = t;
                else delete labels.req_design;
                set({ labels });
              }}
            />
          </label>
          {data.canEdit && data.counts?.req_design ? <span className="nv-stage-count">{data.counts.req_design} 条需求在这一步</span> : null}
        </div>
      </section>

      <section className="mb-6 space-y-2" aria-labelledby="ef-gates">
        <h2 id="ef-gates" className="text-base font-medium text-nv-text-primary">关卡</h2>
        <p className="nv-set-hint">改状态时检查，不满足会直接提示。</p>
        <div className="nv-gate-table">
          {GATE_STAGES.filter((g) => g.key !== "design" || v.designStage).map((g) => (
            <div key={g.key} className="nv-gate-row">
              <b>{g.label}</b>
              <div>
                {GATE_DEFS.filter((d) => d.stage === g.key).map((d) => (
                  <label key={d.key}>
                    <input
                      type="checkbox"
                      checked={v.gates.includes(d.key)}
                      disabled={ro}
                      onChange={(e) => set({ gates: e.target.checked ? [...v.gates, d.key] : v.gates.filter((x: GateKey) => x !== d.key) })}
                    />
                    {d.label}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.allowProjectGates} disabled={ro} onChange={(e) => set({ allowProjectGates: e.target.checked })} />
          允许项目在此基础上再加关卡（不能去掉企业勾选的）
        </label>
      </section>

      <section className="mb-6 space-y-2" aria-labelledby="ef-review">
        <h2 id="ef-review" className="text-base font-medium text-nv-text-primary">需求评审</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.reviewRequired} disabled={ro} onChange={(e) => set({ reviewRequired: e.target.checked })} />
          需求必须评审通过，才能从需求阶段进入开发 / 测试 / 上线
        </label>
        {v.reviewRequired ? (
          <div className="nv-flow-reviewers">
            <span className="text-sm">默认评审人（按岗位，至少选一个）：项目里属于这些岗位的成员都要参加评审</span>
            <div className="nv-flow-roles">
              {positions.map((p) => (
                <label key={p.key} className="flex items-center gap-1 text-sm">
                  <input type="checkbox" checked={(v.reviewerRoles || []).includes(p.key)} disabled={ro} onChange={(e) => set({ reviewerRoles: e.target.checked ? [...(v.reviewerRoles || []), p.key] : (v.reviewerRoles || []).filter((x) => x !== p.key) })} />
                  {p.name}
                </label>
              ))}
            </div>
            {!(v.reviewerRoles || []).length ? <p className="nv-set-hint is-warn">启用需求评审必须选评审岗位，否则保存不了。</p> : null}
          </div>
        ) : null}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.allowProjectReview} disabled={ro} onChange={(e) => set({ allowProjectReview: e.target.checked })} />
          允许项目单独开关评审、指定评审人
        </label>
        <p className="nv-set-hint">评审在需求详情或主需求文档里发起；全部通过后需求自动进入「{flowStatusLabel("req_done", v.labels)}」。</p>
      </section>

      <section className="mb-4 space-y-2" aria-labelledby="ef-stages">
        <h2 id="ef-stages" className="text-base font-medium text-nv-text-primary">状态</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.allowProjectStages} disabled={ro} onChange={(e) => set({ allowProjectStages: e.target.checked })} />
          允许项目在此基础上再停用状态
        </label>
        <ul className="nv-stage-list" aria-label="企业状态">
          {REQ_STATUS.filter((s) => s.key !== "req_design").map((s) => {
            const key = s.key as string;
            const bySystem = sys.includes(key);
            const locked = (data.locked || []).includes(key);
            const on = !bySystem && !v.hidden.includes(key);
            return (
              <li key={key} className={on ? "" : "is-off"}>
                <label className="nv-stage-check">
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={ro || locked || bySystem}
                    onChange={(e) => set({ hidden: e.target.checked ? v.hidden.filter((x) => x !== key) : [...v.hidden, key] })}
                  />
                  <span className="nv-stage-group w-16 shrink-0">{STAGE_GROUP_LABEL[s.stage]}</span>
                </label>
                <input
                  className="input w-40"
                  value={v.labels[key] ?? ""}
                  placeholder={s.label}
                  maxLength={FLOW_LABEL_MAX}
                  disabled={ro}
                  aria-label={`「${s.label}」的显示名称`}
                  onChange={(e) => {
                    const labels = { ...v.labels };
                    const t = e.target.value;
                    if (t.trim() && t.trim() !== s.label) labels[key] = t;
                    else delete labels[key];
                    set({ labels });
                  }}
                />
                <span className="flex-1" />
                {locked ? <span className="nv-tag is-dot is-neutral">必须保留</span> : bySystem ? <span className="nv-tag is-dot is-neutral">系统已停用</span> : null}
                {needMove.includes(key) ? (
                  <span className="nv-stage-move">
                    {data.counts?.[key]} 条需求迁移到
                    <select className="input" value={target(key)} aria-label={`「${flowStatusLabel(key, v.labels)}」的需求迁移到`} onChange={(e) => setMigrate((m) => ({ ...m, [key]: e.target.value }))}>
                      {enabled.map((k) => (
                        <option key={k} value={k}>
                          {flowStatusLabel(k, v.labels)}
                        </option>
                      ))}
                    </select>
                  </span>
                ) : null}
                {data.canEdit ? <span className="nv-stage-count">{data.counts?.[key] || 0} 条</span> : null}
              </li>
            );
          })}
        </ul>
        <p className="nv-set-hint">留空用默认名称，最多 {FLOW_LABEL_MAX} 个字；只影响界面显示。</p>
      </section>

      {data.canEdit ? (
        <div className="nv-stage-ops">
          <button type="button" className="btn-primary nv-head-btn" disabled={!dirty || busy || Boolean(conflict)} aria-busy={busy || undefined} onClick={() => void save()}>
            {busy ? "保存中…" : "保存"}
          </button>
          {dirty ? (
            <button type="button" className="btn-ghost nv-head-btn" disabled={busy} onClick={() => (setV({ ...data.flow!, hidden: [...data.flow!.hidden], labels: { ...data.flow!.labels } }), setMigrate({}))}>
              还原
            </button>
          ) : null}
        </div>
      ) : (
        <p className="nv-set-hint">只有企业超管可以修改企业流程</p>
      )}

      {data.overrides?.length ? (
        <section className="mt-6 space-y-2" aria-labelledby="ef-overrides">
          <h2 id="ef-overrides" className="text-base font-medium text-nv-text-primary">单独设置过的项目</h2>
          <ul className="space-y-1 text-sm">
            {data.overrides.map((o) => (
              <li key={o.projectId}>
                <a className="text-link" href={`/projects/${o.projectId}`}>
                  {o.name}
                </a>
                <span className="text-nv-text-secondary">
                  {" "}
                  · {o.reviewRequired === null ? "评审跟随企业" : o.reviewRequired ? "必须评审" : "不强制评审"}
                  {o.hidden.length ? ` · 另停用 ${o.hidden.map((k) => flowStatusLabel(k, v.labels)).join("、")}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** 11-29 当前选中模式自己的设置：每种模式的配置项不一样，只显示选中的那一种 */
function ModeSettings({ v, ro, set }: { v: EnterpriseFlow; ro: boolean; set: (p: Partial<EnterpriseFlow>) => void }) {
  const o: ModeOptions = v.modeOptions || DEFAULT_MODE_OPTIONS;
  const put = <K extends keyof ModeOptions>(k: K, patch: Partial<ModeOptions[K]>) => set({ modeOptions: { ...o, [k]: { ...o[k], ...patch } } });
  const label = FLOW_MODES.find((m) => m.key === v.mode)?.label;
  return (
    <div className="nv-flow-modeset" aria-label={`「${label}」的设置`}>
      <p className="nv-flow-modeset-title">「{label}」的设置</p>
      {v.mode === "kanban" ? (
        <>
          <p className="nv-set-hint">在制品上限：一个项目里某个状态最多同时有多少条需求，满了就不能再拖进去。留空 = 不限。</p>
          <div className="flex flex-wrap gap-4 text-sm">
            {WIP_STATUSES.map((st) => (
              <label key={st} className="flex items-center gap-2">
                「{flowStatusLabel(st, v.labels)}」最多
                <input
                  className="input w-20"
                  type="number"
                  min={1}
                  max={WIP_MAX}
                  value={o.kanban.wip[st] ?? ""}
                  placeholder="不限"
                  disabled={ro}
                  onChange={(e) => {
                    const n = Math.floor(Number(e.target.value));
                    const wip = { ...o.kanban.wip };
                    if (e.target.value && n > 0) wip[st] = Math.min(n, WIP_MAX);
                    else delete wip[st];
                    put("kanban", { wip });
                  }}
                />
                条
              </label>
            ))}
          </div>
        </>
      ) : v.mode === "scrum" ? (
        <div className="flex flex-col gap-2 text-sm">
          <label className="flex items-center gap-2">
            迭代周期
            <select className="input w-auto" value={o.scrum.weeks} disabled={ro} onChange={(e) => put("scrum", { weeks: Number(e.target.value) })}>
              {[1, 2, 3, 4].map((w) => (
                <option key={w} value={w}>
                  {w} 周
                </option>
              ))}
            </select>
            <span className="nv-set-hint">新建迭代时默认的长度，单个迭代仍可改日期</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={o.scrum.boardCurrentOnly} disabled={ro} onChange={(e) => put("scrum", { boardCurrentOnly: e.target.checked })} />
            看板默认只看进行中的迭代（可以切到「全部」）
          </label>
          <div className="flex flex-wrap items-center gap-3" role="radiogroup" aria-label="迭代结束时未完成的需求">
            迭代结束时未完成的需求
            <label className="flex items-center gap-1">
              <input type="radio" name="ef-carry" checked={o.scrum.carryOver === "next"} disabled={ro} onChange={() => put("scrum", { carryOver: "next" })} />
              挪到下一期
            </label>
            <label className="flex items-center gap-1">
              <input type="radio" name="ef-carry" checked={o.scrum.carryOver === "backlog"} disabled={ro} onChange={() => put("scrum", { carryOver: "backlog" })} />
              放回待规划
            </label>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={o.phase.noSkip} disabled={ro} onChange={(e) => put("phase", { noSkip: e.target.checked })} />
            不能跳阶段：需求要依次经过 需求 → 开发 → 测试 → 上线，不能从需求直接拖到测试
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={o.phase.wholeProject} disabled={ro} onChange={(e) => put("phase", { wholeProject: e.target.checked })} />
            整体推进：项目里所有需求都完成上一阶段，才能有需求进入下一阶段
          </label>
          <p className="nv-set-hint">项目概览会显示 需求确认 / 开发完成 / 测试完成 / 上线 各里程碑的进度和计划日期（取该阶段任务的最晚截止）。</p>
        </div>
      )}
    </div>
  );
}
