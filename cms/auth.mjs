// Users, password hashing and sessions. Data lives in cms-data/ (never in git, never served).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from '../lib/wiki.mjs';

const DATA_DIR = path.join(ROOT, 'cms-data');
const USERS = path.join(DATA_DIR, 'users.json');
const SESSIONS = path.join(DATA_DIR, 'sessions.json');
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

export const MIN_PASSWORD = 12;
const SESSION_SHORT = 12 * 3600 * 1000; // without "keep me logged in"
const SESSION_LONG = 30 * 24 * 3600 * 1000;

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};
const writeJson = (file, value) => {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
};

// ---------- passwords ----------
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export function verifyPassword(password, stored) {
  const [alg, N, r, p, salt, hash] = String(stored ?? '').split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64'), expected.length, { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem });
  return crypto.timingSafeEqual(expected, actual);
}
// Used when the email is unknown, so failed logins take the same time either way.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

/** A readable random password: 4 groups of 5 characters, ~100 bits. */
export function generatePassword() {
  const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const groups = [];
  for (let g = 0; g < 4; g++) {
    let s = '';
    for (let i = 0; i < 5; i++) s += alphabet[crypto.randomInt(alphabet.length)];
    groups.push(s);
  }
  return groups.join('-');
}

// ---------- users ----------
export const normEmail = (e) => String(e ?? '').trim().toLowerCase();
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const listUsers = () => readJson(USERS, []);
const saveUsers = (users) => writeJson(USERS, users);
export const findUser = (id) => listUsers().find((u) => u.id === id);

export function createUser({ name, surname, email, role = 'editor', password }) {
  const users = listUsers();
  email = normEmail(email);
  if (!name?.trim() || !surname?.trim()) throw new Error('Name and surname are required.');
  if (!EMAIL_RE.test(email)) throw new Error('Enter a valid email address.');
  if (users.some((u) => u.email === email)) throw new Error('A user with this email already exists.');
  if (!['editor', 'admin'].includes(role)) throw new Error('Unknown role.');
  const user = {
    id: crypto.randomUUID(), name: name.trim(), surname: surname.trim(), email, role,
    hash: hashPassword(password), mustChange: true, created: new Date().toISOString(), lastLogin: null,
  };
  users.push(user);
  saveUsers(users);
  return user;
}
export function updateUser(id, patch) {
  const users = listUsers();
  const u = users.find((x) => x.id === id);
  if (!u) throw new Error('User not found.');
  Object.assign(u, patch);
  saveUsers(users);
  return u;
}
export function setPassword(id, password, mustChange = false) {
  if (String(password).length < MIN_PASSWORD) throw new Error(`Passwords must be at least ${MIN_PASSWORD} characters.`);
  updateUser(id, { hash: hashPassword(password), mustChange });
  revokeSessions(id);
}
export function deleteUser(id) {
  saveUsers(listUsers().filter((u) => u.id !== id));
  revokeSessions(id);
}

// ---------- login throttling ----------
// The edge proxy passes TLS through, so every request arrives from the same address:
// throttle per account and globally instead of per IP.
const failures = new Map(); // email -> [timestamps]
let globalFailures = [];
const WINDOW = 15 * 60 * 1000;
export function loginBlocked(email) {
  const now = Date.now();
  globalFailures = globalFailures.filter((t) => now - t < WINDOW);
  const mine = (failures.get(email) ?? []).filter((t) => now - t < WINDOW);
  failures.set(email, mine);
  return mine.length >= 5 || globalFailures.length >= 50;
}
const noteFailure = (email) => {
  failures.set(email, [...(failures.get(email) ?? []), Date.now()]);
  globalFailures.push(Date.now());
};

/** Returns the user or null. Constant work whether or not the email exists. */
export function checkLogin(email, password) {
  email = normEmail(email);
  const user = listUsers().find((u) => u.email === email);
  const ok = verifyPassword(String(password ?? ''), user?.hash ?? DUMMY_HASH) && !!user;
  if (!ok) { noteFailure(email); return null; }
  failures.delete(email);
  updateUser(user.id, { lastLogin: new Date().toISOString() });
  return user;
}

// ---------- sessions ----------
// Only a SHA-256 of the cookie value is stored, so the sessions file is useless if leaked.
const digest = (token) => crypto.createHash('sha256').update(token).digest('hex');
const loadSessions = () => {
  const now = Date.now();
  return readJson(SESSIONS, []).filter((s) => s.expires > now);
};
export function createSession(userId, keep) {
  const token = crypto.randomBytes(32).toString('base64url');
  const ttl = keep ? SESSION_LONG : SESSION_SHORT;
  const sessions = loadSessions();
  sessions.push({ id: digest(token), userId, expires: Date.now() + ttl });
  writeJson(SESSIONS, sessions);
  return { token, maxAge: keep ? Math.floor(ttl / 1000) : null };
}
export function sessionUser(token) {
  if (!token) return null;
  const s = loadSessions().find((x) => x.id === digest(token));
  return s ? findUser(s.userId) ?? null : null;
}
export function destroySession(token) {
  if (token) writeJson(SESSIONS, loadSessions().filter((x) => x.id !== digest(token)));
}
export function revokeSessions(userId, exceptToken) {
  const keep = exceptToken ? digest(exceptToken) : null;
  writeJson(SESSIONS, loadSessions().filter((x) => x.userId !== userId || x.id === keep));
}
