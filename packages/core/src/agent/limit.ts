/**
 * 12-01 安全：并行执行工具调用时限制并发，避免模型一次吐出几十个调用把数据库连接池和模型额度打满。
 */
export const MAX_PARALLEL_TOOLS = 6;
/** 一批工具调用里最多派几个研究子代理（每个子代理自己还会调模型和工具） */
export const MAX_SUBAGENTS_PER_BATCH = 3;
/** 一批工具调用最多执行多少个，多出来的直接回「太多了」 */
export const MAX_CALLS_PER_BATCH = 16;

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}
