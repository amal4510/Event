const MAX_FILE_BYTES = 8 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export async function readEvidenceFile(
  value: FormDataEntryValue | null,
  label: string
): Promise<{ bytes: Uint8Array; contentType: string; extension: string }> {
  if (!(value instanceof File) || value.size === 0 || value.size > MAX_FILE_BYTES) {
    throw new Error(`${label} must be a non-empty file no larger than 8 MB`);
  }

  const bytes = new Uint8Array(await value.arrayBuffer());
  const isPng = PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPdf = new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-';

  if (value.type === 'image/png' && isPng) {
    return { bytes, contentType: 'image/png', extension: 'png' };
  }
  if (value.type === 'image/jpeg' && isJpeg) {
    return { bytes, contentType: 'image/jpeg', extension: 'jpg' };
  }
  if (value.type === 'application/pdf' && isPdf) {
    return { bytes, contentType: 'application/pdf', extension: 'pdf' };
  }
  throw new Error(`${label} must be a valid JPG, PNG, or PDF`);
}

export async function readImageFile(
  value: FormDataEntryValue | null,
  label: string
): Promise<{ bytes: Uint8Array; contentType: string; extension: string }> {
  const file = await readEvidenceFile(value, label);
  if (file.contentType === 'application/pdf') {
    throw new Error(`${label} must be a JPG or PNG image`);
  }
  return file;
}
