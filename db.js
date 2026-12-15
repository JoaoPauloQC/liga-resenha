// Banco de dados da Liga Resenha (SQLite)
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'liga.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL COLLATE NOCASE,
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
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  origin TEXT,
  position TEXT NOT NULL,
  overall INTEGER NOT NULL,
  team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  unlisted INTEGER NOT NULL DEFAULT 0,
  for_sale INTEGER NOT NULL DEFAULT 0,
  asking_price INTEGER,
  image_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  buyer_team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  seller_team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL DEFAULT 0,
  offer_players TEXT NOT NULL DEFAULT '[]',
  message TEXT,
  status TEXT NOT NULL,
  admin_note TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS admin_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pendente',
  admin_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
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
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS seasons (
  edition TEXT PRIMARY KEY,
  ord INTEGER NOT NULL,
  champion TEXT,
  runner_up TEXT,
  host TEXT
);
CREATE TABLE IF NOT EXISTS news (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// Migrações simples
const teamCols = db.prepare('PRAGMA table_info(teams)').all().map((c) => c.name);
if (!teamCols.includes('logo')) db.exec('ALTER TABLE teams ADD COLUMN logo TEXT');
const matchCols = db.prepare('PRAGMA table_info(matches)').all().map((c) => c.name);
for (const [c, def] of [['sim', 'TEXT'], ['seed', 'INTEGER'], ['live_start', 'INTEGER'], ['live_end', 'INTEGER'], ['news_done', 'INTEGER NOT NULL DEFAULT 1']]) {
  if (!matchCols.includes(c)) db.exec(`ALTER TABLE matches ADD COLUMN ${c} ${def}`);
}
const playerCols = db.prepare('PRAGMA table_info(players)').all().map((c) => c.name);
if (!playerCols.includes('unavailable')) db.exec('ALTER TABLE players ADD COLUMN unavailable INTEGER NOT NULL DEFAULT 0');
if (!playerCols.includes('unavailable_reason')) db.exec('ALTER TABLE players ADD COLUMN unavailable_reason TEXT');
if (!teamCols.includes('logo_v')) db.exec('ALTER TABLE teams ADD COLUMN logo_v INTEGER NOT NULL DEFAULT 0');

function seed() {
  const already = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  if (already > 0) return;

  const adminUser = process.env.ADMIN_USER || 'admin';
  const adminPass = process.env.ADMIN_PASSWORD || 'resenha123';
  db.prepare('INSERT INTO users (username, password_hash, display_name, is_admin) VALUES (?,?,?,1)')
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
  const setS = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)');
  for (const [k, v] of Object.entries(settings)) setS.run(k, v);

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
  const teamId = {};
  for (const t of teams) {
    const bal = t[0] === 'Account FC' ? 100 : 50; // campeão da LR8 começa com 100 Resenhais
    const r = insT.run(...t, bal);
    teamId[t[1]] = r.lastInsertRowid;
    insL.run(r.lastInsertRowid, bal, bal === 100 ? 'Saldo inicial (bônus de campeão LR8)' : 'Saldo inicial');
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
  for (const s of seasons) insS.run(...s);

  const insN = db.prepare('INSERT INTO news (kind, text) VALUES (?,?)');
  insN.run('info', 'Account FC é BICAMPEÃO da Liga Resenha! 1x0 no Godzlima, na Liraarena. 🦝🏆');
  insN.run('mercado', 'Nasce o Resenhal, a moeda da Liga Resenha. Todos os times começam com R$ 50 — o Account, campeão, com 100.');
  insN.run('mercado', 'Mercado aberto até 31/12. A LR9 começa em 02/01.');
}
seed();

// Importa (uma única vez) os escudos oficiais da pasta /escudos e ajusta as cores ao escudo.
// Só mexe em times que ainda não têm escudo, então não sobrescreve o que o dono enviou.
function importCrests() {
  if (db.prepare("SELECT value FROM settings WHERE key = 'crests_imported'").get()) return;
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
  db.transaction(() => {
    for (const [name, [file, c1, c2]] of Object.entries(crests)) {
      const fp = path.join(dir, file + '.png');
      if (!fs.existsSync(fp)) continue;
      upd.run('data:image/png;base64,' + fs.readFileSync(fp).toString('base64'), c1, c2, name);
    }
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('crests_imported', '1')").run();
  })();
}
importCrests();

const getSetting = (k) => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value;
const setSetting = (k, v) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)').run(k, String(v));
const addNews = (kind, text) => db.prepare('INSERT INTO news (kind, text) VALUES (?,?)').run(kind, text);

module.exports = { db, getSetting, setSetting, addNews };
