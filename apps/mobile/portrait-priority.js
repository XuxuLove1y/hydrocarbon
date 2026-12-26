// 立绘优先级：玩家提供的角色素材 > Seedream 剪影兜底。
// 玩家角色与 NPC 一视同仁：只要素材库里有该角色（按 id / 名字 / 别名 / portraitAssetId 精确匹配）的玩家素材，
// 就优先用玩家素材；没有才退回按性别/年龄的通用剪影。通用 NPC 若被玩家提供了同名素材也优先用素材。
export function pickActorPortrait({ actor = null, visual = null, fallback = null } = {}) {
  if (!actor) return null;
  const custom = String(visual?.image || "").trim();
  if (custom) {
    const ratio = Number(visual?.stage?.waistRatio);
    return {
      src: custom,
      kind: "custom",
      waist: Number.isFinite(ratio) && ratio > 0.35 && ratio < 0.95 ? ratio : 0,
      assetId: String(visual?.assetId || ""),
      variant: String(visual?.variant || ""),
      stage: visual?.stage && typeof visual.stage === "object" ? visual.stage : null
    };
  }
  const fallbackFile = String(fallback?.file || "").trim();
  if (fallbackFile) return { src: fallbackFile, kind: "fallback", waist: 0 };
  return null;
}
