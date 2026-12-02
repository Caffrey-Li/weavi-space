import { afterEach, describe, expect, it, vi } from "vitest";
import { chatOnce, modelHttpError, modelNetworkError } from "@pm-collab/core/ai/providers";

describe("模型报错提示（12-01）", () => {
  it("按状态码给出明确提示，并保留厂商原文", () => {
    expect(modelHttpError(401, "Invalid API key").message).toMatch(/^模型 API Key 无效.*Invalid API key/);
    expect(modelHttpError(402, "Insufficient Balance").message).toContain("余额");
    expect(modelHttpError(400, "Insufficient balance").message).toContain("余额");
    expect(modelHttpError(429, "rate limit").message).toContain("太频繁");
    expect(modelHttpError(503, "").message).toBe("模型服务暂时不可用，请稍后重试或换个模型（HTTP 503）");
    expect(modelHttpError(400, "max_tokens is too large").message).toContain("max_tokens");
  });
  it("网络错误按原因提示", () => {
    expect(modelNetworkError(Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } })).message).toContain("找不到模型服务的地址");
    expect(modelNetworkError(new TypeError("fetch failed")).message).toBe("连不上模型服务，请检查网络和接口地址");
  });
});

describe("防重复计费：只有连接没建立时才重试", () => {
  afterEach(() => vi.unstubAllGlobals());
  const cred = { provider: "openai", apiKey: "k" };
  it("连接中途断开不重试，直接给出提示", async () => {
    const fetchMock = vi.fn().mockRejectedValue(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(chatOnce(cred, "gpt-x", "sys", [{ role: "user", content: "hi" }])).rejects.toThrow("连接中途断开");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
