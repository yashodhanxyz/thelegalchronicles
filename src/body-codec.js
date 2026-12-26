// A storage encoding, not an editorial transform. byte_count and the document
// SHA-256 always describe the original decoded UTF-8 bytes.
export async function decodeBodyRows(rows) {
  if (!rows.length || rows.length !== rows[0].chunk_count) throw new Error("Incomplete D1 judgment body");
  const { byte_count: size, chunk_count: count } = rows[0];
  const codec = rows[0].storage_codec ?? 'identity'; // old schema remains readable
  if (!Number.isSafeInteger(size) || size <= 0 || !['identity', 'gzip'].includes(codec)) throw new Error("Invalid D1 body encoding");
  const chunks = [];
  let storedSize = 0;
  for (const [index, row] of rows.entries()) {
    if (row.chunk_index !== index || row.byte_count !== size || row.chunk_count !== count || (row.storage_codec ?? 'identity') !== codec) throw new Error("Invalid D1 body chunk sequence");
    if (typeof row.payload_base64 !== 'string' || row.payload_base64.length > 32768) throw new Error("Invalid D1 body chunk payload");
    const chunk = Uint8Array.from(atob(row.payload_base64), c => c.charCodeAt(0));
    storedSize += chunk.length;
    if (storedSize > size) throw new Error("D1 body stored size exceeds original byte count");
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  if (codec === 'identity') {
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  } else {
    // Read incrementally and enforce the expected decoded length. Never accept
    // overlong or truncated output, nor treat corrupt gzip as plain source text.
    const reader = new Blob(chunks).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (offset + value.length > size) throw new Error("D1 body exceeds decoded byte count");
        bytes.set(value, offset);
        offset += value.length;
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  if (offset !== size) throw new Error("D1 body byte count mismatch");
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
