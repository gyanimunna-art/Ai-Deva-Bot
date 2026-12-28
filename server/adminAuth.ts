import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

const CONFIGURED_DISK_DIR = (
  process.env.BOT_DATA_DIR ||
  process.env.RENDER_DISK_PATH ||
  ''
).trim();
const DATA_DIR = CONFIGURED_DISK_DIR
  ? path.resolve(CONFIGURED_DISK_DIR, 'auth')
  : path.resolve(process.cwd(), 'data');
const AUTH_FILE = path.join(DATA_DIR, 'admin_auth.json');

export function isPersistentDiskConfigured(): boolean {
  return Boolean(CONFIGURED_DISK_DIR);
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_LOGIN_FAILURES = 5;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
const MIN_PASSWORD_LEN = 8;

export interface StoredAdminCredential {
  salt: string;
  hash: string;
  createdAt: string;
}

interface LoginAttemptRecord {
  failures: number;
  lockedUntil: number;
  lastAttemptAt: number;
}

// Ephemeral signing key fallback if SESSION_SECRET is unset (never written to disk or .env.example)
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
function getSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  return envSecret && envSecret.length >= 16 ? envSecret : EPHEMERAL_SECRET;
}

let claimedCredential: StoredAdminCredential | null = loadClaimedCredential();
const revokedTokenIds = new Map<string, number>(); // jti -> expMs
const loginAttemptsByIp = new Map<string, LoginAttemptRecord>();
let onCredentialChangeCallback: (() => void) | null = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadClaimedCredential(): StoredAdminCredential | null {
  try {
    if (!fs.existsSync(AUTH_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8')) as Partial<StoredAdminCredential>;
    if (
      raw &&
      typeof raw.salt === 'string' &&
      raw.salt.length >= 16 &&
      typeof raw.hash === 'string' &&
      raw.hash.length >= 32
    ) {
      return {
        salt: raw.salt,
        hash: raw.hash,
        createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
      };
    }
  } catch {
    // Ignore malformed file and require explicit env var or fresh claim
  }
  return null;
}

function saveClaimedCredential(cred: StoredAdminCredential) {
  ensureDataDir();
  fs.writeFileSync(AUTH_FILE, JSON.stringify(cred, null, 2), { encoding: 'utf-8', mode: 0o600 });
}

export function setAdminCredentialChangeHook(cb: () => void) {
  onCredentialChangeCallback = cb;
}

export function getAdminCredentialSnapshot(): StoredAdminCredential | null {
  return claimedCredential ? { ...claimedCredential } : null;
}

export function hydrateAdminCredentialFromRemote(raw: unknown): boolean {
  if (claimedCredential) return false;
  const obj = raw as Partial<StoredAdminCredential> | null | undefined;
  if (
    obj &&
    typeof obj.salt === 'string' &&
    obj.salt.length >= 16 &&
    typeof obj.hash === 'string' &&
    obj.hash.length >= 32
  ) {
    claimedCredential = {
      salt: obj.salt,
      hash: obj.hash,
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
    };
    saveClaimedCredential(claimedCredential);
    return true;
  }
  return false;
}

function getEnvAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD || '').trim();
}

export function isAdminSetupNeeded(): boolean {
  return !getEnvAdminPassword() && !claimedCredential;
}

export function getAuthSourceMode(): 'env' | 'claimed' | 'unset' {
  if (getEnvAdminPassword()) return 'env';
  if (claimedCredential) return 'claimed';
  return 'unset';
}

function hashPasswordScrypt(password: string, saltHex: string): string {
  const buf = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64);
  return buf.toString('hex');
}

function safeEqualStrings(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf-8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf-8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function verifyOwnerPassword(candidate: string): boolean {
  if (typeof candidate !== 'string' || !candidate) return false;

  // Configured process.env.ADMIN_PASSWORD always overrides any claimed fallback hash
  const envPass = getEnvAdminPassword();
  if (envPass) {
    return safeEqualStrings(candidate, envPass);
  }

  if (!claimedCredential) return false;
  try {
    const derivedHex = hashPasswordScrypt(candidate, claimedCredential.salt);
    const derivedBuf = Buffer.from(derivedHex, 'hex');
    const storedBuf = Buffer.from(claimedCredential.hash, 'hex');
    if (derivedBuf.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, storedBuf);
  } catch {
    return false;
  }
}

export function claimInitialAdminPassword(password: string): { ok: true } | { ok: false; error: string; status: number } {
  if (getEnvAdminPassword()) {
    return {
      ok: false,
      status: 403,
      error: 'Admin password is already locked by server environment configuration.',
    };
  }
  if (claimedCredential) {
    return {
      ok: false,
      status: 403,
      error: 'Owner password is already set. Please sign in.',
    };
  }
  if (typeof password !== 'string' || password.trim().length < MIN_PASSWORD_LEN) {
    return {
      ok: false,
      status: 400,
      error: `Password must be at least ${MIN_PASSWORD_LEN} characters long.`,
    };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPasswordScrypt(password, salt);
  claimedCredential = {
    salt,
    hash,
    createdAt: new Date().toISOString(),
  };
  saveClaimedCredential(claimedCredential);
  onCredentialChangeCallback?.();
  return { ok: true };
}

function signPayload(payloadB64: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(payloadB64).digest('base64url');
}

function pruneRevokedTokens() {
  const now = Date.now();
  for (const [jti, exp] of revokedTokenIds.entries()) {
    if (exp <= now) revokedTokenIds.delete(jti);
  }
}

export function issueAdminSessionToken(): { token: string; expiresAt: string } {
  const now = Date.now();
  const exp = now + SESSION_TTL_MS;
  const payload = {
    sub: 'owner',
    iat: now,
    exp,
    jti: crypto.randomBytes(16).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = signPayload(payloadB64);
  return {
    token: `${payloadB64}.${sig}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifyAdminSessionToken(token: string): { valid: boolean; jti?: string; exp?: number } {
  if (typeof token !== 'string' || !token) return { valid: false };
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false };
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) return { valid: false };

  const expectedSig = signPayload(payloadB64);
  const sigBuf = Buffer.from(sig, 'utf-8');
  const expBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false };
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as {
      sub?: string;
      exp?: number;
      jti?: string;
    };
    if (parsed.sub !== 'owner' || typeof parsed.exp !== 'number' || typeof parsed.jti !== 'string') {
      return { valid: false };
    }
    if (parsed.exp <= Date.now()) return { valid: false };
    pruneRevokedTokens();
    if (revokedTokenIds.has(parsed.jti)) return { valid: false };
    return { valid: true, jti: parsed.jti, exp: parsed.exp };
  } catch {
    return { valid: false };
  }
}

export function revokeAdminSessionToken(token: string) {
  const checked = verifyAdminSessionToken(token);
  if (checked.valid && checked.jti && checked.exp) {
    revokedTokenIds.set(checked.jti, checked.exp);
  }
}

export function extractBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return '';
  const match = /^Bearer\s+([A-Za-z0-9._-]+)$/.exec(header.trim());
  return match ? match[1] : '';
}

export function getClientIp(req: Request): string {
  const xf = req.headers['x-forwarded-for'];
  if (typeof xf === 'string' && xf.trim()) {
    return xf.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

export function checkLoginRateLimit(ip: string): { blocked: boolean; retryAfterSec: number } {
  const rec = loginAttemptsByIp.get(ip);
  if (!rec) return { blocked: false, retryAfterSec: 0 };
  const now = Date.now();
  if (rec.lockedUntil > now) {
    return { blocked: true, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
  }
  if (now - rec.lastAttemptAt > LOCKOUT_MS) {
    loginAttemptsByIp.delete(ip);
    return { blocked: false, retryAfterSec: 0 };
  }
  return { blocked: false, retryAfterSec: 0 };
}

export function recordLoginFailure(ip: string): { locked: boolean; attemptsLeft: number; retryAfterSec: number } {
  const now = Date.now();
  const prev = loginAttemptsByIp.get(ip);
  const failures = prev && now - prev.lastAttemptAt <= LOCKOUT_MS ? prev.failures + 1 : 1;
  const locked = failures >= MAX_LOGIN_FAILURES;
  const lockedUntil = locked ? now + LOCKOUT_MS : 0;
  loginAttemptsByIp.set(ip, { failures, lockedUntil, lastAttemptAt: now });
  return {
    locked,
    attemptsLeft: Math.max(0, MAX_LOGIN_FAILURES - failures),
    retryAfterSec: locked ? Math.ceil(LOCKOUT_MS / 1000) : 0,
  };
}

export function clearLoginFailures(ip: string) {
  loginAttemptsByIp.delete(ip);
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const checked = verifyAdminSessionToken(token);
  if (!checked.valid) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(401).json({
      error: 'Authentication required. Please sign in with the Owner Password.',
      authRequired: true,
    });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  next();
}
