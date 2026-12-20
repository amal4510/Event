import { ensureSchema } from './_shared/db.mjs';
import { authFailureStatus, requireEventAdmin } from './_shared/auth.mjs';
import { EVIDENCE_STORE, getBlobWithMeta, isSafeBlobKey, TICKET_STORE } from './_shared/blobs.mjs';
import { jsonResponse } from './_shared/http.mjs';

const PRIVATE_STORES = new Set([EVIDENCE_STORE, TICKET_STORE]);

export default async (request) => {
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const sql = await ensureSchema();
    await requireEventAdmin(request, sql);
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : 'Admin access required' },
      authFailureStatus(error)
    );
  }

  const url = new URL(request.url);
  const bucket = url.searchParams.get('bucket') || '';
  const key = url.searchParams.get('key') || '';
  if (!PRIVATE_STORES.has(bucket) || !isSafeBlobKey(key)) {
    return jsonResponse({ error: 'Invalid file request' }, 400);
  }

  try {
    const file = await getBlobWithMeta(bucket, key);
    if (!file) {
      return jsonResponse({ error: 'File not found or deleted' }, 404);
    }
    return new Response(file.bytes, {
      status: 200,
      headers: {
        'Content-Type': file.contentType,
        'Content-Disposition': `inline; filename="${key.split('/').pop()}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('Private file fetch failed:', error);
    return jsonResponse({ error: 'Could not load file' }, 503);
  }
};

export const config = {
  path: '/api/admin-file',
};
