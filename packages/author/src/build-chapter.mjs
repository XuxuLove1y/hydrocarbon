import { stripNonProse } from "./validate.mjs";

function splitParagraphs(prose) {
  const text = stripNonProse(String(prose || "").trim());
  if (!text) return [];
  let parts = text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  if (parts.length === 1) {
    parts = text.split(/\n+/).map((part) => part.trim()).filter(Boolean);
  }
  return parts;
}

function isDialogue(text) {
  return /^[“「]/.test(text) || /[”」]$/.test(text);
}

export function buildChapter(contract, prose) {
  const meta = contract.meta || {};
  const parts = splitParagraphs(prose);

  const blocks = parts.map((text, index) => ({
    id: "b" + String(index + 1).padStart(2, "0"),
    kind: isDialogue(text) ? "dialogue" : "text",
    speaker: meta.defaultSpeaker || "NULL",
    text: text
  }));

  const deviceEvents = Array.isArray(contract.device_events) ? contract.device_events : [];
  const deviceBlocks = [];
  const deviceMessages = [];
  const deviceLogs = [];

  deviceEvents.forEach((event, index) => {
    if (event.lead) {
      deviceBlocks.push({
        id: "dl" + String(index + 1).padStart(2, "0"),
        kind: "text",
        speaker: meta.defaultSpeaker || "NULL",
        text: event.lead
      });
    }
    deviceBlocks.push({
      id: "d" + String(index + 1).padStart(2, "0"),
      kind: "device",
      channel: event.channel || "PRTS / 私有频段",
      from: event.from || "未知发信源",
      to: event.to || "",
      time: event.time || "",
      content: event.content || ""
    });
    deviceMessages.push({
      channel: event.channel || "PRTS / 私有频段",
      time: event.time || "",
      text: event.content || ""
    });
    deviceLogs.push({
      time: event.time || "",
      title: event.title || "接收加密信息",
      text: event.log_text || "读取一条加密信息。"
    });
  });

  blocks.push(...deviceBlocks);

  return {
    meta: {
      id: meta.id || "",
      title: meta.title || "",
      location: meta.location || "",
      time: meta.time || "",
      absoluteTime: meta.absoluteTime || "",
      part: meta.part || "01",
      door: meta.door || "",
      spent: meta.spent || 0,
      party: meta.party || [],
      objective: contract.brief?.objective || meta.objective || "",
      ending: contract.brief?.ending || meta.ending || "",
      risks: meta.risks || []
    },
    blocks: blocks,
    history: contract.ui?.history || contract.history || [],
    log: [...(contract.ui?.log || []), ...deviceLogs],
    items: contract.ui?.items || [],
    tasks: contract.ui?.tasks || { schedule: "", current: "", list: [] },
    messages: [...(contract.ui?.messages || []), ...deviceMessages],
    terminal: contract.terminal || null,
    itemIndex: contract.item_index || []
  };
}

export { splitParagraphs };

