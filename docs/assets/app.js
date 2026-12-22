import {
    BUILTIN_DIRECTIVE_REGISTRY,
    BUILTIN_DIRECTIVE_MAP,
    DIRECTIVE_CATEGORY_META,
    DIRECTIVE_CATEGORY_LABELS,
} from './engine/directive-registry.js';
import { parseScriptWithErrors } from './engine/script-parser.js';
import { DOC_PAGES } from './docs-content.js';

const mainEl = document.getElementById('main-content');
const sidebarEl = document.getElementById('sidebar');
const backdropEl = document.getElementById('sidebar-backdrop');
const toastEl = document.getElementById('toast');
const searchModal = document.getElementById('search-modal');
const searchInput = document.getElementById('global-search-input');
const searchResultsEl = document.getElementById('global-search-results');

const dirState = { q: '', cat: 'all', mode: 'all' };
let checkerDraft = `<vn_script>
@bg(classroom_sunset, crossfade)
@bgm(daily_soft)
@show(Alice, 微笑, left, close)
Alice(微笑)：「放学后的教室，总觉得格外安静呢。」
@camera(zoom=1.35, pan=left, motion=snap_in, lines=2)
Alice(害羞)：「那个……@anim(Alice, flinch) @wait(350)其实我一直想问你一件事。」
@choice(认真听她说, 笑着打岔, anchor=教室对话)
@branch(认真听她说)
@var(好感度, +5)
Alice(开心)：「谢谢你愿意听我说完！」
@endbranch
@branch(笑着打岔)
Alice(生气)：「喂，认真一点啦！」
@endbranch
</vn_script>`;

const CHECKER_PRESETS = {
    basic: checkerDraft,
    camera: `<vn_script>
@bg(rooftop_night)
@show(Alice, 惊讶, center)
@camera(zoom=1.45, motion=dolly_zoom, lines=2)
Alice(惊讶)：「等等……你刚才说什么？」
@bg_blur(medium, lines=2)
@spotlight(Alice, dramatic, lines=2)
Alice(悲伤)：「原来从一开始，你就已经知道了啊……」
</vn_script>`,
    flow: `<vn_script>
@roll(1d20, dice)
@if(dice >= 12)
@var(local:已发现线索, true)
（你敏锐地察觉到了桌面上的异常划痕。）
@else
（四周一片寂静，什么也没发现。）
@endif
@timer(10, 2)
@choice(追问真相, 假装没看见, anchor=线索抉择)
</vn_script>`,
    broken: `<vn_script>
@bg(classroom)
@not_a_real_cmd(123)
@camera(zoom=1.3
Alice(微笑)：「这条脚本里故意留了两个错误，方便看自查报错效果。」
</vn_script>`,
};

function esc(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

let toastTimer = null;
function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
}

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        showToast('已复制到剪贴板');
    } catch {
        showToast('复制失败，请手动选中复制');
    }
}

function initTheme() {
    const saved = localStorage.getItem('stge-docs-theme');
    if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
    document.getElementById('btn-theme').addEventListener('click', () => {
        const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
        document.documentElement.dataset.theme = next;
        localStorage.setItem('stge-docs-theme', next);
    });
}

function closeDrawer() {
    sidebarEl.classList.remove('is-open');
    backdropEl.classList.remove('is-open');
}

function initSidebar() {
    document.getElementById('sidebar-dir-count').textContent = String(BUILTIN_DIRECTIVE_REGISTRY.length);
    document.getElementById('sidebar-guide-links').innerHTML = DOC_PAGES
        .map(p => `<a href="#guide/${p.id}" class="sidebar-link" data-route="guide/${p.id}">${esc(p.title)}</a>`)
        .join('');

    const catCounts = new Map();
    for (const d of BUILTIN_DIRECTIVE_REGISTRY) catCounts.set(d.category, (catCounts.get(d.category) || 0) + 1);

    document.getElementById('sidebar-cat-links').innerHTML = DIRECTIVE_CATEGORY_META
        .filter(c => catCounts.get(c.id) > 0)
        .map(c => `<a href="#directives/${c.id}" class="sidebar-link" data-route="directives/${c.id}"><span>${esc(c.label)}</span><span class="badge-count">${catCounts.get(c.id)}</span></a>`)
        .join('');

    document.getElementById('btn-menu').addEventListener('click', () => {
        sidebarEl.classList.toggle('is-open');
        backdropEl.classList.toggle('is-open');
    });
    backdropEl.addEventListener('click', closeDrawer);
    sidebarEl.addEventListener('click', (e) => { if (e.target.closest('a')) closeDrawer(); });
}

function updateActiveNav(route) {
    const navKey = route.startsWith('directives') ? 'directives' : (route === 'checker' ? 'checker' : 'guide');
    document.querySelectorAll('.topnav-link').forEach(a => a.classList.toggle('is-active', a.dataset.nav === navKey));
    document.querySelectorAll('.sidebar-link').forEach(a => a.classList.toggle('is-active', a.dataset.route === route));
}

function renderGuide(pageId) {
    const idx = Math.max(0, DOC_PAGES.findIndex(p => p.id === pageId));
    const page = DOC_PAGES[idx];
    const prev = DOC_PAGES[idx - 1];
    const next = DOC_PAGES[idx + 1];
    updateActiveNav(`guide/${page.id}`);

    mainEl.innerHTML = `
        <article class="doc-article">
            <h1>${esc(page.title)}</h1>
            <p class="lead">${esc(page.lead)}</p>
            <div id="doc-toc-slot"></div>
            ${page.html}
            <div class="doc-pager">
                ${prev ? `<a class="pager-btn" href="#guide/${prev.id}"><small>上一节</small><span>${esc(prev.title)}</span></a>` : ''}
                ${next ? `<a class="pager-btn next" href="#guide/${next.id}"><small>下一节</small><span>${esc(next.title)}</span></a>` : `<a class="pager-btn next" href="#directives"><small>下一步</small><span>浏览指令速查表 →</span></a>`}
            </div>
        </article>
    `;

    const tocSlot = document.getElementById('doc-toc-slot');
    const headings = [...mainEl.querySelectorAll('.doc-article h2, .doc-article h3')];
    if (tocSlot && headings.length >= 4) {
        const groups = [];
        headings.forEach((h, i) => {
            const id = `doc-sec-${i}`;
            h.id = id;
            const text = h.textContent.trim();
            if (h.tagName === 'H2' || groups.length === 0) {
                groups.push({ id, text, children: [] });
            } else {
                groups[groups.length - 1].children.push({ id, text });
            }
        });
        const itemsHtml = groups.map(g => {
            const sub = g.children.length
                ? `<ul class="doc-toc-sub">${g.children.map(c => `<li><a href="javascript:void(0)" data-toc-target="${c.id}">${esc(c.text)}</a></li>`).join('')}</ul>`
                : '';
            return `<li><a class="doc-toc-h2" href="javascript:void(0)" data-toc-target="${g.id}">${esc(g.text)}</a>${sub}</li>`;
        }).join('');
        tocSlot.innerHTML = `
            <details class="doc-toc" open>
                <summary>本页目录</summary>
                <ul class="doc-toc-list">${itemsHtml}</ul>
            </details>
        `;
        tocSlot.querySelectorAll('a[data-toc-target]').forEach(a => {
            a.addEventListener('click', (e) => {
                e.preventDefault();
                const target = document.getElementById(a.dataset.tocTarget);
                if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
        });
    }
    window.scrollTo({ top: 0 });
}

function matchDirective(d) {
    if (dirState.cat !== 'all' && d.category !== dirState.cat) return false;
    if (dirState.mode === 'core' && d.promptMode !== 'core') return false;
    if (dirState.mode === 'on' && !(d.promptMode === 'toggle' && d.defaultEnabled !== false)) return false;
    if (dirState.mode === 'off' && !(d.promptMode === 'toggle' && d.defaultEnabled === false)) return false;
    if (dirState.mode === 'inline' && !d.inlineAllowed) return false;
    if (dirState.mode === 'lines' && !d.supportsLines) return false;
    const q = dirState.q.trim().toLowerCase();
    if (!q) return true;
    const hay = [
        d.name, '@' + d.name, d.signature, d.description, d.example,
        ...(d.aliases || []),
        ...(d.params || []).flatMap(p => [p.name, p.desc, p.values]),
    ].join(' ').toLowerCase();
    return hay.includes(q);
}

function renderDirectiveCard(d) {
    const catLabel = DIRECTIVE_CATEGORY_LABELS[d.category] || d.category;
    const modeTag = d.promptMode === 'core'
        ? '<span class="tag core">核心常驻</span>'
        : (d.promptMode === 'toggle'
            ? (d.defaultEnabled === false ? '<span class="tag off">默认关闭</span>' : '<span class="tag on">默认开启</span>')
            : '<span class="tag">配套指令</span>');
    const extraTags = [
        `<span class="tag">${esc(catLabel)}</span>`,
        modeTag,
        d.inlineAllowed ? '<span class="tag">支持内联</span>' : '',
        d.supportsLines ? '<span class="tag">支持 lines=N</span>' : '',
        d.allowBare ? '<span class="tag">可无参调用</span>' : '',
    ].filter(Boolean).join('');

    const paramsHtml = (d.params && d.params.length > 0) ? `
        <details class="dir-params">
            <summary>参数说明（${d.params.length} 项）</summary>
            <table class="doc-table">
                <thead><tr><th>参数</th><th>说明</th><th>可选值 / 默认</th></tr></thead>
                <tbody>
                    ${d.params.map(p => `<tr>
                        <td><code>${esc(p.kw ? `${p.name}=` : p.name)}</code>${p.required ? ' *' : ''}</td>
                        <td>${esc(p.desc || '')}</td>
                        <td>${p.values ? `<code>${esc(p.values)}</code>` : (p.enumRef ? `<code>${esc(p.enumRef)}</code>` : '—')}${p.defaultValue ? `（默认 <code>${esc(p.defaultValue)}</code>）` : ''}</td>
                    </tr>`).join('')}
                </tbody>
            </table>
        </details>
    ` : '';

    return `
        <div class="dir-card" data-dir="${esc(d.name)}">
            <div class="dir-card-head">
                <div class="dir-sig">${esc(d.signature || '@' + d.name)}</div>
                <div class="dir-tags">${extraTags}</div>
            </div>
            <p class="dir-desc">${esc(d.description)}</p>
            ${d.aliases?.length ? `<div class="dir-meta"><span>中文/别名：${d.aliases.map(a => `<code>${esc(a)}</code>`).join(' ')}</span></div>` : ''}
            ${d.example ? `
                <div class="dir-example">
                    <code>${esc(d.example)}</code>
                    <div class="dir-actions">
                        <button type="button" class="btn-xs" data-copy="${esc(d.example)}">复制</button>
                        <button type="button" class="btn-xs" data-try="${esc(d.example)}">自查</button>
                    </div>
                </div>
            ` : ''}
            ${paramsHtml}
        </div>
    `;
}

function renderDirectivesPage(catFromRoute = 'all') {
    if (catFromRoute) dirState.cat = catFromRoute;
    updateActiveNav(dirState.cat === 'all' ? 'directives' : `directives/${dirState.cat}`);

    const cats = [{ id: 'all', label: '全部分类' }, ...DIRECTIVE_CATEGORY_META.filter(c => BUILTIN_DIRECTIVE_REGISTRY.some(d => d.category === c.id))];
    const modes = [
        { id: 'all', label: '全部状态' },
        { id: 'core', label: '核心常驻' },
        { id: 'on', label: '默认开启' },
        { id: 'off', label: '默认关闭' },
        { id: 'inline', label: '支持内联' },
        { id: 'lines', label: '支持 lines=N' },
    ];

    mainEl.innerHTML = `
        <div class="page-head">
            <h1>指令速查表（${BUILTIN_DIRECTIVE_REGISTRY.length} 条内置指令）</h1>
            <p>直接同步自 <code>core/directive-registry.js</code>，支持按分类、默认开关、中英文别名与参数实时检索。</p>
        </div>
        <div class="filter-bar">
            <input type="search" class="input filter-search" id="dir-search" placeholder="搜索 @指令名、别名、功能说明或参数…" value="${esc(dirState.q)}" />
        </div>
        <div class="chip-row" id="dir-cat-chips">
            ${cats.map(c => `<button type="button" class="chip ${dirState.cat === c.id ? 'is-active' : ''}" data-cat="${esc(c.id)}">${esc(c.label)}</button>`).join('')}
        </div>
        <div class="chip-row" id="dir-mode-chips">
            ${modes.map(m => `<button type="button" class="chip ${dirState.mode === m.id ? 'is-active' : ''}" data-mode="${esc(m.id)}">${esc(m.label)}</button>`).join('')}
        </div>
        <div class="dir-stats" id="dir-stats"></div>
        <div class="dir-list" id="dir-list"></div>
    `;

    const refresh = () => {
        const list = BUILTIN_DIRECTIVE_REGISTRY.filter(matchDirective);
        document.getElementById('dir-stats').textContent = `当前显示 ${list.length} / ${BUILTIN_DIRECTIVE_REGISTRY.length} 条指令`;
        document.getElementById('dir-list').innerHTML = list.length
            ? list.map(renderDirectiveCard).join('')
            : '<div class="callout">未找到匹配的指令，请放宽筛选条件。</div>';
    };

    document.getElementById('dir-search').addEventListener('input', (e) => { dirState.q = e.target.value; refresh(); });
    document.getElementById('dir-cat-chips').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-cat]');
        if (!btn) return;
        dirState.cat = btn.dataset.cat;
        location.hash = dirState.cat === 'all' ? '#directives' : `#directives/${dirState.cat}`;
    });
    document.getElementById('dir-mode-chips').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-mode]');
        if (!btn) return;
        dirState.mode = btn.dataset.mode;
        e.currentTarget.querySelectorAll('.chip').forEach(c => c.classList.toggle('is-active', c.dataset.mode === dirState.mode));
        refresh();
    });
    document.getElementById('dir-list').addEventListener('click', (e) => {
        const copyBtn = e.target.closest('[data-copy]');
        if (copyBtn) return copyText(copyBtn.dataset.copy);
        const tryBtn = e.target.closest('[data-try]');
        if (tryBtn) {
            checkerDraft = `<vn_script>\n${tryBtn.dataset.try}\nAlice(微笑)：「预览测试台词。」\n</vn_script>`;
            location.hash = '#checker';
        }
    });
    refresh();
}

function summarizeCue(c) {
    if (c.type === 'dialogue' || c.type === 'thought') {
        const prefix = c.speaker ? `${c.speaker}${c.expression ? `(${c.expression})` : ''}：` : '';
        const inl = c.inlineCues?.length ? ` [内联×${c.inlineCues.length}]` : '';
        return `${prefix}${c.text || ''}${inl}`;
    }
    if (c.type === 'narration') return `${c.text || ''}${c.inlineCues?.length ? ` [内联×${c.inlineCues.length}]` : ''}`;
    const pairs = Object.entries(c)
        .filter(([k, v]) => !['type', 'blocking', 'index', 'inlineCues'].includes(k) && v !== null && v !== undefined && v !== '' && v !== false)
        .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`);
    return pairs.join(', ') || '（无附加参数）';
}

function renderCheckerPage() {
    updateActiveNav('checker');
    mainEl.innerHTML = `
        <div class="page-head">
            <h1>在线命令自查</h1>
            <p>直接运行扩展真实解析器 <code>parseScriptWithErrors</code>，实时检测语法错误、未知指令、默认关闭提醒与 Cue 解析结果。</p>
        </div>
        <div class="checker-grid">
            <div class="panel">
                <div class="panel-head">
                    <span>演出脚本输入</span>
                    <div class="dir-actions">
                        <button type="button" class="btn-xs" data-preset="basic">基础示例</button>
                        <button type="button" class="btn-xs" data-preset="camera">镜头特效</button>
                        <button type="button" class="btn-xs" data-preset="flow">条件分支</button>
                        <button type="button" class="btn-xs" data-preset="broken">报错测试</button>
                    </div>
                </div>
                <textarea class="checker-editor mono" id="checker-input" spellcheck="false">${esc(checkerDraft)}</textarea>
            </div>
            <div class="panel">
                <div class="panel-head">
                    <span>自查结果</span>
                    <span id="checker-meta" style="color:var(--text-muted);font-weight:400;"></span>
                </div>
                <div class="panel-body" id="checker-output"></div>
            </div>
        </div>
    `;

    const inputEl = document.getElementById('checker-input');
    const outputEl = document.getElementById('checker-output');
    const metaEl = document.getElementById('checker-meta');

    const runCheck = () => {
        const text = inputEl.value;
        checkerDraft = text;
        const res = parseScriptWithErrors(text);
        const warnings = [];
        if (text.trim() && !res.hasGalData) {
            warnings.push({ reason: '未检测到 <vn_script>...</vn_script> 包裹标签（运行时不会作为演出脚本触发）' });
        }

        const usedDefaultOff = new Set();
        const atRe = /@([a-zA-Z_][a-zA-Z0-9_]*)/g;
        let m;
        while ((m = atRe.exec(text)) !== null) {
            const spec = BUILTIN_DIRECTIVE_MAP[m[1].toLowerCase()];
            if (spec && spec.promptMode === 'toggle' && spec.defaultEnabled === false) usedDefaultOff.add(spec.name);
        }
        if (usedDefaultOff.size > 0) {
            warnings.push({
                reason: `脚本包含默认关闭的进阶指令：${[...usedDefaultOff].map(n => '@' + n).join('、')}（需在工作台「指令库」勾选开启才会注入提示词）`,
            });
        }

        metaEl.textContent = `${res.cues.length} 条 Cue · ${res.errors.length} 个错误`;
        const banner = res.errors.length > 0
            ? `<div class="status-banner err">发现 ${res.errors.length} 处解析错误，请先修正后再写入角色卡或提示词。</div>`
            : (warnings.length > 0
                ? `<div class="status-banner warn">语法通过，但有 ${warnings.length} 条注意事项。</div>`
                : `<div class="status-banner ok">语法完全通过，共解析出 ${res.cues.length} 条有效演出 Cue。</div>`);

        const diagsHtml = (res.errors.length || warnings.length) ? `<div class="diag-list">
            ${res.errors.map(e => `<div class="diag-item err"><strong>第 ${e.line ?? '?'} 行：${esc(e.reason)}</strong>${e.raw ? `<code>${esc(e.raw)}</code>` : ''}</div>`).join('')}
            ${warnings.map(w => `<div class="diag-item warn">${esc(w.reason)}</div>`).join('')}
        </div>` : '';

        const cuesHtml = res.cues.length
            ? `<div style="font-size:12.5px;color:var(--text-muted);margin-bottom:6px;">解析出的 Cue 序列：</div>
               <div class="cue-list">${res.cues.map(c => `<div class="cue-row"><span class="cue-type">${esc(c.type)}</span><span class="cue-summary">${esc(summarizeCue(c))}</span></div>`).join('')}</div>`
            : '<div style="font-size:13px;color:var(--text-muted);">暂无可执行的演出 Cue。</div>';

        outputEl.innerHTML = banner + diagsHtml + cuesHtml;
    };

    let timer = null;
    inputEl.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(runCheck, 120); });
    mainEl.querySelectorAll('[data-preset]').forEach(btn => {
        btn.addEventListener('click', () => {
            inputEl.value = CHECKER_PRESETS[btn.dataset.preset] || '';
            runCheck();
        });
    });
    runCheck();
}

function initGlobalSearch() {
    const open = () => { searchModal.showModal(); searchInput.value = ''; renderResults(''); searchInput.focus(); };
    const close = () => { if (searchModal.open) searchModal.close(); };

    const renderResults = (q) => {
        const clean = q.trim().toLowerCase();
        const items = [];
        for (const p of DOC_PAGES) {
            if (!clean || (p.title + ' ' + p.lead + ' ' + p.html).toLowerCase().includes(clean)) {
                items.push({ href: `#guide/${p.id}`, title: `文档 · ${p.title}`, sub: p.lead });
            }
        }
        for (const d of BUILTIN_DIRECTIVE_REGISTRY) {
            const hay = [d.name, '@' + d.name, d.description, ...(d.aliases || [])].join(' ').toLowerCase();
            if (!clean || hay.includes(clean)) {
                items.push({ href: `#directives/${d.category}`, title: d.signature || `@${d.name}`, sub: d.description, dirName: d.name });
            }
        }
        const top = items.slice(0, 18);
        searchResultsEl.innerHTML = top.length
            ? top.map(it => `<a class="search-item" href="${it.href}" data-dir="${esc(it.dirName || '')}"><span>${esc(it.title)}</span><small>${esc(it.sub)}</small></a>`).join('')
            : '<div style="padding:14px;color:var(--text-muted);font-size:13px;">无匹配结果</div>';
    };

    document.getElementById('btn-search').addEventListener('click', open);
    document.getElementById('btn-search-close').addEventListener('click', close);
    searchModal.addEventListener('click', (e) => { if (e.target === searchModal) close(); });
    searchInput.addEventListener('input', (e) => renderResults(e.target.value));
    searchResultsEl.addEventListener('click', (e) => {
        const a = e.target.closest('a');
        if (!a) return;
        if (a.dataset.dir) dirState.q = a.dataset.dir;
        close();
    });
    window.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); }
    });
}

function handleRoute() {
    const raw = (location.hash || '#guide/overview').replace(/^#/, '');
    if (raw === 'checker') return renderCheckerPage();
    if (raw === 'directives') return renderDirectivesPage('all');
    if (raw.startsWith('directives/')) return renderDirectivesPage(raw.slice('directives/'.length));
    if (raw.startsWith('guide/')) return renderGuide(raw.slice('guide/'.length));
    return renderGuide('overview');
}

initTheme();
initSidebar();
initGlobalSearch();
window.addEventListener('hashchange', handleRoute);
handleRoute();
