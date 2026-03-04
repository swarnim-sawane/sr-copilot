import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = process.env.DATABASE_PATH || path.join(__dirname, '..', 'database.sqlite');
export const db = new Database(dbPath);

// Enable foreign keys
db.pragma('foreign_keys = ON');

// Initialize database schema
export function initializeDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS srs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sr_number TEXT UNIQUE NOT NULL,
      title TEXT,
      url TEXT,
      product TEXT,
      category TEXT,
      sub_category TEXT,
      severity TEXT,
      status TEXT,
      substatus TEXT,
      owner TEXT,
      contact TEXT,
      account TEXT,
      assigned_to TEXT,
      created_date TEXT,
      updated_date TEXT,
      due_date TEXT,
      problem_description TEXT,
      resolution_plan TEXT,
      resolution TEXT,
      extracted_at TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sr_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sr_id INTEGER NOT NULL,
      thread_subject TEXT,
      content_text TEXT,
      content_html TEXT,
      timestamp TEXT,
      author TEXT,
      message_type TEXT,
      FOREIGN KEY (sr_id) REFERENCES srs (id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sr_chats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sr_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      FOREIGN KEY (sr_id) REFERENCES srs (id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sr_analysis (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sr_id INTEGER NOT NULL,
      summary TEXT,
      kb_query TEXT,
      analyzed_at TEXT,
      FOREIGN KEY (sr_id) REFERENCES srs (id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sr_kb_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sr_id INTEGER NOT NULL,
      title TEXT,
      url TEXT,
      type TEXT,
      status TEXT,
      description TEXT,
      modified_date TEXT,
      FOREIGN KEY (sr_id) REFERENCES srs (id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_srs_sr_number ON srs(sr_number);
    CREATE INDEX IF NOT EXISTS idx_sr_messages_sr_id ON sr_messages(sr_id);
    CREATE INDEX IF NOT EXISTS idx_sr_chats_sr_id ON sr_chats(sr_id);
    CREATE INDEX IF NOT EXISTS idx_sr_analysis_sr_id ON sr_analysis(sr_id);
    CREATE INDEX IF NOT EXISTS idx_sr_kb_links_sr_id ON sr_kb_links(sr_id);

    CREATE TABLE IF NOT EXISTS sr_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sr_id INTEGER NOT NULL,
    sr_number TEXT NOT NULL,
    filename TEXT NOT NULL,
    file_type TEXT NOT NULL,
    file_path TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    uploaded_at TEXT DEFAULT CURRENT_TIMESTAMP,
    analyzed INTEGER DEFAULT 0,
    analysis_result TEXT,
    FOREIGN KEY (sr_id) REFERENCES srs(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_sr_files_sr_number ON sr_files(sr_number);
  `);

  console.log('✅ Database initialized');
}

// Helper functions
export function getSRByNumber(srNumber: string) {
  return db.prepare('SELECT * FROM srs WHERE sr_number = ?').get(srNumber);
}

export function insertOrUpdateSR(srData: any) {
  const existing = getSRByNumber(srData.sr_number);

  if (existing) {
    const stmt = db.prepare(`
      UPDATE srs SET
        title = ?,
        url = ?,
        product = ?,
        category = ?,
        sub_category = ?,
        severity = ?,
        status = ?,
        substatus = ?,
        owner = ?,
        contact = ?,
        account = ?,
        assigned_to = ?,
        created_date = ?,
        updated_date = ?,
        due_date = ?,
        problem_description = ?,
        resolution_plan = ?,
        resolution = ?,
        extracted_at = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE sr_number = ?
    `);
    stmt.run(
      srData.title,
      srData.url,
      srData.product,
      srData.category,
      srData.sub_category,
      srData.severity,
      srData.status,
      srData.substatus,
      srData.owner,
      srData.contact,
      srData.account,
      srData.assigned_to,
      srData.created_date,
      srData.updated_date,
      srData.due_date,
      srData.problem_description,
      srData.resolution_plan,
      srData.resolution,
      srData.extracted_at,
      srData.sr_number
    );
    return (existing as any).id;
  } else {
    const stmt = db.prepare(`
      INSERT INTO srs (
        sr_number, title, url, product, category, sub_category,
        severity, status, substatus, owner, contact, account,
        assigned_to, created_date, updated_date, due_date,
        problem_description, resolution_plan, resolution, extracted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const result = stmt.run(
      srData.sr_number,
      srData.title,
      srData.url,
      srData.product,
      srData.category,
      srData.sub_category,
      srData.severity,
      srData.status,
      srData.substatus,
      srData.owner,
      srData.contact,
      srData.account,
      srData.assigned_to,
      srData.created_date,
      srData.updated_date,
      srData.due_date,
      srData.problem_description,
      srData.resolution_plan,
      srData.resolution,
      srData.extracted_at
    );
    return result.lastInsertRowid;
  }
}

export function insertSRMessages(srId: number, messages: any[]) {
  // Delete existing messages
  db.prepare('DELETE FROM sr_messages WHERE sr_id = ?').run(srId);

  // Insert new messages
  const stmt = db.prepare(`
    INSERT INTO sr_messages (sr_id, thread_subject, content_text, content_html, timestamp, author, message_type)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const msg of messages) {
    stmt.run(
      srId,
      msg.thread_subject,
      msg.content_text,
      msg.content_html,
      msg.timestamp,
      msg.author,
      msg.message_type
    );
  }
}

export function getSRMessages(srId: number) {
  return db.prepare('SELECT * FROM sr_messages WHERE sr_id = ? ORDER BY timestamp').all(srId);
}

export function insertChatMessage(srId: number, role: string, content: string) {
  const stmt = db.prepare(`
    INSERT INTO sr_chats (sr_id, role, content, timestamp)
    VALUES (?, ?, ?, ?)
  `);
  return stmt.run(srId, role, content, new Date().toISOString());
}

export function getSRChats(srId: number) {
  return db.prepare('SELECT * FROM sr_chats WHERE sr_id = ? ORDER BY timestamp').all(srId);
}

export function saveAnalysis(srId: number, summary: string, kbQuery: string) {
  // Delete existing analysis
  db.prepare('DELETE FROM sr_analysis WHERE sr_id = ?').run(srId);

  const stmt = db.prepare(`
    INSERT INTO sr_analysis (sr_id, summary, kb_query, analyzed_at)
    VALUES (?, ?, ?, ?)
  `);
  return stmt.run(srId, summary, kbQuery, new Date().toISOString());
}

export function getAnalysis(srId: number) {
  return db.prepare('SELECT * FROM sr_analysis WHERE sr_id = ?').get(srId);
}

export function saveKBLinks(srId: number, links: any[]) {
  // Delete existing KB links
  db.prepare('DELETE FROM sr_kb_links WHERE sr_id = ?').run(srId);

  const stmt = db.prepare(`
    INSERT INTO sr_kb_links (sr_id, title, url, type, status, description, modified_date)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const link of links) {
    stmt.run(
      srId,
      link.title,
      link.url,
      link.type,
      link.status,
      link.description,
      link.modifiedDate
    );
  }
}

export function getKBLinks(srId: number) {
  return db.prepare('SELECT * FROM sr_kb_links WHERE sr_id = ?').all(srId);
}

export function getAllSRs() {
  return db.prepare(`
    SELECT sr_number, title, product, severity, status, created_at, updated_at
    FROM srs
    ORDER BY updated_at DESC
  `).all();
}


export function deleteSRByNumber(srNumber: string): boolean {
  const sr = getSRByNumber(srNumber);
  if (!sr) return false;

  const stmt = db.prepare('DELETE FROM srs WHERE sr_number = ?');
  const result = stmt.run(srNumber);

  console.log(`✅ Deleted SR ${srNumber} from database`);
  return result.changes > 0;
}


// File operations
export interface SRFile {
  id?: number;
  sr_id: number;
  sr_number: string;
  filename: string;
  file_type: 'har' | 'screenshot' | 'log' | 'other';
  file_path: string;
  file_size: number;
  uploaded_at?: string;
  analyzed?: boolean;
  analysis_result?: string;
}

export function insertSRFile(file: Omit<SRFile, 'id' | 'uploaded_at' | 'analyzed'>): number {
  const stmt = db.prepare(`
    INSERT INTO sr_files (sr_id, sr_number, filename, file_type, file_path, file_size, analyzed)
    VALUES (?, ?, ?, ?, ?, ?, 0)
  `);
  
  const result = stmt.run(
    file.sr_id,
    file.sr_number,
    file.filename,
    file.file_type,
    file.file_path,
    file.file_size
  );
  
  return result.lastInsertRowid as number;
}

export function getSRFiles(srNumber: string): SRFile[] {
  const stmt = db.prepare(`
    SELECT * FROM sr_files 
    WHERE sr_number = ? 
    ORDER BY uploaded_at DESC
  `);
  return stmt.all(srNumber) as SRFile[];
}

export function updateFileAnalysis(fileId: number, analysisResult: string) {
  const stmt = db.prepare(`
    UPDATE sr_files 
    SET analyzed = 1, analysis_result = ?
    WHERE id = ?
  `);
  stmt.run(analysisResult, fileId);
}

export function deleteFileByNumber(fileId: number): boolean {
  const stmt = db.prepare('DELETE FROM sr_files WHERE id = ?');
  const result = stmt.run(fileId);
  return result.changes > 0;
}

export function getFileById(fileId: number): any {
  try {
    const file = db.prepare('SELECT * FROM sr_files WHERE id = ?').get(fileId);
    return file;
  } catch (error) {
    console.error('[DB] Get file by ID error:', error);
    return null;
  }
}


