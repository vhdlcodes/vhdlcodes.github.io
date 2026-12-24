import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';
import type { APIContext } from 'astro';

export async function GET(context: APIContext) {
  const posts = (await getCollection('blog', ({ data }) => !data.draft)).sort(
    (a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf(),
  );
  return rss({
    title: 'Writing on vhdlcodes',
    description:
      'VHDL and FPGA tutorials, verification notes, and simulation-acceleration writing by Prasad Pandit.',
    site: context.site ?? 'https://vhdlcodes.com',
    items: posts.map((post) => ({
      title: post.data.title,
      description: post.data.description,
      pubDate: post.data.pubDate,
      link: `/post/${post.id}/`,
      categories: post.data.categories,
      author: post.data.author,
    })),
    customData: '<language>en-us</language>',
  });
}
