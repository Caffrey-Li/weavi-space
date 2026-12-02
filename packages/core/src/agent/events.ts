/**
 * 小围 Agent 任务进度进程内事件总线：
 * loop.ts 在步骤新增、状态流转、计划更新、挂起或结束时广播 taskId，
 * SSE 路由（/api/ai/agent/[id]/stream）订阅后毫秒级推送最新任务视图，替代 1.5s 轮询。
 */
type Listener = () => void;

const listeners = new Map<string, Set<Listener>>();

export function subscribeTask(taskId: string, fn: Listener): () => void {
  let set = listeners.get(taskId);
  if (!set) {
    set = new Set();
    listeners.set(taskId, set);
  }
  set.add(fn);
  return () => {
    const cur = listeners.get(taskId);
    if (!cur) return;
    cur.delete(fn);
    if (cur.size === 0) listeners.delete(taskId);
  };
}

export function emitTaskUpdate(taskId: string) {
  const set = listeners.get(taskId);
  if (!set || set.size === 0) return;
  for (const fn of Array.from(set)) {
    try {
      fn();
    } catch {
      // 单个连接回调异常不影响其他订阅者
    }
  }
}
