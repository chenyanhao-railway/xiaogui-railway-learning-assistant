// 学习目标 → 任务拆解（模型 + 本地模板回退）。
// 这里只负责“生成建议”，写入任务必须由用户确认后走 /api/tasks/batch。

const DAY = 24 * 60 * 60 * 1000;
const CN_NUM = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function chineseNumber(text) {
  if (!text) return NaN;
  if (text === "十") return 10;
  if (text.includes("十")) {
    const [head, tail] = text.split("十");
    return (head ? CN_NUM[head] : 1) * 10 + (tail ? CN_NUM[tail] : 0);
  }
  return CN_NUM[text];
}

/** 从目标文本里估算“还有几天”，默认 3 天。 */
export function extractDays(goal) {
  const text = String(goal || "");
  const numeric = text.match(/(\d+)\s*天/);
  if (numeric) return Math.min(14, Math.max(1, Number(numeric[1])));
  const chinese = text.match(/([一二两三四五六七八九十]+)\s*天/);
  if (chinese) {
    const value = chineseNumber(chinese[1]);
    if (Number.isFinite(value) && value > 0) return Math.min(14, Math.max(1, value));
  }
  if (/明天|明早|明晚/.test(text)) return 1;
  if (/后天/.test(text)) return 2;
  if (/下周|一周|这周|本周/.test(text)) return 7;
  return 3;
}

function atDay(now, daysFromNow, hour = 20) {
  const date = new Date(now);
  date.setDate(date.getDate() + daysFromNow);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
}

function cleanGoal(goal) {
  const text = String(goal || "").trim();
  // 取第一句作为任务标题的基干，避免“三天后考高数，帮我安排复习”整句进标题
  const first = text.split(/[，,。;；!！?？]/)[0].trim();
  return (first || text).slice(0, 100) || "学习目标";
}

/**
 * 本地模板：不依赖模型，保证断网/未配置密钥也能生成一份可用的三日计划。
 * 任务按“框架 → 练习 → 错题 → 自测”分布，截止时间落在目标日期前后。
 */
export function buildLocalPlan(goal, now = new Date()) {
  const g = cleanGoal(goal);
  const days = extractDays(g);
  const steps = [];
  if (days === 1) {
    steps.push(["梳理「" + g + "」的知识框架与重点", 0]);
    steps.push(["限时自测：" + g + "，并整理错题", 1]);
  } else if (days === 2) {
    steps.push(["梳理「" + g + "」的知识框架与重点", 0]);
    steps.push(["基础题练习：" + g, 1]);
    steps.push(["错题回顾 + 限时自测", 2]);
  } else {
    steps.push(["梳理「" + g + "」的知识框架与重点", 0]);
    steps.push(["基础题练习：" + g, Math.max(1, Math.floor(days / 3))]);
    steps.push(["错题回顾：整理易混点与错题", Math.max(2, Math.ceil((days * 2) / 3))]);
    steps.push(["限时自测：" + g + "，查漏补缺", days]);
  }
  const tasks = steps.map(([title, offset], index) => ({
    title: title.slice(0, 100),
    dueAt: atDay(now, offset),
    priority: offset >= days ? "高" : index === 0 ? "中" : "中",
    notes: `本地模板生成（按目标 ${days} 天排期），请按课程进度调整；不替代教师安排。`,
  }));
  return {
    goal: g,
    days,
    source: "local",
    summary: `按「${g}」估算了 ${days} 天的学习安排，共 ${tasks.length} 项；确认后再写入任务列表。`,
    tasks,
  };
}

/** 把模型返回的 JSON 解析成任务数组；解析失败抛错，由调用方回退本地模板。 */
export function parsePlanOutput(raw, now = new Date()) {
  let text = String(raw || "").trim();
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const startObj = text.indexOf("{");
  const startArr = text.indexOf("[");
  let start = -1;
  if (startObj >= 0 && (startArr < 0 || startObj < startArr)) start = startObj;
  else start = startArr;
  if (start < 0) throw new Error("模型没有返回 JSON");
  const slice = text.slice(start);
  let data;
  try {
    data = JSON.parse(slice);
  } catch {
    // 尝试截取到最后一个 } 或 ]
    const endObj = slice.lastIndexOf("}");
    const endArr = slice.lastIndexOf("]");
    const endIdx = Math.max(endObj, endArr);
    if (endIdx < 0) throw new Error("模型 JSON 解析失败");
    data = JSON.parse(slice.slice(0, endIdx + 1));
  }
  const list = Array.isArray(data) ? data : Array.isArray(data?.tasks) ? data.tasks : [];
  return normalizeTasks(list, now);
}

/** 严格校验并规整任务（最多 8 条）。 */
export function normalizeTasks(list, now = new Date()) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list.slice(0, 8)) {
    if (!item || typeof item !== "object") continue;
    const title = String(item.title || "").trim().slice(0, 100);
    if (!title) continue;
    let due = item.dueAt ? new Date(item.dueAt) : null;
    if (!due || Number.isNaN(due.getTime())) {
      // 没给有效截止时间：默认排到 2 天后
      due = new Date(now.getTime() + 2 * DAY);
      due.setHours(20, 0, 0, 0);
    } else if (due.getTime() < now.getTime() - DAY || due.getTime() > now.getTime() + 30 * DAY) {
      due = new Date(now.getTime() + 2 * DAY);
      due.setHours(20, 0, 0, 0);
    }
    const priority = ["高", "中", "低"].includes(item.priority) ? item.priority : "中";
    const notes = String(item.notes || "").trim().slice(0, 300);
    out.push({ title, dueAt: due.toISOString(), priority, notes });
  }
  return out;
}

/** 生成发给模型的 system/user 消息。 */
export function buildPlanMessages(goal, now = new Date()) {
  const g = cleanGoal(goal);
  return [
    {
      role: "system",
      content:
        "你是学习计划助手。根据用户的学习目标和当前时间，把目标拆成 3 到 6 个具体、可执行、可检查的学习任务。" +
        "只输出 JSON，不要输出解释或 Markdown 代码块。格式：{\"tasks\":[{\"title\":\"任务名\",\"dueAt\":\"ISO 8601 时间\",\"priority\":\"高|中|低\",\"notes\":\"一句说明\"}]}。" +
        "要求：dueAt 现在之后、目标日期之前；priority 只能是 高/中/低；title 不超过 40 字；notes 不超过 80 字；不要编造用户经历，不生成作业参数或危险指令，不替代课程和教师安排。",
    },
    {
      role: "user",
      content: `当前时间：${now.toISOString()}。学习目标：${g}`,
    },
  ];
}
