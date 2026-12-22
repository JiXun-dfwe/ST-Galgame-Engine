/**
 * Pure helpers for resolving whether a clicked @choice on a historical floor
 * has already been chosen in the current branch or in another branch of the
 * same chat lineage, and picking the latest matching branch when duplicates exist.
 */

function normalizeChoiceValue(val) {
    return String(val || '')
        .replace(/\r\n/g, '\n')
        .replace(/\s+/g, ' ')
        .trim();
}

function extractChoiceTextCandidates(picked) {
    const set = new Set();
    const push = (v) => {
        const clean = normalizeChoiceValue(v);
        if (clean) set.add(clean);
    };
    if (typeof picked === 'string') {
        push(picked);
        const colonIdx = picked.indexOf(':');
        if (colonIdx > 0) push(picked.slice(colonIdx + 1));
        return set;
    }
    if (!picked || typeof picked !== 'object') return set;
    push(picked.label);
    push(picked.raw);
    if (typeof picked.raw === 'string') {
        const colonIdx = picked.raw.indexOf(':');
        if (colonIdx > 0) push(picked.raw.slice(colonIdx + 1));
    }
    return set;
}

function matchesChoiceValue(candidateText, picked) {
    const clean = normalizeChoiceValue(candidateText);
    if (!clean) return false;
    const targets = extractChoiceTextCandidates(picked);
    if (targets.size === 0) return false;
    if (targets.has(clean)) return true;
    const colonIdx = clean.indexOf(':');
    if (colonIdx > 0) {
        const stripped = normalizeChoiceValue(clean.slice(colonIdx + 1));
        if (stripped && targets.has(stripped)) return true;
    }
    return false;
}

function normalizeMsgKey(msg) {
    const role = msg?.is_user ? 'U' : 'A';
    const text = String(msg?.mes || '').trim().replace(/\r\n/g, '\n');
    const head = text.length > 240 ? text.slice(0, 240) + '#' + text.length : text;
    return `${role}:${head}`;
}

function hasMatchingPrefix(messagesA, messagesB, upToIndex) {
    if (!Array.isArray(messagesA) || !Array.isArray(messagesB)) return false;
    const end = Number(upToIndex);
    if (!Number.isInteger(end) || end < 0) return false;
    if (messagesA.length <= end || messagesB.length <= end) return false;
    for (let i = 0; i <= end; i++) {
        if (normalizeMsgKey(messagesA[i]) !== normalizeMsgKey(messagesB[i])) return false;
    }
    return true;
}

export function doesChatSelectChoiceAtFloor(messages, floorIdx, picked) {
    if (!Array.isArray(messages)) return false;
    const idx = Number(floorIdx);
    if (!Number.isInteger(idx) || idx < 0 || messages.length <= idx + 1) return false;
    const nextMsg = messages[idx + 1];
    if (nextMsg?.is_user && normalizeChoiceValue(nextMsg.mes)) {
        return matchesChoiceValue(nextMsg.mes, picked);
    }
    const recorded = messages[idx]?.extra?.galgameSnapshot?.selectedChoice;
    if (recorded) {
        return matchesChoiceValue(recorded, picked);
    }
    return false;
}

export function findNextAiFloorIdx(messages, floorIdx) {
    if (!Array.isArray(messages)) return null;
    const idx = Number(floorIdx);
    if (!Number.isInteger(idx) || idx < 0) return null;
    for (let i = idx + 1; i < messages.length; i++) {
        if (messages[i] && !messages[i].is_user) return i;
    }
    return messages.length > idx + 1 ? idx + 1 : null;
}

export function parseBranchTimestamp(val) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (val instanceof Date) {
        const t = val.getTime();
        return Number.isFinite(t) ? t : 0;
    }
    const raw = String(val || '').trim();
    if (!raw) return 0;
    if (/^\d+$/.test(raw)) {
        const n = Number(raw);
        return Number.isFinite(n) ? n : 0;
    }
    // SillyTavern humanizedDateTime format: "YYYY-MM-DD @HHh MMm SSs NNNms"
    const stMatch = raw.match(/(\d{4})-(\d{2})-(\d{2})\s*@\s*(\d{1,2})h\s*(\d{1,2})m\s*(\d{1,2})s(?:\s*(\d{1,3})ms)?/i);
    if (stMatch) {
        const [, y, mo, d, h, mi, s, ms = '0'] = stMatch;
        const t = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s), Number(ms)).getTime();
        if (Number.isFinite(t)) return t;
    }
    // Guard against V8 Date.parse misinterpreting strings like "Main - Branch #2" as Feb 2001
    if (!/\b(?:19|20)\d{2}\b/.test(raw)) return 0;
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : 0;
}

function extractBranchIndex(chatName) {
    const raw = String(chatName || '');
    const m = raw.match(/Branch\s*#(\d+)/i);
    if (!m) return 0;
    const n = Number(m[1]);
    return Number.isFinite(n) ? n : 0;
}

function computeCandidateRecency(chatObj, floorIdx, picked, branchTreeIndex = []) {
    const chatName = String(chatObj?.chatName || '').trim();
    const messages = Array.isArray(chatObj?.messages) ? chatObj.messages : [];
    let edgeTs = 0;
    if (Array.isArray(branchTreeIndex)) {
        for (const edge of branchTreeIndex) {
            if (!edge || typeof edge !== 'object') continue;
            if (String(edge.branchName || '').trim() !== chatName) continue;
            if (Number(edge.mesId) !== floorIdx) continue;
            if (edge.option && !matchesChoiceValue(edge.option, picked)) continue;
            const ts = parseBranchTimestamp(edge.ts);
            if (ts > edgeTs) edgeTs = ts;
        }
    }
    const lastMesTs = parseBranchTimestamp(chatObj?.lastMes);
    const nextMsgTs = parseBranchTimestamp(messages[floorIdx + 1]?.send_date);
    const lastMsg = messages[messages.length - 1];
    const lastMsgTs = parseBranchTimestamp(lastMsg?.send_date);
    const lastSnapTs = parseBranchTimestamp(lastMsg?.extra?.galgameSnapshot?.updatedAt);
    const nameTs = parseBranchTimestamp(chatName);
    const sortTs = Math.max(edgeTs, lastMesTs, nextMsgTs, lastMsgTs, lastSnapTs, nameTs);
    return {
        sortTs,
        branchNum: extractBranchIndex(chatName),
        chatName,
    };
}

/**
 * Resolves what should happen when the player clicks a choice on a historical floor.
 *
 * Returns one of:
 *  - { action: 'continue_current', chatName, nextAiFloorIdx }
 *  - { action: 'switch_branch', chatName, nextAiFloorIdx, matchCount }
 *  - { action: 'create_branch' }
 */
export function findLatestMatchingChoiceBranch({
    chats = [],
    currentChatName = '',
    currentMessages = [],
    floorIdx = -1,
    picked = null,
    branchTreeIndex = [],
} = {}) {
    const idx = Number(floorIdx);
    if (!Number.isInteger(idx) || idx < 0 || !Array.isArray(currentMessages) || currentMessages.length <= idx) {
        return { action: 'create_branch' };
    }

    // 1. Already on a branch that chose this exact option -> continue reading in place
    if (doesChatSelectChoiceAtFloor(currentMessages, idx, picked)) {
        return {
            action: 'continue_current',
            chatName: String(currentChatName || ''),
            nextAiFloorIdx: findNextAiFloorIdx(currentMessages, idx),
        };
    }

    // 2. Otherwise search sibling/other branches with the same prefix 0..floorIdx
    const curNameClean = String(currentChatName || '').trim();
    const candidates = [];
    for (const c of (Array.isArray(chats) ? chats : [])) {
        if (!c || !Array.isArray(c.messages)) continue;
        const name = String(c.chatName || '').trim();
        if (!name || (curNameClean && name === curNameClean)) continue;
        if (!hasMatchingPrefix(currentMessages, c.messages, idx)) continue;
        if (!doesChatSelectChoiceAtFloor(c.messages, idx, picked)) continue;
        candidates.push({
            chatObj: c,
            ...computeCandidateRecency(c, idx, picked, branchTreeIndex),
        });
    }

    if (candidates.length === 0) {
        return { action: 'create_branch' };
    }

    candidates.sort((a, b) => {
        if (b.sortTs !== a.sortTs) return b.sortTs - a.sortTs;
        if (b.branchNum !== a.branchNum) return b.branchNum - a.branchNum;
        return b.chatName.localeCompare(a.chatName);
    });

    const best = candidates[0];
    return {
        action: 'switch_branch',
        chatName: best.chatName,
        nextAiFloorIdx: findNextAiFloorIdx(best.chatObj.messages, idx),
        matchCount: candidates.length,
    };
}
