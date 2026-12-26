// 场景背景选择（纯函数，可单测）：强制「具体场景优先」。
// 规则：① 先做名称/描述/语义匹配；② 只要存在具体场景素材（非意识流/兜底），就绝不使用抽象兜底；
// ③ 没有直接匹配时，从具体场景里按语义/室内外/自定义包优先选一张；④ 抽象兜底仅在没有任何具体场景素材时使用。
const SCENE_MATCH_STOPWORDS = ["场景", "环境", "背景", "图片", "素材", "地点", "位置", "通用", "现代", "未知", "完全", "一个", "一下", "这个", "那个", "的", "了"];
const ABSTRACT_SCENE_RE = /意识流|抽象|兜底|fallback|stream/i;

export const SCENE_SEMANTIC_RULES = [
  { id: "snow", target: /雪|冰|寒|冻|霜|冬|北境|雪原/, asset: /雪原|雪地|冰原|冰川/, score: 9 },
  { id: "outpost", target: /驿站|哨站|据点|营地|检查站|岗哨|边哨|隘口|前线|外围|边境|边陲|郊外|荒野|荒原|旷野|废土|废墟/, asset: /戈壁|荒漠|沙漠|荒原|雪原|营地|废墟/, score: 9 },
  { id: "wasteland", target: /戈壁|荒漠|沙漠|干旱|炎热|荒野|废土|废墟|矿区|工地/, asset: /戈壁|荒漠|沙漠|荒原/, score: 9 },
  { id: "sea", target: /海|沙滩|海岸|港|码头|湖|岛|滨|渡口/, asset: /海滩|沙滩|海边|海岸|神秘海滩|假日沙滩/, score: 9 },
  { id: "ship", target: /舰|甲板|船|舱|工业|平台|码头|港/, asset: /甲板|舰|船|平台|工业/, score: 8 },
  { id: "office", target: /办公|工位|档案|文书|值班室|会议室|接待|前台|写字楼/, asset: /办公室|办公/, score: 9 },
  { id: "canteen", target: /食堂|餐厅|饭馆|酒馆|餐馆|咖啡|茶室|用餐|吃饭|供餐/, asset: /食堂|餐馆|餐厅|饭馆|酒馆/, score: 9 },
  { id: "corridor", target: /走廊|通道|楼道|过道|玄关/, asset: /走廊|通道|廊/, score: 9 },
  { id: "dorm", target: /宿舍|卧室|寝室|住处|公寓/, asset: /宿舍|卧室|公寓/, score: 8 },
  { id: "living", target: /客厅|起居|休息区|大厅|休息室|会客/, asset: /起居|客厅|休息区/, score: 8 },
  { id: "medical", target: /病房|住院|病床|医院|医务|门诊|诊室|医疗|诊所/, asset: /病房|门诊|医疗|诊室/, score: 9 },
  { id: "classroom", target: /教室|培训|阶梯|讲课|课堂|学校/, asset: /教室|培训/, score: 9 },
  { id: "shop", target: /商店|便利店|超市|小卖部|零售|商铺|摊位/, asset: /商店|便利店|零售|小卖部/, score: 9 },
  { id: "hotspring", target: /温泉|浴场|澡堂|汤池/, asset: /温泉|浴场/, score: 9 }
];

export function sceneMatchText(value) {
  let text = String(value ?? "").trim().toLowerCase();
  for (const word of SCENE_MATCH_STOPWORDS) text = text.split(word).join(" ");
  return text.replace(/[\s\-—_/·,，。.、:：]+/g, " ").trim();
}

export function sceneScore(asset, context = {}) {
  const names = [
    asset?.entityName, asset?.label, asset?.name, asset?.description,
    ...(Array.isArray(asset?.variants) ? asset.variants.map((variant) => variant?.label) : [])
  ].map(sceneMatchText).filter(Boolean);
  const targets = [context.sceneName, context.location, context.title].map(sceneMatchText).filter(Boolean);
  let score = 0;
  for (const name of names) {
    for (const target of targets) {
      if (!name || !target) continue;
      if (name === target) score += 6;
      else if (target.includes(name) || name.includes(target)) score += 3;
      else if (target.split(/[\s\-—_/·]+/).some((part) => part.length >= 2 && name.includes(part))) score += 1;
      else {
        for (let index = 0; index < target.length - 1; index += 1) {
          if (name.includes(target.slice(index, index + 2))) { score += 2; break; }
        }
      }
    }
  }
  return score;
}

export function isAbstractSceneAsset(asset) {
  const text = [asset?.label, asset?.entityName, asset?.name, asset?.description].filter(Boolean).join(" ");
  return asset?.fallback === true || ABSTRACT_SCENE_RE.test(text);
}

export function sceneSemanticScore(asset, context = {}) {
  const target = [context.sceneName, context.location, context.title, context.description].filter(Boolean).join(" ");
  const assetText = [asset?.label, asset?.entityName, asset?.name, asset?.description,
    ...(Array.isArray(asset?.variants) ? asset.variants.map((variant) => variant?.label) : [])].filter(Boolean).join(" ");
  let score = 0;
  for (const rule of SCENE_SEMANTIC_RULES) {
    if (rule.target.test(target) && rule.asset.test(assetText)) score = Math.max(score, rule.score);
  }
  return score;
}

// 无直接匹配时，从具体场景中挑一张：室内/室外亲和 + 自定义包优先 + 中性走廊兜底。
export function sceneConcretePriority(asset, context = {}) {
  const target = [context.sceneName, context.location, context.title, context.description].filter(Boolean).join(" ");
  const assetText = [asset?.label, asset?.entityName, asset?.name, asset?.description].filter(Boolean).join(" ");
  const shipLike = /舰|甲板|船|舱|平台|工业|港|码头/.test(target);
  const landOutdoor = /外|野|荒|雪|沙|山|林|路|门|站|驿|营|哨|岛|湖|滨|废|矿/.test(target) && !shipLike;
  const indoor = /室|厅|房|楼|廊|馆|店|舱|办公|食堂|宿舍|医院|医务|教室|会议|值班|公寓|客厅|温泉|餐馆|咖啡/.test(target);
  let score = 0;
  if (shipLike && /甲板|舰|船|平台|工业/.test(assetText)) score += 5;
  if (landOutdoor && /戈壁|荒漠|沙漠|雪原|海滩|沙滩|荒原|野外/.test(assetText)) score += 4;
  if (indoor && /办公室|走廊|宿舍|食堂|教室|病房|门诊|商店|起居|温泉|餐馆/.test(assetText)) score += 4;
  if (/外围|驿站|哨站|营地|荒野|废土|边境/.test(target) && /戈壁|荒漠|沙漠|荒原/.test(assetText)) score += 2;
  if (asset.packDefault === false) score += 3;
  if (/走廊/.test(assetText)) score += 1; // 完全无线索时，走廊是最中性的具体场景
  return score;
}

// assets: [{ asset, candidate, matchScore }]
export function chooseSceneAsset(ranked = []) {
  const concrete = ranked.filter((item) => item?.candidate && !isAbstractSceneAsset(item.asset));
  const abstract = ranked.filter((item) => item?.candidate && isAbstractSceneAsset(item.asset));
  if (concrete.length) {
    const withMatch = concrete.filter((item) => (Number(item.matchScore) || 0) > 0);
    if (withMatch.length) {
      // 玩家上传的场景包一旦与当前场景匹配，就优先于默认/base 场景（即使 base 的标签更具体）；
      // 只有自定义包都没匹配上时，才让 base 的精确匹配胜出。
      const customMatched = withMatch.filter((item) => item.asset?.packDefault === false);
      const pool = customMatched.length ? customMatched : withMatch;
      const best = [...pool].sort((a, b) => ((b.matchTotal ?? b.matchScore) - (a.matchTotal ?? a.matchScore)) || ((b.concretePriority || 0) - (a.concretePriority || 0)))[0];
      return { ...best, fallback: false, concreteFallback: false };
    }
    const best = [...concrete].sort((a, b) => (b.concretePriority ?? 0) - (a.concretePriority ?? 0) || (b.matchTotal ?? 0) - (a.matchTotal ?? 0))[0];
    return { ...best, fallback: false, concreteFallback: true };
  }
  if (abstract.length) {
    const best = abstract.sort((a, b) => (Number(b.matchScore) || 0) - (Number(a.matchScore) || 0))[0];
    return { ...best, fallback: true, concreteFallback: false };
  }
  return null;
}
