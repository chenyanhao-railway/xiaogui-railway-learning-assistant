import assert from "node:assert/strict";
import test from "node:test";

import { buildReminder, orderPending, taskUrgency } from "../reminder.mjs";

const HOUR = 60 * 60 * 1000;
const NOW = new Date("2026-12-25T10:00:00.000Z").getTime();
const iso = (offset) => new Date(NOW + offset).toISOString();

test("紧急度：逾期 3、24 小时内 2、其他 1", () => {
  assert.equal(taskUrgency({ dueAt: iso(-HOUR) }, NOW), 3);
  assert.equal(taskUrgency({ dueAt: iso(2 * HOUR) }, NOW), 2);
  assert.equal(taskUrgency({ dueAt: iso(72 * HOUR) }, NOW), 1);
  assert.equal(taskUrgency({}, NOW), 1);
});

test("排序：逾期 → 24h 内 → 高优先级 → 截止时间，已完成不参与", () => {
  const tasks = [
    { id: "later-high", title: "高优先后天", priority: "高", dueAt: iso(72 * HOUR), completed: false },
    { id: "soon", title: "明天到期", priority: "低", dueAt: iso(20 * HOUR), completed: false },
    { id: "overdue", title: "已逾期", priority: "低", dueAt: iso(-2 * HOUR), completed: false },
    { id: "done", title: "已完成", priority: "高", dueAt: iso(-5 * HOUR), completed: true },
    { id: "nodue-high", title: "无截止高", priority: "高", dueAt: null, completed: false },
    { id: "nodue-mid", title: "无截止中", priority: "中", dueAt: null, completed: false },
  ];
  const ordered = orderPending(tasks, NOW).map((t) => t.id);
  assert.deepEqual(ordered, ["overdue", "soon", "later-high", "nodue-high", "nodue-mid"]);
});

test("逾期提醒：单条与多条文案不同", () => {
  const one = buildReminder([{ id: "a", title: "复习极限", priority: "中", dueAt: iso(-3 * HOUR), completed: false }], NOW);
  assert.match(one.key, /^overdue:/);
  assert.match(one.text, /复习极限/);
  assert.match(one.text, /逾期/);

  const many = buildReminder([
    { id: "a", title: "复习极限", priority: "中", dueAt: iso(-3 * HOUR), completed: false },
    { id: "b", title: "背单词", priority: "中", dueAt: iso(-HOUR), completed: false },
  ], NOW);
  assert.match(many.title, /2 项任务已逾期/);
  assert.equal(many.stats.overdue, 2);
});

test("24 小时内到期 → soon；无截止高优先级 → high；其余 → next", () => {
  const soon = buildReminder([{ id: "s", title: "做练习题", priority: "高", dueAt: iso(10 * HOUR), completed: false }], NOW);
  assert.match(soon.key, /^soon:/);

  const high = buildReminder([{ id: "h", title: "整理笔记", priority: "高", dueAt: null, completed: false }], NOW);
  assert.match(high.key, /^high:/);

  const next = buildReminder([{ id: "n", title: "看网课", priority: "低", dueAt: iso(50 * HOUR), completed: false }], NOW);
  assert.match(next.key, /^next:/);
});

test("没有待办返回 null", () => {
  assert.equal(buildReminder([{ id: "x", title: "已完成", completed: true }], NOW), null);
  assert.equal(buildReminder([], NOW), null);
});
