import path from "node:path";
import fs from "node:fs";
import { projects } from '@shared/schema';
import type { Project, InsertProject } from '@shared/schema';
import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import { eq, desc } from "drizzle-orm";

const DATA_DIR = process.env.DATA_DIR || ".";
fs.mkdirSync(DATA_DIR, { recursive: true });
const sqlite = new Database(path.join(DATA_DIR, "data.db"));
sqlite.pragma("journal_mode = WAL");
sqlite.exec(`CREATE TABLE IF NOT EXISTS projects (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', data TEXT NOT NULL DEFAULT '{}')`);
sqlite.exec(`
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, role TEXT NOT NULL, pin_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, user TEXT, action TEXT NOT NULL, project_id INTEGER, detail TEXT);
CREATE TABLE IF NOT EXISTS consents (id INTEGER PRIMARY KEY AUTOINCREMENT, person TEXT NOT NULL, kind TEXT NOT NULL, statement TEXT NOT NULL, given_at TEXT NOT NULL, revoked_at TEXT, recorded_by TEXT);
CREATE TABLE IF NOT EXISTS metrics (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER, title TEXT, variant TEXT, platform TEXT, posted_at TEXT, views INTEGER, retention REAL, likes INTEGER, shares INTEGER, comments INTEGER, features TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);
export { sqlite };
export const db = drizzle(sqlite);

export interface IStorage {
  listProjects(): Promise<Project[]>;
  getProject(id: number): Promise<Project | undefined>;
  createProject(p: InsertProject): Promise<Project>;
  updateProject(id: number, p: Partial<InsertProject>): Promise<Project | undefined>;
  deleteProject(id: number): Promise<void>;
}

export class DatabaseStorage implements IStorage {
  async listProjects() { return db.select().from(projects).orderBy(desc(projects.id)).all(); }
  async getProject(id: number) { return db.select().from(projects).where(eq(projects.id, id)).get(); }
  async createProject(p: InsertProject) { return db.insert(projects).values(p).returning().get(); }
  async updateProject(id: number, p: Partial<InsertProject>) { return db.update(projects).set(p).where(eq(projects.id, id)).returning().get(); }
  async deleteProject(id: number) { db.delete(projects).where(eq(projects.id, id)).run(); }
}

export const storage = new DatabaseStorage();
