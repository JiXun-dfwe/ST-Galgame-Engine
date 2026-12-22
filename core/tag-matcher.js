/**
 * Lightweight bilingual fuzzy tag matcher for local BG / AMB / SFX mappings.
 * Combines exact match, containment, concept-normalized token overlap, and CJK bigram Dice similarity.
 */

const SYNONYM_GROUPS = [
    ['morning', 'dawn', 'sunrise', '早', '早晨', '清晨', '黎明', '日出'],
    ['noon', 'day', 'daytime', 'afternoon', '白天', '中午', '午后', '晴天'],
    ['sunset', 'dusk', 'evening', 'twilight', '黄昏', '傍晚', '夕阳', '日落', '落日'],
    ['night', 'midnight', 'nighttime', 'starry', 'moonlight', '夜', '夜晚', '深夜', '午夜', '星空', '月夜'],
    ['rain', 'rainy', 'drizzle', 'downpour', '雨', '下雨', '暴雨', '细雨', '雨声', '雨夜'],
    ['snow', 'snowy', 'blizzard', '雪', '下雪', '雪夜', '暴雪'],
    ['wind', 'breeze', 'gale', '风', '微风', '狂风', '风声'],
    ['thunder', 'storm', 'lightning', '雷', '雷声', '雷雨', '暴风雨'],
    ['fire', 'fireplace', 'campfire', 'bonfire', 'flame', '火', '壁炉', '篝火', '火焰'],
    ['ocean', 'sea', 'wave', 'waves', 'beach', 'coast', '海', '海边', '海浪', '沙滩', '海滩'],
    ['forest', 'woods', 'jungle', '森林', '树林', '林间'],
    ['bird', 'birds', 'chirp', '鸟', '鸟鸣', '鸟叫'],
    ['cicada', 'cicadas', '蝉', '蝉鸣'],
    ['water', 'river', 'stream', 'creek', '水', '流水', '溪流', '河边'],
    ['classroom', 'class', '教室'],
    ['school', 'campus', 'academy', '学校', '校园', '学院'],
    ['rooftop', 'roof', '天台', '屋顶'],
    ['corridor', 'hallway', '走廊', '过道'],
    ['bedroom', 'room', 'dorm', '卧室', '房间', '寝室'],
    ['living', 'livingroom', 'lounge', '客厅', '起居室'],
    ['kitchen', '厨房'],
    ['cafe', 'coffee', 'coffeeshop', '咖啡', '咖啡厅', '咖啡馆'],
    ['street', 'city', 'town', 'downtown', 'alley', '街道', '街景', '城市', '商业街', '小巷'],
    ['park', 'garden', '公园', '花园'],
    ['library', 'bookstore', '图书馆', '书店'],
    ['hospital', 'clinic', 'infirmary', '医院', '保健室', '诊所'],
    ['train', 'subway', 'station', '电车', '火车', '地铁', '车站'],
    ['shrine', 'temple', '神社', '寺庙'],
    ['restaurant', 'bar', 'tavern', 'izakaya', '餐厅', '饭店', '酒吧', '居酒屋'],
    ['office', '办公室'],
    ['footsteps', 'footstep', 'steps', 'walk', 'walking', 'run', 'running', '脚步', '脚步声', '跑步'],
    ['door', 'dooropen', 'doorclose', 'slam', '门', '开门', '关门', '摔门'],
    ['knock', 'knocking', '敲门', '敲击'],
    ['crowd', 'chatter', 'murmur', 'bustle', '人群', '嘈杂', '喧闹', '人声'],
    ['clock', 'tick', 'ticking', '钟', '时钟', '滴答'],
    ['heartbeat', 'heart', '心跳', '心跳声'],
    ['glass', 'shatter', 'break', '玻璃', '碎裂', '破碎'],
    ['phone', 'ring', 'ringtone', 'cellphone', '电话', '手机', '铃声'],
    ['keyboard', 'typing', 'type', '键盘', '打字'],
    ['bell', 'chime', 'schoolbell', '铃', '钟声', '下课铃', '上课铃'],
    ['car', 'traffic', 'engine', '车', '汽车', '车流', '交通'],
    ['applause', 'clap', 'clapping', '掌声', '鼓掌'],
    ['laugh', 'laughter', 'giggle', '笑', '笑声'],
    ['cry', 'sob', 'weeping', '哭', '哭声', '抽泣'],
    ['sigh', '叹气', '叹息'],
    ['sword', 'blade', 'clash', 'slash', '剑', '刀剑', '斩击'],
    ['gun', 'gunshot', 'shot', 'rifle', '枪', '枪声', '射击'],
    ['explosion', 'boom', 'blast', '爆炸', '轰鸣'],
];

const ASCII_SYNONYM_MAP = new Map();
const CJK_SYNONYM_LIST = [];

for (const group of SYNONYM_GROUPS) {
    const canonical = group[0];
    for (const term of group) {
        const lower = term.toLowerCase();
        if (/^[a-z0-9]+$/.test(lower)) {
            ASCII_SYNONYM_MAP.set(lower, canonical);
        } else {
            CJK_SYNONYM_LIST.push([lower, canonical]);
        }
    }
}
CJK_SYNONYM_LIST.sort((a, b) => b[0].length - a[0].length);

function normalizeText(raw) {
    return String(raw || '')
        .toLowerCase()
        .trim()
        .replace(/[_\-/,，、|·:：()（）\[\]【】.]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function extractConceptTokens(normalized) {
    const tokens = new Set();
    if (!normalized) return tokens;

    const asciiMatches = normalized.match(/[a-z0-9]+/g) || [];
    for (const w of asciiMatches) {
        if (w.length <= 1) continue;
        tokens.add(ASCII_SYNONYM_MAP.get(w) || w);
    }

    const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g) || [];
    for (const run of cjkRuns) {
        let rest = run;
        for (const [term, canonical] of CJK_SYNONYM_LIST) {
            if (rest.includes(term)) {
                tokens.add(canonical);
                rest = rest.split(term).join(' ');
            }
        }
        for (const piece of rest.split(/\s+/).filter(Boolean)) {
            if (piece.length >= 2) tokens.add(piece);
            else if (piece.length === 1 && run.length === 1) tokens.add(piece);
        }
    }
    return tokens;
}

function getBigrams(compact) {
    const set = new Set();
    for (let i = 0; i < compact.length - 1; i++) {
        set.add(compact.slice(i, i + 2));
    }
    return set;
}

function diceSets(a, b) {
    if (!a.size || !b.size) return 0;
    let inter = 0;
    for (const x of a) {
        if (b.has(x)) inter++;
    }
    return (2 * inter) / (a.size + b.size);
}

export function splitMultiTags(raw) {
    return String(raw || '')
        .split(/[,，]+/)
        .map(s => s.trim())
        .filter(Boolean);
}

export function hasExactTagAlias(query, candidateKey) {
    const q = String(query || '').trim().toLowerCase();
    if (!q || !candidateKey) return false;
    const c = String(candidateKey).trim().toLowerCase();
    if (c === q) return true;
    const aliases = splitMultiTags(candidateKey);
    return aliases.length > 1 && aliases.some(a => a.toLowerCase() === q);
}

function scoreSingleTagPair(query, candidate) {
    const qRaw = String(query || '').trim().toLowerCase();
    const cRaw = String(candidate || '').trim().toLowerCase();
    if (!qRaw || !cRaw) return 0;
    if (qRaw === cRaw) return 1;

    const qNorm = normalizeText(qRaw);
    const cNorm = normalizeText(cRaw);
    if (!qNorm || !cNorm) return 0;
    if (qNorm === cNorm) return 0.98;

    const qCompact = qNorm.replace(/\s+/g, '');
    const cCompact = cNorm.replace(/\s+/g, '');
    if (qCompact === cCompact) return 0.96;

    let containScore = 0;
    const minLen = Math.min(qCompact.length, cCompact.length);
    const maxLen = Math.max(qCompact.length, cCompact.length);
    if (minLen >= 2 && (qCompact.includes(cCompact) || cCompact.includes(qCompact))) {
        containScore = 0.72 + 0.23 * (minLen / maxLen);
    }

    const qTokens = extractConceptTokens(qNorm);
    const cTokens = extractConceptTokens(cNorm);
    const tokenScore = diceSets(qTokens, cTokens);

    let bigramScore = 0;
    if (minLen >= 2) {
        bigramScore = diceSets(getBigrams(qCompact), getBigrams(cCompact));
    }

    return Math.max(containScore, tokenScore, bigramScore);
}

function scoreTagSimilarity(query, candidate) {
    const qStr = String(query || '').trim();
    const cStr = String(candidate || '').trim();
    if (!qStr || !cStr) return 0;

    let best = scoreSingleTagPair(qStr, cStr);
    if (best >= 1) return 1;

    const cParts = splitMultiTags(cStr);
    const qParts = splitMultiTags(qStr);

    if (cParts.length > 1) {
        for (const cp of cParts) {
            const s = scoreSingleTagPair(qStr, cp);
            if (s > best) best = s;
            if (best >= 1) return 1;
        }
    }
    if (qParts.length > 1) {
        for (const qp of qParts) {
            const sWhole = scoreSingleTagPair(qp, cStr);
            if (sWhole > best) best = sWhole;
            for (const cp of cParts) {
                const sPart = scoreSingleTagPair(qp, cp);
                if (sPart > best) best = sPart;
            }
            if (best >= 1) return 1;
        }
    }
    return best;
}

export function fuzzyMatchTag(query, candidateKeys, { threshold = 0.48 } = {}) {
    if (!query || !Array.isArray(candidateKeys) || candidateKeys.length === 0) return null;
    let bestKey = null;
    let bestScore = 0;
    for (const key of candidateKeys) {
        if (!key) continue;
        const score = scoreTagSimilarity(query, key);
        if (score > bestScore) {
            bestScore = score;
            bestKey = key;
        }
    }
    if (bestKey && bestScore >= threshold) {
        return { key: bestKey, score: bestScore };
    }
    return null;
}

const EMOTION_GROUPS = [
    ['neutral', 'calm', 'normal', 'serious', 'default', '平静', '冷静', '冷淡', '严肃', '面无表情', '淡定', '正常', '自然', '沉思', '认真', '思索', '冷漠'],
    ['joy', 'happy', 'smile', 'laugh', 'amusement', 'excitement', 'delight', 'cheerful', 'glad', 'grin', '开心', '微笑', '笑', '愉悦', '高兴', '喜悦', '愉快', '大笑', '兴奋', '满足', '温柔', '笑眯眯', '轻笑', '莞尔', '灿烂'],
    ['shy', 'embarrassment', 'blush', 'flustered', 'bashful', 'timid', '害羞', '脸红', '羞涩', '羞赧', '不好意思', '局促', '腼腆', '慌张', '扭捏', '窘迫'],
    ['love', 'affection', 'caring', 'admiration', 'fond', 'adore', '爱慕', '心动', '宠溺', '深情', '迷恋', '倾慕', '喜欢', '含情'],
    ['tease', 'smug', 'teasing', 'playful', 'mischievous', 'pride', 'proud', '得意', '自豪', '调侃', '狡黠', '坏笑', '戏谑', '傲娇', '骄傲', '自信', '挑眉'],
    ['surprise', 'surprised', 'shock', 'shocked', 'astonished', 'amazed', 'startled', '惊讶', '震惊', '吃惊', '诧异', '愕然', '惊愕', '愣住', '呆住', '意外'],
    ['anger', 'angry', 'mad', 'furious', 'rage', 'annoyance', 'annoyed', 'irritated', 'pout', 'glare', '生气', '愤怒', '恼火', '不满', '气愤', '暴怒', '发怒', '厌烦', '鼓腮', '嘟嘴', '气鼓鼓', '冷眼', '瞪视', '嫌弃'],
    ['sadness', 'sad', 'grief', 'cry', 'crying', 'tears', 'sob', 'disappointment', 'melancholy', 'depressed', 'lonely', 'hurt', '悲伤', '难过', '伤心', '哭', '哭泣', '流泪', '落泪', '委屈', '失落', '沮丧', '忧郁', '哀伤', '痛苦', '寂寞', '低落', '哽咽'],
    ['fear', 'scared', 'afraid', 'terrified', 'nervousness', 'nervous', 'anxious', 'worried', 'panic', 'uneasy', '害怕', '恐惧', '紧张', '焦虑', '担心', '担忧', '不安', '惊恐', '慌乱', '畏惧', '颤抖'],
    ['confusion', 'confused', 'puzzled', 'curiosity', 'curious', 'doubt', 'suspicious', 'awkward', '困惑', '疑惑', '迷茫', '好奇', '怀疑', '疑问', '不解', '尴尬', '无奈', '无语', '苦笑', '汗颜'],
    ['relief', 'relieved', 'relaxed', 'sleepy', 'tired', 'exhausted', '释然', '安心', '放松', '松了口气', '疲惫', '困倦', '累', '慵懒'],
];

const EMOTION_EXACT_MAP = new Map();
const EMOTION_TERMS_BY_LEN = [];
for (const group of EMOTION_GROUPS) {
    const canonical = group[0];
    for (const term of group) {
        const lower = term.toLowerCase();
        EMOTION_EXACT_MAP.set(lower, canonical);
        EMOTION_TERMS_BY_LEN.push([lower, canonical]);
    }
}
EMOTION_TERMS_BY_LEN.sort((a, b) => b[0].length - a[0].length);

function splitExprAndPose(raw) {
    const clean = String(raw || '').trim().toLowerCase();
    if (!clean) return { exprPart: '', posePart: '' };
    const parts = clean.split(/[_\-\s]+/).filter(Boolean);
    if (parts.length <= 1) return { exprPart: clean, posePart: '' };
    return { exprPart: parts[0], posePart: parts.slice(1).join('_') };
}

export function getEmotionGroup(exprText) {
    const clean = String(exprText || '').trim().toLowerCase();
    if (!clean) return null;
    if (EMOTION_EXACT_MAP.has(clean)) return EMOTION_EXACT_MAP.get(clean);
    for (const [term, canonical] of EMOTION_TERMS_BY_LEN) {
        if (term.length >= 2 && (clean.includes(term) || term.includes(clean))) return canonical;
    }
    return null;
}

function pickRandomAvoidLast(list, lastApplied = '') {
    if (!list.length) return null;
    if (list.length === 1) return list[0];
    const lastLower = String(lastApplied || '').trim().toLowerCase();
    const filtered = lastLower ? list.filter(item => item.toLowerCase() !== lastLower) : list;
    const pool = filtered.length > 0 ? filtered : list;
    return pool[Math.floor(Math.random() * pool.length)];
}

export function getBuiltinTagsForLabel(label) {
    const raw = String(label || '').trim();
    if (!raw) return [];
    const { exprPart } = splitExprAndPose(raw);
    const groupKey = getEmotionGroup(exprPart) || getEmotionGroup(raw);
    if (!groupKey) return [raw];
    const group = EMOTION_GROUPS.find(g => g[0] === groupKey);
    if (!group) return [raw];
    const out = [raw];
    for (const term of group) {
        if (!out.some(t => t.toLowerCase() === term.toLowerCase())) out.push(term);
    }
    return out;
}

function extractSpriteNameFromPath(sp) {
    const rawPath = String(sp?.path || '');
    const rawFile = rawPath.split('/').pop()?.split('?')[0] || '';
    let fileName = rawFile;
    try { fileName = decodeURIComponent(rawFile); } catch { /* keep raw */ }
    const stem = fileName.replace(/\.[^.]+$/, '');
    return stem || String(sp?.label || 'neutral');
}

export function resolveSpriteWithTagMap(requestedExpr, sprites, folderTagMap = null, { lastAppliedPath = '' } = {}) {
    const list = Array.isArray(sprites) ? sprites.filter(sp => sp && sp.path) : [];
    if (!list.length) return null;
    const clean = String(requestedExpr || 'neutral').trim().toLowerCase();
    const req = splitExprAndPose(clean);
    const tagMap = (folderTagMap && typeof folderTagMap === 'object') ? folderTagMap : {};

    const entries = list.map((sp) => {
        const spriteName = extractSpriteNameFromPath(sp);
        const cfg = tagMap[spriteName] || null;
        const customTags = Array.isArray(cfg?.tags)
            ? [...new Set(cfg.tags.map(t => String(t || '').trim()).filter(Boolean))]
            : [];
        const fallbackLabel = String(sp.label || '').trim();
        const effectiveTags = customTags.length > 0 ? customTags : (fallbackLabel ? [fallbackLabel] : []);
        const lowerTags = effectiveTags.map(t => t.toLowerCase());
        return {
            sprite: sp,
            spriteName,
            tags: effectiveTags,
            lowerTags,
            isDefault: Boolean(cfg?.isDefault),
        };
    });

    const pickAvoidLast = (cands) => {
        if (!cands.length) return null;
        if (cands.length === 1) return cands[0];
        const filtered = lastAppliedPath ? cands.filter(c => c.sprite.path !== lastAppliedPath) : cands;
        const pool = filtered.length > 0 ? filtered : cands;
        return pool[Math.floor(Math.random() * pool.length)];
    };

    const exact = entries.filter(e => e.lowerTags.includes(clean));
    if (exact.length > 0) {
        const picked = pickAvoidLast(exact);
        return { sprite: picked.sprite, matchedKey: clean, spriteName: picked.spriteName, isFallback: false };
    }

    if (req.posePart && req.exprPart) {
        const exprOnly = entries.filter(e => e.lowerTags.includes(req.exprPart));
        if (exprOnly.length > 0) {
            const picked = pickAvoidLast(exprOnly);
            return { sprite: picked.sprite, matchedKey: req.exprPart, spriteName: picked.spriteName, isFallback: false };
        }
    }

    const explicitDefault = entries.find(e => e.isDefault);
    if (explicitDefault) {
        return { sprite: explicitDefault.sprite, matchedKey: '__default__', spriteName: explicitDefault.spriteName, isFallback: true };
    }

    const neutralFallback = entries.filter(e => e.lowerTags.includes('平静') || e.lowerTags.includes('neutral'));
    if (neutralFallback.length > 0) {
        const picked = pickAvoidLast(neutralFallback);
        return { sprite: picked.sprite, matchedKey: '平静', spriteName: picked.spriteName, isFallback: true };
    }

    const first = entries[0];
    return { sprite: first.sprite, matchedKey: '__first__', spriteName: first.spriteName, isFallback: true };
}

export function resolveBestExpressionMatch(requestedExpr, availableLabels, { lastApplied = '' } = {}) {
    const clean = String(requestedExpr || 'neutral').trim().toLowerCase();
    const available = Array.isArray(availableLabels) ? availableLabels.filter(Boolean) : [];
    if (!available.length) return clean;

    const exact = available.find(lbl => lbl.toLowerCase() === clean);
    if (exact) return exact;

    const req = splitExprAndPose(clean);
    const reqGroup = getEmotionGroup(req.exprPart) || getEmotionGroup(clean);

    if (req.posePart) {
        const exact = available.find(lbl => lbl.toLowerCase() === clean);
        if (exact) return exact;
    }

    const parsed = available.map(lbl => {
        const p = splitExprAndPose(lbl);
        return { label: lbl, exprPart: p.exprPart, posePart: p.posePart, group: getEmotionGroup(p.exprPart) || getEmotionGroup(lbl) };
    });

    const sameEmotion = parsed.filter(c => {
        if (reqGroup && c.group === reqGroup) return true;
        if (req.exprPart && c.exprPart === req.exprPart) return true;
        if (req.exprPart.length >= 2 && (c.exprPart.includes(req.exprPart) || req.exprPart.includes(c.exprPart))) return true;
        return false;
    });

    if (sameEmotion.length > 0) {
        if (req.posePart) {
            let bestCand = null, bestPoseScore = 0;
            for (const c of sameEmotion) {
                if (!c.posePart) continue;
                const s = scoreTagSimilarity(req.posePart, c.posePart);
                if (s > bestPoseScore) { bestPoseScore = s; bestCand = c; }
            }
            if (bestCand && bestPoseScore >= 0.45) return bestCand.label;
        }
        return pickRandomAvoidLast(sameEmotion.map(c => c.label), lastApplied);
    }

    const neutralCands = parsed.filter(c => c.group === 'neutral' || c.exprPart === 'neutral' || c.exprPart === '平静');
    if (neutralCands.length > 0) {
        if (req.posePart) {
            let bestN = null, bestScore = 0;
            for (const c of neutralCands) {
                if (!c.posePart) continue;
                const s = scoreTagSimilarity(req.posePart, c.posePart);
                if (s > bestScore) { bestScore = s; bestN = c; }
            }
            if (bestN && bestScore >= 0.45) return bestN.label;
        }
        return pickRandomAvoidLast(neutralCands.map(c => c.label), lastApplied);
    }

    return available[0];
}

