// Banco de dados da Liga Resenha (Postgres no Supabase)
require('dotenv').config();
const path = require('path');
const fs = require('fs');
const { AsyncLocalStorage } = require('async_hooks');
const { Pool, types } = require('pg');
const bcrypt = require('bcryptjs');
const { suggestAttrs, seeded } = require('./public/shared.js');

// COUNT(*) vem como bigint e AVG/ROUND como numeric: devolve número no JS.
types.setTypeParser(20, (v) => parseInt(v, 10));
types.setTypeParser(1700, (v) => parseFloat(v));

if (!process.env.DATABASE_URL) {
  // sem encerrar o processo: na Vercel o /api/health mostra o problema
  console.error('[LR] Falta DATABASE_URL (connection string do Postgres do Supabase).');
}
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  // na Vercel cada instância tem seu próprio pool: poucas conexões por instância
  max: int(process.env.DB_POOL_MAX, process.env.VERCEL ? 2 : 5),
  idleTimeoutMillis: process.env.VERCEL ? 5000 : 10000,
});
function int(v, d) { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; }

// Transação corrente (cada requisição que abre transação usa um client só dela).
const txStore = new AsyncLocalStorage();

// Converte a sintaxe usada no código (estilo SQLite: "?" e datetime('now')) para Postgres.
const sqlCache = new Map();
function toPg(sql) {
  let out = sqlCache.get(sql);
  if (out) return out;
  let i = 0;
  out = sql.replace(/datetime\('now'\)/g, 'lr_now()').replace(/\?/g, () => `$${++i}`);
  if (/^\s*insert\s/i.test(out) && !/\breturning\b/i.test(out)) out += ' RETURNING *';
  sqlCache.set(sql, out);
  return out;
}
async function query(sql, args = []) {
  const client = txStore.getStore() || pool;
  return client.query(toPg(sql), args);
}

// API parecida com a do better-sqlite3, só que assíncrona.
const db = {
  prepare(sql) {
    return {
      get: async (...a) => (await query(sql, a)).rows[0],
      all: async (...a) => (await query(sql, a)).rows,
      run: async (...a) => {
        const r = await query(sql, a);
        return { changes: r.rowCount, lastInsertRowid: r.rows[0]?.id };
      },
    };
  },
  // SQL com várias instruções (o schema): se falhar no meio, desfaz antes de devolver a conexão
  async exec(sql) {
    const client = await pool.connect();
    try { await client.query(sql); } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  },
  // db.transaction(async () => {...})() — aninhada reaproveita a transação de fora.
  transaction(fn) {
    return async (...args) => {
      if (txStore.getStore()) return fn(...args);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await txStore.run(client, () => fn(...args));
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    };
  },
  pool,
};

// Roda numa transação com trava: várias instâncias subindo juntas não se atropelam.
const SCHEMA = `
BEGIN;
SELECT pg_advisory_xact_lock(724119);
CREATE OR REPLACE FUNCTION lr_now() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') $$;

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT lr_now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_ci ON users (lower(username));
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT lr_now()
);
CREATE TABLE IF NOT EXISTS teams (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  short TEXT NOT NULL,
  president TEXT,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  color1 TEXT NOT NULL DEFAULT '#1d4ed8',
  color2 TEXT NOT NULL DEFAULT '#ffffff',
  emoji TEXT NOT NULL DEFAULT '⚽',
  mascot TEXT,
  stadium TEXT,
  formation TEXT NOT NULL DEFAULT '4-3-3',
  lineup TEXT NOT NULL DEFAULT '[]',
  balance INTEGER NOT NULL DEFAULT 50,
  status TEXT NOT NULL DEFAULT 'aprovado',
  created_at TEXT NOT NULL DEFAULT lr_now(),
  logo TEXT,
  logo_v INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS teams_name_ci ON teams (lower(name));
CREATE TABLE IF NOT EXISTS players (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  origin TEXT,
  position TEXT NOT NULL,
  overall INTEGER NOT NULL,
  team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  unlisted INTEGER NOT NULL DEFAULT 0,
  for_sale INTEGER NOT NULL DEFAULT 0,
  asking_price INTEGER,
  image_url TEXT,
  created_at TEXT NOT NULL DEFAULT lr_now(),
  unavailable INTEGER NOT NULL DEFAULT 0,
  unavailable_reason TEXT
);
CREATE INDEX IF NOT EXISTS players_team ON players (team_id);
ALTER TABLE players ADD COLUMN IF NOT EXISTS attrs JSONB;
ALTER TABLE players ADD COLUMN IF NOT EXISTS alt_positions JSONB;
CREATE TABLE IF NOT EXISTS transfers (
  id SERIAL PRIMARY KEY,
  buyer_team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  seller_team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL DEFAULT 0,
  offer_players TEXT NOT NULL DEFAULT '[]',
  message TEXT,
  status TEXT NOT NULL,
  admin_note TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT lr_now(),
  updated_at TEXT NOT NULL DEFAULT lr_now()
);
CREATE TABLE IF NOT EXISTS admin_requests (
  id SERIAL PRIMARY KEY,
  type TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pendente',
  admin_note TEXT,
  created_at TEXT NOT NULL DEFAULT lr_now(),
  resolved_at TEXT
);
CREATE TABLE IF NOT EXISTS ledger (
  id SERIAL PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT lr_now()
);
CREATE TABLE IF NOT EXISTS matches (
  id SERIAL PRIMARY KEY,
  season TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'liga',
  round INTEGER,
  home_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  away_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  home_goals INTEGER,
  away_goals INTEGER,
  played INTEGER NOT NULL DEFAULT 0,
  events TEXT,
  headline TEXT,
  created_at TEXT NOT NULL DEFAULT lr_now(),
  sim TEXT,
  seed BIGINT,
  live_start BIGINT,
  live_end BIGINT,
  news_done INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS matches_season ON matches (season, stage, round);
ALTER TABLE matches ADD COLUMN IF NOT EXISTS created_by INTEGER;
CREATE TABLE IF NOT EXISTS seasons (
  edition TEXT PRIMARY KEY,
  ord INTEGER NOT NULL,
  champion TEXT,
  runner_up TEXT,
  host TEXT
);
CREATE TABLE IF NOT EXISTS news (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT lr_now()
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Ajustes de pontos na tabela (punição -3, bônus...): o motivo aparece para todos.
CREATE TABLE IF NOT EXISTS point_adjustments (
  id SERIAL PRIMARY KEY,
  season TEXT NOT NULL,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  points INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT lr_now()
);
CREATE INDEX IF NOT EXISTS point_adjustments_season ON point_adjustments (season, team_id);
-- O site acessa o banco só pelo servidor; a API pública do Supabase fica sem acesso.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['users','sessions','teams','players','transfers','admin_requests','ledger','matches','seasons','news','settings','point_adjustments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
COMMIT;
`;

const UPSERT_SETTING = 'INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value';

async function seed() {
  const already = (await db.prepare('SELECT COUNT(*) c FROM users').get()).c;
  if (already > 0) return;

  const adminUser = process.env.ADMIN_USER || 'admin';
  const adminPass = process.env.ADMIN_PASSWORD || 'resenha123';
  await db.prepare('INSERT INTO users (username, password_hash, display_name, is_admin) VALUES (?,?,?,1)')
    .run(adminUser, bcrypt.hashSync(adminPass, 10), 'Administração LR');
  if (!process.env.ADMIN_PASSWORD) {
    console.log(`\n[LR] Admin criado -> usuário "${adminUser}" senha "${adminPass}". TROQUE a senha no painel!\n`);
  }

  const settings = {
    season: 'LR9',
    market_open: '1',
    market_deadline: '2026-12-31',
    transfer_needs_admin: '1',
    season_start: '2027-01-02',
    initial_balance: '50',
  };
  for (const [k, v] of Object.entries(settings)) await db.prepare(UPSERT_SETTING).run(k, v);

  // Times da LR8 (presidentes conforme o grupo). Donos de conta são vinculados quando o
  // presidente se cadastra e o admin aprova a solicitação "assumir time".
  const teams = [
    ['Lirabol FC', 'LIR', 'ale', '#1e40af', '#e0f2fe', '🐺', 'Lobo', 'Liraarena'],
    ['Account FC', 'ACC', 'Guigas', '#ea580c', '#0a0a0a', '🦝', 'Guaxinim', null],
    ['Bahjão', 'BAH', 'João', '#6d28d9', '#facc15', '🐆', 'Pantera', 'Bahrena'],
    ['Crazyeiro', 'CRA', 'Isaque (Gorila)', '#7c2d12', '#fde68a', '🐻', 'Urso', 'Palco do Urso'],
    ['Lazzadown', 'LAZ', 'Edu', '#b45309', '#fef3c7', '🦁', 'Leão', null],
    ['Metefofo FC', 'MET', 'Alvarez', '#f59e0b', '#111827', '🐯', 'Tigre', null],
    ['Pancaco FC', 'PAN', 'Isaque Panco', '#15803d', '#fef08a', '🐒', 'Macaco', null],
    ['Juma FC', 'JUM', 'Davi', '#be185d', '#fce7f3', '🐘', null, null],
    ['Kawakose FC', 'KAW', 'Théo', '#0f766e', '#ccfbf1', '⚡', null, null],
    ['NST', 'NST', 'Nicolas', '#111827', '#d1d5db', '⭐', null, null],
    ['Godzlima', 'GOD', 'Gui (GLN)', '#166534', '#bbf7d0', '🦖', null, null],
    ['Real Cirrose', 'RCI', 'Ruan', '#991b1b', '#fee2e2', '👑', null, null],
    ['Rabeluna FC', 'RAB', 'Pedro', '#475569', '#f1f5f9', '🐘', 'Elefante', null],
    ['Stunamata FC', 'STU', 'Biel', '#9f1239', '#0f172a', '🗡️', null, null],
  ];
  const insT = db.prepare(`INSERT INTO teams (name, short, president, color1, color2, emoji, mascot, stadium, balance)
                           VALUES (?,?,?,?,?,?,?,?,?)`);
  const insL = db.prepare('INSERT INTO ledger (team_id, amount, reason) VALUES (?,?,?)');
  for (const t of teams) {
    const bal = t[0] === 'Account FC' ? 100 : 50; // campeão da LR8 começa com 100 Resenhais
    const r = await insT.run(...t, bal);
    await insL.run(r.lastInsertRowid, bal, bal === 100 ? 'Saldo inicial (bônus de campeão LR8)' : 'Saldo inicial');
  }

  // Personagens NÃO são pré-cadastrados: donos solicitam e o admin aprova (ou o admin cria direto).

  const seasons = [
    ['LR1', 1, 'Juma FC', 'Crazyeiro', null],
    ['LR2', 2, 'Pancaco FC', 'Bahjão', null],
    ['LR3', 3, 'Lirabol FC', 'Bahjão', 'Templo'],
    ['LR4', 4, 'Lazzadown', 'Crazyeiro', 'Arena da Selva'],
    ['LR5', 5, 'Godzlima', 'Kawakose FC', 'Bahrena'],
    ['LR6', 6, 'Bahjão', 'Account FC', 'Campo neutro'],
    ['LR7', 7, 'Account FC', 'Lazzadown', 'Palco do Urso'],
    ['LR8', 8, 'Account FC', 'Godzlima', 'Liraarena'],
    ['LR9', 9, null, null, null],
  ];
  const insS = db.prepare('INSERT INTO seasons (edition, ord, champion, runner_up, host) VALUES (?,?,?,?,?)');
  for (const s of seasons) await insS.run(...s);

  const insN = db.prepare('INSERT INTO news (kind, text) VALUES (?,?)');
  await insN.run('info', 'Account FC é BICAMPEÃO da Liga Resenha! 1x0 no Godzlima, na Liraarena. 🦝🏆');
  await insN.run('mercado', 'Nasce o Resenhal, a moeda da Liga Resenha. Todos os times começam com R$ 50 — o Account, campeão, com 100.');
  await insN.run('mercado', 'Mercado aberto até 31/12. A LR9 começa em 02/01.');
}

// Importa (uma única vez) os escudos oficiais da pasta /escudos e ajusta as cores ao escudo.
// Só mexe em times que ainda não têm escudo, então não sobrescreve o que o dono enviou.
async function importCrests() {
  if (await db.prepare("SELECT value FROM settings WHERE key = 'crests_imported'").get()) return;
  const dir = path.join(__dirname, 'escudos');
  const crests = {
    'Stunamata FC': ['stunamata', '#e8559a', '#ffe3ef'],
    'Lirabol FC': ['lirabol', '#1e4fd8', '#dbe8ff'],
    'NST': ['nst', '#e0336f', '#141414'],
    'Godzlima': ['godzlima', '#1fbfa3', '#e8336f'],
    'Kawakose FC': ['kawakose', '#2fbf3a', '#0c0c0c'],
    'Account FC': ['account', '#f07a12', '#141414'],
    'Real Cirrose': ['realcirrose', '#1c1c1c', '#f2f2f2'],
    'Lazzadown': ['lazzadown', '#c1121f', '#141414'],
    'Bahjão': ['bahjao', '#7b2fd6', '#f3e8ff'],
    'Juma FC': ['juma', '#111111', '#ffffff'],
    'Crazyeiro': ['crazyeiro', '#1e3a6e', '#c58a4a'],
    'Metefofo FC': ['metefofo', '#f5b301', '#141414'],
    'Rabeluna FC': ['rabeluna', '#e8336f', '#141414'],
    'Pancaco FC': ['pancaco', '#b8862b', '#1a1208'],
  };
  const upd = db.prepare('UPDATE teams SET logo = ?, logo_v = logo_v + 1, color1 = ?, color2 = ? WHERE name = ? AND logo IS NULL');
  await db.transaction(async () => {
    for (const [name, [file, c1, c2]] of Object.entries(crests)) {
      const fp = path.join(dir, file + '.png');
      if (!fs.existsSync(fp)) continue;
      await upd.run('data:image/png;base64,' + fs.readFileSync(fp).toString('base64'), c1, c2, name);
    }
    await db.prepare(UPSERT_SETTING).run('crests_imported', '1');
  })();
}

// Personagem sem atributos (cadastrado antes deles existirem): sorteia atributos que mantêm o overall.
// A semente é o id, então o resultado é sempre o mesmo.
async function backfillAttrs() {
  const missing = await db.prepare('SELECT id, position, overall FROM players WHERE attrs IS NULL').all();
  for (const p of missing) {
    const attrs = suggestAttrs(p.position, p.overall, seeded(p.id * 7919));
    await db.prepare('UPDATE players SET attrs = ?::jsonb WHERE id = ? AND attrs IS NULL').run(JSON.stringify(attrs), p.id);
  }
}

// Cria as tabelas, semeia o banco vazio e importa os escudos. Chamar uma vez no início.
async function init({ seedData = true } = {}) {
  await db.exec(SCHEMA);
  if (seedData) {
    await seed();
    await importCrests();
  }
  await backfillAttrs();
}

const getSetting = async (k) => (await db.prepare('SELECT value FROM settings WHERE key=?').get(k))?.value;
const setSetting = (k, v) => db.prepare(UPSERT_SETTING).run(k, String(v));
const addNews = (kind, text) => db.prepare('INSERT INTO news (kind, text) VALUES (?,?)').run(kind, text);

module.exports = { db, init, getSetting, setSetting, addNews };
