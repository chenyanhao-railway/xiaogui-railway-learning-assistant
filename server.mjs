import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { compose, loadKnowledge, retrieve } from "./knowledge.mjs";
import { buildReport, buildReviewView, nextReview } from "./review.mjs";
import { buildLocalPlan, buildPlanMessages, normalizeTasks, parsePlanOutput } from "./plan.mjs";
import { buildReminder } from "./reminder.mjs";
import { buildStats } from "./stats.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_FILE =
  process.env.ASSISTANT_DATA_FILE || path.join(ROOT, "data.json");
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "127.0.0.1";

// 知识库在启动时加载一次并常驻内存，避免每个请求都读盘。
const knowledge = await loadKnowledge();
// 强命中说明用户问的是具体知识点，优先于“今天/任务”这类泛词。
const KNOWLEDGE_STRONG_SCORE = 6;
const KNOWLEDGE_WEAK_SCORE = 3;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function localDateAt(daysFromToday, hour, minute = 0) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
}

function defaultKnowledgeQuestions() {
  return [
    {
      id: crypto.randomUUID(),
      text: "线路巡检记录中，哪些信息需要向老师核实？",
      source: "线路巡检学习卡",
      verified: false,
      createdAt: new Date().toISOString(),
      verifiedAt: null,
    },
    {
      id: crypto.randomUUID(),
      text: "冬季作业穿戴要求的正式文件来源是什么？",
      source: "冬季作业学习卡",
      verified: false,
      createdAt: new Date().toISOString(),
      verifiedAt: null,
    },
  ];
}

function defaultState() {
  return {
    tasks: [
      {
        id: crypto.randomUUID(),
        title: "整理线路巡检观察要点",
        dueAt: localDateAt(0, 19, 0),
        priority: "高",
        notes: "整理三项观察内容和一个待向老师核实的问题。",
        completed: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: crypto.randomUUID(),
        title: "复习起道拨道与线路平顺",
        dueAt: localDateAt(1, 20, 0),
        priority: "中",
        notes: "用自己的话解释术语，并标注资料来源。",
        completed: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: crypto.randomUUID(),
        title: "整理冬季钢轨脆断风险卡",
        dueAt: localDateAt(2, 12, 0),
        priority: "高",
        notes: "记录零下30度作业的穿戴要求和安全边界。",
        completed: false,
        createdAt: new Date().toISOString(),
      },
    ],
    knowledgeQuestions: defaultKnowledgeQuestions(),
  };
}

function normalizeState(value) {
  const state = value && typeof value === "object" ? value : {};
  if (!Array.isArray(state.tasks)) state.tasks = [];
  if (!Array.isArray(state.knowledgeQuestions)) {
    state.knowledgeQuestions = defaultKnowledgeQuestions();
  }
  if (
    !state.reviewCards ||
    typeof state.reviewCards !== "object" ||
    Array.isArray(state.reviewCards)
  ) {
    state.reviewCards = {};
  }
  if (!Array.isArray(state.focusSessions)) state.focusSessions = [];
  return state;
}

async function readState() {
  try {
    return normalizeState(JSON.parse(await fs.readFile(DATA_FILE, "utf8")));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const initial = normalizeState(defaultState());
    await writeState(initial);
    return initial;
  }
}

async function writeState(state) {
  const temporary = `${DATA_FILE}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(state, null, 2), "utf8");
  await fs.rename(temporary, DATA_FILE);
}

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  response.end(body);
}

async function readJsonBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 64 * 1024) {
      throw new Error("请求内容超过 64 KB");
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function cleanText(value, maxLength = 200) {
  return String(value ?? "")
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, maxLength);
}

function orderedPending(tasks) {
  return tasks
    .filter((task) => !task.completed)
    .sort((a, b) => {
      const aTime = a.dueAt ? new Date(a.dueAt).getTime() : Infinity;
      const bTime = b.dueAt ? new Date(b.dueAt).getTime() : Infinity;
      return aTime - bTime;
    });
}

function taskSummary(tasks) {
  const pending = orderedPending(tasks);
  if (pending.length === 0) {
    return "目前没有待完成的学习任务。";
  }
  const text = pending
    .slice(0, 4)
    .map((task) => {
      const due = task.dueAt
        ? new Date(task.dueAt).toLocaleString("zh-CN", {
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })
        : "未设置截止时间";
      return `${task.title}（${due}）`;
    })
    .join("；");
  return `现在有 ${pending.length} 项未完成任务：${text}。`;
}

function localAnswer(message, tasks) {
  const normalized = cleanText(message, 500);
  if (!normalized) {
    return { text: "你可以告诉我今天想完成什么。", source: "local", match: null };
  }

  const candidates = retrieve(knowledge, normalized);
  const best = candidates[0] || null;

  const fromKnowledge = (item, prefix = "") => ({
    text: prefix + compose(item.entry, knowledge.boundary),
    source: "local",
    match: {
      id: item.entry.id,
      topic: item.entry.topic,
      score: item.score,
      hits: item.hits,
      source: item.entry.source,
      needsVerification: Boolean(item.entry.needsVerification),
    },
  });

  if (best && best.score >= KNOWLEDGE_STRONG_SCORE) return fromKnowledge(best);

  if (/你好|在吗|小轨/.test(normalized)) {
    return {
      text: `我在。${taskSummary(tasks)} 你想先复习哪一项线路工知识？`,
      source: "local",
      match: null,
    };
  }

  if (/今天|任务|待办|安排|做什么/.test(normalized)) {
    if (best && best.score >= KNOWLEDGE_WEAK_SCORE) {
      return fromKnowledge(best, `${taskSummary(tasks)} 关于你问的知识点：`);
    }
    const next = orderedPending(tasks)[0];
    return {
      text: next
        ? `${taskSummary(tasks)} 建议先做“${next.title}”，只推进一个可检查的小步骤。`
        : "今天没有未完成任务。可以完成一次线路工知识复盘，或者添加一个新的学习目标。",
      source: "local",
      match: null,
    };
  }

  if (/完成|做完|搞定/.test(normalized)) {
    return {
      text: "完成后记得在任务列表中勾选，我会根据最新进度调整下一次提醒。",
      source: "local",
      match: null,
    };
  }

  if (/提醒|主动|联系我/.test(normalized)) {
    return {
      text: "我会在页面保持打开时主动提醒。你可以设置提醒间隔和免打扰时段，我不会在静默时段说话。",
      source: "local",
      match: null,
    };
  }

  if (best && best.score >= KNOWLEDGE_WEAK_SCORE) return fromKnowledge(best);

  return {
    text: `我听到的是：“${normalized}”。${taskSummary(tasks)} 可以换个说法再问一次，或者从“今天先学什么”开始。`,
    source: "local",
    match: null,
  };
}

async function callModel(messages, options = {}) {
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) return null;

  const baseUrl = (process.env.LLM_BASE_URL || "https://api.deepseek.com").replace(
    /\/+$/,
    "",
  );
  const model = process.env.LLM_MODEL || "deepseek-chat";
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: options.temperature ?? 0.6,
      max_tokens: options.maxTokens ?? 500,
      messages,
    }),
  });
  if (!response.ok) {
    throw new Error(`模型接口返回 ${response.status}`);
  }
  const result = await response.json();
  return cleanText(result?.choices?.[0]?.message?.content, options.maxResultLength ?? 2000) || null;
}

async function modelReply(message, tasks) {
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) return null;
  return callModel([
    {
      role: "system",
      content:
        "你是小轨，一名面向高速铁路线路工学习者的学习助手。回答用自然中文，优先给出一个可执行的学习步骤。不要编造用户经历，不要替代正式作业规程、课程或教师判断，不生成危险作业指令。用户待办如下：" +
        JSON.stringify(tasks),
    },
    { role: "user", content: cleanText(message, 2000) },
  ]);
}

async function handleApi(request, response, url) {
  if (url.pathname === "/api/tasks" && request.method === "GET") {
    return sendJson(response, 200, await readState());
  }

  if (url.pathname === "/api/tasks" && request.method === "POST") {
    const body = await readJsonBody(request);
    const title = cleanText(body.title, 100);
    if (!title) return sendJson(response, 400, { error: "任务名称不能为空" });
    const state = await readState();
    const task = {
      id: crypto.randomUUID(),
      title,
      dueAt: body.dueAt ? new Date(body.dueAt).toISOString() : null,
      priority: ["高", "中", "低"].includes(body.priority)
        ? body.priority
        : "中",
      notes: cleanText(body.notes, 300),
      completed: false,
      createdAt: new Date().toISOString(),
    };
    state.tasks.push(task);
    await writeState(state);
    return sendJson(response, 201, task);
  }

  if (url.pathname === "/api/tasks/batch" && request.method === "POST") {
    const body = await readJsonBody(request);
    const list = Array.isArray(body.tasks) ? body.tasks.slice(0, 20) : [];
    if (list.length === 0) return sendJson(response, 400, { error: "没有要加入的任务" });
    const state = await readState();
    const created = [];
    for (const item of list) {
      const title = cleanText(item?.title, 100);
      if (!title) continue;
      let dueAt = null;
      if (item?.dueAt) {
        const due = new Date(item.dueAt);
        if (!Number.isNaN(due.getTime())) dueAt = due.toISOString();
      }
      const task = {
        id: crypto.randomUUID(),
        title,
        dueAt,
        priority: ["高", "中", "低"].includes(item?.priority) ? item.priority : "中",
        notes: cleanText(item?.notes, 300),
        completed: false,
        createdAt: new Date().toISOString(),
      };
      state.tasks.push(task);
      created.push(task);
    }
    if (created.length === 0) return sendJson(response, 400, { error: "任务格式不正确" });
    await writeState(state);
    return sendJson(response, 201, { tasks: created });
  }

  if (url.pathname === "/api/plan" && request.method === "POST") {
    const body = await readJsonBody(request);
    const goal = cleanText(body.goal, 120);
    if (!goal) return sendJson(response, 400, { error: "请先输入学习目标" });
    const now = new Date();
    if (process.env.LLM_API_KEY) {
      try {
        const raw = await callModel(buildPlanMessages(goal, now), {
          maxTokens: 900,
          maxResultLength: 6000,
        });
        if (raw) {
          const tasks = parsePlanOutput(raw, now);
          if (tasks.length > 0) {
            return sendJson(response, 200, {
              goal,
              source: "model",
              summary: `模型生成了 ${tasks.length} 项任务，确认后再加入任务列表。`,
              tasks,
            });
          }
        }
      } catch (error) {
        const local = buildLocalPlan(goal, now);
        return sendJson(response, 200, {
          ...local,
          warning: `模型返回无法使用，已改用本地模板（${error.message}）`,
        });
      }
    }
    return sendJson(response, 200, buildLocalPlan(goal, now));
  }

  const taskMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)$/);
  if (taskMatch && request.method === "PATCH") {
    const body = await readJsonBody(request);
    const state = await readState();
    const task = state.tasks.find((item) => item.id === taskMatch[1]);
    if (!task) return sendJson(response, 404, { error: "任务不存在" });
    if (typeof body.completed === "boolean") {
      task.completed = body.completed;
      task.completedAt = body.completed ? new Date().toISOString() : null;
    }
    if (typeof body.title === "string" && cleanText(body.title, 100)) {
      task.title = cleanText(body.title, 100);
    }
    if (body.dueAt === null || body.dueAt === "") {
      task.dueAt = null;
    } else if (typeof body.dueAt === "string") {
      const due = new Date(body.dueAt);
      if (Number.isNaN(due.getTime())) {
        return sendJson(response, 400, { error: "截止时间格式不正确" });
      }
      task.dueAt = due.toISOString();
    }
    if (["高", "中", "低"].includes(body.priority)) {
      task.priority = body.priority;
    }
    await writeState(state);
    return sendJson(response, 200, task);
  }

  if (taskMatch && request.method === "DELETE") {
    const state = await readState();
    const index = state.tasks.findIndex((item) => item.id === taskMatch[1]);
    if (index < 0) return sendJson(response, 404, { error: "任务不存在" });
    state.tasks.splice(index, 1);
    await writeState(state);
    return sendJson(response, 200, { ok: true });
  }

  if (url.pathname === "/api/questions" && request.method === "POST") {
    const body = await readJsonBody(request);
    const text = cleanText(body.text, 200);
    if (!text) return sendJson(response, 400, { error: "待核实问题不能为空" });
    const state = await readState();
    const question = {
      id: crypto.randomUUID(),
      text,
      source: cleanText(body.source, 60) || "手动添加",
      verified: false,
      createdAt: new Date().toISOString(),
      verifiedAt: null,
    };
    state.knowledgeQuestions.unshift(question);
    await writeState(state);
    return sendJson(response, 201, question);
  }

  const questionMatch = url.pathname.match(/^\/api\/questions\/([^/]+)$/);
  if (questionMatch && request.method === "PATCH") {
    const body = await readJsonBody(request);
    if (typeof body.verified !== "boolean") {
      return sendJson(response, 400, { error: "verified 必须是布尔值" });
    }
    const state = await readState();
    const question = state.knowledgeQuestions.find(
      (item) => item.id === questionMatch[1],
    );
    if (!question) return sendJson(response, 404, { error: "待核实问题不存在" });
    question.verified = body.verified;
    question.verifiedAt = body.verified ? new Date().toISOString() : null;
    await writeState(state);
    return sendJson(response, 200, question);
  }

  if (questionMatch && request.method === "DELETE") {
    const state = await readState();
    const index = state.knowledgeQuestions.findIndex(
      (item) => item.id === questionMatch[1],
    );
    if (index < 0) {
      return sendJson(response, 404, { error: "待核实问题不存在" });
    }
    state.knowledgeQuestions.splice(index, 1);
    await writeState(state);
    return sendJson(response, 200, { ok: true });
  }

  if (url.pathname === "/api/focus" && request.method === "POST") {
    const body = await readJsonBody(request);
    const minutes = Number(body.minutes);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 180) {
      return sendJson(response, 400, { error: "专注时长需在 1~180 分钟之间" });
    }
    const state = await readState();
    state.focusSessions.push({
      id: crypto.randomUUID(),
      minutes: Math.round(minutes),
      taskTitle: cleanText(body.taskTitle, 100) || "自由专注",
      at: new Date().toISOString(),
    });
    await writeState(state);
    return sendJson(response, 201, { ok: true, count: state.focusSessions.length });
  }

  if (url.pathname === "/api/stats" && request.method === "GET") {
    const state = await readState();
    const reviewView = buildReviewView(knowledge, state);
    return sendJson(response, 200, buildStats(state, reviewView));
  }

  if (url.pathname === "/api/reminder" && request.method === "GET") {
    const state = await readState();
    const reminder = buildReminder(state.tasks, Date.now());
    return sendJson(response, 200, reminder || { key: null, title: "", text: "", stats: null });
  }

  if (url.pathname === "/api/review" && request.method === "GET") {
    const state = await readState();
    return sendJson(response, 200, buildReviewView(knowledge, state));
  }

  if (url.pathname === "/api/review/answer" && request.method === "POST") {
    const body = await readJsonBody(request);
    const id = cleanText(body.id, 60);
    if (!id) return sendJson(response, 400, { error: "卡片 id 不能为空" });
    if (typeof body.knew !== "boolean") {
      return sendJson(response, 400, { error: "knew 必须是布尔值" });
    }
    const entry = knowledge.entries.find((item) => item.id === id);
    if (!entry) return sendJson(response, 404, { error: "知识卡片不存在" });
    const state = await readState();
    state.reviewCards[id] = nextReview(state.reviewCards[id], body.knew);
    await writeState(state);
    const view = buildReviewView(knowledge, state);
    return sendJson(response, 200, {
      ...view,
      updated: view.cards.find((card) => card.id === id) || null,
    });
  }

  if (url.pathname === "/api/review/report" && request.method === "GET") {
    const state = await readState();
    const markdown = buildReport(knowledge, state);
    response.writeHead(200, {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Disposition": 'attachment; filename="xiaogui-weekly-report.md"',
    });
    response.end(markdown);
    return;
  }

  if (url.pathname === "/api/chat" && request.method === "POST") {
    const body = await readJsonBody(request);
    const message = cleanText(body.message, 2000);
    const tasks = Array.isArray(body.tasks) ? body.tasks.slice(0, 100) : [];
    if (!message) return sendJson(response, 400, { error: "消息不能为空" });
    try {
      const modelText = await modelReply(message, tasks);
      if (modelText) {
        return sendJson(response, 200, {
          text: modelText,
          source: "model",
          match: null,
        });
      }
      return sendJson(response, 200, localAnswer(message, tasks));
    } catch (error) {
      console.error("Model request failed:", error.message);
      return sendJson(response, 200, {
        ...localAnswer(message, tasks),
        warning: "模型接口未连接，已使用本地知识检索回复。",
      });
    }
  }

  if (url.pathname === "/api/health") {
    return sendJson(response, 200, {
      ok: true,
      modelConfigured: Boolean(process.env.LLM_API_KEY),
      knowledgeEntries: knowledge.entries.length,
      knowledgeSource: knowledge.source,
    });
  }

  return sendJson(response, 404, { error: "接口不存在" });
}

async function serveStatic(response, pathname) {
  const relative = pathname === "/" ? "index.html" : pathname.slice(1);
  const filePath = path.resolve(PUBLIC_DIR, relative);
  const publicRoot = path.resolve(PUBLIC_DIR) + path.sep;
  if (!filePath.startsWith(publicRoot)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }
  try {
    const content = await fs.readFile(filePath);
    const type = MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream";
    response.writeHead(200, {
      "Content-Type": type,
      "Content-Length": content.length,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(content);
  } catch (error) {
    if (error.code === "ENOENT") {
      response.writeHead(404);
      response.end("Not found");
      return;
    }
    throw error;
  }
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url || "/", `http://${request.headers.host || HOST}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url);
    } else {
      await serveStatic(response, url.pathname);
    }
  } catch (error) {
    console.error(error);
    sendJson(response, 500, { error: "服务暂时不可用" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`小轨已启动：http://${HOST}:${PORT}`);
  console.log(
    process.env.LLM_API_KEY
      ? "模型接口：已配置"
      : `模型接口：未配置，当前使用本地知识检索（${knowledge.entries.length} 条知识）`,
  );
});
