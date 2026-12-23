/**
 * Maker part thumbnails + virtual board art — original SVG renders,
 * same visual language as the parts drawn on the bench canvas.
 * No third-party logos or trade dress; board names are nominative.
 */
import type { BoardKind } from './controller.js';
import { BOARDS } from './controller.js';
import { resistorBands, BAND_HEX } from './circuit.js';
import { formatEng } from './dials.js';

const S = (inner: string) =>
  `<svg viewBox="0 0 72 48" role="img" aria-hidden="true" focusable="false">${inner}</svg>`;
const lead = (x1: number, x2: number, y = 24) =>
  `<path d="M${x1} ${y}h${x2 - x1}" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>`;
const shadow = `<ellipse cx="36" cy="42" rx="24" ry="3.5" fill="rgba(0,0,0,.45)"/>`;

export function partThumbnail(type: string, params: Record<string, number | string | boolean> = {}, color = '#2dd4bf'): string {
  const kind = String(params.kind ?? '');
  switch (type) {
    case 'resistor': {
      // Bands follow the dialled value when params.value is supplied.
      const bands = resistorBands(Number(params.value ?? 220));
      const bandSvg = bands.map((b, k) =>
        `<rect x="${26 + k * 7}" y="15" width="${k === 3 ? 3.5 : 4.5}" height="18" fill="${BAND_HEX[b] ?? '#333'}"/>`).join('');
      return S(`${shadow}${lead(4, 20)}${lead(52, 68)}
      <rect x="19" y="15" width="34" height="18" rx="8" fill="#d9b380" stroke="#8a6428"/>${bandSvg}
      <rect x="22" y="17.5" width="28" height="4" rx="2" fill="rgba(255,255,255,.35)"/>`);
    }
    case 'led': return S(`${shadow}<path d="M31 30v12M42 30v9" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="36" cy="20" r="13" fill="${color}" opacity=".28"/><path d="M24 30a12 12 0 0 1 24 0z" fill="${color}"/>
      <rect x="23" y="29" width="26" height="4" rx="2" fill="${color}" stroke="rgba(255,255,255,.5)"/>
      <circle cx="31" cy="16" r="3.4" fill="rgba(255,255,255,.85)"/>`);
    case 'diode': return S(`${shadow}${lead(4, 22)}${lead(50, 68)}
      <rect x="21" y="16" width="30" height="16" rx="5" fill="#1b2430" stroke="#5b7183"/>
      <rect x="43" y="16" width="4.5" height="16" fill="#e5edf2"/><rect x="24" y="18.5" width="24" height="3.5" rx="1.7" fill="rgba(255,255,255,.22)"/>`);
    case 'capacitor': return S(`${shadow}<path d="M31 36v7M42 36v7" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <rect x="24" y="7" width="24" height="30" rx="5" fill="#1d4ed8" stroke="#7aa5ff"/>
      <path d="M24 12a5 5 0 0 1 5-5h14a5 5 0 0 1 5 5z" fill="#c7d2dc"/>
      <rect x="41" y="7" width="7" height="30" fill="#eef4f8"/><text x="42.5" y="26" font-size="11" fill="#1d4ed8" font-weight="bold">−</text>
      <rect x="27" y="16" width="9" height="3" rx="1.5" fill="rgba(255,255,255,.55)"/>
      ${params.value ? `<text x="30" y="31" font-size="6.5" font-weight="bold" fill="#dbeafe">${formatEng(Number(params.value), 'F')}</text>` : ''}`);
    case 'inductor': return S(`${shadow}${lead(3, 14)}${lead(58, 69)}
      <path d="M14 28a5.5 8 0 0 1 11 0a5.5 8 0 0 1 11 0a5.5 8 0 0 1 11 0a5.5 8 0 0 1 11 0" fill="none" stroke="#e08a3c" stroke-width="4" stroke-linecap="round"/>
      <path d="M14 28a5.5 8 0 0 1 11 0a5.5 8 0 0 1 11 0a5.5 8 0 0 1 11 0a5.5 8 0 0 1 11 0" fill="none" stroke="#8a4b16" stroke-width="1.4" opacity=".7"/>
      ${params.value ? `<text x="36" y="12" text-anchor="middle" font-size="8" font-weight="bold" fill="#fbbf24">${formatEng(Number(params.value), 'H')}</text>` : ''}`);
    case 'wire': return S(`${shadow}<path d="M8 38C22 8 50 8 64 38" fill="none" stroke="#0b0f14" stroke-width="8" stroke-linecap="round"/>
      <path d="M8 36C22 7 50 7 64 36" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round"/>
      <circle cx="8" cy="37" r="3.4" fill="#e8f2f6"/><circle cx="64" cy="37" r="3.4" fill="#e8f2f6"/>`);
    case 'battery': return S(`${shadow}<rect x="18" y="8" width="36" height="32" rx="5" fill="#14532d" stroke="#3fae6a"/>
      <rect x="18" y="8" width="36" height="9" rx="4" fill="#0c3520"/>
      <circle cx="27" cy="12.5" r="3" fill="#d7e3ea"/><circle cx="45" cy="12.5" r="3" fill="#d7e3ea"/>
      <text x="36" y="33" text-anchor="middle" font-size="12" font-weight="bold" fill="#dcfce7">9V</text>`);
    case 'button': return S(`${shadow}<rect x="19" y="11" width="34" height="28" rx="6" fill="#1b2430" stroke="#5b7183"/>
      <circle cx="36" cy="25" r="${kind === 'arcade' ? 12 : 9.5}" fill="${kind === 'arcade' ? '#ef4444' : '#f59e0b'}"/>
      <circle cx="32.5" cy="21" r="3" fill="rgba(255,255,255,.75)"/>
      <path d="M24 39v5M48 39v5" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>`);
    case 'switch':
      if (kind === 'slide') return S(`${shadow}<rect x="14" y="16" width="44" height="17" rx="5" fill="#1b2430" stroke="#5b7183"/>
        <rect x="17" y="19" width="38" height="11" rx="4" fill="#0a121a"/>
        <rect x="38" y="17.5" width="17" height="14" rx="4" fill="#2dd4bf"/><path d="M43 20v8M48 20v8" stroke="#064e45" stroke-width="2"/>
        <path d="M22 33v8M36 33v8M50 33v8" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>`);
      if (kind === 'dip') return S(`${shadow}<rect x="13" y="12" width="46" height="25" rx="4" fill="#7f1d2d" stroke="#e0657a"/>
        ${[0, 1, 2, 3].map((k) => `<rect x="${17 + k * 11}" y="16" width="8" height="17" rx="2" fill="#2a0d12"/><rect x="${18 + k * 11}" y="${k % 2 ? 17.5 : 24}" width="6" height="7" rx="1.5" fill="#f2f6f8"/>`).join('')}`);
      return S(`${shadow}<rect x="24" y="26" width="24" height="13" rx="4" fill="#1b2430" stroke="#5b7183"/>
        <circle cx="36" cy="32" r="4" fill="#8fa6b4"/><path d="M36 32L50 10" stroke="#d7e3ea" stroke-width="5" stroke-linecap="round"/>
        <circle cx="51" cy="9" r="5" fill="#2dd4bf"/><path d="M29 39v5M43 39v5" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>`);
    case 'pot': return S(`${shadow}<circle cx="36" cy="24" r="17" fill="#241f3d" stroke="#a78bfa" stroke-width="1.6"/>
      ${Array.from({ length: 12 }, (_, k) => { const a = (k / 12) * Math.PI * 2; return `<circle cx="${36 + Math.cos(a) * 14.5}" cy="${24 + Math.sin(a) * 14.5}" r="1.6" fill="#6d5aa8"/>`; }).join('')}
      <circle cx="36" cy="24" r="9" fill="#17142a"/><path d="M36 24L43 14" stroke="#e9d5ff" stroke-width="3.4" stroke-linecap="round"/>`);
    case 'encoder': return S(`${shadow}<rect x="20" y="18" width="32" height="20" rx="4" fill="#1b2430" stroke="#5b7183"/>
      <rect x="31" y="5" width="10" height="15" rx="2" fill="#9fb3c0"/><path d="M33.5 6v12M38.5 6v12" stroke="#5b7183" stroke-width="1.6"/>
      <path d="M25 38v6M36 38v6M47 38v6" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>`);
    case 'ldr': return S(`${shadow}<path d="M31 33v9M42 33v9" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="36" cy="22" r="13" fill="#f5d90a" stroke="#b45309" stroke-width="1.6"/>
      <path d="M27 17l5 9 5-9 5 9" fill="none" stroke="#8a4b16" stroke-width="2.6" stroke-linejoin="round"/>`);
    case 'npn': return S(`${shadow}<path d="M26 34v9M36 34v9M46 34v9" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M22 34V16a14 12 0 0 1 28 0v18z" fill="#11161d" stroke="#5b7183"/>
      <rect x="26" y="15" width="20" height="3.4" rx="1.7" fill="rgba(255,255,255,.28)"/>
      <text x="36" y="29" text-anchor="middle" font-size="9.5" font-weight="bold" fill="#d7e3ea">NPN</text>`);
    case 'relay': return S(`${shadow}<rect x="15" y="9" width="42" height="30" rx="5" fill="#1e40af" stroke="#6f9bf5"/>
      <rect x="19" y="13" width="34" height="10" rx="2" fill="#dbeafe"/>
      <text x="36" y="21" text-anchor="middle" font-size="8.5" font-weight="bold" fill="#1e3a8a">RELAY</text>
      <circle cx="36" cy="31" r="3.6" fill="#2dd4bf"/><path d="M21 39v5M31 39v5M41 39v5M51 39v5" stroke="#c8d6de" stroke-width="2.2" stroke-linecap="round"/>`);
    case 'motor': return S(`${shadow}<rect x="17" y="12" width="34" height="25" rx="12" fill="#5b7183" stroke="#c8d6de"/>
      <path d="M24 12v25M44 12v25" stroke="rgba(255,255,255,.35)" stroke-width="2"/>
      <path d="M51 24h13" stroke="#e8f2f6" stroke-width="3.4" stroke-linecap="round"/><circle cx="65" cy="24" r="3" fill="#f59e0b"/>
      <text x="34" y="29" text-anchor="middle" font-size="13" font-weight="bold" fill="#f2f8fa">M</text>`);
    case 'stepper': return S(`${shadow}<rect x="18" y="9" width="36" height="31" rx="5" fill="#243140" stroke="#8fa6b4"/>
      <circle cx="36" cy="24" r="10" fill="#101a24" stroke="#c8d6de"/><path d="M36 24V9" stroke="#f59e0b" stroke-width="3.4" stroke-linecap="round"/>
      <circle cx="23" cy="14" r="2" fill="#8fa6b4"/><circle cx="49" cy="14" r="2" fill="#8fa6b4"/><circle cx="23" cy="35" r="2" fill="#8fa6b4"/><circle cx="49" cy="35" r="2" fill="#8fa6b4"/>`);
    case 'servo': return S(`${shadow}<rect x="16" y="18" width="40" height="21" rx="6" fill="#0369a1" stroke="#5cc8f5"/>
      <path d="M36 18L52 7" stroke="#f2f8fa" stroke-width="6" stroke-linecap="round"/><circle cx="36" cy="18" r="5" fill="#e0f2fe"/>
      <circle cx="52" cy="7" r="3" fill="#f59e0b"/><path d="M22 39c6 5 22 5 28 0" fill="none" stroke="#f59e0b" stroke-width="2.6"/>`);
    case 'hbridge': return S(`${shadow}<rect x="13" y="13" width="46" height="23" rx="4" fill="#2a1650" stroke="#a78bfa"/>
      ${[0, 1, 2, 3, 4, 5].map((k) => `<path d="M${19 + k * 7} 36v7M${19 + k * 7} 13V6" stroke="#c8d6de" stroke-width="2.2" stroke-linecap="round"/>`).join('')}
      <text x="36" y="28" text-anchor="middle" font-size="8.5" font-weight="bold" fill="#e9d5ff">H-BRIDGE</text>`);
    case 'buzzer-active':
    case 'buzzer-passive': return S(`${shadow}<circle cx="36" cy="23" r="16" fill="#141a21" stroke="#5b7183"/>
      <circle cx="36" cy="23" r="10" fill="#232e39"/><circle cx="36" cy="23" r="3.2" fill="#0a0f14"/>
      <text x="36" y="13" text-anchor="middle" font-size="10" fill="#d7e3ea">+</text>
      <path d="M30 38v6M42 38v6" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>`);
    case 'speaker': return S(`${shadow}<circle cx="33" cy="24" r="18" fill="#292524" stroke="#a8a29e" stroke-width="1.6"/>
      <circle cx="33" cy="24" r="12.5" fill="#57534e"/><circle cx="33" cy="24" r="5.5" fill="#d6d3d1"/>
      <path d="M55 16a12 12 0 0 1 0 16M61 12a17 17 0 0 1 0 24" fill="none" stroke="#2dd4bf" stroke-width="2.6" stroke-linecap="round"/>`);
    case 'mic': return S(`${shadow}<rect x="28" y="5" width="16" height="27" rx="8" fill="#374151" stroke="#9ca3af"/>
      <path d="M28 13h16M28 19h16M28 25h16" stroke="#9ca3af" stroke-width="1.6"/>
      <path d="M36 32v6M27 42h18" stroke="#c8d6de" stroke-width="2.6" stroke-linecap="round"/>`);
    case 'jack': return S(`${shadow}<rect x="12" y="17" width="30" height="14" rx="4" fill="#1b2430" stroke="#5b7183"/>
      <circle cx="20" cy="24" r="4.5" fill="#0a0f14" stroke="#8fa6b4"/>
      <path d="M42 24h12" stroke="#d7e3ea" stroke-width="4" stroke-linecap="round"/><path d="M54 24l8-4v8z" fill="#f59e0b"/>`);
    case 'sevenseg': return S(`${shadow}<rect x="23" y="5" width="26" height="38" rx="4" fill="#180a0a" stroke="#a33"/>
      <g fill="#ff3b30"><rect x="29" y="9" width="14" height="3.6" rx="1.8"/><rect x="42" y="13" width="3.6" height="11" rx="1.8"/>
      <rect x="42" y="26" width="3.6" height="11" rx="1.8"/><rect x="29" y="37" width="14" height="3.6" rx="1.8"/>
      <rect x="26" y="26" width="3.6" height="11" rx="1.8"/><rect x="26" y="13" width="3.6" height="11" rx="1.8"/>
      <rect x="29" y="23" width="14" height="3.6" rx="1.8"/></g>`);
    case 'sensor': return S(`${shadow}<rect x="13" y="13" width="46" height="23" rx="5" fill="#0f3d3a" stroke="#2dd4bf"/>
      <circle cx="26" cy="24" r="7" fill="#99f6e4"/><circle cx="26" cy="24" r="3" fill="#0f3d3a"/>
      <circle cx="46" cy="24" r="7" fill="#99f6e4"/><circle cx="46" cy="24" r="3" fill="#0f3d3a"/>`);
    case 'antenna': return S(`${shadow}<path d="M36 42V12" stroke="#e8f2f6" stroke-width="3.4" stroke-linecap="round"/>
      <circle cx="36" cy="10" r="3.4" fill="#f59e0b"/><rect x="29" y="39" width="14" height="6" rx="2" fill="#243140" stroke="#8fa6b4"/>
      <path d="M24 8a15 15 0 0 0 0 18M48 8a15 15 0 0 1 0 18M17 4a24 24 0 0 0 0 27M55 4a24 24 0 0 1 0 27" fill="none" stroke="#38bdf8" stroke-width="2.4" stroke-linecap="round"/>`);
    case 'array-element': return S(`${shadow}<rect x="24" y="10" width="24" height="24" rx="3" fill="#12352e" stroke="#2dd4bf"/>
      <rect x="29" y="15" width="14" height="14" rx="2" fill="#d9a441"/><path d="M36 34v8" stroke="#c8d6de" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M20 6a20 20 0 0 1 32 0" fill="none" stroke="#38bdf8" stroke-width="2.4" stroke-linecap="round"/>`);
    case 'crystal': return S(`${shadow}<path d="M30 34v9M42 34v9" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <rect x="24" y="9" width="24" height="26" rx="11" fill="#9fb3c0" stroke="#e8f2f6"/>
      <rect x="28" y="13" width="7" height="18" rx="3.5" fill="rgba(255,255,255,.55)"/>
      <text x="38" y="27" font-size="8" font-weight="bold" fill="#243140">XTAL</text>`);
    case 'rf-module':
    case 'wifi-module':
    case 'ble-module': {
      const label = type === 'wifi-module' ? 'WiFi' : type === 'ble-module' ? 'BLE' : 'RF';
      const accent = type === 'wifi-module' ? '#38bdf8' : type === 'ble-module' ? '#a78bfa' : '#f59e0b';
      return S(`${shadow}<rect x="13" y="13" width="46" height="27" rx="4" fill="#0d2b26" stroke="${accent}"/>
        <rect x="30" y="19" width="17" height="13" rx="2" fill="#141a21" stroke="#5b7183"/>
        <path d="M17 18h9M17 24h9M17 30h9" stroke="${accent}" stroke-width="2.2" stroke-linecap="round"/>
        <text x="38.5" y="28.5" text-anchor="middle" font-size="8" font-weight="bold" fill="#e8f6f8">${label}</text>
        ${[0, 1, 2, 3, 4].map((k) => `<path d="M${19 + k * 8.5} 40v5" stroke="#d9a441" stroke-width="2.6" stroke-linecap="round"/>`).join('')}
        <path d="M50 10a9 9 0 0 1 9 0M46 5a15 15 0 0 1 17 0" fill="none" stroke="${accent}" stroke-width="2.2" stroke-linecap="round"/>`);
    }
    case 'opamp':
    case 'comparator': {
      return S(`${shadow}<path d="M22 8v32l34-16z" fill="#14202c" stroke="#2dd4bf" stroke-width="2" stroke-linejoin="round"/>
      <path d="M8 14h14M8 34h14M56 24h12" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <text x="30" y="18" font-size="11" font-weight="bold" fill="#f2f8fa">−</text>
      <text x="30" y="38" font-size="11" font-weight="bold" fill="#2dd4bf">+</text>
      <text x="39" y="28" text-anchor="middle" font-size="7.5" fill="#9fb3c0">${type === 'opamp' ? 'AMP' : 'CMP'}</text>`);
    }
    case 'timer555': return S(`${shadow}<rect x="18" y="10" width="36" height="28" rx="4" fill="#14202c" stroke="#f59e0b" stroke-width="1.8"/>
      ${[0,1,2,3].map((k)=>`<path d="M${24+k*8} 38v6M${24+k*8} 10V4" stroke="#c8d6de" stroke-width="2.2" stroke-linecap="round"/>`).join('')}
      <path d="M36 10a5 5 0 0 1 10 0" fill="none" stroke="#f59e0b" stroke-width="2"/>
      <text x="36" y="30" text-anchor="middle" font-size="12" font-weight="bold" fill="#fde68a">555</text>`);
    case 'logic': {
      const gate = String(params.gate ?? 'AND');
      const body = gate === 'NOT'
        ? `<path d="M24 10v28l26-14z" fill="#14202c" stroke="#38bdf8" stroke-width="2" stroke-linejoin="round"/><circle cx="54" cy="24" r="4" fill="#0a121a" stroke="#38bdf8" stroke-width="2"/>`
        : gate === 'OR' || gate === 'NOR' || gate === 'XOR'
        ? `<path d="M20 9q10 15 0 30q22 0 34-15q-12-15-34-15z" fill="#14202c" stroke="#38bdf8" stroke-width="2" stroke-linejoin="round"/>`
        : `<path d="M20 9h18a15 15 0 0 1 0 30H20z" fill="#14202c" stroke="#38bdf8" stroke-width="2" stroke-linejoin="round"/>`;
      const bubble = (gate === 'NAND' || gate === 'NOR') ? `<circle cx="57" cy="24" r="3.6" fill="#0a121a" stroke="#38bdf8" stroke-width="2"/>` : '';
      return S(`${shadow}<path d="M6 15h16M6 33h16M54 24h13" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>${body}${bubble}
      <text x="36" y="28" text-anchor="middle" font-size="8.5" font-weight="bold" fill="#bae6fd">${gate}</text>`);
    }
    case 'dff': return S(`${shadow}<rect x="20" y="8" width="34" height="32" rx="4" fill="#14202c" stroke="#a78bfa" stroke-width="1.8"/>
      <path d="M6 16h14M6 32h14M54 16h13M54 32h13" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M20 27l7 5-7 5" fill="none" stroke="#a78bfa" stroke-width="2"/>
      <text x="27" y="20" font-size="9" font-weight="bold" fill="#e9d5ff">D</text>
      <text x="44" y="20" font-size="9" font-weight="bold" fill="#e9d5ff">Q</text>`);
    case 'mosfet':
    case 'jfet': {
      const ch = type === 'jfet' ? 'JFET' : (String(params.channel ?? 'n') === 'p' ? 'P-MOS' : 'N-MOS');
      return S(`${shadow}<path d="M26 34v9M36 34v9M46 34v9" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M22 34V16a14 12 0 0 1 28 0v18z" fill="#11161d" stroke="#34d399"/>
      <rect x="26" y="15" width="20" height="3.4" rx="1.7" fill="rgba(255,255,255,.28)"/>
      <text x="36" y="29" text-anchor="middle" font-size="8.5" font-weight="bold" fill="#a7f3d0">${ch}</text>`);
    }
    case 'transformer': return S(`${shadow}<path d="M10 13h12M10 35h12M50 13h12M50 35h12" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M30 8v32M42 8v32" stroke="#8fa6b4" stroke-width="3"/>
      <path d="M22 12a6 6 0 0 1 0 12a6 6 0 0 1 0 12" fill="none" stroke="#e08a3c" stroke-width="3.4"/>
      <path d="M50 12a6 6 0 0 0 0 12a6 6 0 0 0 0 12" fill="none" stroke="#38bdf8" stroke-width="3.4"/>
      <text x="36" y="47" text-anchor="middle" font-size="8" fill="#9fb3c0">${params.value ? Number(params.value).toFixed(2).replace(/0+$/,'').replace(/\.$/,'') + ':1' : 'n:1'}</text>`);
    case 'xtal-osc': return S(`${shadow}<path d="M30 34v9M42 34v9" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <rect x="22" y="8" width="28" height="27" rx="11" fill="#9fb3c0" stroke="#e8f2f6"/>
      <path d="M27 22h5l3-7 4 14 3-7h4" fill="none" stroke="#0f766e" stroke-width="2.4" stroke-linejoin="round"/>`);
    case 'regulator': return S(`${shadow}<rect x="24" y="6" width="24" height="10" rx="3" fill="#8fa6b4"/>
      <circle cx="36" cy="11" r="3.4" fill="#0a121a"/>
      <rect x="20" y="16" width="32" height="20" rx="4" fill="#14202c" stroke="#f59e0b" stroke-width="1.8"/>
      <path d="M26 36v8M36 36v8M46 36v8" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <text x="36" y="30" text-anchor="middle" font-size="9.5" font-weight="bold" fill="#fde68a">${params.value ? Number(params.value).toFixed(1) + 'V' : 'REG'}</text>`);
    case 'zener': return S(`${shadow}${lead(4, 22)}${lead(50, 68)}
      <rect x="21" y="16" width="30" height="16" rx="5" fill="#1b2430" stroke="#f59e0b"/>
      <path d="M43 16v16M43 16l5-4M43 32l5 4" stroke="#fde68a" stroke-width="2.6" fill="none"/>
      <text x="36" y="12" text-anchor="middle" font-size="8" font-weight="bold" fill="#fde68a">${params.value ? Number(params.value).toFixed(1) + 'V' : 'Vz'}</text>`);
    case 'optocoupler': return S(`${shadow}<rect x="16" y="9" width="40" height="30" rx="4" fill="#14202c" stroke="#f472b6" stroke-width="1.8"/>
      <path d="M24 17l8 6-8 6z" fill="#f472b6"/><path d="M40 15v18M40 20l8-5M40 28l8 5" stroke="#f9a8d4" stroke-width="2.4" fill="none"/>
      <path d="M28 24h7" stroke="#fde68a" stroke-width="2.4" stroke-dasharray="3 2"/>
      <path d="M24 39v5M48 39v5M24 9V4M48 9V4" stroke="#c8d6de" stroke-width="2.2" stroke-linecap="round"/>`);
    case 'scr':
    case 'triac': return S(`${shadow}<path d="M26 34v9M36 34v9M46 34v9" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M22 34V16a14 12 0 0 1 28 0v18z" fill="#11161d" stroke="#fb923c"/>
      <text x="36" y="29" text-anchor="middle" font-size="9" font-weight="bold" fill="#fed7aa">${type.toUpperCase()}</text>`);
    case 'thermistor': return S(`${shadow}<path d="M31 33v9M42 33v9" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="36" cy="22" r="13" fill="#0f3d3a" stroke="#2dd4bf" stroke-width="1.8"/>
      <path d="M27 27l6-10 4 6 4-8" fill="none" stroke="#5eead4" stroke-width="2.6" stroke-linejoin="round"/>
      <text x="36" y="12" text-anchor="middle" font-size="8" fill="#99f6e4">NTC</text>`);
    case 'photodiode': return S(`${shadow}<path d="M31 33v9M42 33v9" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M25 14l11 9-11 9z" fill="#38bdf8"/><path d="M38 14v18" stroke="#e0f2fe" stroke-width="3"/>
      <path d="M14 6l7 7M24 4l5 8M46 4l-4 8" stroke="#fde68a" stroke-width="2.4" stroke-linecap="round"/>`);
    case 'hall': return S(`${shadow}<rect x="20" y="10" width="32" height="26" rx="4" fill="#14202c" stroke="#a3e635" stroke-width="1.8"/>
      <path d="M26 36v8M36 36v8M46 36v8" stroke="#c8d6de" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M28 16v14M28 16h9a7 7 0 0 1 0 14h-9" fill="none" stroke="#d9f99d" stroke-width="2.6"/>
      <text x="45" y="27" font-size="8.5" font-weight="bold" fill="#d9f99d">H</text>`);
    default: return S(`${shadow}<rect x="16" y="13" width="40" height="23" rx="5" fill="#1b2430" stroke="#5b7183"/>
      <text x="36" y="28" text-anchor="middle" font-size="8.5" fill="#d7e3ea">${type}</text>`);
  }
}

export const THUMBNAIL_TYPES = [
  'resistor', 'led', 'diode', 'capacitor', 'inductor', 'wire', 'battery', 'button', 'switch',
  'pot', 'encoder', 'ldr', 'npn', 'relay', 'motor', 'stepper', 'servo', 'hbridge',
  'buzzer-active', 'buzzer-passive', 'speaker', 'mic', 'jack', 'sevenseg', 'sensor',
  'antenna', 'array-element', 'crystal', 'rf-module', 'wifi-module', 'ble-module',
  'opamp', 'comparator', 'timer555', 'logic', 'dff', 'mosfet', 'jfet', 'transformer',
  'xtal-osc', 'regulator', 'zener', 'optocoupler', 'scr', 'triac', 'thermistor',
  'photodiode', 'hall',
];

/* ---------------- virtual boards ---------------- */

export interface BoardArtSpec {
  kind: BoardKind;
  short: string;
  form: string;
  radio: string;
  chip: string;
  accent: string;
  wide: boolean;
}

export const BOARD_ART: Record<BoardKind, BoardArtSpec> = {
  uno: { kind: 'uno', short: 'Uno-class', form: 'classic shield form · 5 V', radio: 'no radio', chip: 'ATmega-class MCU', accent: '#2dd4bf', wide: false },
  giga: { kind: 'giga', short: 'Giga R1-class', form: 'Mega form factor · 3.3 V', radio: 'Wi-Fi + BLE', chip: 'dual-core MCU', accent: '#38bdf8', wide: true },
  esp32: { kind: 'esp32', short: 'ESP32 devkit-class', form: 'devkit · 3.3 V', radio: 'Wi-Fi + BLE', chip: 'ESP32-class SoC', accent: '#a78bfa', wide: false },
  nano: { kind: 'nano', short: 'Nano-class', form: 'breadboard-friendly · 5 V', radio: 'no radio', chip: 'ATmega-class MCU', accent: '#34d399', wide: false },
  pico: { kind: 'pico', short: 'Pico-class', form: 'castellated · 3.3 V', radio: 'no radio (W variant: Wi-Fi)', chip: 'dual-core MCU', accent: '#f59e0b', wide: false },
};

/** Compact board thumbnail for the selector cards. */
export function boardThumbnail(kind: BoardKind): string {
  const a = BOARD_ART[kind];
  const w = a.wide ? 64 : 50;
  const x = (72 - w) / 2;
  const pins = Array.from({ length: a.wide ? 14 : 10 }, (_, k) =>
    `<circle cx="${x + 5 + k * ((w - 10) / (a.wide ? 13 : 9))}" cy="9" r="1.7" fill="#0a0f14" stroke="#d9a441" stroke-width=".8"/>
     <circle cx="${x + 5 + k * ((w - 10) / (a.wide ? 13 : 9))}" cy="39" r="1.7" fill="#0a0f14" stroke="#d9a441" stroke-width=".8"/>`).join('');
  return S(`${shadow}<rect x="${x}" y="5" width="${w}" height="38" rx="5" fill="#0a201c" stroke="${a.accent}"/>
    ${pins}
    <rect x="${x + 4}" y="17" width="11" height="14" rx="2" fill="#c7d2dc"/>
    <rect x="${x + w / 2 - 8}" y="16" width="17" height="16" rx="2" fill="#141a21" stroke="#5b7183"/>
    ${a.radio !== 'no radio' ? `<path d="M${x + w - 13} 13h8M${x + w - 13} 18h8M${x + w - 13} 23h8" stroke="${a.accent}" stroke-width="2" stroke-linecap="round"/>` : ''}
    <circle cx="${x + w - 8}" cy="35" r="2.6" fill="#34d399"/><circle cx="${x + w - 16}" cy="35" r="2.6" fill="#f59e0b"/>`);
}

/** Drawing size of a board and where each header hole sits in it. */
export function boardLayout(kind: BoardKind): { w: number; h: number; pins: Record<string, [number, number]> } {
  const w = BOARD_ART[kind].wide ? 640 : 520, h = 210, pins: Record<string, [number, number]> = {};
  const row = (names: string[], y: number) => names.forEach((n, k) => { pins[n] ??= [136 + k * Math.min(34, (w - 178) / Math.max(1, names.length - 1)), y]; });
  row(BOARDS[kind].digitalPins, 40); row(BOARDS[kind].analogPins, h - 46);
  return { w, h, pins };
}

/** Board, copper and silkscreen colours, close to the real ones. */
const SKIN: Record<BoardKind, [string, string, string]> = {
  uno: ['#0b6b73', '#0f7f88', '#e9f3f3'], giga: ['#0b5560', '#0f6a77', '#e9f3f3'], esp32: ['#1b1f22', '#2a3034', '#dfe5e8'],
  nano: ['#14508a', '#1a62a6', '#e8eff6'], pico: ['#16713f', '#1b864b', '#e8f4ec'],
};

/**
 * Large board render. Pin header holes carry data-pin so the UI can
 * glow live pin states and wire clicks; power LED id=board-power-led.
 */
export function boardSvg(kind: BoardKind): string {
  const spec = BOARDS[kind], a = BOARD_ART[kind], [pcb, copper, silk] = SKIN[kind], { w: W, h: H } = boardLayout(kind);
  const text = (x: number, y: number, t: string, size = 10, extra = '') => `<text x="${x}" y="${y}" text-anchor="middle" font-size="${size}" fill="${silk}" ${extra}>${t}</text>`;
  const x0 = 136;
  const header = (pins: string[], y: number) => {
    const step = Math.min(34, (W - x0 - 42) / Math.max(1, pins.length - 1));
    return `<rect x="${x0 - 12}" y="${y - 11}" width="${step * (pins.length - 1) + 24}" height="22" rx="2" fill="#14181a"/>` +
      pins.map((pin, k) => `<g class="hdr-pin" data-pin="${pin}" tabindex="0" role="button" aria-label="Wire ${pin} to a node">
        <circle cx="${x0 + k * step}" cy="${y}" r="7" fill="#2b3236" stroke="#8c9599" stroke-width="1"/>
        <circle class="hdr-glow" cx="${x0 + k * step}" cy="${y}" r="3" fill="#0a0d0f"/>
        ${text(x0 + k * step, y < H / 2 ? y - 17 : y + 25, pin.replace('GPIO', ''), 10, 'font-weight="500"')}</g>`).join('');
  };
  const mx = W / 2, hole = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="6.5" fill="#14191c" stroke="${copper}" stroke-width="3"/>`;
  const legs = (x: number, y: number, w: number, h: number, n: number) => Array.from({ length: n }, (_, k) => { const p = x + 9 + (k * (w - 18)) / (n - 1); return `M${p} ${y - 5}v5M${p} ${y + h}v5`; }).join('');
  const chip = kind === 'esp32'
    ? `<rect x="${mx - 66}" y="66" width="132" height="74" rx="3" fill="#c3c9cc"/><rect x="${mx - 61}" y="71" width="122" height="64" rx="2" fill="#aeb5b9"/>
       <text x="${mx}" y="100" text-anchor="middle" font-size="13" font-weight="600" fill="#1b2023">${a.short}</text><text x="${mx}" y="117" text-anchor="middle" font-size="10.5" fill="#363e42">${a.chip}</text>`
    : `<path d="${legs(mx - 62, 74, 124, 60, 12)}" stroke="#b9c0c3" stroke-width="2.4"/><rect x="${mx - 62}" y="74" width="124" height="60" rx="3" fill="#1a1e20"/><circle cx="${mx - 53}" cy="125" r="2.6" fill="#34393c"/>
       <text x="${mx}" y="101" text-anchor="middle" font-size="12.5" font-weight="600" fill="#eef2f3">${a.short}</text><text x="${mx}" y="117" text-anchor="middle" font-size="10.5" fill="#a9b2b6">${a.chip}</text>`;
  const radio = a.radio.startsWith('no radio') ? ''
    : `<path d="M${W - 112} 118V72h12v38h12V72h12v38h12V72h12v38h12V72" fill="none" stroke="#d5b45c" stroke-width="3.4"/>${text(W - 75, 134, a.radio, 10)}`;
  return `<svg class="board-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${a.short} virtual board" font-family="IBM Plex Sans Variable,IBM Plex Sans,sans-serif">
    <rect x="2" y="2" width="${W - 4}" height="${H - 4}" rx="10" fill="${pcb}"/><rect x="2.75" y="2.75" width="${W - 5.5}" height="${H - 5.5}" rx="9.3" fill="none" stroke="${copper}" stroke-width="1.5"/>
    ${hole(20, 20)}${hole(W - 20, 20)}${hole(20, H - 20)}${hole(W - 20, H - 20)}
    ${header(spec.digitalPins, 40)}${header(spec.analogPins, H - 46)}
    <rect x="-1" y="66" width="56" height="42" rx="3" fill="#c3c9cc"/><path d="M-1 76h50M-1 98h50" stroke="#9aa2a6" stroke-width="1.5"/>${text(27, 121, 'USB')}
    <rect x="0" y="134" width="50" height="28" rx="3" fill="#1a1e20"/><circle cx="12" cy="148" r="6" fill="#0a0d0f" stroke="#8c9599"/><text x="33" y="152" text-anchor="middle" font-size="10" fill="#dfe5e8">5 V</text>
    ${chip}${radio}
    <rect x="82" y="84" width="13" height="8" rx="1.5" fill="#e6e2d4"/><circle id="board-power-led" cx="88.5" cy="88" r="3.6" fill="#1d3a2e"/>${text(112, 92, 'ON')}
    <rect x="82" y="106" width="13" height="8" rx="1.5" fill="#e6e2d4"/><circle id="board-user-led" cx="88.5" cy="110" r="3.6" fill="#3a2c14"/>${text(112, 114, 'L')}
    <g id="board-reset" tabindex="0" role="button" aria-label="Reset board">
      <rect x="${W - 92}" y="150" width="34" height="26" rx="3" fill="#c3c9cc"/><circle cx="${W - 75}" cy="163" r="8" fill="#c8452f"/>${text(W - 75, 189, 'RESET')}</g>
  </svg>`;
}
