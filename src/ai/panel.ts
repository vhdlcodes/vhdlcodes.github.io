/**
 * AI assistant panel (build17) — site-wide chat box, AI-native bench.
 * Primary: Tier 1 Chrome built-in AI + Tier 4 deep-link prompt copy.
 * Local WebLLM model is explicit opt-in with size shown first.
 * Page is fully usable with zero AI download. No API keys.
 */
import {
  AI_TARGETS, DEEP_LINKS, LOCAL_MODELS, buildPrompt, parseReply,
  templateGenerate, tierLabel, validateCircuitJson,
  type AiTarget, type AiTier,
} from './assistant';

type LM = {
  availability: () => Promise<string>;
  create: (opts?: unknown) => Promise<{ prompt: (p: string) => Promise<string> }>;
};

const $ = (id: string) => document.getElementById(id);
let localEngine: { chat: { completions: { create: (o: unknown) => Promise<{ choices: { message: { content: string } }[] }> } } } | null = null;

function pageContext() {
  const editor = ($('editor') ?? $('code-editor')) as HTMLTextAreaElement | null;
  return { page: location.pathname, code: editor?.value ?? '' };
}

function setStatus(text: string) {
  const el = $('ai-status');
  if (el) el.textContent = text;
}

function showResult(code: string, notes: string, tier: AiTier) {
  const out = $('ai-output') as HTMLElement;
  out.hidden = false;
  out.innerHTML = '';
  const badge = document.createElement('div');
  badge.className = 'ai-tier-badge';
  badge.textContent = tierLabel(tier);
  out.append(badge);
  if (code) {
    const pre = document.createElement('pre');
    pre.className = 'ai-code';
    pre.textContent = code;
    out.append(pre);
  }
  if (notes) {
    const p = document.createElement('p');
    p.className = 'ai-notes';
    p.textContent = notes;
    out.append(p);
  }
  const actions = document.createElement('div');
  actions.className = 'ai-actions';
  if (code) {
    const insert = document.createElement('button');
    insert.type = 'button';
    insert.className = 'chip-btn ai-primary';
    insert.textContent = 'Insert into editor (you confirm)';
    insert.addEventListener('click', () => {
      const editor = ($('editor') ?? $('code-editor')) as HTMLTextAreaElement | null;
      if (!editor) {
        setStatus('No editor on this page — open Lab or Maker, or copy the code.');
        return;
      }
      if (!confirm('Replace the current editor contents with the generated code?')) return;
      editor.value = code;
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      editor.focus();
      setStatus('Inserted. Press Build/Run on the bench — diagnostics can be sent back here for a fix.');
    });
    actions.append(insert);
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'chip-btn';
    copy.textContent = 'Copy code';
    copy.addEventListener('click', async () => {
      await navigator.clipboard.writeText(code);
      setStatus('Copied.');
    });
    actions.append(copy);
  }
  out.append(actions);
}

async function chromeTier(prompt: string): Promise<string | null> {
  const LM = (globalThis as { LanguageModel?: LM }).LanguageModel;
  if (!LM) return null;
  const availability = await LM.availability().catch(() => 'unavailable');
  if (availability === 'unavailable') return null;
  setStatus(availability === 'available'
    ? 'Chrome built-in AI is ready (on-device)…'
    : 'Chrome is downloading its on-device model (one time, managed by Chrome)…');
  const session = await LM.create();
  return session.prompt(prompt);
}

async function localTier(prompt: string): Promise<string | null> {
  if (!localEngine) return null;
  const reply = await localEngine.chat.completions.create({
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.4,
    max_tokens: 900,
  });
  return reply.choices[0]?.message?.content ?? '';
}

async function generate() {
  const ask = ($('ai-ask') as HTMLTextAreaElement).value.trim();
  const target = ($('ai-target') as HTMLSelectElement).value as AiTarget;
  if (!ask) { setStatus('Type what you want to build first.'); return; }
  const prompt = buildPrompt(target, ask, pageContext());
  setStatus('Thinking…');
  try {
    const chromeReply = await chromeTier(prompt);
    if (chromeReply) {
      const { code, notes } = parseReply(chromeReply);
      showResult(code || chromeReply, code ? notes : '', 'chrome-builtin');
      setStatus('Done — review, then insert. Nothing runs until you press Build/Run.');
      return;
    }
  } catch (e) {
    setStatus(`Chrome built-in AI failed (${(e as Error).message}). Trying other tiers…`);
  }
  try {
    const localReply = await localTier(prompt);
    if (localReply) {
      let { code, notes } = parseReply(localReply);
      if (target === 'circuit' && code) {
        const v = validateCircuitJson(code);
        if (!v.ok) notes = `⚠ Circuit JSON check: ${v.error}. ${notes}`;
      }
      showResult(code || localReply, code ? notes : '', 'local-model');
      setStatus('Done — review, then insert.');
      return;
    }
  } catch (e) {
    setStatus(`Local model failed (${(e as Error).message}).`);
  }
  const template = templateGenerate(target, ask);
  if (template) {
    showResult(template, 'Instant template — no AI model was available in this browser. For free-form generation, copy the prompt to your own AI account below, or opt in to the local model.', 'template');
    setStatus('Template ready.');
    return;
  }
  setStatus('No on-device AI in this browser and no template matches. Use “Copy prompt” below with your own Meta AI / Gemini / ChatGPT account, then paste the reply back.');
}

async function downloadLocalModel() {
  const select = $('ai-model') as HTMLSelectElement;
  const model = LOCAL_MODELS[Number(select.value)] ?? LOCAL_MODELS[1];
  const gpu = (navigator as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
  if (!gpu || !(await gpu.requestAdapter().catch(() => null))) {
    setStatus('WebGPU is not available in this browser/device, so the local model cannot run here. Chrome built-in AI or prompt copy still work.');
    return;
  }
  if (!confirm(`Download ${model.label}?\n\n• ${model.downloadMB} MB download from Hugging Face (model CDN, not this site)\n• ~${model.vramGB} GB GPU memory while running\n• Cached in your browser afterwards; works offline\n• License ${model.license}\n\nNothing downloads unless you confirm.`)) return;
  const bar = $('ai-progress') as HTMLProgressElement;
  bar.hidden = false;
  setStatus(`Downloading ${model.label} (${model.downloadMB} MB)…`);
  try {
    const url = 'https://esm.run/@mlc-ai/web-llm';
    const webllm = await import(/* @vite-ignore */ url);
    localEngine = await webllm.CreateMLCEngine(model.id, {
      initProgressCallback: (p: { progress: number; text: string }) => {
        bar.value = Math.round(p.progress * 100);
        setStatus(p.text);
      },
    });
    bar.hidden = true;
    setStatus(`${model.label} ready — prompts never leave this device. Ask away.`);
  } catch (e) {
    bar.hidden = true;
    setStatus(`Local model download failed: ${(e as Error).message}. The bench still works; try prompt copy.`);
  }
}

export function initAiPanel() {
  const toggle = $('ai-toggle');
  const panel = $('ai-panel');
  if (!toggle || !panel) return;
  toggle.addEventListener('click', async () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) {
      const LM = (globalThis as { LanguageModel?: LM }).LanguageModel;
      const availability = LM ? await LM.availability().catch(() => 'unavailable') : 'unavailable';
      setStatus(availability === 'available'
        ? '✦ Chrome built-in AI ready — free, on-device, no key. Prompts never leave this device.'
        : availability === 'unavailable'
          ? 'No built-in AI in this browser. Copy a prompt to your own AI account, use instant templates, or opt in to a local model below.'
          : '✦ Chrome built-in AI can download its on-device model on first use (managed by Chrome, no key).');
      ($('ai-ask') as HTMLTextAreaElement)?.focus();
    }
  });
  $('ai-close')?.addEventListener('click', () => { panel.hidden = true; });
  $('ai-generate')?.addEventListener('click', () => void generate());
  $('ai-copy-prompt')?.addEventListener('click', async () => {
    const ask = ($('ai-ask') as HTMLTextAreaElement).value.trim() || 'Help me build something on this bench.';
    const target = ($('ai-target') as HTMLSelectElement).value as AiTarget;
    await navigator.clipboard.writeText(buildPrompt(target, ask, pageContext()));
    setStatus('Prompt copied — paste it into Meta AI, Gemini, or ChatGPT (your own account), then paste the reply back here.');
  });
  document.querySelectorAll<HTMLAnchorElement>('.ai-deep-link').forEach((a) => {
    a.addEventListener('click', async () => {
      const ask = ($('ai-ask') as HTMLTextAreaElement).value.trim() || 'Help me build something on this bench.';
      const target = ($('ai-target') as HTMLSelectElement).value as AiTarget;
      await navigator.clipboard.writeText(buildPrompt(target, ask, pageContext())).catch(() => undefined);
      setStatus(`Prompt copied — paste it into ${a.textContent?.trim()} and bring the reply back.`);
    });
  });
  $('ai-paste-import')?.addEventListener('click', () => {
    const text = ($('ai-paste') as HTMLTextAreaElement).value;
    const { code, notes } = parseReply(text);
    if (!code) { setStatus('No code block or circuit JSON found in the pasted reply.'); return; }
    const target = ($('ai-target') as HTMLSelectElement).value as AiTarget;
    if (target === 'circuit') {
      const v = validateCircuitJson(code);
      if (!v.ok) { setStatus(`Circuit JSON check failed: ${v.error}`); return; }
      setStatus(`Circuit JSON valid (${v.count} components). Insert/copy to use it.`);
    }
    showResult(code, notes, 'deep-link');
  });
  $('ai-download-model')?.addEventListener('click', () => void downloadLocalModel());
  // URL parameters so external AIs can link into live benches:
  // ?code=<url-encoded> or ?example=<name> (example handled by benches).
  const params = new URLSearchParams(location.search);
  const codeParam = params.get('code');
  if (codeParam) {
    panel.hidden = false;
    showResult(codeParam, 'Loaded from a ?code= link. Review before inserting — links can carry anyone’s code.', 'deep-link');
  }
}

export { AI_TARGETS, DEEP_LINKS, LOCAL_MODELS };
