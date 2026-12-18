#!/usr/bin/env node
import { pbkdf2Sync, randomBytes } from 'node:crypto';

const password = process.argv[2];
if (!password || password.length < 14) {
  console.error('Usage: node scripts/hash-admin-password.mjs "A-long-unique-password"');
  console.error('Use at least 14 characters. The password is not saved by this script.');
  process.exit(1);
}
const iterations = 310000;
const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
console.log(['pbkdf2', iterations, salt.toString('base64'), hash.toString('base64')].join('$'));
