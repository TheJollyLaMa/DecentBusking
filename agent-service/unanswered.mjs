import { createHash } from 'node:crypto';

export const UNANSWERED_RETENTION_DAYS = 120;
export const UNANSWERED_STATUSES = ['open', 'trained', 'dismissed'];
const DAY_MS = 86_400_000;
const MAX_LENGTH = 500;
const FILLER = new Set(['a', 'an', 'the', 'is', 'are', 'am', 'was', 'be', 'do', 'does', 'did', 'i', 'me', 'my', 'you',
  'your', 'we', 'our', 'it', 'its', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'can', 'could', 'would', 'should',
  'please', 'hey', 'hi', 'hello', 'dbusker', 'so', 'just', 'there', 'this', 'that', 'what', 'how', 'with']);

export const day = time => new Date(time).toISOString().slice(0, 10);
export const month = time => new Date(time).toISOString().slice(0, 7);

// Keep the wording useful for FAQ review while removing anything that identifies a person, wallet or payment.
export function redactQuestion(text) {
  return String(text ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/\b(?:https?:\/\/|www\.|ipfs:\/\/)\S+/gi, '[link]')
    .replace(/\b0x[a-fA-F0-9]{64}\b/g, '[tx]')
    .replace(/\b0x[a-fA-F0-9]{40}\b/g, '[wallet]')
    .replace(/\b0x[a-fA-F0-9]{8,}\b/g, '[hex]')
    .replace(/\b(?:[a-z0-9-]+\.)+eth\b/gi, '[ens]')
    .replace(/\b(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{20,})\b/g, '[cid]')
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|xyz|app|dev|co|me|link|limo)\/\S*/gi, '[link]')
    .replace(/(^|\s)@[\w.]{2,}/g, '$1[handle]')
    .replace(/\+?\d[\d ().-]{7,}\d/g, '[number]')
    .replace(/\b\d{6,}\b/g, '[number]')
    .replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH);
}

export function normalizeQuestion(text) {
  const words = redactQuestion(text).toLowerCase().replace(/\[[a-z]+\]/g, ' $& ')
    .replace(/[^\p{L}\p{N}[\] ]+/gu, ' ').split(/\s+/).filter(word => word && !FILLER.has(word))
    .map(word => word.length > 3 ? word.replace(/(?:ing|ed|es|s)$/, '') : word);
  return words.join(' ').slice(0, 300);
}

export function createUnanswered(db, now = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS unanswered_questions (
    id TEXT PRIMARY KEY, month TEXT NOT NULL, normalized TEXT NOT NULL, question TEXT NOT NULL,
    first_day TEXT NOT NULL, last_day TEXT NOT NULL, count INTEGER NOT NULL, outcome TEXT NOT NULL,
    task TEXT NOT NULL, digest TEXT NOT NULL, status TEXT NOT NULL, marked_digest TEXT,
    UNIQUE (month, normalized)
  )`);
  const insert = db.prepare(`INSERT INTO unanswered_questions VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'open', NULL)
    ON CONFLICT (month, normalized) DO UPDATE SET count=count+1, last_day=excluded.last_day,
    question=excluded.question, outcome=excluded.outcome, task=excluded.task, digest=excluded.digest,
    status=CASE WHEN status != 'open' AND COALESCE(marked_digest, '') != excluded.digest THEN 'open' ELSE status END`);
  const remove = db.prepare('DELETE FROM unanswered_questions WHERE last_day < ?');
  const purge = () => remove.run(day(now() - UNANSWERED_RETENTION_DAYS * DAY_MS)).changes;
  return {
    purge,
    record({ question, outcome, task = 'general', digest }) {
      const text = redactQuestion(question), key = normalizeQuestion(question);
      if (!text || !key) return null;
      purge();
      const time = now(), period = month(time);
      const id = createHash('sha256').update(`${period}\n${key}`).digest('hex').slice(0, 24);
      insert.run(id, period, key, text, day(time), day(time), String(outcome), String(task), String(digest));
      return id;
    },
    list(period = month(now())) {
      if (!/^\d{4}-\d{2}$/.test(period)) throw Object.assign(new Error('Choose a month as YYYY-MM.'), { status: 400 });
      purge();
      return db.prepare(`SELECT id, question, first_day AS firstDay, last_day AS lastDay, count, outcome, task, digest, status
        FROM unanswered_questions WHERE month = ? ORDER BY count DESC, last_day DESC, id LIMIT 1000`).all(period)
        .map(row => ({ ...row }));
    },
    months() {
      return db.prepare('SELECT DISTINCT month FROM unanswered_questions ORDER BY month DESC LIMIT 12').all().map(row => row.month);
    },
    mark(ids, status, digest) {
      if (!UNANSWERED_STATUSES.includes(status)) throw Object.assign(new Error('Choose open, trained or dismissed.'), { status: 400 });
      if (!Array.isArray(ids) || !ids.length || ids.length > 200 || ids.some(id => !/^[a-f0-9]{24}$/.test(id))) {
        throw Object.assign(new Error('Select 1-200 saved questions.'), { status: 400 });
      }
      const update = db.prepare('UPDATE unanswered_questions SET status = ?, marked_digest = ? WHERE id = ?');
      return ids.reduce((total, id) => total + update.run(status, status === 'open' ? null : digest, id).changes, 0);
    },
  };
}
