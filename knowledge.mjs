import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_KNOWLEDGE_FILE = path.join(ROOT, "data", "knowledge.json");

const CIRCLED = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨"];

/**
 * 归一化查询文本：去掉空白、标点和全角符号，统一小写。
 * 中文没有词边界，所以检索用子串匹配而不是分词。
 */
export function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[\s\u3000，。、；：？！,.;:?!"'“”‘’（）()【】\[\]《》<>…—\-·]/g, "");
}

/**
 * 对单条知识条目打分。
 * 命中关键词得分 = 3 + 关键词长度（越长越具体），并记录命中项以便解释。
 */
export function scoreEntry(query, entry) {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) return { score: 0, hits: [] };

  const hits = [];
  let score = 0;
  for (const keyword of entry.keywords) {
    if (keyword && normalizedQuery.includes(keyword)) {
      score += 3 + Math.min(keyword.length, 4);
      hits.push(keyword);
    }
  }
  return { score, hits };
}

/**
 * 检索：返回按得分降序排列的候选，得分相同保持文件中的顺序。
 * 结果包含命中关键词，便于向用户解释“为什么给出这条回答”。
 */
export function retrieve(knowledge, query) {
  return knowledge.entries
    .map((entry) => ({ entry, ...scoreEntry(query, entry) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
}

/**
 * 把一条知识条目组装成回复文本。
 * 纯文本、无换行，直接交给前端 textContent 渲染。
 */
export function compose(entry, boundary) {
  const points = entry.points
    .slice(0, 5)
    .map((point, index) => `${CIRCLED[index] || "·"} ${point}`)
    .join("；");
  const verification = entry.needsVerification
    ? "（这条内容建议向老师或正式资料核实）"
    : "";
  return `${entry.topic}｜${entry.title}。${entry.summary} 要点：${points}。来源：${entry.source}${verification}。${boundary}`;
}

/**
 * 读取知识库。文件缺失或损坏时返回空知识库并告警，
 * 让服务保持可用，而不是启动失败。
 */
export async function loadKnowledge(file = process.env.ASSISTANT_KNOWLEDGE_FILE || DEFAULT_KNOWLEDGE_FILE) {
  try {
    const raw = JSON.parse(await fs.readFile(file, "utf8"));
    const entries = (Array.isArray(raw.entries) ? raw.entries : [])
      .filter((entry) => entry && entry.id && Array.isArray(entry.points))
      .map((entry) => ({
        ...entry,
        keywords: (Array.isArray(entry.keywords) ? entry.keywords : [])
          .map(normalize)
          .filter(Boolean),
      }));
    return {
      source: file,
      boundary: typeof raw.boundary === "string" ? raw.boundary : "",
      entries,
    };
  } catch (error) {
    console.error(`知识库加载失败（${error.message}），本地回复将退化为通用提示。`);
    return { source: file, boundary: "", entries: [] };
  }
}
