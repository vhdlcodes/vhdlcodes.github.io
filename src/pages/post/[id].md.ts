import { getCollection, type CollectionEntry } from 'astro:content';
import type { APIContext } from 'astro';

/**
 * Clean Markdown twin of each post at /post/<id>.md — for AI agents,
 * RSS readers, and anyone who prefers source over chrome.
 */
export async function getStaticPaths() {
  const posts = await getCollection('blog', ({ data }) => !data.draft);
  return posts.map((post) => ({ params: { id: post.id }, props: { post } }));
}

export function GET({ props }: APIContext & { props: { post: CollectionEntry<'blog'> } }) {
  const { post } = props;
  const front = [
    '---',
    `title: ${JSON.stringify(post.data.title)}`,
    `description: ${JSON.stringify(post.data.description)}`,
    `pubDate: ${post.data.pubDate.toISOString()}`,
    `author: ${JSON.stringify(post.data.author)}`,
    `canonical: https://vhdlcodes.com/post/${post.id}/`,
    '---',
    '',
  ].join('\n');
  return new Response(front + (post.body ?? ''), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
  });
}
