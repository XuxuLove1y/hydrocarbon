export function randomD12(random = Math.random) {
  return Math.floor(Math.max(0, Math.min(0.999999, random())) * 12) + 1;
}

export function randomD20(random = Math.random) {
  return Math.floor(Math.max(0, Math.min(0.999999, random())) * 20) + 1;
}

export function createCheckSystem(handlers = {}) {
  const registry = {
    none: () => ({ success: true, roll: null, target: null, critical: false }),
    d12: (check, context, random) => {
      const roll = randomD12(random);
      const target = Number(check.target ?? context.targetNumber ?? 8);
      const success = roll <= target;
      return {
        success,
        roll,
        target,
        critical: roll === 1 ? "success" : roll === 12 ? "failure" : null
      };
    },
    d20: (check, context, random) => {
      const roll = randomD20(random);
      const target = Math.max(1, Math.min(20, Number(check.target ?? 12)));
      const success = roll <= target;
      return {
        success,
        roll,
        target,
        critical: roll === 1 ? "success" : roll === 20 ? "failure" : null
      };
    },
    ...handlers
  };

  return {
    has(type) {
      return Boolean(registry[type]);
    },
    resolve(check, context = {}, random = Math.random) {
      if (!check || !check.type || check.type === "none") return registry.none(check, context, random);
      const handler = registry[check.type];
      if (!handler) throw new Error("unknown check type: " + check.type);
      return handler(check, context, random);
    }
  };
}

export const defaultCheckSystem = createCheckSystem();
