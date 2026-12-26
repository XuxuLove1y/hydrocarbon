function number(value) {
  const result = Number(value);
  return Number.isFinite(result) && result > 0 ? result : 0;
}

export function extractUsage(data) {
  const usage = data && typeof data === "object" ? data.usage : null;
  if (!usage || typeof usage !== "object") return null;
  const details = usage.prompt_tokens_details || usage.input_tokens_details || {};
  const inputTokens = number(usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokens ?? usage.inputTokens);
  const outputTokens = number(usage.completion_tokens ?? usage.output_tokens ?? usage.completionTokens ?? usage.outputTokens);
  const cacheReadTokens = number(
    usage.cache_read_input_tokens
    ?? usage.cacheReadInputTokens
    ?? usage.prompt_cache_hit_tokens
    ?? usage.cached_tokens
    ?? details.cached_tokens
  );
  const cacheWriteTokens = number(
    usage.cache_creation_input_tokens
    ?? usage.cacheCreationInputTokens
    ?? usage.prompt_cache_miss_tokens
  );
  const totalTokens = number(usage.total_tokens ?? usage.totalTokens) || inputTokens + outputTokens;
  if (!inputTokens && !outputTokens && !cacheReadTokens && !cacheWriteTokens && !totalTokens) return null;
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens };
}

export function addUsage(target, usage) {
  if (!usage || typeof usage !== "object") return target;
  target.inputTokens += number(usage.inputTokens);
  target.outputTokens += number(usage.outputTokens);
  target.cacheReadTokens += number(usage.cacheReadTokens);
  target.cacheWriteTokens += number(usage.cacheWriteTokens);
  target.totalTokens += number(usage.totalTokens);
  target.calls = (Number(target.calls) || 0) + 1;
  return target;
}
