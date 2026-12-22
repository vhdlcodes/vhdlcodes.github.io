// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';

// Canonical production origin. Deploy/DNS are intentionally not performed
// by this local build; see the build report for the launch checklist.
export default defineConfig({
  site: 'https://vhdlcodes.com',
  trailingSlash: 'always',
  integrations: [mdx(), sitemap()],
  markdown: {
    shikiConfig: {
      theme: 'github-dark',
      wrap: true,
    },
  },
  vite: {
    worker: {
      format: 'es',
    },
  },
});
