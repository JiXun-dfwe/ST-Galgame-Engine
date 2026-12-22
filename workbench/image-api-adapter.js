import { readBlobAsDataUrl } from '../core/utils.js';

/**
 * Unified Image Generation Adapter: `generateWithReference({ refImages, prompt, aspectRatio })`.
 * Supports:
 * - OpenAI Images Edit (`/images/edits`, fallback `/images/generations`)
 * - Google Gemini Image API (`:generateContent` with inlineData reference images)
 * - Stable Diffusion WebUI (`/sdapi/v1/img2img` or `/sdapi/v1/txt2img`)
 * - ComfyUI API (`/prompt` + `/history/{id}` + `/view`)
 */

async function toBlobAndBase64(input) {
    let blob;
    if (input instanceof Blob) {
        blob = input;
    } else if (typeof input === 'string' && input.startsWith('data:')) {
        const res = await fetch(input);
        blob = await res.blob();
    } else if (typeof input === 'string') {
        const res = await fetch(input);
        if (!res.ok) throw new Error(`Failed to load reference image: ${input}`);
        blob = await res.blob();
    } else {
        throw new Error('Unsupported reference image type');
    }

    const dataUrl = await readBlobAsDataUrl(blob, '读取参考图失败');
    const base64 = String(dataUrl).replace(/^data:[^;]+;base64,/, '');
    const mimeType = blob.type || 'image/png';
    return { blob, base64, dataUrl, mimeType };
}

function detectImageMimeFromBytes(bytes) {
    if (!bytes || bytes.length < 4) return null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
    if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
        && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
    return null;
}

async function readImageOrJsonResponse(res, providerLabel) {
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (contentType.startsWith('image/') || contentType.includes('application/octet-stream')) {
        const blob = await res.blob();
        const loaded = await toBlobAndBase64(blob);
        return { isBinary: true, result: loaded };
    }
    if (contentType.includes('application/json') || contentType.includes('+json')) {
        const json = await res.json();
        return { isBinary: false, json };
    }
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const sniffedMime = detectImageMimeFromBytes(bytes);
    if (sniffedMime) {
        const blob = new Blob([buf], { type: sniffedMime });
        const loaded = await toBlobAndBase64(blob);
        return { isBinary: true, result: loaded };
    }
    const text = new TextDecoder('utf-8').decode(bytes);
    try {
        return { isBinary: false, json: JSON.parse(text) };
    } catch {
        throw new Error(`${providerLabel} returned unexpected response (${contentType || 'unknown'}): ${text.slice(0, 160)}`);
    }
}

function aspectToDimensions(aspectRatio = '2:3') {
    switch (aspectRatio) {
        case '16:9': return { width: 1280, height: 720, openaiSize: '1536x1024' };
        case '4:3': return { width: 1024, height: 768, openaiSize: '1024x1024' };
        case '1:1': return { width: 1024, height: 1024, openaiSize: '1024x1024' };
        case '2:3':
        case '3:4':
        default: return { width: 768, height: 1152, openaiSize: '1024x1536' };
    }
}

async function generateOpenAi({ refImages, prompt, aspectRatio, cfg, signal }) {
    const baseUrl = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const headers = {};
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    const size = cfg.size || aspectToDimensions(aspectRatio).openaiSize;
    const model = cfg.model || 'gpt-image-1';

    const endpoint = refImages.length > 0 ? '/images/edits' : '/images/generations';
    const hasV1 = /\/v1$/i.test(baseUrl);
    const candidateUrls = hasV1
        ? [`${baseUrl}${endpoint}`]
        : [`${baseUrl}${endpoint}`, `${baseUrl}/v1${endpoint}`];

    let reqBody;
    if (refImages.length > 0) {
        const form = new FormData();
        form.append('model', model);
        form.append('prompt', prompt);
        form.append('size', size);
        if (!/^gpt-image-/i.test(model)) {
            form.append('response_format', 'b64_json');
        }
        for (let i = 0; i < refImages.length; i++) {
            const loaded = await toBlobAndBase64(refImages[i]);
            form.append(refImages.length > 1 ? 'image[]' : 'image', loaded.blob, `ref_${i}.png`);
        }
        reqBody = form;
    } else {
        headers['Content-Type'] = 'application/json';
        const genBody = { model, prompt, size };
        if (!/^gpt-image-/i.test(model)) {
            genBody.response_format = 'b64_json';
        }
        reqBody = JSON.stringify(genBody);
    }

    let res;
    for (let i = 0; i < candidateUrls.length; i++) {
        res = await fetch(candidateUrls[i], { method: 'POST', headers, body: reqBody, signal });
        if (res.status !== 404 || i === candidateUrls.length - 1) break;
    }

    if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`OpenAI Image API error (${res.status}): ${errText.slice(0, 200)}`);
    }
    const parsed = await readImageOrJsonResponse(res, 'OpenAI Image API');
    if (parsed.isBinary) return parsed.result;
    const json = parsed.json;
    const item = json?.data?.[0];
    if (item?.b64_json) return { base64: item.b64_json, dataUrl: `data:image/png;base64,${item.b64_json}` };
    if (item?.url) {
        const loaded = await toBlobAndBase64(item.url);
        return { blob: loaded.blob, base64: loaded.base64, dataUrl: loaded.dataUrl, mimeType: loaded.mimeType };
    }
    throw new Error('OpenAI Image API returned no image data.');
}

async function generateGemini({ refImages, prompt, aspectRatio, cfg, signal }) {
    const baseUrl = (cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    const model = cfg.model || 'gemini-2.5-flash-image-preview';
    if (!cfg.apiKey) throw new Error('Gemini API key is not configured.');

    const parts = [{ text: `${prompt}\nAspect ratio: ${aspectRatio || '2:3'}` }];
    for (const ref of refImages) {
        const loaded = await toBlobAndBase64(ref);
        parts.push({ inlineData: { mimeType: loaded.mimeType, data: loaded.base64 } });
    }

    const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    const res = await fetch(url, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
        }),
    });
    if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Gemini Image API error (${res.status}): ${errText.slice(0, 200)}`);
    }
    const parsed = await readImageOrJsonResponse(res, 'Gemini Image API');
    if (parsed.isBinary) return parsed.result;
    const json = parsed.json;
    const outParts = json?.candidates?.[0]?.content?.parts || [];
    const imgPart = outParts.find(p => p?.inlineData?.data);
    if (!imgPart) throw new Error('Gemini Image API returned no image part.');
    const mime = imgPart.inlineData.mimeType || 'image/png';
    return {
        base64: imgPart.inlineData.data,
        dataUrl: `data:${mime};base64,${imgPart.inlineData.data}`,
    };
}

async function generateSdWebui({ refImages, prompt, aspectRatio, cfg, signal }) {
    const baseUrl = (cfg.baseUrl || 'http://127.0.0.1:7860').replace(/\/+$/, '');
    const { width, height } = aspectToDimensions(aspectRatio);
    const hasRef = refImages.length > 0;
    const payload = {
        prompt,
        negative_prompt: 'lowres, bad anatomy, text, watermark, signature, blurry, extra limbs',
        steps: Number(cfg.steps || 26),
        cfg_scale: Number(cfg.cfgScale || 7),
        sampler_name: cfg.sampler || 'DPM++ 2M Karras',
        width,
        height,
    };

    if (hasRef) {
        const loaded = await toBlobAndBase64(refImages[0]);
        payload.init_images = [loaded.base64];
        payload.denoising_strength = Number(cfg.denoisingStrength ?? 0.55);
    }

    const endpoint = hasRef ? '/sdapi/v1/img2img' : '/sdapi/v1/txt2img';
    const res = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`SD WebUI error (${res.status})`);
    const parsed = await readImageOrJsonResponse(res, 'SD WebUI');
    if (parsed.isBinary) return parsed.result;
    const json = parsed.json;
    const b64 = json?.images?.[0];
    if (!b64) throw new Error('SD WebUI returned no image.');
    return { base64: b64, dataUrl: `data:image/png;base64,${b64}` };
}

async function generateComfyUi({ refImages, prompt, cfg, signal }) {
    const baseUrl = (cfg.baseUrl || 'http://127.0.0.1:8188').replace(/\/+$/, '');
    if (!cfg.workflowJson?.trim()) {
        throw new Error('ComfyUI workflow JSON template is required in Image API settings.');
    }

    let uploadedRefName = '';
    if (refImages.length > 0) {
        const loaded = await toBlobAndBase64(refImages[0]);
        const form = new FormData();
        form.append('image', loaded.blob, `stge_ref_${Date.now()}.png`);
        const upRes = await fetch(`${baseUrl}/upload/image`, { method: 'POST', body: form, signal });
        if (upRes.ok) {
            const upJson = await upRes.json();
            uploadedRefName = upJson?.name || '';
        }
    }

    const rawWorkflow = cfg.workflowJson
        .replace(/\{\{PROMPT\}\}/g, () => JSON.stringify(prompt).slice(1, -1))
        .replace(/\{\{REF_IMAGE\}\}/g, () => JSON.stringify(uploadedRefName).slice(1, -1));
    const workflow = JSON.parse(rawWorkflow);

    const queueRes = await fetch(`${baseUrl}/prompt`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: workflow }),
    });
    if (!queueRes.ok) throw new Error(`ComfyUI /prompt error (${queueRes.status})`);
    const { prompt_id: promptId } = await queueRes.json();

    // Poll /history/{promptId}
    for (let attempt = 0; attempt < 90; attempt++) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        await new Promise(r => setTimeout(r, 1000));
        const histRes = await fetch(`${baseUrl}/history/${encodeURIComponent(promptId)}`, { signal });
        if (!histRes.ok) continue;
        const hist = await histRes.json();
        const outputs = hist?.[promptId]?.outputs;
        if (!outputs) continue;
        for (const nodeOut of Object.values(outputs)) {
            const imgInfo = nodeOut?.images?.[0];
            if (imgInfo?.filename) {
                const viewUrl = `${baseUrl}/view?filename=${encodeURIComponent(imgInfo.filename)}&subfolder=${encodeURIComponent(imgInfo.subfolder || '')}&type=${encodeURIComponent(imgInfo.type || 'output')}`;
                const loaded = await toBlobAndBase64(viewUrl);
                return { base64: loaded.base64, dataUrl: loaded.dataUrl };
            }
        }
    }
    throw new Error('ComfyUI generation timed out.');
}

/**
 * Unified entry point for both Sprite Workbench and Dynamic CG Orchestrator.
 */
export async function generateWithReference({ refImages = [], prompt, aspectRatio = '2:3', imageApiConfig, signal = null }) {
    const provider = imageApiConfig?.provider || 'openai_edit';
    if (provider === 'openai_edit') {
        return generateOpenAi({ refImages, prompt, aspectRatio, cfg: imageApiConfig.openai || {}, signal });
    }
    if (provider === 'gemini') {
        return generateGemini({ refImages, prompt, aspectRatio, cfg: imageApiConfig.gemini || {}, signal });
    }
    if (provider === 'sd_webui') {
        return generateSdWebui({ refImages, prompt, aspectRatio, cfg: imageApiConfig.sdWebui || {}, signal });
    }
    if (provider === 'comfyui') {
        return generateComfyUi({ refImages, prompt, cfg: imageApiConfig.comfyui || {}, signal });
    }
    throw new Error(`Unsupported image provider: ${provider}`);
}