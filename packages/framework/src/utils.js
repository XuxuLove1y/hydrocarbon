const FORBIDDEN = new Set(["__proto__", "prototype", "constructor"]);

export function clone(value) {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

export function getPath(object, path) {
  if (!path) return undefined;
  const parts = Array.isArray(path) ? path : String(path).split(".");
  let current = object;
  for (const part of parts) {
    if (FORBIDDEN.has(part)) return undefined;
    if (current == null) return undefined;
    current = current[part];
  }
  return current;
}

export function setPath(object, path, value) {
  const parts = Array.isArray(path) ? path : String(path).split(".");
  if (!parts.length || parts.some((part) => FORBIDDEN.has(part))) return false;
  let current = object;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index];
    if (!current[part] || typeof current[part] !== "object") current[part] = {};
    current = current[part];
  }
  current[parts[parts.length - 1]] = value;
  return true;
}

export function clamp(value, min = -Infinity, max = Infinity) {
  return Math.min(max, Math.max(min, value));
}

export function assertString(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new Error(name + " must be a non-empty string");
  return value;
}
