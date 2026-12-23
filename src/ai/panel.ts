/**
 * AI assistant panel (build17) — site-wide chat box, AI-native bench.
 * Primary: Tier 1 Chrome built-in AI + Tier 4 deep-link prompt copy.
 * No local-model download in this build (future option only).
 * Page is fully usable with zero AI download. No API keys.
 */
import {
  AI_TARGETS, DEEP_LINKS, buildPrompt, parseReply,
  tierLabel, validateCircuitJson,
  type AiTarget, type AiTier,
} from './assistant';

type LM = {
  availability: () => Promise<string>;
  create: (opts?: unknown) => Promise<{ prompt: (p: string) => Promise<string> }>;
};

const $ = (id: string) => document.getElementById(id);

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
  setStatus('Chrome built-in AI is not available in this browser. Your prompt is ready below: copy it into Meta AI, Gemini, or ChatGPT (your own account), then paste the reply back — insert and run work the same.');
  showResult('', 'Prompt ready to copy — use the account links above. Paste the reply back and it lands in the editor the same way.', 'deep-link');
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
          ? 'No built-in AI in this browser. Copy a prompt to your own Meta AI / Gemini / ChatGPT account and paste the reply back.'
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
  // URL parameters so external AIs can link into live benches:
  // ?code=<url-encoded> or ?example=<name> (example handled by benches).
  const params = new URLSearchParams(location.search);
  const codeParam = params.get('code');
  if (codeParam) {
    panel.hidden = false;
    showResult(codeParam, 'Loaded from a ?code= link. Review before inserting — links can carry anyone’s code.', 'deep-link');
  }
}

export { AI_TARGETS, DEEP_LINKS };
