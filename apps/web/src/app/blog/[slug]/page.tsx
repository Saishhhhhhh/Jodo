import type { Metadata } from 'next';
import BlogDetailClient from '@/components/blog/BlogDetailClient';
import type { BlogPost } from '@/components/blog/BlogListClient';

export const revalidate = 60;

async function getBlogPost(slug: string): Promise<BlogPost | null> {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
  try {
    const res = await fetch(
      `${apiUrl}/api/storefront/blogs/${encodeURIComponent(slug)}`,
      {
        next: { revalidate: 60 },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data.success && data.data ? data.data : null;
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: { slug: string };
}): Promise<Metadata> {
  const post = await getBlogPost(params.slug);
  if (!post) {
    return { title: 'The Jodo Journal | JODO' };
  }
  return {
    title: `${post.title} | The Jodo Journal`,
    description: post.excerpt,
  };
}

export default async function BlogPostPage({
  params,
}: {
  params: { slug: string };
}) {
  const post = await getBlogPost(params.slug);
  return <BlogDetailClient initialPost={post} slug={params.slug} />;
}
