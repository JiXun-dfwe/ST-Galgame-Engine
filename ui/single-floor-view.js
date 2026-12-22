import { scrollMessageIntoChat } from '../core/utils.js';

export function createSingleFloorView({ getContext, getSettings, restoreFloorSnapshot }) {
    let activeViewMesId = null;
    const isSingleFloorActive = (s = getSettings()) => Boolean(s?.enabled && (s?.singleFloorMode || s?.immersiveMode));

    const getLatestAiMesId = () => {
        const chat = getContext().chat || [];
        for (let i = chat.length - 1; i >= 0; i--) {
            if (!chat[i]?.is_user) return i;
        }
        const allMes = document.querySelectorAll('#chat .mes[mesid]');
        if (allMes.length > 0) {
            const lastAttr = Number(allMes[allMes.length - 1].getAttribute('mesid'));
            if (!Number.isNaN(lastAttr)) return lastAttr;
        }
        return null;
    };

    const updateReturnLatestButton = (isViewingHistory) => {
        const s = getSettings();
        const shouldShow = Boolean(isSingleFloorActive(s) && isViewingHistory);
        let btn = document.getElementById('stge-return-latest-btn');
        if (!shouldShow) {
            if (btn) btn.classList.remove('is-visible');
            return;
        }
        if (!btn && document.body) {
            btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'stge-return-latest-btn';
            btn.className = 'stge-return-latest-btn';
            btn.title = '回到最新楼层';
            btn.innerHTML = '<i class="fa-solid fa-angles-down"></i><span>回到最新</span>';
            btn.addEventListener('click', async () => {
                const latestIdx = getLatestAiMesId();
                await setActiveViewFloor(latestIdx, { waitFrame: true });
                if (latestIdx !== null) {
                    await restoreFloorSnapshot(latestIdx);
                    const mesEl = document.querySelector(`#chat .mes[mesid="${latestIdx}"]`);
                    scrollMessageIntoChat(mesEl);
                }
            });
            document.body.appendChild(btn);
        }
        if (btn) btn.classList.add('is-visible');
    };

    const applySingleFloorDom = (targetIdx) => {
        const s = getSettings();
        if (!isSingleFloorActive(s)) {
            document.querySelectorAll('#chat .mes.stge-floor-active').forEach(el => el.classList.remove('stge-floor-active'));
            updateReturnLatestButton(false);
            return;
        }
        const latestIdx = getLatestAiMesId();
        const resolvedIdx = (targetIdx !== null && targetIdx !== undefined && !Number.isNaN(Number(targetIdx)))
            ? Number(targetIdx)
            : latestIdx;
        let targetEl = resolvedIdx !== null
            ? document.querySelector(`#chat .mes[mesid="${resolvedIdx}"]`)
            : null;
        if (!targetEl) {
            const allMes = document.querySelectorAll('#chat .mes');
            targetEl = allMes.length ? allMes[allMes.length - 1] : null;
        }
        document.querySelectorAll('#chat .mes.stge-floor-active').forEach((el) => {
            if (el !== targetEl) el.classList.remove('stge-floor-active');
        });
        if (targetEl) targetEl.classList.add('stge-floor-active');
        const effectiveIdx = targetEl ? Number(targetEl.getAttribute('mesid')) : resolvedIdx;
        updateReturnLatestButton(
            latestIdx !== null && effectiveIdx !== null && !Number.isNaN(effectiveIdx) && effectiveIdx !== latestIdx
        );
        window.STGalgameEngine?.syncFloorEndBar?.();
    };

    const setActiveViewFloor = async (mesId = null, { waitFrame = true } = {}) => {
        const latestIdx = getLatestAiMesId();
        const targetIdx = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)))
            ? Number(mesId)
            : latestIdx;
        activeViewMesId = targetIdx;
        applySingleFloorDom(targetIdx);
        const s = getSettings();
        if (isSingleFloorActive(s)) {
            if (waitFrame && typeof requestAnimationFrame === 'function') {
                await new Promise(r => requestAnimationFrame(() => r()));
            }
            if (targetIdx !== null) {
                const iframe = document.querySelector(`#chat .mes[mesid="${targetIdx}"] .mes_text iframe`);
                iframe?.contentWindow?.postMessage({ source: 'stge-plugin', command: 'sync_height' }, '*');
            }
        }
        return targetIdx;
    };

    const syncSingleFloorView = () => {
        const s = getSettings();
        if (!isSingleFloorActive(s)) {
            applySingleFloorDom(null);
            return;
        }
        const latestIdx = getLatestAiMesId();
        if (activeViewMesId === null || !document.querySelector(`#chat .mes[mesid="${activeViewMesId}"]`)) {
            activeViewMesId = latestIdx;
        }
        applySingleFloorDom(activeViewMesId);
    };

    const getActiveViewFloor = () => {
        if (activeViewMesId !== null && activeViewMesId !== undefined && Number.isInteger(Number(activeViewMesId))) {
            return Number(activeViewMesId);
        }
        const activeEl = document.querySelector('#chat .mes.stge-floor-active[mesid]');
        if (activeEl) {
            const attr = Number(activeEl.getAttribute('mesid'));
            if (Number.isInteger(attr) && attr >= 0) return attr;
        }
        return null;
    };

    return {
        getLatestAiMesId,
        getActiveViewFloor,
        setActiveViewFloor,
        syncSingleFloorView,
    };
}
