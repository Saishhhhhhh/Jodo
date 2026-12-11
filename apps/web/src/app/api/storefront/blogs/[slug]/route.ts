import { NextResponse } from 'next/server';

export const revalidate = 60;

export async function GET(
  _req: Request,
  context: { params: { slug: string } }
) {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
  const slug = context.params.slug;
  try {
    const res = await fetch(`${apiUrl}/api/storefront/blogs/${encodeURIComponent(slug)}`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json();
    return NextResponse.json(data, {
      status: res.status,
      headers: {
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
      },
    });
  } catch (error) {
    console.error(`Failed to proxy blog "${slug}":`, error);
    return NextResponse.json(
      { success: false, message: 'Failed to load blog post' },
      { status: 502 }
    );
  }
}
