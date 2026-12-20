import { getBlobWithMeta, isSafeBlobKey } from './_shared/blobs.mjs';
import { jsonResponse } from './_shared/http.mjs';

export default async (request) => {
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const url = new URL(request.url);
  const key = url.searchParams.get('key') || '';
  if (!isSafeBlobKey(key) || !/\.(jpg|png)$/i.test(key)) {
    return jsonResponse({ error: 'Invalid asset key' }, 400);
  }

  try {
    const asset = await getBlobWithMeta('event-assets', key);
    if (!asset) {
      return jsonResponse({ error: 'Asset not found' }, 404);
    }
    return new Response(asset.bytes, {
      status: 200,
      headers: {
        'Content-Type': asset.contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('Event asset fetch failed:', error);
    return jsonResponse({ error: 'Could not load asset' }, 503);
  }
};

export const config = {
  path: '/api/asset',
};
