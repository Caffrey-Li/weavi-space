import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { ensureAgent } from "@/lib/agent-runner";
import { getTask } from "@pm-collab/core/agent/service";
import { subscribeTask } from "@pm-collab/core/agent/events";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

// 12-01 安全：每人同时最多 MAX_PER_USER 条推送连接，每条最长 MAX_LIFE_MS（自建部署 maxDuration 不生效，靠这里兜底）；
// 到时关闭后前端自动改用轮询，登录失效后轮询会拿到 401，不会一直推下去
const MAX_PER_USER = 12;
const MAX_LIFE_MS = 5 * 60_000;
const g = globalThis as unknown as { __agentSse?: Map<string, number> };
const open = (g.__agentSse ??= new Map<string, number>());

/** SSE 实时推送小围 Agent 任务进度（替代 1.5s 轮询）；任务进入终态或等待确认时推送最后一条后自动关闭 */
export async function GET(req: Request, ctx: Ctx) {
  ensureAgent();
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const { id } = await ctx.params;

  const initial = await getTask(session, id);
  if (initial.init?.status && initial.init.status >= 400) {
    return NextResponse.json(initial.body, initial.init);
  }

  if ((open.get(session.id) || 0) >= MAX_PER_USER) return NextResponse.json({ error: "实时连接太多，请关闭一些页面后重试" }, { status: 429 });
  open.set(session.id, (open.get(session.id) || 0) + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const n = (open.get(session.id) || 1) - 1;
    if (n > 0) open.set(session.id, n);
    else open.delete(session.id);
  };

  const enc = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let sending = false;
      let dirty = false;

      const close = () => {
        if (closed) return;
        closed = true;
        cleanup?.();
        cleanup = null;
        try {
          controller.close();
        } catch {
          // 流已关闭
        }
      };

      const push = (payload: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          close();
        }
      };

      const flush = async () => {
        if (closed) return;
        if (sending) {
          dirty = true;
          return;
        }
        sending = true;
        try {
          do {
            dirty = false;
            const res = await getTask(session, id);
            if (closed) return;
            if (res.init?.status && res.init.status >= 400) {
              close();
              return;
            }
            const task = (res.body as { task?: { status?: string } }).task;
            if (task) {
              push({ task });
              if (!["queued", "running"].includes(String(task.status))) {
                close();
                return;
              }
            }
          } while (dirty && !closed);
        } finally {
          sending = false;
        }
      };

      let debounceTimer: ReturnType<typeof setTimeout> | null = null;
      const unsub = subscribeTask(id, () => {
        if (closed || debounceTimer) return;
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          void flush();
        }, 80);
      });
      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(": ping\n\n"));
        } catch {
          close();
        }
      }, 15_000);
      const onAbort = () => close();
      req.signal.addEventListener("abort", onAbort, { once: true });
      const lifetime = setTimeout(() => close(), MAX_LIFE_MS);

      cleanup = () => {
        unsub();
        if (debounceTimer) clearTimeout(debounceTimer);
        clearInterval(heartbeat);
        clearTimeout(lifetime);
        req.signal.removeEventListener("abort", onAbort);
        release();
      };

      // 建连后立即推送首帧；若仍在进行中，再触发一次 flush 核对建连瞬间是否有遗漏的状态变更
      const initTask = (initial.body as { task?: { status?: string } }).task;
      if (initTask) {
        push({ task: initTask });
        if (!["queued", "running"].includes(String(initTask.status))) close();
        else void flush();
      }
    },
    cancel() {
      cleanup?.();
      cleanup = null;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
