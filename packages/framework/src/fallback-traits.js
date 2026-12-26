// 无立绘角色的通用剪影「年龄 / 性别」推断（前后端共用，纯函数、不依赖 DOM）。
// 规则：
// - 明确字段优先（visualAge / age / gender / pronouns）；只有资料为空时才从描述/外貌/声音等文本保守推断；
// - 线索权重：明确身份/服饰/体态词 > 代词；不把“他们/其他/他人/吉他”等非人称用法算作男性；
// - 同一书库内仍无线索的角色，按本库已能确定性别（明确填写或文本可推断）的多数倾向兜底，避免逐个按 id 随机分配；
// - 推断只用于展示（立绘剪影/头像），不写回书库文件；玩家可在「管理书库 → 人物」显式选择性别/外观年龄覆盖。
const AGE_BANDS = ["child", "teen", "young", "middle", "elder"];
export const AGE_BAND_LABELS = Object.freeze({ child: "幼年", teen: "少年", young: "青年", middle: "中年", elder: "老年" });
const GENDER_LABELS = Object.freeze({ male: "男", female: "女" });

function text(value) {
  return String(value ?? "").trim();
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

export function normalizeAgeBand(value) {
  if (value === null || value === undefined || typeof value === "object") return "";
  const raw = String(value).trim();
  if (!raw) return "";
  // 只接受“纯数字 / 数字+岁 / 年龄：数字”，避免把 184cm 身高误当年年龄。
  let numeric = raw.match(/^\s*(\d{1,3})\s*(?:岁|周岁|岁左右)?\s*$/);
  if (!numeric) numeric = raw.match(/(\d{1,3})\s*岁/) || raw.match(/年龄\s*[:：]?\s*(\d{1,3})/);
  if (numeric) {
    const age = Number(numeric[1]);
    if (Number.isFinite(age) && age >= 0) {
      if (age <= 12) return "child";
      if (age <= 17) return "teen";
      if (age <= 29) return "young";
      if (age <= 59) return "middle";
      return "elder";
    }
  }
  if (/幼|儿童|孩童|小孩|男童|女童|男孩|女孩|child|kid|toddler|infant|baby/i.test(raw)) return "child";
  if (/少年|少女|青少年|teen|adolescent/i.test(raw)) return "teen";
  if (/中年|middle\s*-?aged|midlife|middle/i.test(raw)) return "middle";
  if (/老年|老人|年迈|高龄|银发|elder|senior|\bold\b/i.test(raw)) return "elder";
  if (/青年|成年|young|adult/i.test(raw)) return "young";
  // 中文数字年龄（如“两百岁以上”“二百岁”“百岁”）：只用于老年判断，不用于精确年龄。
  if (/[两二三五八九十百千]\s*百?\s*岁|[百千]\s*岁|上百岁|上百岁数/.test(raw)) return "elder";
  return "";
}

export function normalizeGender(value) {
  if (value === null || value === undefined || typeof value === "object") return "";
  const raw = String(value).trim().toLowerCase();
  if (!raw) return "";
  if (/unknown|unspecified|none|n\/a|未知|不详|无|非二元|中性|they\s*\/\s*them|they|them/.test(raw)) return "";
  if (/female|woman|girl|she\s*\/\s*her|she|her|hers|女|少女|女孩|女童|女士|小姐|夫人|妈妈|母亲|姐姐|妹妹/.test(raw)) return "female";
  if (/male|\bman\b|boy|he\s*\/\s*him|he|him|his|男|少年|男孩|男童|先生|父亲|爸爸|哥哥|弟弟/.test(raw)) return "male";
  return "";
}

function fallbackContainers(actor) {
  if (!actor || typeof actor !== "object") return [];
  return [actor, actor.fallbackProfile, actor.character, actor.character?.identity, actor.character?.profile, actor.characterState, actor.characterState?.identity, actor.profile, actor.identity, actor.meta, actor.metadata]
    .filter((item) => item && typeof item === "object" && !Array.isArray(item));
}

function pickField(actor, keys) {
  for (const container of fallbackContainers(actor)) {
    for (const key of keys) {
      const value = container[key];
      if (value !== undefined && value !== null && String(value).trim() !== "") return value;
    }
  }
  return "";
}

// 资料未填时，从描述/外貌/声音/示范等文本保守推断；不猜名字。
export function collectProfileText(actor) {
  if (!actor || typeof actor !== "object") return "";
  const fields = ["description", "appearance", "background", "summary", "intro", "role", "personality", "voice", "mannerisms", "tags", "keywords", "features", "body"];
  const parts = [];
  for (const container of fallbackContainers(actor)) {
    for (const field of fields) {
      const value = container[field];
      if (Array.isArray(value)) parts.push(value.map(String).join(" "));
      else if (typeof value === "string" && value.trim()) parts.push(value);
    }
  }
  return parts.join(" ").slice(0, 16000);
}

// 明确性别/年龄线索：服饰、体态、身份称谓等权重高于代词；避免“吉他/其他/他人/他们”被当成“他”。
const FEMALE_STRONG = /少女|姑娘|女士|小姐|夫人|母亲|妈妈|姐姐|妹妹|女儿|妻子|女友|女性|女子|女装|女生|学姐|学妹|师姐|师妹|阿姨|奶奶|外婆|婆婆|新娘|伴娘|连衣裙|百褶裙|长裙|短裙|裙装|半身裙|裙摆|裙子|旗袍|高跟鞋|蕾丝|吊带|抹胸|胸衣|口红|双马尾|马尾|辫子|发髻|盘发|发饰|发卡|蝴蝶结|女仆|女王|公主|女神|女声|修女|尼姑|新娘|花嫁|婚纱/g;
const MALE_STRONG = /少年|男子|男生|男孩|先生|父亲|爸爸|哥哥|弟弟|儿子|男友|丈夫|男性|男装|西装|胡须|胡茬|胡子|喉结|男声|肩背极宽|肩背宽阔|肩背笔直|肩宽|肩膀宽|高个肩宽|虎背熊腰|魁梧|壮硕|巨人|庞大身躯|身形高大|军装|军服|军帽|军靴|甲胄|重甲|盔甲|皮甲|王子|国王|皇帝|公爵|老爷|大叔|大哥|祖先|父亲般/g;
const FEMALE_PRONOUN = /她/g;
// 排除“其他/他们/他人/他乡/他处/他物/他日/他时/他国/他方/他者/他杀/他律/他用/他意/他心/他念/他顾/他望/吉他”等非人称“他”。
const MALE_PRONOUN = /(?<![其吉])他(?!们|人|乡|处|物|日|时|地|国|方|者|杀|律|用|意|心|念|顾|望|性)/g;

export function inferTraitsFromText(actor) {
  const fullText = collectProfileText(actor);
  if (!fullText) return { age: "", gender: "" };
  let age = "";
  const explicitAge = fullText.match(/(\d{1,3})\s*岁/) || fullText.match(/年龄\s*[:：]?\s*(\d{1,3})/);
  if (explicitAge) age = normalizeAgeBand(explicitAge[1]);
  if (!age) {
    if (/幼年|儿童|孩童|小女孩|小男孩|女童|男童|萝莉|正太/.test(fullText)) age = "child";
    else if (/老年|老人|年迈|高龄|老妇人|老先生|老太太|老爷子|[两二三五八九十百千]\s*百?\s*岁|[百千]\s*岁/.test(fullText)) age = "elder";
    else if (/中年|中年女性|中年男性|中年人/.test(fullText)) age = "middle";
    else if (/少女|少年|青少年|高中生|初中生|女高中生|男高中生/.test(fullText)) age = "teen";
    else if (/青年|成年女性|成年男性|大学生|女大学生|男大学生/.test(fullText)) age = "young";
  }
  // 性别线索打分：明确身份/服饰/体态词权重高（×3），代词权重低（×1）。
  let female = 0;
  let male = 0;
  female += (fullText.match(FEMALE_STRONG) || []).length * 3;
  male += (fullText.match(MALE_STRONG) || []).length * 3;
  // “长发/扎起”只作弱线索（+1），避免压过明确的“男性/胡须/肩宽”等强线索。
  const femaleWeak = fullText.match(/长发|披肩发|头发扎起|扎起|扎着|扎在脑后|扎在|盘起|体态轻|体态娇小|身形纤细|纤细|身材娇小|娇小/g);
  female += (femaleWeak || []).length;
  // 体型/声音的男性线索只作弱线索：女性战士也可能有肌肉、低沉声线，避免压过“长发/扎发”等直接线索。
  const maleWeak = fullText.match(/肌肉|硬朗|高大|低沉|沙哑|宽肩|体格/g);
  male += (maleWeak || []).length;
  female += (fullText.match(FEMALE_PRONOUN) || []).length;
  male += (fullText.match(MALE_PRONOUN) || []).length;
  // 若文本明确写出“女妖男性”等同时含男女的词，男性/女性强线索各+3，由男性线索（如“男性”）和上下文决定；保持对称。
  const inferredGender = female > male ? "female" : (male > female ? "male" : "");
  return { age, gender: inferredGender };
}

// 读取角色年龄段与性别：优先外观年龄/visualAge（外貌年龄）→ 年龄；性别看 visualGender/gender/pronouns；
// 资料为空时再从描述/外貌文本保守推断；仍无线索则留空，由调用方按 id/名字或书库多数兜底。
export function resolveFallbackTraits(actor = "") {
  if (!actor || typeof actor !== "object") return { age: "", gender: "" };
  const visualAge = pickField(actor, ["visualAge", "apparentAge", "displayAge", "fallbackAge", "visual_age"]);
  const rawAge = pickField(actor, ["age", "ageBand", "ageLabel", "fallbackAge"]);
  const rawGender = pickField(actor, ["visualGender", "fallbackGender", "gender", "pronouns", "sex", "visual_gender"]);
  let age = normalizeAgeBand(visualAge) || normalizeAgeBand(rawAge);
  let gender = normalizeGender(rawGender);
  if (!age || !gender) {
    const inferred = inferTraitsFromText(actor);
    if (!age) age = inferred.age;
    if (!gender) gender = inferred.gender;
  }
  return { age, gender };
}

// 叙事规则/称呼表等“伪人物”条目：导入器按人物实体落盘，但不是可出场角色；不进入角色来源、世界角色与默认立绘。
export function isNarrativeRuleEntry(entity = {}) {
  if (!entity || typeof entity !== "object") return false;
  const name = text(entity.name);
  const description = text(entity.description);
  if (/^(人物使用规则|人物规则|称呼表|关系表|规则表|人物关系表|使用说明|人物说明|世界观说明)$/.test(name)) return true;
  if (/^【(人物使用|称呼|关系|规则|禁用|示范)】/.test(description) && !text(entity.appearance) && !text(entity.voice) && !text(entity.species)) return true;
  return false;
}

// 给一个书库的角色来源补全展示用性别/年龄（不改磁盘）：
// 1) 明确字段优先；2) 文本可推断则采用；3) 仍无线索时，按本库已明确/可推断角色的多数性别兜底；4) 年龄只补可推断项。
// 返回新数组，每项含 gender（男/女）与 age（青年/少年/…，仅在原 age/visualAge 都为空且可推断时补），并带 inferred 标记。
export function enrichCharacterSourcesWithTraits(sources = []) {
  const rows = (Array.isArray(sources) ? sources : []).filter((item) => item && typeof item === "object").map((source) => ({ ...source }));
  const computed = rows.map((source) => {
    const explicitGender = normalizeGender(pickField(source, ["visualGender", "fallbackGender", "gender", "pronouns", "sex"]));
    const inferred = inferTraitsFromText(source);
    return { explicitGender, inferred };
  });
  let female = 0;
  let male = 0;
  for (const item of computed) {
    const g = item.explicitGender || item.inferred.gender;
    if (g === "female") female += 1;
    else if (g === "male") male += 1;
  }
  const majority = female > male ? "female" : (male > female ? "male" : "");
  rows.forEach((source, index) => {
    const { explicitGender, inferred } = computed[index];
    const current = normalizeGender(pickField(source, ["visualGender", "fallbackGender", "gender", "pronouns", "sex"]));
    if (current) {
      source.gender = GENDER_LABELS[current] || current;
    } else {
      const picked = explicitGender || inferred.gender || majority;
      if (picked) {
        source.gender = GENDER_LABELS[picked] || picked;
        source.genderInferred = true;
      }
    }
    if (!normalizeAgeBand(source.age) && !normalizeAgeBand(source.visualAge) && inferred.age) {
      source.age = AGE_BAND_LABELS[inferred.age] || inferred.age;
      source.ageInferred = true;
    }
  });
  return { sources: rows, majority, counts: { female, male } };
}

export { AGE_BANDS };
