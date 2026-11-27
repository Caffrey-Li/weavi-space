import { describe, expect, it } from "vitest";
import { parseLoginLinks } from "@pm-collab/core/shared/login-links";

/** 11-25 登录页额外入口：只认 http(s) 和站内路径，最多 3 项 */
describe("parseLoginLinks", () => {
  it("解析名称、地址、说明", () => {
    expect(parseLoginLinks("A 版本|http://localhost:3103/login|独立版本;B|https://b.example.com")).toEqual([
      { label: "A 版本", url: "http://localhost:3103/login", note: "独立版本" },
      { label: "B", url: "https://b.example.com", note: "" },
    ]);
  });
  it("拒绝危险或不完整的地址", () => {
    expect(parseLoginLinks("x|javascript:alert(1)\ny|//evil.com\nz|\n|https://a.com")).toEqual([]);
    expect(parseLoginLinks(undefined)).toEqual([]);
  });
  it("最多 3 项", () => {
    expect(parseLoginLinks("a|/a;b|/b;c|/c;d|/d")).toHaveLength(3);
  });
});
