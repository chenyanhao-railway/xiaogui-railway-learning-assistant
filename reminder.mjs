// 主动学习决策：把任务列表变成“现在该提醒什么”的建议。
// 紧急度口径与前端 pendingTasks() 一致：3 逾期、2 24 小时内、1 其他；
// 同级再按优先级（高→中→低）与截止时间排序。纯函数，不读写状态。

export const PRIORITY_RANK = { 高: 0, 中: 1, 低: 2 };
const HOUR = 60 * 60 * 1000;

export function taskUrgency(task, now = Date.now()) {
  if (!task.dueAt) return 1;
  const due = new Date(task.dueAt).getTime();
  if (!Number.isFinite(due)) return 1;
  if (due < now) return 3;
  if (due - now <= 24 * HOUR) return 2;
  return 1;
}

export function orderPending(tasks, now = Date.now()) {
  return (Array.isArray(tasks) ? tasks : [])
    .filter((task) => task && !task.completed)
    .sort((a, b) => {
      const urgencyDiff = taskUrgency(b, now) - taskUrgency(a, now);
      if (urgencyDiff !== 0) return urgencyDiff;
      const priorityDiff = (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1);
      if (priorityDiff !== 0) return priorityDiff;
      const aTime = a.dueAt ? new Date(a.dueAt).getTime() : Infinity;
      const bTime = b.dueAt ? new Date(b.dueAt).getTime() : Infinity;
      return aTime - bTime;
    });
}

function durationText(ms) {
  const minutes = Math.max(1, Math.round(Math.abs(ms) / 60000));
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} 小时`;
  return `${Math.round(hours / 24)} 天`;
}

function dueLabel(dueAt) {
  const date = new Date(dueAt);
  if (Number.isNaN(date.getTime())) return "截止时间";
  const pad = (v) => String(v).padStart(2, "0");
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * 生成此刻最合适的一条提醒。
 * 返回 null 表示没有待办；否则 {key, title, text, stats}。
 * key 用于前端去重：同一情况不反复刷同一句。
 */
export function buildReminder(tasks, now = Date.now()) {
  const pending = orderPending(tasks, now);
  if (pending.length === 0) return null;
  const overdue = pending.filter((task) => taskUrgency(task, now) === 3);
  const soon = pending.filter((task) => taskUrgency(task, now) === 2);
  const high = pending.filter((task) => task.priority === "高");
  const top = pending[0];
  const stats = {
    pending: pending.length,
    overdue: overdue.length,
    soon: soon.length,
    high: high.length,
  };

  if (overdue.length > 0) {
    const late = durationText(now - new Date(top.dueAt).getTime());
    if (overdue.length > 1) {
      return {
        key: `overdue:${top.id}`,
        title: `${overdue.length} 项任务已逾期`,
        text: `有 ${overdue.length} 项任务已逾期，最紧急的是「${top.title}」（已超过 ${late}）。建议先做 10 分钟最小步骤，或在任务卡片里调整截止时间。`,
        stats,
      };
    }
    return {
      key: `overdue:${top.id}`,
      title: "任务已逾期",
      text: `「${top.title}」已逾期 ${late}。先判断是继续完成还是重新安排，再做 10 分钟最小步骤。`,
      stats,
    };
  }

  if (soon.length > 0) {
    const left = durationText(new Date(top.dueAt).getTime() - now);
    return {
      key: `soon:${top.id}`,
      title: "一天内到期",
      text: `「${top.title}」将在 ${dueLabel(top.dueAt)} 到期（还有 ${left}）。建议先完成一个最小步骤，别等到最后一刻。`,
      stats,
    };
  }

  if (high.length > 0) {
    return {
      key: `high:${top.id}`,
      title: "高优先级任务",
      text: `「${top.title}」是高优先级任务，还没有到期压力。建议给它定一个具体时间，从一个最小步骤开始。`,
      stats,
    };
  }

  return {
    key: `next:${top.id}`,
    title: "下一步",
    text: `下一项建议从「${top.title}」开始。要不要先做 25 分钟？`,
    stats,
  };
}
