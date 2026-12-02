"use client";

import { useEffect, useState } from "react";
import { MODEL_STRENGTHS_KEY, modelStrengths } from "@pm-collab/core/shared/model-strengths";

/**
 * 12-01：模型擅长能力的显示（设置 · 我的模型、企业模型，以及 AI 对话 / 需求交付的模型选择）。
 * 开关存在浏览器里，默认打开；任一处切换后同一浏览器里所有位置同步。
 */
const EVT = "pm-model-strengths-change";
function read() {
  try {
    return window.localStorage.getItem(MODEL_STRENGTHS_KEY) !== "0";
  } catch {
    return true;
  }
}

export function useShowStrengths(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState(true);
  useEffect(() => {
    setOn(read());
    const sync = () => setOn(read());
    window.addEventListener(EVT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const set = (v: boolean) => {
    try {
      window.localStorage.setItem(MODEL_STRENGTHS_KEY, v ? "1" : "0");
    } catch {
      /* 存不了就只在本页生效 */
    }
    setOn(v);
    window.dispatchEvent(new Event(EVT));
  };
  return [on, set];
}

/** 一行标签 + 说明；认不出的模型或开关关闭时不渲染 */
export function StrengthTags({ model, compact = false, force }: { model: string; compact?: boolean; force?: boolean }) {
  const [on] = useShowStrengths();
  const s = modelStrengths(model);
  if (!s || !(force ?? on)) return null;
  return (
    <span className={`nv-mstr${compact ? " is-compact" : ""}`} title={s.summary}>
      {s.tags.map((t) => (
        <i key={t}>{t}</i>
      ))}
      {compact ? null : <em>{s.summary}</em>}
    </span>
  );
}

/** 设置页上的开关 */
export function StrengthsToggle() {
  const [on, set] = useShowStrengths();
  return (
    <label className="nv-mstr-toggle">
      <input type="checkbox" role="switch" checked={on} onChange={(e) => set(e.target.checked)} />
      <span>显示模型擅长的工作（代码编写、界面设计、视频制作等）</span>
    </label>
  );
}
