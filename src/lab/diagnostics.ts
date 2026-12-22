/**
 * Human translation of compiler diagnostics.
 *
 * Primary UI rule (master plan §1.5): verbs Build/Run/Step/Test, no tool
 * names in primary UI or errors. Raw compiler output is translated to
 * plain language with file + line; the original text is kept in `raw`
 * for the Advanced view only.
 */

export interface HumanDiagnostic {
  severity: 'error' | 'warning' | 'info';
  file?: string;
  line?: number;
  message: string;
  raw: string;
}

const RULES: { match: RegExp; say: (m: RegExpMatchArray) => string }[] = [
  {
    match: /does not have any delay|runtime infinite loop/i,
    say: () => 'This always block has no delay or clock edge, so it would loop forever at one instant. Add @(posedge clk) or a delay.',
  },
  {
    match: /syntax error/i,
    say: () => 'Syntax error — check punctuation, brackets, and begin/end pairing near here.',
  },
  {
    match: /Unknown module type:\s*(\S+)/i,
    say: (m) => `Module "${m[1]}" is used but never defined. Check the spelling, or define it in this file.`,
  },
  {
    match: /Unable to bind wire\/reg\/memory `([^']+)'/i,
    say: (m) => `"${m[1]}" is used but never declared. Declare it (wire/reg/logic) before use.`,
  },
  {
    match: /port `([^']+)' is not a port of/i,
    say: (m) => `Port "${m[1]}" does not exist on that module. Check the port name against the module definition.`,
  },
  {
    match: /Wrong number of ports/i,
    say: () => 'Wrong number of port connections for that module instance.',
  },
  {
    match: /is not a valid l-value|not a valid target for a continuous assignment/i,
    say: () => 'That signal cannot be driven this way — a reg/logic assigned in always needs procedural assignment; a wire needs assign.',
  },
  {
    match: /implicit definition of wire `([^']+)'/i,
    say: (m) => `"${m[1]}" was created implicitly — declare it explicitly so its width is what you expect.`,
  },
  {
    match: /expects (\d+) bits, given (\d+)/i,
    say: (m) => `Width mismatch: expected ${m[1]} bits but got ${m[2]}. Check the signal widths on both sides.`,
  },
  {
    match: /returning/i,
    say: () => 'The build stopped at this point.',
  },
  {
    match: /error: (.*)/i,
    say: (m) => m[1].replace(/\.$/, '') + '.',
  },
];

export function humanizeDiagnostics(
  stderr: string,
  stdout: string,
  userFile: string,
): HumanDiagnostic[] {
  const out: HumanDiagnostic[] = [];
  const seen = new Set<string>();
  const lines = `${stderr}\n${stdout}`.split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    // file:line: message  |  file:line:column: message
    const m = line.match(/^([^:\s][^:]*):(\d+)(?::\d+)?:\s*(.*)$/);
    let file: string | undefined;
    let lineNo: number | undefined;
    let msg = line;
    if (m) {
      file = m[1].split('/').pop();
      lineNo = parseInt(m[2], 10);
      msg = m[3];
    }
    const isError = /error/i.test(msg) || /syntax error|infinite loop|does not have any delay/i.test(line);
    const isWarning = /warning/i.test(msg);
    if (!isError && !isWarning && !m) continue;
    // Harness-internal lines are not the user's fault; skip unless fatal.
    if (file === 'bench_tb.v' && !isError) continue;
    let message = msg.replace(/^(error|warning):\s*/i, '');
    for (const rule of RULES) {
      const rm = message.match(rule.match) ?? line.match(rule.match);
      if (rm) {
        message = rule.say(rm);
        break;
      }
    }
    // Never leak tool names into primary UI text.
    message = message.replace(/\b(iverilog|ivlpp|ivl|vvp|icarus)\b/gi, 'the compiler');
    const key = `${file}:${lineNo}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      severity: isError ? 'error' : isWarning ? 'warning' : 'info',
      file: file === 'bench_tb.v' ? userFile : file,
      line: file === 'bench_tb.v' ? undefined : lineNo,
      message,
      raw: line,
    });
    if (out.length >= 12) break;
  }
  return out;
}
