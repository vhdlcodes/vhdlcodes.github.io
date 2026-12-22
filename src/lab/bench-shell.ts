/**
 * Demo bench firmware + virtual LAN for the interactive bench prototype.
 *
 * Honest scope: this is a JavaScript model of board firmware so the
 * bench interaction (terminal over UART/Ethernet, VGA console tee,
 * cable plugging) is genuinely usable today. It does not compile HDL;
 * the WASM simulation engine lands in Lab v1 and will drive the same
 * ConsoleBus transports.
 */
import type { ConsoleBus, TransportId } from './console-bus';

export interface BenchIO {
  boardId: string;
  boardName: string;
  chip: string;
  ledCount: number;
  ledPrefix: string;
  keyPrefix: string;
  switchCount: number;
  hasHex: boolean;
  getSwitches(): number;
  getButtons(): number;
  getLeds(): number;
  /** Drive one LED; returns the LED's new state, or null if out of range. */
  setLed(index: number, mode: 'on' | 'off' | 'toggle'): boolean | null;
  ledAuto(): void;
  /** Show a hex value on 7-seg; false when the board has no digits. */
  setHex(value: string | null): boolean;
  setVga(mode: 'console' | 'bars', message?: string): void;
  connectedPorts(): string[];
  resetBoard(): void;
  openBoardWeb(html: string): void;
}

const C = {
  reset: '\x1b[0m',
  prompt: '\x1b[1;36m',
  ok: '\x1b[32m',
  warn: '\x1b[33m',
  err: '\x1b[31m',
  dim: '\x1b[37m',
  accent: '\x1b[35m',
};

export class VirtualLan {
  up = false;
  readonly ip = '192.168.7.10';
  readonly gateway = '192.168.7.1';
  readonly netmask = '255.255.255.0';
  readonly mac = '02:76:68:64:6c:01';
  telnetActive = false;
}

export class BenchShell {
  readonly lan = new VirtualLan();
  private line = '';
  private history: string[] = [];
  private histIdx = -1;
  private busy = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private bootTime = Date.now();

  constructor(
    private bus: ConsoleBus,
    private io: BenchIO,
  ) {}

  private get host(): string {
    return this.io.boardId;
  }

  private prompt(): string {
    return `${C.prompt}${this.host}@vhdlcodes${C.reset}:~$ `;
  }

  private out(text = ''): void {
    this.bus.write(text + '\n');
  }

  boot(reason = 'power-on'): void {
    this.line = '';
    this.bootTime = Date.now();
    this.out(`${C.accent}vhdlcodes bench firmware${C.reset} · ${this.io.boardName} (${this.io.chip}) · ${reason}`);
    this.out(`${C.dim}bench shell (demo firmware). Build a real design and this terminal talks to it. Type help for the shell.${C.reset}`);
    this.bus.write(this.prompt());
  }

  /** Bench-side annotation (cable plugged/unplugged); redraws prompt. */
  note(msg: string): void {
    this.out(`\x1b[33m[bench]\x1b[0m ${msg}`);
    if (this.bus.inputTransport) this.bus.write(this.prompt() + this.line);
  }

  /** Cable events from the bench UI. */
  linkUp(): void {
    if (this.lan.up) return;
    this.lan.up = true;
    this.out('');
    this.out(`${C.ok}[eth]${C.reset} link up · 1000 Mb/s full duplex · MAC ${this.lan.mac}`);
    this.out(`${C.ok}[dhcp]${C.reset} DISCOVER → OFFER → REQUEST → ACK`);
    this.out(`${C.ok}[dhcp]${C.reset} lease ${this.lan.ip}/${this.lan.netmask} · gateway ${this.lan.gateway} · board.local`);
    this.out(`${C.dim}[eth] telnet ready on ${this.lan.ip}:23 — click "Connect telnet" or unplug UART to fall back.${C.reset}`);
    this.bus.write(this.prompt() + this.line);
  }

  linkDown(): void {
    if (!this.lan.up) return;
    const wasTelnet = this.lan.telnetActive;
    this.lan.up = false;
    this.lan.telnetActive = false;
    this.out('');
    if (wasTelnet) this.out(`${C.err}[telnet] connection closed by foreign host — Ethernet cable unplugged.${C.reset}`);
    this.out(`${C.warn}[eth]${C.reset} link down · DHCP lease released`);
    this.bus.write(this.prompt() + this.line);
  }

  telnetConnect(): void {
    this.lan.telnetActive = true;
    this.out('');
    this.out(`${C.ok}[telnet]${C.reset} connected to board.local (${this.lan.ip}) · escape character is '^]'`);
    this.bus.write(this.prompt() + this.line);
  }

  telnetDrop(): void {
    if (!this.lan.telnetActive) return;
    this.lan.telnetActive = false;
    this.out('');
    this.out(`${C.warn}[telnet] session closed — back on UART.${C.reset}`);
    this.bus.write(this.prompt() + this.line);
  }

  /** Line discipline: echo, editing, history, Ctrl-C / Ctrl-L. */
  handleInput(text: string, _transport: TransportId): void {
    let i = 0;
    while (i < text.length) {
      if (text.startsWith('\x1b[A', i) || text.startsWith('\x1b[B', i)) {
        this.recall(text[i + 2] === 'A' ? -1 : 1);
        i += 3;
        continue;
      }
      const ch = text[i++];
      if (ch === '\x03') { // Ctrl-C
        this.cancelPing();
        this.bus.write('^C\n');
        this.line = '';
        this.histIdx = -1;
        this.bus.write(this.prompt());
      } else if (ch === '\x0c') { // Ctrl-L
        this.bus.clear();
        this.bus.write(this.prompt() + this.line);
      } else if (ch === '\r' || ch === '\n') {
        if (this.busy) continue;
        this.bus.write('\n');
        const cmd = this.line;
        this.line = '';
        this.histIdx = -1;
        if (cmd.trim()) this.history.push(cmd);
        this.exec(cmd);
      } else if (ch === '\x7f' || ch === '\b') {
        if (this.line.length) {
          this.line = this.line.slice(0, -1);
          this.bus.write('\b \b');
        }
      } else if (ch >= ' ' && !this.busy) {
        this.line += ch;
        this.bus.write(ch);
      }
    }
  }

  private recall(dir: -1 | 1): void {
    if (!this.history.length || this.busy) return;
    if (this.histIdx === -1) this.histIdx = this.history.length;
    this.histIdx = Math.max(0, Math.min(this.history.length, this.histIdx + dir));
    this.line = this.history[this.histIdx] ?? '';
    // Redraw: CR clears the line in our buffer, then prompt + recalled text.
    this.bus.write('\r' + this.prompt() + this.line);
  }

  private cancelPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
      this.busy = false;
    }
  }

  private exec(raw: string): void {
    const parts = raw.trim().split(/\s+/).filter(Boolean);
    const cmd = (parts[0] ?? '').toLowerCase();
    const args = parts.slice(1);
    const done = () => this.bus.write(this.prompt());

    switch (cmd) {
      case '':
        break;
      case 'help':
        this.out('Commands (demo firmware):');
        this.out('  help                 this list');
        this.out(`  led <n> on|off|toggle  drive ${this.io.ledPrefix}<n> on the PCB   led auto = demo pattern`);
        this.out('  sw                   read slide switches        btn   read push buttons');
        this.out('  hex <val>            show value on 7-seg        hex auto');
        this.out('  vga console|bars     monitor mode               vga text <msg>');
        this.out('  ifconfig | ip        network interfaces         ping <host>');
        this.out('  curl board.local     fetch the board web page   telnet (info)');
        this.out('  ports                connected bench cables     echo <text>');
        this.out('  clear                clear console              reset   reboot board');
        this.out('  about                what this bench is         uptime');
        break;
      case 'about':
        this.out(`${this.io.boardName} emulated in your browser — no physical board to program.`);
        this.out('This shell is demo firmware proving the bench: one console, teed to');
        this.out('terminal + VGA monitor, reachable over UART or Ethernet telnet.');
        this.out('The WASM HDL engine (Lab v1) will run your design behind the same cables.');
        break;
      case 'uptime':
        this.out(`up ${Math.floor((Date.now() - this.bootTime) / 1000)}s · load average: 0.01 (emulated)`);
        break;
      case 'echo':
        this.out(args.join(' '));
        break;
      case 'clear':
        this.bus.clear();
        break;
      case 'reset':
        this.io.resetBoard();
        this.boot('reset');
        return; // boot() already printed the prompt
      case 'sw': {
        const v = this.io.getSwitches();
        const bits = Array.from({ length: this.io.switchCount }, (_, i) =>
          `SW${i}=${(v >> i) & 1}`).join(' ');
        this.out(this.io.switchCount ? `${bits}  (0x${v.toString(16).toUpperCase()})` : 'this board has no slide switches');
        break;
      }
      case 'btn': {
        const v = this.io.getButtons();
        this.out(`${this.io.keyPrefix} = 0b${v.toString(2)} (hold a button on the PCB, then run btn)`);
        break;
      }
      case 'led': {
        if (args[0] === 'auto') {
          this.io.ledAuto();
          this.out('LEDs back to demo pattern');
          break;
        }
        const n = Number(args[0]);
        const mode = (args[1] ?? 'toggle').toLowerCase();
        if (!Number.isInteger(n) || !['on', 'off', 'toggle'].includes(mode)) {
          this.out(`${C.err}usage: led <0..${this.io.ledCount - 1}> on|off|toggle   (or: led auto)${C.reset}`);
          break;
        }
        const state = this.io.setLed(n, mode as 'on' | 'off' | 'toggle');
        if (state === null) this.out(`${C.err}${this.io.ledPrefix}${n} does not exist on ${this.io.boardName} (0..${this.io.ledCount - 1})${C.reset}`);
        else this.out(`${this.io.ledPrefix}${n} ${state ? `${C.ok}ON${C.reset}` : 'off'} — look at the PCB`);
        break;
      }
      case 'hex': {
        if (args[0] === 'auto' || !args[0]) {
          this.io.setHex(null);
          this.out('7-seg back to demo counter');
          break;
        }
        const val = args[0].replace(/^0x/i, '').toUpperCase();
        if (!/^[0-9A-F]{1,6}$/.test(val)) {
          this.out(`${C.err}usage: hex <hex value, e.g. hex 2A>   (or: hex auto)${C.reset}`);
          break;
        }
        if (this.io.setHex(val)) this.out(`HEX = ${val} — look at the 7-seg displays`);
        else this.out(`${C.warn}${this.io.boardName} has no 7-seg digits — HEX=${val} noted; try the DE1 for displays.${C.reset}`);
        break;
      }
      case 'vga': {
        const sub = (args[0] ?? '').toLowerCase();
        if (sub === 'console') { this.io.setVga('console'); this.out('monitor: console tee (same session as this terminal)'); }
        else if (sub === 'bars') { this.io.setVga('bars'); this.out('monitor: colour bars (design output)'); }
        else if (sub === 'text') {
          const msg = args.slice(1).join(' ') || 'vhdlcodes';
          this.io.setVga('bars', msg);
          this.out(`monitor: design output, banner "${msg}"`);
        } else this.out(`${C.err}usage: vga console | vga bars | vga text <msg>${C.reset}`);
        break;
      }
      case 'ports': {
        const p = this.io.connectedPorts();
        this.out(p.length ? `connected: ${p.join(' · ')}` : 'no cables connected — click ports on the PCB');
        break;
      }
      case 'ifconfig':
      case 'ip': {
        this.out('lo: flags=UP mtu 65536');
        this.out('    inet 127.0.0.1  netmask 255.0.0.0');
        if (this.lan.up) {
          this.out(`eth0: flags=UP,BROADCAST,RUNNING mtu 1500  ether ${this.lan.mac}`);
          this.out(`    inet ${this.lan.ip}  netmask ${this.lan.netmask}  broadcast 192.168.7.255`);
          this.out(`    gateway ${this.lan.gateway} · hostname board.local · telnet ${this.lan.telnetActive ? 'connected' : 'listening :23'}`);
        } else {
          this.out('eth0: flags=DOWN — plug the GbE cable on the PCB');
        }
        break;
      }
      case 'ping': {
        const target = args[0] ?? this.lan.gateway;
        if (!this.lan.up) {
          this.out(`${C.err}ping: network is unreachable — plug the GbE Ethernet cable first.${C.reset}`);
          break;
        }
        const known: Record<string, string> = {
          [this.lan.gateway]: this.lan.gateway,
          'board.local': this.lan.ip,
          [this.lan.ip]: this.lan.ip,
          localhost: '127.0.0.1',
          '127.0.0.1': '127.0.0.1',
        };
        const ip = known[target];
        if (!ip) {
          this.out(`${C.err}ping: ${target}: Name or service not known (virtual LAN: gateway, board.local)${C.reset}`);
          break;
        }
        this.busy = true;
        this.out(`PING ${target} (${ip}) 56(84) bytes of data.`);
        let seq = 0;
        this.pingTimer = setInterval(() => {
          seq++;
          const ms = (0.3 + Math.random() * 0.9).toFixed(2);
          this.out(`64 bytes from ${ip}: icmp_seq=${seq} ttl=64 time=${ms} ms`);
          if (seq >= 4) {
            this.cancelPing();
            this.out(`--- ${target} ping statistics ---`);
            this.out('4 packets transmitted, 4 received, 0% packet loss');
            this.bus.write(this.prompt());
          }
        }, 160);
        return; // prompt after ping completes
      }
      case 'curl': {
        const url = (args[0] ?? 'board.local').replace(/^https?:\/\//, '');
        if (!this.lan.up) {
          this.out(`${C.err}curl: (7) Failed to connect — Ethernet cable unplugged.${C.reset}`);
          break;
        }
        if (!/^(board\.local|192\.168\.7\.10)/.test(url)) {
          this.out(`${C.err}curl: (6) Could not resolve host: ${url} (virtual LAN only)${C.reset}`);
          break;
        }
        const leds = this.io.getLeds().toString(2).padStart(this.io.ledCount, '0');
        const html = `<h1>${this.io.boardName}</h1><p>served by the emulated board · ${this.lan.ip}</p>`
          + `<p>switches 0x${this.io.getSwitches().toString(16).toUpperCase()} · LEDs ${leds}</p>`;
        this.out('HTTP/1.1 200 OK · Content-Type: text/html · Server: bench-httpd (demo)');
        this.out(html);
        this.io.openBoardWeb(html);
        this.out(`${C.dim}(rendered in the network pane)${C.reset}`);
        break;
      }
      case 'telnet':
        if (!this.lan.up) this.out(`${C.err}telnet: no route — plug the GbE cable, DHCP gives the board ${this.lan.ip}.${C.reset}`);
        else if (this.lan.telnetActive) this.out('already in a telnet session over Ethernet — unplug GbE to drop it.');
        else this.out(`telnet server listening on ${this.lan.ip}:23 — click "Connect telnet" in the network pane to switch this terminal onto Ethernet.`);
        break;
      default:
        this.out(`${C.err}${cmd}: command not found${C.reset} — type 'help'`);
    }
    done();
  }
}
