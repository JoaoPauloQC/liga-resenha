// Copia os dados do banco SQLite antigo (data/liga.db) para o Postgres do Supabase.
// Uso: npm run import-sqlite  (instala o better-sqlite3 só na hora, sem salvar no package.json)
// Só roda com o Postgres vazio (sem usuários), para não misturar dados.
const path = require('path');
const Database = require('better-sqlite3');
const { db, init } = require('../db');

const TABLES = ['users', 'sessions', 'teams', 'players', 'transfers', 'admin_requests', 'ledger', 'matches', 'seasons', 'news', 'settings'];
const WITH_SERIAL = ['users', 'teams', 'players', 'transfers', 'admin_requests', 'ledger', 'matches', 'news'];

(async () => {
  const file = process.argv[2] || path.join(__dirname, '..', 'data', 'liga.db');
  const src = new Database(file, { readonly: true, fileMustExist: true });
  await init({ seedData: false });
  if ((await db.prepare('SELECT COUNT(*) c FROM users').get()).c > 0) {
    console.error('O Postgres já tem usuários; importação cancelada para não misturar dados.');
    process.exit(1);
  }
  await db.transaction(async () => {
    for (const t of TABLES) {
      const rows = src.prepare(`SELECT * FROM ${t}`).all();
      for (const row of rows) {
        const cols = Object.keys(row);
        await db.prepare(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) RETURNING 1`)
          .run(...cols.map((c) => row[c]));
      }
      console.log(`${t}: ${rows.length}`);
    }
    for (const t of WITH_SERIAL) {
      await db.prepare(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), COALESCE((SELECT MAX(id) FROM ${t}), 0) + 1, false)`).get();
    }
  })();
  console.log('Importação concluída.');
  await db.pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
