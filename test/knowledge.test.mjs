import assert from "node:assert/strict";
import test from "node:test";

import { compose, loadKnowledge, normalize, retrieve, scoreEntry } from "../knowledge.mjs";

test("知识库可以加载，且边界声明不为空", async () => {
  const knowledge = await loadKnowledge();
  assert.ok(knowledge.entries.length >= 14, "至少应包含 14 条线路工知识");
  assert.ok(knowledge.boundary.length > 0, "必须携带安全边界声明");
  const ids = new Set();
  for (const entry of knowledge.entries) {
    assert.ok(entry.id, "条目必须有 id");
    assert.ok(!ids.has(entry.id), `条目 id 重复：${entry.id}`);
    ids.add(entry.id);
    assert.ok(entry.topic, `${entry.id} 必须有主题`);
    assert.ok(entry.points.length > 0, `${entry.id} 必须有要点`);
    assert.ok(entry.source, `${entry.id} 必须有来源`);
    assert.ok(entry.keywords.length > 0, `${entry.id} 必须有可检索关键词`);
  }
});

test("同一主题的不同问法命中同一条知识", async () => {
  const knowledge = await loadKnowledge();
  const cases = [
    ["线路巡检需要重点关注什么？", "inspection"],
    ["巡检要重点看什么", "inspection"],
    ["冬季钢轨脆断风险怎么复习？", "winter"],
    ["零下三十度怎么防寒", "winter"],
    ["起道拨道到底是什么意思", "lifting"],
    ["轨枕和道岔为什么要换", "sleeper-switch"],
    ["病害整治的流程是什么", "disease"],
    ["作业时谁来防护", "protection"],
    ["班前会要讲什么", "pre-shift"],
    ["工具清点怎么要求", "tools"],
    ["道床翻浆了怎么办", "ballast"],
    ["曲线超高是什么", "curve"],
    ["钢轨磨耗和核伤", "rail-damage"],
    ["无缝线路的温度力", "cwr"],
    ["你能替代老师吗", "ai-boundary"],
    ["我不会做这道题", "study-method"],
  ];
  for (const [query, expectedId] of cases) {
    const best = retrieve(knowledge, query)[0];
    assert.ok(best, `「${query}」应当命中至少一条知识`);
    assert.equal(best.entry.id, expectedId, `「${query}」应命中 ${expectedId}`);
  }
});

test("无关问题不会误命中知识", async () => {
  const knowledge = await loadKnowledge();
  assert.equal(retrieve(knowledge, "随便聊聊天气").length, 0);
  assert.equal(retrieve(knowledge, "帮我订一张火车票").length, 0);
});

test("打分可以解释：返回命中的关键词", async () => {
  const knowledge = await loadKnowledge();
  const winter = knowledge.entries.find((entry) => entry.id === "winter");
  const result = scoreEntry("冬季钢轨脆断风险怎么复习？", winter);
  assert.ok(result.score >= 6);
  assert.deepEqual(result.hits.sort(), ["冬季", "脆断", "钢轨"].sort());
});

test("空输入和纯标点得分为 0", () => {
  assert.equal(scoreEntry("", { keywords: ["巡检"] }).score, 0);
  assert.equal(scoreEntry("，。？！", { keywords: ["巡检"] }).score, 0);
});

test("归一化会去掉空白与标点", () => {
  assert.equal(normalize("  线路 巡检，重点？ "), "线路巡检重点");
});

test("组装文本包含主题、要点、来源和边界声明", async () => {
  const knowledge = await loadKnowledge();
  const inspection = knowledge.entries.find((entry) => entry.id === "inspection");
  const text = compose(inspection, knowledge.boundary);
  assert.match(text, /线路巡检/);
  assert.match(text, /①/);
  assert.match(text, /来源：/);
  assert.ok(text.includes(knowledge.boundary));
  assert.ok(!text.includes("\n"), "回复应为单段文本，便于前端直接渲染");
});
