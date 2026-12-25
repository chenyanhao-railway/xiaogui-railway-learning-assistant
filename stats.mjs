// 学习数据：全部从真实任务/复习记录推导，不做模拟数据。
// 输出：今日完成、累计完成率、逾期、7 天每日完成、到期复习与一条“今日建议”。

function dateKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  const pad = (v) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function buildStats(state, reviewView, now = new Date()) {
  const tasks = Array.isArray(state?.tasks) ? state.tasks : [];
  const completed = tasks.filter((t) => t && t.completed);
  const pending = tasks.filter((t) => t && !t.completed);
  const todayKey = dateKey(now);
  const todayCompleted = completed.filter((t) => t.completedAt && dateKey(t.completedAt) === todayKey).length;
  const todayDue = pending.filter((t) => t.dueAt && dateKey(t.dueAt) === todayKey).length;
  const overdue = pending.filter((t) => t.dueAt && new Date(t.dueAt).getTime() < now.getTime()).length;
  const completionRate = tasks.length ? Math.round((completed.length / tasks.length) * 100) : 0;

  const last7 = [];
  for (let i = 6; i >= 0; i -= 1) {
    const day = new Date(now);
    day.setDate(day.getDate() - i);
    const key = dateKey(day);
    const pad = (v) => String(v).padStart(2, "0");
    last7.push({
      date: key,
      label: `${pad(day.getMonth() + 1)}-${pad(day.getDate())}`,
      completed: completed.filter((t) => t.completedAt && dateKey(t.completedAt) === key).length,
    });
  }

  const dueReview = Number.isFinite(reviewView?.dueCount) ? reviewView.dueCount : 0;
  const mastered = Number.isFinite(reviewView?.masteredCount) ? reviewView.masteredCount : 0;
  const reviewTotal = Number.isFinite(reviewView?.total) ? reviewView.total : 0;

  const focusSessions = Array.isArray(state?.focusSessions) ? state.focusSessions : [];
  const todayFocus = focusSessions.filter((session) => session?.at && dateKey(session.at) === todayKey);
  const todayFocusMinutes = todayFocus.reduce((sum, session) => sum + (Number(session.minutes) || 0), 0);
  const totalFocusMinutes = focusSessions.reduce((sum, session) => sum + (Number(session.minutes) || 0), 0);

  let suggestion;
  if (overdue > 0) {
    suggestion = `有 ${overdue} 项任务逾期，先处理最紧急的一项；可以在任务卡片里调整截止时间，不要只改计划不行动。`;
  } else if (dueReview > 0) {
    suggestion = `今天有 ${dueReview} 张复习卡到期，先花 5 分钟过一遍，再开始任务。`;
  } else if (todayDue > 0) {
    suggestion = `今天有 ${todayDue} 项任务到期，建议先完成其中最容易开始的一项。`;
  } else if (tasks.length === 0) {
    suggestion = "还没有学习任务。可以在“AI 拆解学习目标”输入一个目标，生成 3 天计划试试。";
  } else if (pending.length === 0) {
    suggestion = "待办都完成了。可以加一条待核实问题，或者给下周定一个新目标。";
  } else {
    suggestion = `已完成 ${completed.length}/${tasks.length}（${completionRate}%）。按当前优先级继续推进一项即可。`;
  }

  return {
    generatedAt: now.toISOString(),
    today: { completed: todayCompleted, due: todayDue },
    totals: { tasks: tasks.length, completed: completed.length, pending: pending.length, overdue, completionRate },
    last7,
    review: { total: reviewTotal, mastered, due: dueReview },
    focus: { todayMinutes: todayFocusMinutes, todaySessions: todayFocus.length, totalMinutes: totalFocusMinutes },
    suggestion,
  };
}
