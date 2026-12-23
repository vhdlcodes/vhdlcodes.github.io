/** AI assistant pure-logic tests. Run: npm run test:ai */
import {
  buildPrompt, parseReply, templateGenerate, validateCircuitJson,
  DEEP_LINKS, tierLabel,
} from '../src/ai/assistant.js';

let passed = 0, failed = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) passed++; else { failed++; console.log(`FAIL ${name} ${extra}`); }
};

const prompt = buildPrompt('arduino', 'traffic light', { page: '/maker/', code: 'void setup(){}' });
check('prompt has grounding + ask + llms', prompt.includes('API subset') && prompt.includes('traffic light') && prompt.includes('llms.txt'));
check('prompt includes bench code', prompt.includes('void setup(){}'));
const vprompt = buildPrompt('verilog', 'counter', { page: '/lab/' });
check('verilog prompt has pin map', vprompt.includes('LEDR') && vprompt.includes('uart_rx'));

const parsed = parseReply('Here:\n```cpp\nvoid setup(){}\n```\n- note one');
check('parse fenced code', parsed.code === 'void setup(){}' && parsed.notes.includes('note'));
const parsedJson = parseReply('{"components":[{"type":"led"}]}');
check('parse bare json', parsedJson.code.includes('"led"'));
check('parse plain text as notes', parseReply('just words').code === '');

check('circuit json valid', validateCircuitJson('{"components":[{"type":"led"}]}').ok);
check('circuit json empty rejected', !validateCircuitJson('{"components":[]}').ok);
check('circuit json garbage rejected', !validateCircuitJson('nope').ok);

check('template traffic light', (templateGenerate('arduino', 'traffic light please') ?? '').includes('delay(3000)'));
check('template pwm fade', (templateGenerate('arduino', 'pwm fade led') ?? '').includes('analogWrite'));
check('template verilog counter', (templateGenerate('verilog', 'led counter') ?? '').includes('module counter'));
check('template vhdl divider', (templateGenerate('vhdl', 'clock divider') ?? '').includes('entity divider'));
check('template circuit json valid', validateCircuitJson(templateGenerate('circuit', 'blink led') ?? '').ok);
check('template fm tank maths', (templateGenerate('explain', 'fm tank resonance') ?? '').includes('100.7 MHz'));
check('template no match returns null', templateGenerate('arduino', 'quantum entanglement') === null);

check('deep links cover researched providers', DEEP_LINKS.length === 7);
check('claude prefill encodes prompt', DEEP_LINKS[0].urlFor('a b&c').includes('claude.ai/new?q=a%20b%26c'));
check('gemini copy-only no prefill reliance', DEEP_LINKS[2].urlFor('x') === 'https://gemini.google.com/app');
check('tier labels honest', tierLabel('deep-link').includes('own AI account') && tierLabel('chrome-builtin').includes('no key'));

console.log(`ai tests: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
