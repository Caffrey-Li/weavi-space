"use client";

import { useEffect, useRef, useState } from "react";
import { projectTone } from "@/lib/project-tone";

export { projectTone };

/** 项目图标：首字母方块，Nova 色板实底 + 白字 */

export function ProjectIcon({
  name,
  src,
  size = 36,
  className = "",
}: {
  name: string;
  src?: string | null;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => {
    // 服务端渲染的图片可能在页面水合前就加载失败，onError 错过了：挂载后再看一眼
    const el = img.current;
    setFailed(Boolean(el && el.complete && el.naturalWidth === 0));
  }, [src]);

  const letter = (name || "?").slice(0, 1).toUpperCase();
  const show = Boolean(src) && !failed;

  if (show) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        ref={img}
        src={src!}
        alt={name}
        title={name}
        width={size}
        height={size}
        className={`inline-block shrink-0 rounded-lg object-cover ${className}`}
        style={{ width: size, height: size }}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <span
      title={name}
      className={`inline-flex shrink-0 items-center justify-center font-semibold text-white ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.5)),
        borderRadius: size <= 24 ? "var(--nv-radius-xs)" : "var(--nv-radius-md)",
        background: projectTone(name),
      }}
    >
      {letter}
    </span>
  );
}
