import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface User {
  id: string;
  email: string;
  password_hash: string;
  plan: "free" | "pro";
  stripe_customer: string | null;
  created_at: number;
}

export interface DeviceCode {
  device_code_hash: string;
  user_code: string;
  device_id: string;
  device_name: string;
  platform: string;
  status: "pending" | "approved" | "denied";
  user_id: string | null;
  expires_at: number;
  created_at: number;
}

export interface Device {
  id: string;
  user_id: string;
  device_id: string;
  name: string;
  platform: string;
  created_at: number;
  last_seen: number;
  revoked: number;
}

/**
 * Portal storage (SQLite). Holds accounts, sessions, linked devices and plans only.
 * By design it has no tables for screen content, task content, or learned skills.
 */
export function openDb(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      plan TEXT NOT NULL DEFAULT 'free',
      stripe_customer TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      csrf TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS device_codes (
      device_code_hash TEXT PRIMARY KEY,
      user_code TEXT NOT NULL UNIQUE,
      device_id TEXT NOT NULL,
      device_name TEXT NOT NULL,
      platform TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL,
      name TEXT NOT NULL,
      platform TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      UNIQUE(user_id, device_id)
    );
    CREATE TABLE IF NOT EXISTS waitlist (
      email TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL
    );
  `);
  return db;
}
