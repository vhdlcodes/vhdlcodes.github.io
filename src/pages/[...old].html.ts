import type { APIRoute } from 'astro';
import { OLD_ADDRESSES } from '../data/old-addresses';

/** GitHub Pages cannot answer with a redirect, so each old address is a small page that forwards. */
export const getStaticPaths = () => Object.entries(OLD_ADDRESSES).map(([from, to]) => ({ params: { old: from.replace(/\.html$/, '') }, props: { to } }));

export const GET: APIRoute = ({ props, site }) => {
  const to = String(props.to);
  return new Response(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>This page has moved | vhdlcodes</title>
<link rel="canonical" href="${new URL(to, site)}"><meta http-equiv="refresh" content="0;url=${to}"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body data-pagefind-ignore="all"><p>This page has moved to <a href="${to}">${new URL(to, site)}</a>.</p></body></html>
`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
};
