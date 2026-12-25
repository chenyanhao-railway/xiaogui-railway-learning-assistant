import assert from "node:assert/strict";
import test from "node:test";

import { buildStats } from "../stats.mjs";

const NOW = new Date("2026-12-25T10:00:00.000Z");
const HOUR = 60 * 60 * 1000;

test("统计来自真实记录：今日完成、完成率、逾期与 7 天曲线", () => {
  const state = {
    tasks: [
      { id: "1", title: "今天完成", completed: true, completedAt: new Date(NOW.getTime() - HOUR).toISOString() },
      { id: "2", title: "昨天完成", completed: true, completedAt: new Date(NOW.getTime() - 30 * HOUR).toISOString() },
      { id: "3", title: "逾期未完成", completed: false, dueAt: new Date(NOW.getTime() - 2 * HOUR).toISOString() },
      { id: "4", title: "未来待办", completed: false, dueAt: new Date(NOW.getTime() + 30 * HOUR).toISOString() },
    ],
  };
  const stats = buildStats(state, { dueCount: 2, masteredCount: 1, total: 14 }, NOW);
  assert.equal(stats.today.completed, 1);
  assert.equal(stats.totals.tasks, 4);
  assert.equal(stats.totals.completed, 2);
  assert.equal(stats.totals.pending, 2);
  assert.equal(stats.totals.overdue, 1);
  assert.equal(stats.totals.completionRate, 50);
  assert.equal(stats.last7.length, 7);
  assert.equal(stats.last7[6].completed, 1);
  assert.equal(stats.last7[5].completed, 1);
  assert.equal(stats.review.due, 2);
  assert.match(stats.suggestion, /逾期/);
});

test("空任务时给出引导而不是报错", () => {
  const stats = buildStats({ tasks: [] }, { dueCount: 0, masteredCount: 0, total: 0 }, NOW);
  assert.equal(stats.totals.tasks, 0);
  assert.equal(stats.totals.completionRate, 0);
  assert.match(stats.suggestion, /AI 拆解学习目标/);
});

test("没有逾期但有待办时，建议根据到期任务给出", () => {
  const state = {
    tasks: [{ id: "1", title: "今天晚些到期", completed: false, dueAt: new Date(NOW.getTime() + 2 * HOUR).toISOString() }],
  };
  const stats = buildStats(state, { dueCount: 0 }, NOW);
  assert.match(stats.suggestion, /到期/);
});

test("专注记录计入今日专注时长与次数", () => {
  const state = {
    tasks: [],
    focusSessions: [
      { minutes: 25, taskTitle: "复习", at: NOW.toISOString() },
      { minutes: 15, taskTitle: "复习", at: new Date(NOW.getTime() - 30 * HOUR).toISOString() },
    ],
  };
  const stats = buildStats(state, { dueCount: 0, masteredCount: 0, total: 0 }, NOW);
  assert.equal(stats.focus.todayMinutes, 25);
  assert.equal(stats.focus.todaySessions, 1);
  assert.equal(stats.focus.totalMinutes, 40);
});
