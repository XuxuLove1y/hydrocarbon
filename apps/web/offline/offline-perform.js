// 演绎模式离线扩写：脚本 → AI 成片（JSON/beats）；不属于 RPG 存档/判定/终端链路。
import { complete } from "./offline-ai.js";
import {
  buildPerformExpandPrompt,
  parsePerformExpansion,
  performExpansionIssues,
  performRetryInstruction,
  hashPerformScript
} from "/packages/framework/src/perform.js";

function safeString(value, max = 4000) {
  return String(value ?? "").slice(0, max);
}

export async function expandPerformScene(body = {}) {
  const project = body.project && typeof body.project === "object" ? body.project : {};
  const scene = body.scene && typeof body.scene === "object" ? body.scene : {};
  const script = String(scene.script || "").trim();
  if (!script) throw new Error("先在本幕写下剧情脚本，再让 AI 扩写。");
  if ([...script].length > 6000) throw new Error("本幕脚本超过 6000 字，请拆成多幕（每幕 6000 字以内）再扩写。");
  const indexRaw = Number(body.index);
  const index = Number.isFinite(indexRaw) && indexRaw >= 0 ? Math.floor(indexRaw) : 0;
  const totalRaw = Number(body.total);
  const total = Number.isFinite(totalRaw) && totalRaw >= 1 ? Math.floor(totalRaw) : index + 1;
  const previous = (Array.isArray(body.previous) ? body.previous : []).slice(-4).map((item) => ({
    title: safeString(item?.title, 80),
    summary: safeString(item?.summary, 400),
    ending: safeString(item?.ending, 400),
    script: safeString(item?.script, 400)
  }));
  const prompt = buildPerformExpandPrompt({ project: { title: safeString(project.title, 80), tone: safeString(project.tone, 100), premise: safeString(project.premise, 3000) }, scene: { title: safeString(scene.title, 60), script }, index, total, previous });

  const attempts = [];
  const usage = [];
  let best = null;
  let lastError = "";
  const scoreOf = (stats) => (stats.severe ? 1000 : 0) + (stats.issues?.length || 0) * 10 + (stats.chars < 650 ? 100 : 0);
  for (let round = 0; round < 3; round += 1) {
    let user = prompt.user;
    if (round > 0) {
      const hint = best && performRetryInstruction(best.stats) ? performRetryInstruction(best.stats) : "上一次返回的 JSON 无法解析。只返回一个 JSON 对象（title/beats/summary），不要 Markdown、解释或代码块。";
      user = `${prompt.user}\n\n【上一次的问题（必须修正）】\n${hint}\n\n请重写完整成片 JSON（不要解释）。`;
    }
    let result;
    try {
      result = await complete({ system: prompt.system, user, maxTokens: 3200, temperature: 0.62, timeout: 180000 });
    } catch (error) {
      // 网络/鉴权/额度错误直接抛给 UI；不要伪装成格式错误重试三次。
      throw error;
    }
    if (Array.isArray(result?.usage)) usage.push(...result.usage);
    let parsed;
    try {
      parsed = parsePerformExpansion(result?.text || "", { index });
    } catch (error) {
      lastError = error.message;
      attempts.push({ round, error: error.message });
      continue;
    }
    const stats = performExpansionIssues(parsed.beats);
    attempts.push({ round, chars: stats.chars, paragraphs: stats.paragraphs, issues: stats.issues, severe: stats.severe });
    const score = scoreOf(stats);
    if (!best || score < best.score) best = { parsed, stats, score };
    if (!stats.severe) {
      return {
        ok: true,
        scene: {
          title: parsed.title,
          beats: parsed.beats,
          summary: parsed.summary,
          scriptHash: hashPerformScript(script),
          scriptSnapshot: script,
          expandedAt: new Date().toISOString(),
          stats: { chars: stats.chars, paragraphs: stats.paragraphs, issues: stats.issues },
          warning: ""
        },
        attempts,
        usage,
        provider: "standalone-ai"
      };
    }
  }
  if (best) {
    const hint = performRetryInstruction(best.stats);
    return {
      ok: true,
      scene: {
        title: best.parsed.title,
        beats: best.parsed.beats,
        summary: best.parsed.summary,
        scriptHash: hashPerformScript(script),
        scriptSnapshot: script,
        expandedAt: new Date().toISOString(),
        stats: { chars: best.stats.chars, paragraphs: best.stats.paragraphs, issues: best.stats.issues },
        warning: hint ? `AI 成片仍有问题，建议重写本幕：\n${hint}` : "AI 成片仍不完整，建议重写本幕。"
      },
      attempts,
      usage,
      provider: "standalone-ai"
    };
  }
  throw new Error(lastError || "AI 没有返回可用成片，请重试。");
}
