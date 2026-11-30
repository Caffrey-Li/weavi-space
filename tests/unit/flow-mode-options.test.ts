import { describe, expect, it } from "vitest";
import { DEFAULT_MODE_OPTIONS, modeSummary, parseModeOptions, skippedStage, wholeProjectFloor } from "@pm-collab/core/shared/flow-config-shared";
import { parseOrgSyncSettings } from "@pm-collab/core/orgs/feishu-sync";

describe("11-29 研发模式各自的设置", () => {
  it("没配置 = 默认值；坏数据按默认", () => {
    expect(parseModeOptions("")).toEqual(DEFAULT_MODE_OPTIONS);
    expect(parseModeOptions("{坏")).toEqual(DEFAULT_MODE_OPTIONS);
  });
  it("在制品上限只留两个进行中状态、正整数，超过上限截断", () => {
    const o = parseModeOptions({ kanban: { wip: { dev_in_progress: "5", test_in_progress: 0, online: 3 } } });
    expect(o.kanban.wip).toEqual({ dev_in_progress: 5 });
    expect(parseModeOptions({ kanban: { wip: { dev_in_progress: 5000 } } }).kanban.wip.dev_in_progress).toBe(999);
  });
  it("Scrum 迭代周期 1–4 周，其他按 2 周", () => {
    expect(parseModeOptions({ scrum: { weeks: 3, boardCurrentOnly: false, carryOver: "backlog" } }).scrum).toEqual({ weeks: 3, boardCurrentOnly: false, carryOver: "backlog" });
    expect(parseModeOptions({ scrum: { weeks: 9 } }).scrum.weeks).toBe(2);
  });
  it("不能跳阶段：跨过整段才算", () => {
    expect(skippedStage("req_done", "test_todo")).toBe("开发");
    expect(skippedStage("req_done", "online")).toBe("开发");
    expect(skippedStage("dev_done", "online")).toBe("测试");
    expect(skippedStage("req_done", "dev_todo")).toBeNull();
    expect(skippedStage("test_done", "req_done")).toBeNull();
    expect(skippedStage("req_done", "cancelled")).toBeNull();
  });
  it("整体推进：进入下一段前其他需求要到的状态", () => {
    expect(wholeProjectFloor("req_done", "dev_todo")).toEqual({ stage: "需求", floor: "req_done" });
    expect(wholeProjectFloor("dev_done", "test_todo")).toEqual({ stage: "开发", floor: "dev_done" });
    expect(wholeProjectFloor("test_done", "online")).toEqual({ stage: "测试", floor: "test_done" });
    expect(wholeProjectFloor("dev_todo", "dev_in_progress")).toBeNull();
  });
  it("一句话说明", () => {
    expect(modeSummary("kanban", parseModeOptions({ kanban: { wip: { dev_in_progress: 4 } } }))).toContain("最多 4 条");
    expect(modeSummary("scrum", DEFAULT_MODE_OPTIONS)).toContain("2 周");
  });
});

describe("11-29 飞书组织同步配置", () => {
  it("默认关闭自动同步、凌晨 2 点", () => {
    expect(parseOrgSyncSettings(null)).toEqual({ options: { createUsers: false, moveUsers: false, deactivate: false }, auto: "off", hour: 2 });
  });
  it("只认 daily 和 0–23 点", () => {
    expect(parseOrgSyncSettings(JSON.stringify({ auto: "daily", hour: 23, options: { createUsers: true } }))).toEqual({ options: { createUsers: true, moveUsers: false, deactivate: false }, auto: "daily", hour: 23 });
    expect(parseOrgSyncSettings(JSON.stringify({ auto: "hourly", hour: 30 }))).toMatchObject({ auto: "off", hour: 2 });
  });
});
