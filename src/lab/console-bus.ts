/**
 * ConsoleBus — one console stream per board, many transports, many views.
 *
 * Interactive bench prototype (addendum §2): the board's console byte
 * stream is fanned out (teed) to every attached view — terminal pane,
 * VGA text monitor, log — so all views always show the same session.
 * Keystrokes are routed to whichever transport cable is plugged in
 * (UART, Ethernet telnet, PS/2 keyboard); switching cables is a click
 * on the PCB connector.
 *
 * The buffer is a real 80-column text console: lines wrap at 80 cols,
 * ANSI SGR colours are parsed into runs, and the VGA monitor renders
 * the last 25 lines of exactly this buffer.
 */

export type TransportId = 'uart' | 'ethernet' | 'ps2';

export interface ConsoleRun {
  text: string;
  /** Colour class suffix, e.g. '36' for cyan; '' = default. */
  color: string;
  bold: boolean;
}

export type ConsoleLine = ConsoleRun[];

export interface ConsoleView {
  /** Called after any write/clear; views re-render from the buffer. */
  onUpdate(bus: ConsoleBus): void;
}

const COLS = 80;
const MAX_LINES = 600;

export class ConsoleBus {
  readonly cols = COLS;
  readonly rows = 25;

  private lines: ConsoleLine[] = [[]];
  private color = '';
  private bold = false;
  private views = new Set<ConsoleView>();
  private inputHandler: ((text: string, transport: TransportId) => void) | null = null;

  /** Transport keystrokes currently route to; null = no cable plugged in. */
  inputTransport: TransportId | null = 'uart';
  /** Transports whose cable is physically plugged in. */
  readonly plugged = new Set<TransportId>(['uart']);

  attach(view: ConsoleView): void {
    this.views.add(view);
    view.onUpdate(this);
  }

  onInput(handler: (text: string, transport: TransportId) => void): void {
    this.inputHandler = handler;
  }

  /**
   * Route user keystrokes to the board over the selected transport.
   * Returns false when no cable is plugged in (input is dead, like a
   * real bench with the UART cable pulled).
   */
  input(text: string): boolean {
    if (!this.inputTransport || !this.plugged.has(this.inputTransport)) return false;
    this.inputHandler?.(text, this.inputTransport);
    return true;
  }

  setInputTransport(id: TransportId | null): void {
    this.inputTransport = id;
    this.notify();
  }

  /** Board -> world. Parses \n, \r, \b and ANSI SGR / clear sequences. */
  write(text: string): void {
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\x1b' && text[i + 1] === '[') {
        const m = /^\x1b\[([0-9;]*)([A-Za-z])/.exec(text.slice(i));
        if (m) {
          this.applyCsi(m[1], m[2]);
          i += m[0].length;
          continue;
        }
      }
      if (ch === '\n') this.newLine();
      else if (ch === '\r') this.carriageReturn();
      else if (ch === '\b') this.backspace();
      else if (ch >= ' ') this.putChar(ch);
      i++;
    }
    this.notify();
  }

  clear(): void {
    this.lines = [[]];
    this.notify();
  }

  /** Plain-text snapshot of the whole scrollback (tests + log view). */
  text(): string {
    return this.lines.map((l) => l.map((r) => r.text).join('')).join('\n');
  }

  /** The 80x25 grid the VGA monitor renders: last 25 lines, padded. */
  vgaLines(): ConsoleLine[] {
    const tail = this.lines.slice(-this.rows);
    while (tail.length < this.rows) tail.unshift([]);
    return tail;
  }

  vgaText(): string {
    return this.vgaLines()
      .map((l) => l.map((r) => r.text).join(''))
      .join('\n');
  }

  /** Cursor column on the current (last) line. */
  cursorCol(): number {
    const last = this.lines[this.lines.length - 1];
    return last.reduce((n, r) => n + r.text.length, 0);
  }

  scrollback(): ConsoleLine[] {
    return this.lines;
  }

  snapshot(): { text: string; transport: TransportId | null; plugged: TransportId[] } {
    return { text: this.text(), transport: this.inputTransport, plugged: [...this.plugged] };
  }

  private notify(): void {
    this.views.forEach((v) => v.onUpdate(this));
  }

  private applyCsi(params: string, cmd: string): void {
    if (cmd === 'm') {
      const codes = params === '' ? [0] : params.split(';').map(Number);
      for (const c of codes) {
        if (c === 0) { this.color = ''; this.bold = false; }
        else if (c === 1) this.bold = true;
        else if (c >= 30 && c <= 37) this.color = String(c);
        else if (c === 39) this.color = '';
      }
    } else if (cmd === 'J' || cmd === 'H') {
      if (cmd === 'J') this.lines = [[]];
    } else if (cmd === 'K') {
      // Erase to end of line: our line discipline only rewrites whole
      // input lines via \r, so treat as truncate-at-cursor no-op here;
      // carriageReturn + rewrite covers it.
    }
  }

  private current(): ConsoleLine {
    return this.lines[this.lines.length - 1];
  }

  private lineLength(line: ConsoleLine): number {
    return line.reduce((n, r) => n + r.text.length, 0);
  }

  private putChar(ch: string): void {
    let line = this.current();
    if (this.lineLength(line) >= COLS) {
      this.newLine();
      line = this.current();
    }
    const last = line[line.length - 1];
    if (last && last.color === this.color && last.bold === this.bold) last.text += ch;
    else line.push({ text: ch, color: this.color, bold: this.bold });
  }

  private newLine(): void {
    this.lines.push([]);
    if (this.lines.length > MAX_LINES) this.lines.splice(0, this.lines.length - MAX_LINES);
  }

  private carriageReturn(): void {
    // Rewrite current line from column 0 (used by line discipline).
    this.lines[this.lines.length - 1] = [];
  }

  private backspace(): void {
    const line = this.current();
    const last = line[line.length - 1];
    if (!last) return;
    last.text = last.text.slice(0, -1);
    if (!last.text) line.pop();
  }
}
