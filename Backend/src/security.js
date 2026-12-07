import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const HASH_BYTES = 64;

export const ROLES = ['owner', 'admin', 'finance', 'sales', 'viewer'];

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, HASH_BYTES, SCRYPT_OPTIONS);
  return `scrypt$${SCRYPT_OPTIONS.N}$${SCRYPT_OPTIONS.r}$${SCRYPT_OPTIONS.p}$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verifyPassword(password, encodedHash) {
  const parts = encodedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltHex, hashHex] = parts;
  if (Number(n) !== SCRYPT_OPTIONS.N || Number(r) !== SCRYPT_OPTIONS.r || Number(p) !== SCRYPT_OPTIONS.p) {
    return false;
  }
  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length !== HASH_BYTES) return false;
  const actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'), HASH_BYTES, SCRYPT_OPTIONS);
  return timingSafeEqual(actual, expected);
}

export function hashSessionToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function createSessionToken() {
  return randomBytes(32).toString('base64url');
}

export function createTemporaryPassword() {
  return randomBytes(24).toString('base64url');
}

export function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName ?? user.display_name,
    role: user.role,
    customerId: user.customerId ?? user.customer_id ?? null,
    active: Boolean(user.active),
    mustChangePassword: Boolean(user.mustChangePassword ?? user.must_change_password),
    createdAt: user.createdAt ?? user.created_at,
  };
}
