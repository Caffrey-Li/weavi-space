import { describe, expect, it } from "vitest";
import { isReqSectionKey, slipDays, slipText } from "@pm-collab/core/shared/req-sections-shared";

describe("需求资料 · 计划偏差（11-29）", () => {
  it("只认四类资料", () => {
    expect(isReqSectionKey("doc")).toBe(true);
    expect(isReqSectionKey("design")).toBe(true);
    expect(isReqSectionKey("report")).toBe(false);
  });
  it("完成的按实际结束日算", () => {
    expect(slipDays("2026-11-10", "2026-11-09")).toBe(-1);
    expect(slipDays("2026-11-10", "2026-11-13")).toBe(3);
    expect(slipDays("2026-11-10", "2026-11-10")).toBe(0);
  });
  it("没完成的按今天，只算已经超期的", () => {
    expect(slipDays("2026-12-02", null, "2026-11-29")).toBeNull();
    expect(slipDays("2026-11-20", null, "2026-11-29")).toBe(9);
    expect(slipDays(null, "2026-11-29")).toBeNull();
  });
  it("文字", () => {
    expect(slipText(3, true).text).toBe("延期 3 天");
    expect(slipText(3, false).text).toBe("已超 3 天");
    expect(slipText(-2, true).text).toBe("提前 2 天");
    expect(slipText(0, true).tone).toBe("ok");
    expect(slipText(null, false).text).toBe("—");
  });
});
