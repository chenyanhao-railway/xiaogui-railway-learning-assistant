// 间隔重复复习：把知识条目变成按天排期的复习卡。
// 规则完全本地、可解释：会了 → 等级 +1，下次间隔按 [1,3,7,14,30] 天；
// 不太熟 → 等级归零，当天可再次复习；不依赖模型或第三方库。

export const INTERVALS = [1, 3, 7, 14, 30];
export const LEVEL_NAMES = ["未学", "入门", "熟悉", "巩固", "掌握", "长期"];

const DAY = 24 * 60 * 60 * 1000;

/** 计算一次回答后的卡片状态。prev 可为 undefined（新卡）。 */
export function nextReview(prev, knew, now = new Date()) {
  const old = prev && typeof prev === "object" ? prev : {};
  const reviews = Number.isInteger(old.reviews) ? old.reviews : 0;
  const oldLevel = Number.isInteger(old.level) ? old.level : 0;
  let level;
  let streak;
  let dueAt;
  if (knew) {
    level = Math.min(oldLevel + 1, 5);
    streak = (Number.isInteger(old.streak) ? old.streak : 0) + 1;
    const days = INTERVALS[level - 1];
    dueAt = new Date(now.getTime() + days * DAY).toISOString();
  } else {
    level = 0;
    streak = 0;
    dueAt = now.toISOString(); // 当天就能再练
  }
  return {
    level,
    streak,
    dueAt,
    lastReviewedAt: now.toISOString(),
    lastResult: knew ? "knew" : "forgot",
    reviews: reviews + 1,
  };
}

/** 是否到期：从未学过，或 dueAt 已到。 */
export function isDue(card, now = new Date()) {
  if (!card || !Number.isInteger(card.level) || card.level < 1) return true;
  if (!card.dueAt) return true;
  const due = new Date(card.dueAt).getTime();
  return Number.isFinite(due) && due <= now.getTime();
}

function cardView(entry, record) {
  const card = record && typeof record === "object" ? record : { level: 0, streak: 0, reviews: 0, dueAt: null };
  return {
    id: entry.id,
    topic: entry.topic,
    title: entry.title,
    summary: entry.summary,
    points: entry.points,
    source: entry.source,
    needsVerification: Boolean(entry.needsVerification),
    level: Number.isInteger(card.level) ? card.level : 0,
    streak: Number.isInteger(card.streak) ? card.streak : 0,
    reviews: Number.isInteger(card.reviews) ? card.reviews : 0,
    dueAt: card.dueAt || null,
    lastReviewedAt: card.lastReviewedAt || null,
    lastResult: card.lastResult || null,
  };
}

/** 汇总复习视图：到期卡、掌握度、等级分布。 */
export function buildReviewView(knowledge, state, now = new Date()) {
  const records = state && state.reviewCards && typeof state.reviewCards === "object" ? state.reviewCards : {};
  const cards = knowledge.entries.map((entry) => cardView(entry, records[entry.id]));
  const due = cards.filter((card) => isDue(card, now));
  const levels = [0, 0, 0, 0, 0, 0];
  for (const card of cards) levels[Math.max(0, Math.min(5, card.level))] += 1;
  const reviewedCount = cards.filter((card) => card.level > 0).length;
  const masteredCount = cards.filter((card) => card.level >= 4).length;
  // 薄弱点：复习过但等级仍在 0~1 的主题，按等级低、复习次数多的优先
  const weakPoints = cards
    .filter((card) => card.reviews > 0 && card.level <= 1)
    .sort((a, b) => a.level - b.level || b.reviews - a.reviews)
    .slice(0, 3)
    .map((card) => ({ id: card.id, topic: card.topic, level: card.level }));
  return {
    now: now.toISOString(),
    total: cards.length,
    dueCount: due.length,
    reviewedCount,
    masteredCount,
    levels,
    levelNames: LEVEL_NAMES,
    intervals: INTERVALS,
    due,
    cards,
    weakPoints,
  };
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 生成 Markdown 周报（可下载/打印）。 */
export function buildReport(knowledge, state, now = new Date()) {
  const view = buildReviewView(knowledge, state, now);
  const tasks = Array.isArray(state?.tasks) ? state.tasks : [];
  const questions = Array.isArray(state?.knowledgeQuestions) ? state.knowledgeQuestions : [];
  const weekAgo = now.getTime() - 7 * DAY;
  const doneWeek = tasks.filter((t) => t.completed && t.completedAt && new Date(t.completedAt).getTime() >= weekAgo).length;
  const pending = tasks.filter((t) => !t.completed).length;
  const lines = [];
  lines.push(`# 小轨学习周报（${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}）`);
  lines.push("");
  lines.push("## 近 7 天");
  lines.push("");
  lines.push(`- 已完成任务：${doneWeek}`);
  lines.push(`- 待完成任务：${pending}`);
  lines.push(`- 待核实问题：${questions.filter((q) => !q.verified).length}（已核实 ${questions.filter((q) => q.verified).length}）`);
  lines.push("");
  lines.push("## 知识掌握");
  lines.push("");
  lines.push(`已学过 ${view.reviewedCount} / ${view.total}，其中掌握（等级≥4）：${view.masteredCount}；今日到期 ${view.dueCount} 张。`);
  lines.push("");
  lines.push("| 主题 | 等级 | 已复习次数 | 下次复习 |");
  lines.push("|---|---:|---:|---|");
  for (const card of view.cards) {
    lines.push(`| ${card.topic} | ${LEVEL_NAMES[card.level]} | ${card.reviews} | ${card.level ? fmtDate(card.dueAt) : "未学"} |`);
  }
  lines.push("");
  lines.push("## 今日建议");
  lines.push("");
  if (view.dueCount > 0) {
    lines.push(`1. 先复习 ${view.dueCount} 张到期卡片（${view.due.slice(0, 3).map((c) => c.topic).join("、")}${view.dueCount > 3 ? " 等" : ""}）。`);
  } else {
    lines.push("1. 今日没有到期卡片，可以补充一条新的待核实问题。");
  }
  if (pending > 0) lines.push(`2. 还有 ${pending} 项待完成任务。`);
  lines.push("");
  lines.push("> 本报告仅用于个人学习记录；线路工知识以课程、正式规章和教师确认信息为准。");
  return lines.join("\n");
}
