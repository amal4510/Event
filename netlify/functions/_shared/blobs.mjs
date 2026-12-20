import { getStore } from '@netlify/blobs';

export const EVIDENCE_STORE = 'booking-evidence';
export const TICKET_STORE = 'issued-tickets';
export const ASSET_STORE = 'event-assets';

const ALLOWED_STORES = new Set([EVIDENCE_STORE, TICKET_STORE, ASSET_STORE]);

export function openStore(name) {
  if (!ALLOWED_STORES.has(name)) {
    throw new Error(`Unsupported blob store: ${name}`);
  }
  return getStore({ name, consistency: 'strong' });
}

export async function putBlob(storeName, key, bytes, contentType) {
  const store = openStore(storeName);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  await store.set(key, buffer, {
    metadata: { contentType },
  });
}

export async function getBlobWithMeta(storeName, key) {
  const store = openStore(storeName);
  const result = await store.getWithMetadata(key, { type: 'arrayBuffer' });
  if (!result || !result.data) return null;
  return {
    bytes: new Uint8Array(result.data),
    contentType: result.metadata?.contentType || 'application/octet-stream',
  };
}

export async function deleteBlob(storeName, key) {
  if (!key) return;
  const store = openStore(storeName);
  await store.delete(key);
}

export async function deleteBlobs(storeName, keys) {
  const uniqueKeys = [...new Set((keys || []).filter(Boolean))];
  if (!uniqueKeys.length) return;
  const store = openStore(storeName);
  await Promise.all(uniqueKeys.map((key) => store.delete(key)));
}

export function isSafeBlobKey(key) {
  return (
    typeof key === 'string' &&
    key.length > 0 &&
    key.length <= 240 &&
    !key.includes('..') &&
    !key.startsWith('/') &&
    /^[a-z0-9][a-z0-9/_-]*\.(jpg|png|pdf)$/i.test(key)
  );
}
