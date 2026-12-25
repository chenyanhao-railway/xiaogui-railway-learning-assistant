import assert from "node:assert/strict";
import test from "node:test";

import { buildReport, buildReviewView, isDue, nextReview } from "../review.mjs";

const NOW = new Date("2026-12-25T08:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

test("会了：等级递增，间隔按 1/3/7 天排期", () => {
  const first = nextReview(undefined, true, NOW);
  assert.equal(first.level, 1);
  assert.equal(first.dueAt, new Date(NOW.getTime() + 1 * DAY).toISOString());

  const second = nextReview(first, true, NOW);
  assert.equal(second.level, 2);
  assert.equal(second.dueAt, new Date(NOW.getTime() + 3 * DAY).toISOString());

  const third = nextReview(second, true, NOW);
  assert.equal(third.level, 3);
  assert.equal(third.dueAt, new Date(NOW.getTime() + 7 * DAY).toISOString());
});

test("不太熟：等级归零、当天再练", () => {
  const learned = nextReview(undefined, true, NOW);
  const forgot = nextReview(learned, false, NOW);
  assert.equal(forgot.level, 0);
  assert.equal(forgot.streak, 0);
  assert.equal(forgot.dueAt, NOW.toISOString());
  assert.equal(forgot.reviews, 2);
});

test("到期判断：未学为到期，已学未到期不算", () => {
  const fresh = nextReview(undefined, true, NOW);
  assert.equal(isDue(undefined, NOW), true);
  assert.equal(isDue(fresh, NOW), false);
  assert.equal(isDue(fresh, new Date(NOW.getTime() + 2 * DAY)), true);
});

const stubKnowledge = {
  entries: [
    { id: "a", topic: "线路巡检", title: "A", summary: "s", points: ["p"], source: "卡A", needsVerification: true },
    { id: "b", topic: "冬季作业", title: "B", summary: "s", points: ["p"], source: "卡B", needsVerification: false },
  ],
};

test("复习视图：14 类统计逻辑（此处 2 条）正确", () => {
  const state = {
    reviewCards: {
      a: nextReview(undefined, true, new Date(NOW.getTime() - 5 * DAY)),
      b: nextReview(undefined, true, NOW),
    },
  };
  const view = buildReviewView(stubKnowledge, state, NOW);
  assert.equal(view.total, 2);
  assert.equal(view.reviewedCount, 2);
  assert.equal(view.masteredCount, 0);
  assert.equal(view.dueCount, 1);
  assert.equal(view.due[0].id, "a");
  assert.equal(view.due[0].level, 1);
});

test("周报包含任务、掌握度与今日建议", () => {
  const state = {
    tasks: [{ completed: false }],
    knowledgeQuestions: [{ verified: false }, { verified: true }],
    reviewCards: {},
  };
  const md = buildReport(stubKnowledge, state, NOW);
  assert.match(md, /小轨学习周报/);
  assert.match(md, /待核实问题：1（已核实 1）/);
  assert.match(md, /今日到期 2 张/);
  assert.match(md, /今日建议/);
});

test("薄弱点：复习过且等级<=1 的卡片会被列出，最多 3 个", () => {
  const state = {
    reviewCards: {
      a: { level: 0, streak: 0, reviews: 2, dueAt: NOW.toISOString(), lastResult: "forgot" },
      b: { level: 1, streak: 1, reviews: 1, dueAt: NOW.toISOString(), lastResult: "knew" },
    },
  };
  const view = buildReviewView(stubKnowledge, state, NOW);
  assert.equal(view.weakPoints.length, 2);
  assert.equal(view.weakPoints[0].id, "a");
  assert.equal(view.weakPoints[0].level, 0);
});
