// Player payload codec: JSON -> deflate-raw -> base64url. The player reads it from the URL
// fragment (#d=...) with DecompressionStream('deflate-raw'); the fragment never leaves the browser.
import { deflateRawSync, inflateRawSync } from 'node:zlib';

export function encodePayload(obj) {
  if (!obj || typeof obj !== 'object' || !obj.stats || typeof obj.stats !== 'object') {
    throw new Error('payload needs a stats object');
  }
  return deflateRawSync(Buffer.from(JSON.stringify(obj), 'utf8'), { level: 9 }).toString('base64url');
}

export function decodePayload(s) {
  return JSON.parse(inflateRawSync(Buffer.from(s, 'base64url')).toString('utf8'));
}
