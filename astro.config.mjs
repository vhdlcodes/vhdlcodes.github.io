// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';

// Rich OLED-bench code theme: deep ink background, jewel accents.
// Same color language as the Lab editor highlighter (src/lab/highlight.ts):
// structure teal, keywords violet, types sky, numbers amber, strings green,
// comments muted italic.
const benchTheme = {
  name: 'vhdlcodes-bench',
  type: 'dark',
  colors: {
    'editor.background': '#01030a',
    'editor.foreground': '#e8f1f4',
  },
  tokenColors: [
    { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: '#6b7f8c', fontStyle: 'italic' } },
    { scope: ['keyword', 'storage.type', 'storage.modifier', 'keyword.control'], settings: { foreground: '#b78cff' } },
    { scope: ['keyword.operator', 'punctuation', 'meta.brace'], settings: { foreground: '#ff8fa3' } },
    { scope: ['entity.name.type', 'entity.name.class', 'support.type', 'support.class', 'entity.name.tag'], settings: { foreground: '#4fc3ff' } },
    { scope: ['entity.name.function', 'support.function', 'variable.function'], settings: { foreground: '#2ee6c8' } },
    { scope: ['entity.name', 'entity.other.attribute-name'], settings: { foreground: '#2ee6c8', fontStyle: 'bold' } },
    { scope: ['constant.numeric', 'constant.language', 'constant.other'], settings: { foreground: '#ffb454' } },
    { scope: ['string', 'punctuation.definition.string'], settings: { foreground: '#5eeaa0' } },
    { scope: ['variable', 'variable.other', 'meta.definition.variable'], settings: { foreground: '#e8f1f4' } },
    { scope: ['variable.parameter', 'support.variable'], settings: { foreground: '#ffd479' } },
    { scope: ['support.constant', 'entity.name.constant'], settings: { foreground: '#ffb454' } },
  ],
};

// Canonical production origin. Deploy/DNS are intentionally not performed
// by this local build; see the build report for the launch checklist.
export default defineConfig({
  site: 'https://vhdlcodes.com',
  trailingSlash: 'always',
  integrations: [mdx(), sitemap()],
  markdown: {
    shikiConfig: {
      // @ts-expect-error custom ThemeRegistration object
      theme: benchTheme,
      wrap: false,
    },
  },
  vite: {
    worker: {
      format: 'es',
    },
  },
});
