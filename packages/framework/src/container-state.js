function number(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function containerState(state) {
  if (!state || typeof state !== "object") return null;
  const container = state.container && typeof state.container === "object" ? state.container : null;
  if (container) return container;
  if (state.capacity !== undefined && state.remaining !== undefined) return state;
  return null;
}

export function containerStateSummary(name, state) {
  const container = containerState(state);
  if (!container) return "";
  const capacity = Math.max(0, number(container.capacity, 0));
  const remaining = Math.max(0, number(container.remaining, 0));
  const ratio = capacity > 0 ? remaining / capacity : 0;
  let label = "几乎空掉";
  if (remaining <= 0) label = "已经空掉";
  else if (ratio >= 0.85) label = "满满当当";
  else if (ratio >= 0.45) label = "还剩大半";
  else if (ratio >= 0.2) label = "储备拮据";
  return `${label}的${String(name || "容器")}`;
}

export function containerComponentSummary(state) {
  const container = containerState(state);
  const components = Array.isArray(container?.components) ? container.components : [];
  return components
    .map((component) => {
      const name = String(component?.name || "").trim();
      if (!name) return "";
      const amount = component?.remaining ?? component?.quantity ?? component?.count ?? "";
      const unit = String(component?.unit || "").trim();
      return `${name}${amount !== "" ? ` ${amount}${unit}` : ""}`;
    })
    .filter(Boolean)
    .join("、");
}
