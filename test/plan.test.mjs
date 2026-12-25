import assert from "node:assert/strict";
import test from "node:test";

import { buildLocalPlan, buildPlanMessages, extractDays, normalizeTasks, parsePlanOutput } from "../plan.mjs";

const NOW = new Date("2026-12-25T10:00:00.000Z");

test("extractDays：识别数字/中文/相对天", () => {
  assert.equal(extractDays("我三天后要考高数"), 3);
  assert.equal(extractDays("5天后考英语"), 5);
  assert.equal(extractDays("明天考试"), 1);
  assert.equal(extractDays("下周复习"), 7);
  assert.equal(extractDays("帮我复习高数"), 3);
  assert.equal(extractDays("20天后考试"), 14);
});

test("本地模板：3 天目标生成 4 项任务，截止时间落在 4 天内", () => {
  const plan = buildLocalPlan("三天后考高数", NOW);
  assert.equal(plan.source, "local");
  assert.equal(plan.days, 3);
  assert.equal(plan.tasks.length, 4);
  for (const task of plan.tasks) {
    assert.ok(task.title.length > 0 && task.title.length <= 100);
    assert.ok(["高", "中", "低"].includes(task.priority));
    const due = new Date(task.dueAt).getTime();
    assert.ok(due >= NOW.getTime());
    assert.ok(due <= NOW.getTime() + 5 * 24 * 60 * 60 * 1000);
  }
});

test("解析模型 JSON（带代码块围栏）并规范化任务", () => {
  const raw = "```json\n{\"tasks\":[{\"title\":\"复习极限\",\"dueAt\":\"2026-12-26T12:00:00.000Z\",\"priority\":\"高\",\"notes\":\"做5题\"},{\"title\":\"\",\"dueAt\":\"bad\"}]}\n```";
  const tasks = parsePlanOutput(raw, NOW);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].title, "复习极限");
  assert.equal(tasks[0].priority, "高");
});

test("模型返回非 JSON 或空数组时会被识别", () => {
  assert.throws(() => parsePlanOutput("我觉得你应该先复习极限", NOW));
  assert.equal(parsePlanOutput("{\"tasks\":[]}", NOW).length, 0);
});

test("normalizeTasks：非法优先级和过期时间会被兜底", () => {
  const tasks = normalizeTasks([
    { title: "旧任务", dueAt: "2020-01-01T00:00:00.000Z", priority: "紧急" },
    { title: "  空格  ", dueAt: "invalid", priority: "低", notes: "ok" },
  ], NOW);
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].priority, "中");
  assert.ok(new Date(tasks[0].dueAt).getTime() > NOW.getTime());
  assert.equal(tasks[1].title, "空格");
});

test("提示词包含目标与 JSON 要求", () => {
  const msgs = buildPlanMessages("三天后考高数", NOW);
  assert.equal(msgs[0].role, "system");
  assert.match(msgs[0].content, /tasks/);
  assert.match(msgs[1].content, /三天后考高数/);
});
