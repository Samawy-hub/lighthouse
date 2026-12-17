// Makes a new random access token for the Lighthouse API and prints its SHA-256.
// The token goes into the app's sign-in screen; only the SHA-256 goes to Cloudflare.
// Nothing is saved to disk.
import { randomBytes, createHash } from 'node:crypto';

const token = `lh_${randomBytes(32).toString('base64url')}`;
const hash = createHash('sha256').update(token).digest('hex');

console.log('\nAccess token (keep it in your password manager, type it in the app):');
console.log(`  ${token}`);
console.log('\nACCESS_TOKEN_SHA256 (paste it when wrangler asks for the secret):');
console.log(`  ${hash}\n`);
