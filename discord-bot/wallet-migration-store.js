import { closeSync, lstatSync, openSync, rmSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

function checkConfig(file, deployment) {
  if (!file || !isAbsolute(file) || !/^[a-zA-Z0-9_-]{1,100}$/.test(deployment || '')) {
    throw new Error('Wallet migrations require an absolute persistent database path and a deployment ID');
  }
}

export function initializeWalletMigrationStore({ file, deployment }) {
  checkConfig(file, deployment);
  closeSync(openSync(file, 'wx', 0o600));
  let db;
  try {
    db = new DatabaseSync(file);
    db.exec(`PRAGMA synchronous = FULL;
      CREATE TABLE wallet_migration_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        deployment TEXT NOT NULL,
        revision INTEGER NOT NULL CHECK (revision >= 0),
        state TEXT NOT NULL
      );`);
    const empty = { schemaVersion: 2, revision: 0, migrations: {}, nonces: {} };
    db.prepare('INSERT INTO wallet_migration_state VALUES (1, ?, 0, ?)').run(deployment, JSON.stringify(empty));
  } catch (error) {
    db?.close();
    rmSync(file);
    throw error;
  }
  db.close();
}

export function createWalletMigrationStore({ file, deployment }) {
  checkConfig(file, deployment);
  const stat = lstatSync(file);
  if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw new Error('An initialized private wallet migration database is required');
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
    if (Object.values(db.prepare('PRAGMA quick_check').get() || {})[0] !== 'ok') throw new Error('Wallet migration database integrity check failed');
    const select = db.prepare('SELECT deployment, revision, state FROM wallet_migration_state WHERE id = 1');
    const write = db.prepare('UPDATE wallet_migration_state SET revision = ?, state = ? WHERE id = 1 AND deployment = ? AND revision = ?');
    const read = () => {
      const row = select.get();
      if (row?.deployment !== deployment) throw new Error('Wallet migration journal belongs to a different deployment');
      const snapshot = JSON.parse(row.state);
      if (snapshot.revision !== row.revision) throw new Error('Wallet migration journal revision mismatch');
      return snapshot;
    };
    read();
    return {
      read,
      commit(snapshot, expectedRevision) {
        if (!Number.isSafeInteger(expectedRevision) || snapshot.revision !== expectedRevision + 1 ||
            write.run(snapshot.revision, JSON.stringify(snapshot), deployment, expectedRevision).changes !== 1) {
          throw new Error('Wallet migrations changed concurrently; refresh and sign again');
        }
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] !== 'init' || process.argv.length !== 5) {
    console.error('Usage: node wallet-migration-store.js init <absolute-persistent-file> <deployment-id>');
    process.exitCode = 1;
  } else {
    initializeWalletMigrationStore({ file: process.argv[3], deployment: process.argv[4] });
  }
}
