// Liga Resenha — servidor
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const { db, getSetting, setSetting, addNews } = require('./db');
const { FORMATIONS, POSITIONS } = require('./public/shared.js');
const { parseResults, parseEvents, norm } = require('./results-parser');
const Engine = require('./public/engine.js');

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use((req, _res, next) => { if (!req.body || typeof req.body !== 'object') req.body = {}; next(); });
app.use(express.static(path.join(__dirname, 'public')));

// ---------- utilidades ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };
const wrap = (fn) => (req, res) => {
  try {
    const out = fn(req, res);
    if (!res.headersSent) res.json(out ?? { ok: true });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    res.status(e.status || 500).json({ error: e instanceof HttpError ? e.message : 'Erro interno' });
  }
};
const int = (v, def = null) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : def; };
const str = (v, max = 200) => (v == null ? '' : String(v).trim().slice(0, max));
const json = (s, def) => { try { return JSON.parse(s); } catch { return def; } };

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

app.use((req, _res, next) => {
  const token = parseCookies(req).lr_session;
  req.user = null;
  if (token) {
    req.user = db.prepare(`SELECT u.id, u.username, u.display_name, u.is_admin FROM sessions s
                           JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(token) || null;
  }
  next();
});

const needUser = (req) => { if (!req.user) fail(401, 'Faça login primeiro.'); return req.user; };
const needAdmin = (req) => { const u = needUser(req); if (!u.is_admin) fail(403, 'Apenas o admin pode fazer isso.'); return u; };
const myTeam = (userId) => db.prepare("SELECT * FROM teams WHERE owner_id = ? AND status = 'aprovado'").get(userId);
const needMyTeam = (req) => {
  const t = myTeam(needUser(req).id);
  if (!t) fail(400, 'Você ainda não tem um time aprovado.');
  return t;
};
const getTeam = (id) => db.prepare('SELECT * FROM teams WHERE id = ?').get(id);
const getPlayer = (id) => db.prepare('SELECT * FROM players WHERE id = ?').get(id);
const canManageTeam = (user, team) => user && team && (user.is_admin || team.owner_id === user.id);

function ledger(teamId, amount, reason) {
  db.prepare('UPDATE teams SET balance = balance + ? WHERE id = ?').run(amount, teamId);
  db.prepare('INSERT INTO ledger (team_id, amount, reason) VALUES (?,?,?)').run(teamId, amount, reason);
}

function removeFromLineup(teamId, playerId) {
  const t = getTeam(teamId);
  if (!t) return;
  const lineup = json(t.lineup, []).map((id) => (id === playerId ? null : id));
  db.prepare('UPDATE teams SET lineup = ? WHERE id = ?').run(JSON.stringify(lineup), teamId);
}

function movePlayer(playerId, toTeamId) {
  const p = getPlayer(playerId);
  if (p.team_id) removeFromLineup(p.team_id, playerId);
  db.prepare('UPDATE players SET team_id = ?, for_sale = 0, asking_price = NULL, unlisted = 0 WHERE id = ?').run(toTeamId, playerId);
}

const POS_SET = new Set(POSITIONS);
function normPos(p) {
  const v = str(p, 5).toUpperCase();
  if (!POS_SET.has(v)) fail(400, `Posição inválida: "${p}". Use: ${POSITIONS.join(', ')}`);
  return v;
}
function normOverall(o) {
  const v = int(o);
  if (v == null || v < 1 || v > 99) fail(400, 'Overall deve ser entre 1 e 99.');
  return v;
}

// Converte linhas tipo "Gojo (ATA) 96", "Gojo - ATA - 96 - Jujutsu Kaisen", "96 Gojo ATA"
function parsePlayerLines(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/^\s*(pick\s*)?\d{1,2}\s*[º°:.)-]\s*/i, '').trim();
    if (!line) continue;
    const pos = line.match(/\b(GOL|ZAG|LD|LE|VOL|MC|MEI|ME|MD|PD|PE|ATA)\b/i);
    const ovs = [...line.matchAll(/\b(\d{2})\b/g)].map((m) => +m[1]).filter((n) => n >= 40 && n <= 99);
    if (!pos || !ovs.length) fail(400, `Não entendi a linha: "${raw}". Formato: Nome (POS) OVER [- Obra]`);
    let origin = null;
    let name = line;
    const originMatch = line.match(/\[(.+?)\]|\s—\s(.+)$|\s\/\s(.+)$/);
    if (originMatch) { origin = (originMatch[1] || originMatch[2] || originMatch[3]).trim(); name = name.replace(originMatch[0], ''); }
    name = name.replace(pos[0], '').replace(String(ovs[ovs.length - 1]), '')
      .replace(/\bover(all)?\b/ig, '').replace(/[()\-:–,]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name) fail(400, `Faltou o nome na linha: "${raw}"`);
    out.push({ name: name.slice(0, 80), position: pos[1].toUpperCase(), overall: ovs[ovs.length - 1], origin });
  }
  if (!out.length) fail(400, 'Nenhum jogador informado.');
  return out;
}

// ---------- classificação ----------
function standings(season) {
  const teams = db.prepare("SELECT id, name, short, emoji, color1, color2, logo_v FROM teams WHERE status = 'aprovado'").all();
  const rows = new Map(teams.map((t) => [t.id, { ...t, j: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0, sg: 0, pts: 0, form: [] }]));
  const ms = db.prepare(`SELECT id, home_id, away_id, home_goals, away_goals FROM matches WHERE season = ? AND stage = 'liga' AND played = 1
                         AND (live_end IS NULL OR live_end <= ?) ORDER BY round, id`).all(season, Date.now());
  for (const m of ms) {
    const h = rows.get(m.home_id), a = rows.get(m.away_id);
    if (!h || !a) continue;
    h.j++; a.j++; h.gp += m.home_goals; h.gc += m.away_goals; a.gp += m.away_goals; a.gc += m.home_goals;
    if (m.home_goals > m.away_goals) { h.v++; a.d++; h.pts += 3; h.form.push('V'); a.form.push('D'); }
    else if (m.home_goals < m.away_goals) { a.v++; h.d++; a.pts += 3; a.form.push('V'); h.form.push('D'); }
    else { h.e++; a.e++; h.pts++; a.pts++; h.form.push('E'); a.form.push('E'); }
  }
  const list = [...rows.values()].map((r) => ({ ...r, sg: r.gp - r.gc, form: r.form.slice(-5) }));
  list.sort((x, y) => y.pts - x.pts || y.v - x.v || y.sg - x.sg || y.gp - x.gp || x.name.localeCompare(y.name));
  return list;
}

function teamSummary(t) {
  if (!t) return null;
  return { id: t.id, name: t.name, short: t.short, emoji: t.emoji, color1: t.color1, color2: t.color2, logo_v: t.logo_v };
}

// ---------- partidas: visibilidade (transmissão ao vivo esconde o placar até o fim) ----------
const MATCH_COLS = `id, season, stage, round, home_id, away_id, home_goals, away_goals, played, events, headline, created_at,
  live_start, live_end, (sim IS NOT NULL) AS has_sim`;
function matchOut(m, user) {
  const out = { ...m, home: teamSummary(getTeam(m.home_id)), away: teamSummary(getTeam(m.away_id)), has_sim: !!m.has_sim };
  out.live = !!(m.live_end && m.live_end > Date.now());
  if (out.live && !(user && user.is_admin)) {
    Object.assign(out, { home_goals: null, away_goals: null, events: null, headline: null, played: 0 });
  }
  return out;
}
// Notícia do resultado só sai quando a transmissão termina.
function flushLiveNews() {
  const due = db.prepare('SELECT * FROM matches WHERE news_done = 0 AND live_end <= ?').all(Date.now());
  for (const m of due) {
    const h = getTeam(m.home_id), a = getTeam(m.away_id);
    if (h && a) addNews('resultado', `${h.emoji} ${h.name} ${m.home_goals} x ${m.away_goals} ${a.name} ${a.emoji}${m.headline ? ` — ${m.headline}` : ''}`);
    db.prepare('UPDATE matches SET news_done = 1 WHERE id = ?').run(m.id);
  }
}

// Monta os 11 + banco do time para o motor: usa a escalação salva e completa
// os buracos (lesionados, suspensos, não relacionados) com os melhores disponíveis.
function buildSquad(teamId) {
  const t = getTeam(teamId);
  const formation = FORMATIONS[t.formation] ? t.formation : '4-3-3';
  const slots = FORMATIONS[formation];
  const all = db.prepare('SELECT id, name, position, overall, unlisted, unavailable FROM players WHERE team_id = ?').all(teamId);
  const avail = all.filter((p) => !p.unlisted && !p.unavailable);
  const byId = new Map(avail.map((p) => [p.id, p]));
  const lineup = json(t.lineup, []);
  const used = new Set();
  const starters = slots.map((s, i) => {
    const p = byId.get(lineup[i]);
    if (p && !used.has(p.id)) { used.add(p.id); return { ...p, slotPos: s.pos }; }
    return null;
  });
  const GROUP = { GOL: 'G', ZAG: 'D', LD: 'D', LE: 'D', VOL: 'M', MC: 'M', MEI: 'M', MD: 'M', ME: 'M', PD: 'A', PE: 'A', ATA: 'A' };
  slots.forEach((s, i) => {
    if (starters[i]) return;
    const pool = avail.filter((p) => !used.has(p.id)).sort((a, b) => b.overall - a.overall);
    const p = pool.find((x) => x.position === s.pos) || (s.pos !== 'GOL' && pool.find((x) => GROUP[x.position] === GROUP[s.pos]))
      || (s.pos !== 'GOL' ? pool.find((x) => x.position !== 'GOL') : null) || pool[0];
    if (p) { used.add(p.id); starters[i] = { ...p, slotPos: s.pos }; }
  });
  const players = starters.filter(Boolean);
  const bench = avail.filter((p) => !used.has(p.id)).sort((a, b) => b.overall - a.overall).slice(0, 12);
  return { name: t.name, short: t.short, formation, players, bench };
}

function autoHeadline(sim, m) {
  const h = getTeam(m.home_id), a = getTeam(m.away_id);
  const { home: hg, away: ag } = sim.score;
  const avg = (side) => { const l = sim.lineups[side].filter((p) => p.starter); return l.reduce((s, p) => s + p.overall, 0) / Math.max(1, l.length); };
  const winner = hg > ag ? 'home' : ag > hg ? 'away' : null;
  const W = winner === 'home' ? h : a, L = winner === 'home' ? a : h;
  const goals = sim.events.filter((e) => e.type === 'goal');
  const cameBack = winner && goals.some((e) => (winner === 'home' ? e.score[0] < e.score[1] : e.score[1] < e.score[0]));
  const lastGoal = goals[goals.length - 1];
  const mvp = sim.mvp ? ` Craque do jogo: ${sim.mvp.name} (${sim.mvp.rating}).` : '';
  if (sim.shootout) return `Decisão nos pênaltis! ${sim.shootout.home > sim.shootout.away ? h.name : a.name} avança.${mvp}`;
  if (!winner) return (hg === 0 ? 'Jogo amarrado, ninguém balança a rede.' : `Empate em ${hg} a ${ag}, ponto pra cada lado.`) + mvp;
  if (cameBack) return `VIRADA! O ${W.name} sai atrás e busca a vitória.${mvp}`;
  if (lastGoal && (lastGoal.min >= 88) && Math.abs(hg - ag) === 1) return `No finalzinho! ${lastGoal.player} decide pro ${W.name}.${mvp}`;
  if (avg(winner) < avg(winner === 'home' ? 'away' : 'home') - 0.8) return `ZEBRA! O ${W.name} surpreende o ${L.name}.${mvp}`;
  if (Math.abs(hg - ag) >= 3) return `Atropelo! ${W.name} não toma conhecimento do ${L.name}.${mvp}`;
  return `${W.name} vence o ${L.name}.${mvp}`;
}

function simulateMatch(matchId, live, liveStart) {
  const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!m) fail(404, 'Partida não encontrada.');
  if (m.played) fail(400, 'Essa partida já tem resultado.');
  // mata-mata: ida e volta somam; final ou volta empatada vai pros pênaltis
  let aggregate = { home: 0, away: 0 }, needsWinner = false;
  if (m.stage !== 'liga') {
    const first = db.prepare(`SELECT * FROM matches WHERE season = ? AND stage = ? AND played = 1 AND id <> ? AND home_id = ? AND away_id = ?`)
      .get(m.season, m.stage, m.id, m.away_id, m.home_id);
    if (first) { aggregate = { home: first.away_goals, away: first.home_goals }; needsWinner = true; }
    else if (m.stage === 'final') needsWinner = true;
  }
  const home = buildSquad(m.home_id), away = buildSquad(m.away_id);
  if (home.players.length < 7 || away.players.length < 7) fail(400, `Elenco insuficiente: ${home.players.length < 7 ? home.name : away.name} precisa de pelo menos 7 jogadores disponíveis.`);
  const seed = crypto.randomInt(1, 2 ** 31 - 1);
  // vantagem de jogar em casa (escolhida pelo admin); final pode ser em campo neutro
  const advSetting = parseFloat(getSetting('home_advantage') ?? '0.3');
  const homeAdvantage = m.stage === 'final' && getSetting('neutral_final') !== '0' ? 0 : Math.max(0, Math.min(2, Number.isFinite(advSetting) ? advSetting : 0.3));
  const sim = Engine.simulate({ home, away, seed, needsWinner, aggregate, homeAdvantage });
  sim.homeAdvantage = homeAdvantage;
  sim.formations = { home: home.formation, away: away.formation };
  sim.aggregate = needsWinner ? aggregate : null;
  // lesões e suspensões: quem já estava fora cumpre 1 jogo; os novos ficam de fora
  const affected = db.prepare('SELECT id, unavailable, unavailable_reason FROM players WHERE team_id IN (?, ?)').all(m.home_id, m.away_id);
  sim.prevAvail = affected.map((p) => [p.id, p.unavailable, p.unavailable_reason]);
  db.transaction(() => {
    db.prepare("UPDATE players SET unavailable = unavailable - 1, unavailable_reason = CASE WHEN unavailable - 1 <= 0 THEN NULL ELSE unavailable_reason END WHERE team_id IN (?, ?) AND unavailable > 0").run(m.home_id, m.away_id);
    const setOut = db.prepare('UPDATE players SET unavailable = MAX(unavailable, ?), unavailable_reason = ? WHERE id = ?');
    for (const i of sim.injuries) if (typeof i.id === 'number') setOut.run(i.matches, `Lesionado (${i.matches} jogo${i.matches > 1 ? 's' : ''})`, i.id);
    for (const s2 of sim.suspensions) if (typeof s2.id === 'number') setOut.run(s2.matches, `Suspenso (${s2.matches} jogo${s2.matches > 1 ? 's' : ''})`, s2.id);
    const headline = autoHeadline(sim, m);
    const start = live ? (liveStart || Date.now() + 5000) : null;
    const sched = Engine.schedule(sim.events, 'normal');
    const end = live ? start + sched[sched.length - 1] + 4000 : null;
    db.prepare(`UPDATE matches SET home_goals = ?, away_goals = ?, played = 1, events = ?, headline = ?, sim = ?, seed = ?, live_start = ?, live_end = ?, news_done = ? WHERE id = ?`)
      .run(sim.score.home, sim.score.away, Engine.eventsText(sim) || null, headline, JSON.stringify(sim), seed, start, end, live ? 0 : 1, m.id);
    if (!live) { const h = getTeam(m.home_id), a = getTeam(m.away_id); addNews('resultado', `${h.emoji} ${h.name} ${sim.score.home} x ${sim.score.away} ${a.name} ${a.emoji} — ${headline}`); }
  })();
  return { score: sim.score, live };
}

function transferView(tr) {
  const p = getPlayer(tr.player_id);
  const offer = json(tr.offer_players, []).map((id) => getPlayer(id)).filter(Boolean);
  return {
    ...tr,
    offer_players: offer,
    player: p,
    buyer: teamSummary(getTeam(tr.buyer_team_id)),
    seller: teamSummary(getTeam(tr.seller_team_id)),
  };
}

// ---------- autenticação ----------
function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id) VALUES (?,?)').run(token, userId);
  res.setHeader('Set-Cookie', `lr_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 60}`);
}

app.post('/api/register', wrap((req, res) => {
  const username = str(req.body.username, 30);
  const password = String(req.body.password || '');
  const display = str(req.body.display_name, 40) || username;
  if (!/^[a-zA-Z0-9_.]{3,30}$/.test(username)) fail(400, 'Usuário: 3 a 30 caracteres (letras, números, _ ou .).');
  if (password.length < 6) fail(400, 'A senha precisa de pelo menos 6 caracteres.');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) fail(400, 'Esse usuário já existe.');
  const r = db.prepare('INSERT INTO users (username, password_hash, display_name) VALUES (?,?,?)')
    .run(username, bcrypt.hashSync(password, 10), display);
  startSession(res, r.lastInsertRowid);
  return { ok: true };
}));

app.post('/api/login', wrap((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(str(req.body.username, 30));
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash)) fail(401, 'Usuário ou senha incorretos.');
  startSession(res, u.id);
  return { ok: true };
}));

app.post('/api/logout', wrap((req, res) => {
  const token = parseCookies(req).lr_session;
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.setHeader('Set-Cookie', 'lr_session=; HttpOnly; Path=/; Max-Age=0');
  return { ok: true };
}));

app.get('/api/me', wrap((req) => {
  if (!req.user) return { user: null };
  const team = db.prepare('SELECT * FROM teams WHERE owner_id = ? ORDER BY status = \'aprovado\' DESC').get(req.user.id);
  let pendingOffers = 0, pendingAdmin = 0;
  if (team && team.status === 'aprovado') {
    pendingOffers = db.prepare("SELECT COUNT(*) c FROM transfers WHERE seller_team_id = ? AND status = 'aguardando_dono'").get(team.id).c;
  }
  if (req.user.is_admin) {
    pendingAdmin = db.prepare("SELECT COUNT(*) c FROM admin_requests WHERE status = 'pendente'").get().c
      + db.prepare("SELECT COUNT(*) c FROM transfers WHERE status = 'aguardando_admin'").get().c;
  }
  return { user: req.user, team, pendingOffers, pendingAdmin };
}));

app.post('/api/me/password', wrap((req) => {
  const u = needUser(req);
  const full = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
  if (!bcrypt.compareSync(String(req.body.current || ''), full.password_hash)) fail(400, 'Senha atual incorreta.');
  const nw = String(req.body.password || '');
  if (nw.length < 6) fail(400, 'A nova senha precisa de pelo menos 6 caracteres.');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(nw, 10), u.id);
}));

// ---------- leitura pública ----------
function settingsObj() {
  const o = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) o[r.key] = r.value;
  return o;
}

app.get('/api/overview', wrap((req) => {
  const season = getSetting('season');
  flushLiveNews();
  const now = Date.now();
  const recent = db.prepare(`SELECT ${MATCH_COLS} FROM matches WHERE season = ? AND played = 1 AND (live_end IS NULL OR live_end <= ?) ORDER BY COALESCE(live_end, 0) DESC, id DESC LIMIT 8`).all(season, now);
  const upcoming = db.prepare(`SELECT ${MATCH_COLS} FROM matches WHERE season = ? AND (played = 0 OR live_end > ?) ORDER BY live_end IS NULL, round, id LIMIT 8`).all(season, now);
  const decorate = (m) => matchOut(m, req.user);
  const transfers = db.prepare("SELECT * FROM transfers WHERE status = 'concluida' ORDER BY updated_at DESC, id DESC LIMIT 8").all().map(transferView);
  const richest = db.prepare("SELECT id, name, short, emoji, color1, color2, logo_v, balance FROM teams WHERE status = 'aprovado' ORDER BY balance DESC").all();
  return {
    settings: settingsObj(),
    standings: standings(season),
    recent: recent.map(decorate),
    upcoming: upcoming.map(decorate),
    transfers,
    news: db.prepare('SELECT * FROM news ORDER BY id DESC LIMIT 12').all(),
    balances: richest,
    seasons: db.prepare('SELECT * FROM seasons ORDER BY ord').all(),
    forSale: db.prepare('SELECT COUNT(*) c FROM players WHERE for_sale = 1').get().c,
  };
}));

app.get('/api/settings', wrap(() => settingsObj()));

app.get('/api/teams', wrap((req) => {
  const all = req.user?.is_admin && req.query.all;
  const teams = db.prepare(`SELECT t.*, u.display_name owner_name,
      (SELECT COUNT(*) FROM players p WHERE p.team_id = t.id) n_players,
      (SELECT ROUND(AVG(overall),1) FROM players p WHERE p.team_id = t.id) avg_overall
      FROM teams t LEFT JOIN users u ON u.id = t.owner_id
      ${all ? '' : "WHERE t.status = 'aprovado'"} ORDER BY t.name`).all();
  const seasons = db.prepare('SELECT * FROM seasons').all();
  return teams.map((t) => ({
    ...t, lineup: undefined, logo: undefined,
    titles: seasons.filter((s) => s.champion === t.name).map((s) => s.edition),
    finals: seasons.filter((s) => s.runner_up === t.name).map((s) => s.edition),
  }));
}));

app.get('/api/teams/:id', wrap((req) => {
  const t = getTeam(int(req.params.id));
  if (!t) fail(404, 'Time não encontrado.');
  const owner = t.owner_id ? db.prepare('SELECT id, display_name, username FROM users WHERE id = ?').get(t.owner_id) : null;
  const players = db.prepare('SELECT * FROM players WHERE team_id = ? ORDER BY overall DESC, name').all(t.id);
  const season = getSetting('season');
  const matches = db.prepare(`SELECT ${MATCH_COLS} FROM matches WHERE season = ? AND (home_id = ? OR away_id = ?) ORDER BY round, id`).all(season, t.id, t.id)
    .map((m) => matchOut(m, req.user));
  const seasons = db.prepare('SELECT * FROM seasons ORDER BY ord').all();
  const canManage = canManageTeam(req.user, t);
  const transfers = db.prepare(`SELECT * FROM transfers WHERE status = 'concluida' AND (buyer_team_id = ? OR seller_team_id = ?)
                                ORDER BY updated_at DESC LIMIT 20`).all(t.id, t.id).map(transferView);
  return {
    team: { ...t, logo: undefined, lineup: json(t.lineup, []) },
    owner,
    players,
    matches,
    transfers,
    titles: seasons.filter((s) => s.champion === t.name).map((s) => s.edition),
    finals: seasons.filter((s) => s.runner_up === t.name).map((s) => s.edition),
    canManage,
    ledger: canManage ? db.prepare('SELECT * FROM ledger WHERE team_id = ? ORDER BY id DESC LIMIT 50').all(t.id) : null,
  };
}));

app.get('/api/players', wrap((req) => {
  const where = ["(t.status = 'aprovado' OR p.team_id IS NULL)"];
  const args = [];
  if (req.query.q) { where.push('(p.name LIKE ? OR p.origin LIKE ?)'); args.push(`%${req.query.q}%`, `%${req.query.q}%`); }
  if (req.query.pos) { where.push('p.position = ?'); args.push(String(req.query.pos)); }
  if (req.query.team === 'livre') where.push('p.team_id IS NULL');
  else if (req.query.team) { where.push('p.team_id = ?'); args.push(int(req.query.team)); }
  if (req.query.for_sale) where.push('p.for_sale = 1');
  if (req.query.min) { where.push('p.overall >= ?'); args.push(int(req.query.min, 0)); }
  const sort = { overall: 'p.overall DESC, p.name', name: 'p.name', price: 'p.asking_price IS NULL, p.asking_price, p.overall DESC' }[req.query.sort] || 'p.overall DESC, p.name';
  return db.prepare(`SELECT p.*, t.name team_name, t.short team_short, t.emoji team_emoji, t.color1 team_color1, t.color2 team_color2, t.logo_v team_logo_v
                     FROM players p LEFT JOIN teams t ON t.id = p.team_id
                     WHERE ${where.join(' AND ')} ORDER BY ${sort} LIMIT 500`).all(...args);
}));

app.get('/api/matches', wrap((req) => {
  const season = str(req.query.season, 10) || getSetting('season');
  flushLiveNews();
  return db.prepare(`SELECT ${MATCH_COLS} FROM matches WHERE season = ? ORDER BY stage = 'liga' DESC, round, id`).all(season)
    .map((m) => matchOut(m, req.user));
}));

app.get('/api/standings', wrap((req) => standings(str(req.query.season, 10) || getSetting('season'))));
app.get('/api/seasons', wrap(() => db.prepare('SELECT * FROM seasons ORDER BY ord').all()));
app.get('/api/transfers/feed', wrap(() =>
  db.prepare("SELECT * FROM transfers WHERE status = 'concluida' ORDER BY updated_at DESC, id DESC LIMIT 60").all().map(transferView)));

// ---------- times: criar / assumir / editar ----------
app.post('/api/teams', wrap((req) => {
  const u = needUser(req);
  if (db.prepare("SELECT 1 FROM teams WHERE owner_id = ? AND status IN ('aprovado','pendente')").get(u.id)) fail(400, 'Você já tem um time (ou um pedido em análise).');
  const name = str(req.body.name, 40);
  if (name.length < 3) fail(400, 'Nome do time muito curto.');
  if (db.prepare('SELECT 1 FROM teams WHERE name = ?').get(name)) fail(400, 'Já existe um time com esse nome.');
  const short = (str(req.body.short, 3) || name.replace(/[^A-Za-zÀ-ú]/g, '').slice(0, 3)).toUpperCase();
  const bal = int(getSetting('initial_balance'), 50);
  const r = db.prepare(`INSERT INTO teams (name, short, president, owner_id, color1, color2, emoji, mascot, stadium, balance, status)
                        VALUES (?,?,?,?,?,?,?,?,?,0,'pendente')`)
    .run(name, short, u.display_name, u.id, str(req.body.color1, 9) || '#1d4ed8', str(req.body.color2, 9) || '#ffffff',
      str(req.body.emoji, 8) || '⚽', str(req.body.mascot, 40) || null, str(req.body.stadium, 60) || null);
  db.prepare("INSERT INTO admin_requests (type, user_id, team_id, payload) VALUES ('criar_time', ?, ?, ?)")
    .run(u.id, r.lastInsertRowid, JSON.stringify({ name, initial_balance: bal }));
  return { ok: true, id: r.lastInsertRowid };
}));

app.post('/api/teams/:id/claim', wrap((req) => {
  const u = needUser(req);
  const t = getTeam(int(req.params.id));
  if (!t || t.status !== 'aprovado') fail(404, 'Time não encontrado.');
  if (t.owner_id) fail(400, 'Esse time já tem dono.');
  if (myTeam(u.id)) fail(400, 'Você já é dono de um time.');
  if (db.prepare("SELECT 1 FROM admin_requests WHERE type='assumir_time' AND user_id=? AND status='pendente'").get(u.id)) fail(400, 'Você já tem um pedido em análise.');
  if (u.is_admin) {
    db.prepare('UPDATE teams SET owner_id = ? WHERE id = ?').run(u.id, t.id);
    return { ok: true, approved: true };
  }
  db.prepare("INSERT INTO admin_requests (type, user_id, team_id, payload) VALUES ('assumir_time', ?, ?, ?)")
    .run(u.id, t.id, JSON.stringify({ team: t.name, message: str(req.body.message, 300) }));
  return { ok: true };
}));

app.put('/api/teams/:id', wrap((req) => {
  const t = getTeam(int(req.params.id));
  if (!canManageTeam(req.user, t)) fail(403, 'Só o dono do time pode editar.');
  const b = req.body;
  db.prepare(`UPDATE teams SET color1 = ?, color2 = ?, emoji = ?, mascot = ?, stadium = ?, short = ? WHERE id = ?`)
    .run(str(b.color1, 9) || t.color1, str(b.color2, 9) || t.color2, str(b.emoji, 8) || t.emoji,
      str(b.mascot, 40) || null, str(b.stadium, 60) || null, (str(b.short, 3) || t.short).toUpperCase(), t.id);
  if (req.user.is_admin && b.name && str(b.name, 40) !== t.name) {
    const nn = str(b.name, 40);
    if (db.prepare('SELECT 1 FROM teams WHERE name = ? AND id <> ?').get(nn, t.id)) fail(400, 'Nome já usado.');
    db.prepare('UPDATE teams SET name = ? WHERE id = ?').run(nn, t.id);
    db.prepare('UPDATE seasons SET champion = ? WHERE champion = ?').run(nn, t.name);
    db.prepare('UPDATE seasons SET runner_up = ? WHERE runner_up = ?').run(nn, t.name);
  }
}));

// Escudo do time: guardado no banco, servido como imagem (cache pela versão logo_v)
app.get('/api/teams/:id/logo', (req, res) => {
  const t = db.prepare('SELECT logo FROM teams WHERE id = ?').get(int(req.params.id));
  const m = t?.logo && /^data:(image\/(png|jpeg|webp|gif));base64,(.+)$/.exec(t.logo);
  if (!m) return res.status(404).end();
  res.setHeader('Content-Type', m[1]);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.end(Buffer.from(m[3], 'base64'));
});

app.put('/api/teams/:id/logo', wrap((req) => {
  const t = getTeam(int(req.params.id));
  if (!canManageTeam(req.user, t)) fail(403, 'Só o dono do time (ou o admin) pode trocar o escudo.');
  const logo = req.body.logo ? String(req.body.logo) : null;
  if (logo) {
    if (!/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(logo)) fail(400, 'Imagem inválida (use PNG, JPG, WEBP ou GIF).');
    if (logo.length > 700000) fail(400, 'Imagem grande demais (máx. ~500 KB).');
  }
  db.prepare('UPDATE teams SET logo = ?, logo_v = logo_v + 1 WHERE id = ?').run(logo, t.id);
}));

app.put('/api/teams/:id/lineup', wrap((req) => {
  const t = getTeam(int(req.params.id));
  if (!canManageTeam(req.user, t)) fail(403, 'Só o dono do time pode mudar a escalação.');
  const formation = str(req.body.formation, 12);
  if (!FORMATIONS[formation]) fail(400, 'Formação inválida.');
  const size = FORMATIONS[formation].length;
  const ids = (Array.isArray(req.body.lineup) ? req.body.lineup : []).slice(0, size).map((x) => int(x));
  while (ids.length < size) ids.push(null);
  const own = new Set(db.prepare('SELECT id FROM players WHERE team_id = ?').all(t.id).map((r) => r.id));
  const seen = new Set();
  for (const id of ids) {
    if (id == null) continue;
    if (!own.has(id)) fail(400, 'Há jogador na escalação que não é do seu time.');
    if (seen.has(id)) fail(400, 'Jogador repetido na escalação.');
    seen.add(id);
  }
  db.prepare('UPDATE teams SET formation = ?, lineup = ? WHERE id = ?').run(formation, JSON.stringify(ids), t.id);
  db.prepare('UPDATE players SET unlisted = 0 WHERE team_id = ? AND id IN (SELECT value FROM json_each(?))').run(t.id, JSON.stringify(ids.filter(Boolean)));
}));

// ---------- jogadores ----------
app.put('/api/players/:id', wrap((req) => {
  const p = getPlayer(int(req.params.id));
  if (!p) fail(404, 'Jogador não encontrado.');
  const t = p.team_id ? getTeam(p.team_id) : null;
  const u = needUser(req);
  if (!u.is_admin && !canManageTeam(u, t)) fail(403, 'Esse jogador não é do seu time.');
  const b = req.body;
  const upd = {
    position: b.position ? normPos(b.position) : p.position,
    unlisted: b.unlisted != null ? (b.unlisted ? 1 : 0) : p.unlisted,
    for_sale: b.for_sale != null ? (b.for_sale ? 1 : 0) : p.for_sale,
    asking_price: b.asking_price !== undefined ? (b.asking_price === '' || b.asking_price == null ? null : Math.max(0, int(b.asking_price, 0))) : p.asking_price,
    image_url: b.image_url !== undefined ? (str(b.image_url, 400) || null) : p.image_url,
    name: p.name, origin: p.origin, overall: p.overall,
  };
  if (u.is_admin) {
    if (b.name) upd.name = str(b.name, 80);
    if (b.origin !== undefined) upd.origin = str(b.origin, 80) || null;
    if (b.overall != null) upd.overall = normOverall(b.overall);
  }
  if (!upd.for_sale) upd.asking_price = null;
  if (upd.for_sale && !p.for_sale && t) addNews('mercado', `${t.emoji} ${t.name} colocou ${p.name} (${upd.overall}) à venda${upd.asking_price != null ? ` por R$ ${upd.asking_price}` : ''}.`);
  db.prepare(`UPDATE players SET position=?, unlisted=?, for_sale=?, asking_price=?, image_url=?, name=?, origin=?, overall=? WHERE id=?`)
    .run(upd.position, upd.unlisted, upd.for_sale, upd.asking_price, upd.image_url, upd.name, upd.origin, upd.overall, p.id);
  if (upd.unlisted && p.team_id) removeFromLineup(p.team_id, p.id);
  if (u.is_admin && b.team_id !== undefined) {
    const to = b.team_id === '' || b.team_id == null ? null : int(b.team_id);
    if (to !== p.team_id) {
      if (to && !getTeam(to)) fail(400, 'Time destino inválido.');
      movePlayer(p.id, to);
    }
  }
}));

// ---------- solicitações à administração ----------
const REQ_TYPES = ['novo_jogador', 'renovacao', 'outro'];
app.post('/api/requests', wrap((req) => {
  const u = needUser(req);
  const t = needMyTeam(req);
  const type = str(req.body.type, 20);
  if (!REQ_TYPES.includes(type)) fail(400, 'Tipo de solicitação inválido.');
  let payload;
  if (type === 'novo_jogador') {
    payload = { players: parsePlayerLines(req.body.lines), note: str(req.body.note, 300) };
  } else if (type === 'renovacao') {
    const p = getPlayer(int(req.body.player_id));
    if (!p || p.team_id !== t.id) fail(400, 'Escolha um jogador do seu time.');
    payload = { player_id: p.id, player_name: p.name, from: p.overall, to: normOverall(req.body.new_overall), note: str(req.body.note, 300) };
  } else {
    const text = str(req.body.note, 600);
    if (!text) fail(400, 'Escreva sua solicitação.');
    payload = { note: text };
  }
  db.prepare('INSERT INTO admin_requests (type, user_id, team_id, payload) VALUES (?,?,?,?)').run(type, u.id, t.id, JSON.stringify(payload));
}));

function requestView(r) {
  const u = r.user_id ? db.prepare('SELECT display_name, username FROM users WHERE id = ?').get(r.user_id) : null;
  return { ...r, payload: json(r.payload, {}), user: u, team: teamSummary(getTeam(r.team_id)) };
}

app.get('/api/requests/mine', wrap((req) => {
  const u = needUser(req);
  return db.prepare('SELECT * FROM admin_requests WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(u.id).map(requestView);
}));

app.post('/api/requests/:id/cancel', wrap((req) => {
  const u = needUser(req);
  const r = db.prepare('SELECT * FROM admin_requests WHERE id = ?').get(int(req.params.id));
  if (!r || r.user_id !== u.id) fail(404, 'Solicitação não encontrada.');
  if (r.status !== 'pendente') fail(400, 'Essa solicitação já foi analisada.');
  db.prepare("UPDATE admin_requests SET status = 'cancelada', resolved_at = datetime('now') WHERE id = ?").run(r.id);
  if (r.type === 'criar_time') db.prepare("DELETE FROM teams WHERE id = ? AND status = 'pendente'").run(r.team_id);
}));

// ---------- transferências ----------
function marketCheck(user) {
  if (getSetting('market_open') !== '1' && !user.is_admin) fail(400, 'O mercado de transferências está fechado.');
}

app.post('/api/transfers', wrap((req) => {
  const u = needUser(req);
  marketCheck(u);
  const buyer = needMyTeam(req);
  const p = getPlayer(int(req.body.player_id));
  if (!p) fail(404, 'Jogador não encontrado.');
  if (p.team_id === buyer.id) fail(400, 'Esse jogador já é seu.');
  const amount = Math.max(0, int(req.body.amount, 0));
  if (amount > buyer.balance) fail(400, `Você só tem R$ ${buyer.balance} Resenhais.`);
  const offer = [...new Set((req.body.offer_players || []).map((x) => int(x)).filter(Boolean))];
  for (const id of offer) {
    const op = getPlayer(id);
    if (!op || op.team_id !== buyer.id) fail(400, 'Só dá pra oferecer jogadores do seu time.');
  }
  if (!p.team_id && offer.length) fail(400, 'Jogador sem clube: ofereça só Resenhais.');
  if (db.prepare("SELECT 1 FROM transfers WHERE buyer_team_id = ? AND player_id = ? AND status IN ('aguardando_dono','aguardando_admin')").get(buyer.id, p.id))
    fail(400, 'Você já tem uma proposta aberta por esse jogador.');
  const seller = p.team_id ? getTeam(p.team_id) : null;
  // Jogador à venda com preço pedido coberto, ou agente livre: pula a etapa do dono.
  const autoOwner = !seller || (p.for_sale && p.asking_price != null && amount >= p.asking_price && !offer.length);
  const status = autoOwner ? 'aguardando_admin' : 'aguardando_dono';
  const r = db.prepare(`INSERT INTO transfers (buyer_team_id, seller_team_id, player_id, amount, offer_players, message, status, created_by)
                        VALUES (?,?,?,?,?,?,?,?)`)
    .run(buyer.id, seller?.id ?? null, p.id, amount, JSON.stringify(offer), str(req.body.message, 300), status, u.id);
  if (status === 'aguardando_admin' && getSetting('transfer_needs_admin') !== '1') executeTransfer(r.lastInsertRowid);
  return { ok: true, id: r.lastInsertRowid, status };
}));

app.get('/api/transfers/mine', wrap((req) => {
  const t = needMyTeam(req);
  const q = (col) => db.prepare(`SELECT * FROM transfers WHERE ${col} = ? ORDER BY id DESC LIMIT 60`).all(t.id).map(transferView);
  return { team: t, sent: q('buyer_team_id'), received: q('seller_team_id') };
}));

function executeTransfer(id) {
  const run = db.transaction(() => {
    const tr = db.prepare('SELECT * FROM transfers WHERE id = ?').get(id);
    if (!tr || tr.status !== 'aguardando_admin') fail(400, 'Transferência não está aguardando homologação.');
    const p = getPlayer(tr.player_id);
    const buyer = getTeam(tr.buyer_team_id);
    if ((p.team_id ?? null) !== (tr.seller_team_id ?? null)) fail(400, `${p.name} não pertence mais ao time vendedor.`);
    if (buyer.balance < tr.amount) fail(400, `${buyer.name} não tem saldo suficiente (R$ ${buyer.balance}).`);
    const offer = json(tr.offer_players, []);
    for (const oid of offer) {
      const op = getPlayer(oid);
      if (!op || op.team_id !== buyer.id) fail(400, 'Um dos jogadores oferecidos não está mais no time comprador.');
    }
    const seller = tr.seller_team_id ? getTeam(tr.seller_team_id) : null;
    if (tr.amount > 0) {
      ledger(buyer.id, -tr.amount, `Compra de ${p.name}${seller ? ` (${seller.name})` : ''}`);
      if (seller) ledger(seller.id, tr.amount, `Venda de ${p.name} para ${buyer.name}`);
    }
    movePlayer(p.id, buyer.id);
    for (const oid of offer) movePlayer(oid, seller.id);
    db.prepare("UPDATE transfers SET status = 'concluida', updated_at = datetime('now') WHERE id = ?").run(id);
    // Outras propostas abertas envolvendo esses jogadores ficam inválidas.
    const moved = [p.id, ...offer];
    for (const other of db.prepare("SELECT * FROM transfers WHERE id <> ? AND status IN ('aguardando_dono','aguardando_admin')").all(id)) {
      const ids = [other.player_id, ...json(other.offer_players, [])];
      if (ids.some((x) => moved.includes(x))) {
        db.prepare("UPDATE transfers SET status = 'cancelada', admin_note = 'Jogador envolvido foi transferido em outra negociação', updated_at = datetime('now') WHERE id = ?").run(other.id);
      }
    }
    const extras = offer.map((oid) => getPlayer(oid).name);
    const parts = [];
    if (tr.amount) parts.push(`R$ ${tr.amount}`);
    if (extras.length) parts.push(extras.join(', '));
    addNews('transferencia', `${buyer.emoji} ${buyer.name} contratou ${p.name} (${p.overall})${seller ? ` do ${seller.name}` : ''}${parts.length ? ` por ${parts.join(' + ')}` : ''}.`);
  });
  run();
}

app.post('/api/transfers/:id/accept', wrap((req) => {
  const u = needUser(req);
  const tr = db.prepare('SELECT * FROM transfers WHERE id = ?').get(int(req.params.id));
  if (!tr) fail(404, 'Proposta não encontrada.');
  const seller = getTeam(tr.seller_team_id);
  if (!canManageTeam(u, seller)) fail(403, 'Só o dono do time pode aceitar.');
  if (tr.status !== 'aguardando_dono') fail(400, 'Essa proposta não está mais aberta.');
  db.prepare("UPDATE transfers SET status = 'aguardando_admin', updated_at = datetime('now') WHERE id = ?").run(tr.id);
  if (getSetting('transfer_needs_admin') !== '1') executeTransfer(tr.id);
}));

app.post('/api/transfers/:id/reject', wrap((req) => {
  const u = needUser(req);
  const tr = db.prepare('SELECT * FROM transfers WHERE id = ?').get(int(req.params.id));
  if (!tr) fail(404, 'Proposta não encontrada.');
  if (!canManageTeam(u, getTeam(tr.seller_team_id))) fail(403, 'Só o dono do time pode recusar.');
  if (tr.status !== 'aguardando_dono') fail(400, 'Essa proposta não está mais aberta.');
  db.prepare("UPDATE transfers SET status = 'recusada', admin_note = ?, updated_at = datetime('now') WHERE id = ?").run(str(req.body.note, 300) || null, tr.id);
}));

app.post('/api/transfers/:id/cancel', wrap((req) => {
  const u = needUser(req);
  const tr = db.prepare('SELECT * FROM transfers WHERE id = ?').get(int(req.params.id));
  if (!tr) fail(404, 'Proposta não encontrada.');
  if (!canManageTeam(u, getTeam(tr.buyer_team_id))) fail(403, 'Só quem fez a proposta pode cancelar.');
  if (!['aguardando_dono', 'aguardando_admin'].includes(tr.status)) fail(400, 'Essa proposta já foi encerrada.');
  db.prepare("UPDATE transfers SET status = 'cancelada', updated_at = datetime('now') WHERE id = ?").run(tr.id);
}));

// ---------- ADMIN ----------
app.get('/api/admin/pending', wrap((req) => {
  needAdmin(req);
  return {
    requests: db.prepare("SELECT * FROM admin_requests WHERE status = 'pendente' ORDER BY id").all().map(requestView),
    transfers: db.prepare("SELECT * FROM transfers WHERE status = 'aguardando_admin' ORDER BY id").all().map(transferView),
    openOffers: db.prepare("SELECT * FROM transfers WHERE status = 'aguardando_dono' ORDER BY id DESC").all().map(transferView),
    history: db.prepare("SELECT * FROM admin_requests WHERE status <> 'pendente' ORDER BY resolved_at DESC LIMIT 30").all().map(requestView),
  };
}));

app.post('/api/admin/requests/:id/:action', wrap((req) => {
  needAdmin(req);
  const r = db.prepare('SELECT * FROM admin_requests WHERE id = ?').get(int(req.params.id));
  if (!r || r.status !== 'pendente') fail(404, 'Solicitação não encontrada ou já analisada.');
  const note = str(req.body.note, 300) || null;
  const payload = json(r.payload, {});
  const t = getTeam(r.team_id);
  const done = (status) => db.prepare("UPDATE admin_requests SET status = ?, admin_note = ?, resolved_at = datetime('now') WHERE id = ?").run(status, note, r.id);

  if (req.params.action === 'reject') {
    db.transaction(() => {
      done('recusada');
      if (r.type === 'criar_time') db.prepare("UPDATE teams SET status = 'recusado', owner_id = NULL WHERE id = ?").run(r.team_id);
    })();
    return { ok: true };
  }
  if (req.params.action !== 'approve') fail(400, 'Ação inválida.');

  db.transaction(() => {
    if (r.type === 'criar_time') {
      const bal = int(payload.initial_balance, 50);
      db.prepare("UPDATE teams SET status = 'aprovado', balance = 0 WHERE id = ?").run(r.team_id);
      ledger(r.team_id, bal, 'Saldo inicial');
      addNews('info', `Novo clube na Liga Resenha: ${t.emoji} ${t.name}!`);
    } else if (r.type === 'assumir_time') {
      if (t.owner_id) fail(400, 'Esse time já tem dono.');
      if (myTeam(r.user_id)) fail(400, 'Esse usuário já é dono de outro time.');
      db.prepare('UPDATE teams SET owner_id = ? WHERE id = ?').run(r.user_id, r.team_id);
      const u = db.prepare('SELECT display_name FROM users WHERE id = ?').get(r.user_id);
      db.prepare('UPDATE teams SET president = ? WHERE id = ?').run(u.display_name, r.team_id);
    } else if (r.type === 'novo_jogador') {
      // O admin pode ajustar a lista (overall/posição) antes de aprovar.
      const list = req.body.lines ? parsePlayerLines(req.body.lines) : payload.players;
      const ins = db.prepare('INSERT INTO players (name, origin, position, overall, team_id) VALUES (?,?,?,?,?)');
      for (const p of list) ins.run(p.name, p.origin || null, normPos(p.position), normOverall(p.overall), r.team_id);
      addNews('contratacao', `${t.emoji} ${t.name} anuncia: ${list.map((p) => `${p.name} (${p.position} ${p.overall})`).join(', ')}.`);
    } else if (r.type === 'renovacao') {
      const p = getPlayer(payload.player_id);
      if (!p || p.team_id !== r.team_id) fail(400, 'Jogador não está mais no time.');
      const to = req.body.overall != null ? normOverall(req.body.overall) : payload.to;
      db.prepare('UPDATE players SET overall = ? WHERE id = ?').run(to, p.id);
      addNews('contratacao', `${t.emoji} ${t.name} renovou com ${p.name}: overall ${p.overall} → ${to}.`);
    }
    done('aprovada');
  })();
}));

app.post('/api/admin/transfers/:id/approve', wrap((req) => { needAdmin(req); executeTransfer(int(req.params.id)); }));
app.post('/api/admin/transfers/:id/reject', wrap((req) => {
  needAdmin(req);
  const tr = db.prepare('SELECT * FROM transfers WHERE id = ?').get(int(req.params.id));
  if (!tr || !['aguardando_admin', 'aguardando_dono'].includes(tr.status)) fail(400, 'Transferência não está pendente.');
  db.prepare("UPDATE transfers SET status = 'vetada', admin_note = ?, updated_at = datetime('now') WHERE id = ?").run(str(req.body.note, 300) || null, tr.id);
}));

app.post('/api/admin/teams/:id', wrap((req) => {
  needAdmin(req);
  const t = getTeam(int(req.params.id));
  if (!t) fail(404, 'Time não encontrado.');
  const b = req.body;
  if (b.owner_id !== undefined) {
    const oid = b.owner_id === '' || b.owner_id == null ? null : int(b.owner_id);
    if (oid && db.prepare("SELECT 1 FROM teams WHERE owner_id = ? AND id <> ? AND status = 'aprovado'").get(oid, t.id)) fail(400, 'Esse usuário já é dono de outro time.');
    db.prepare('UPDATE teams SET owner_id = ? WHERE id = ?').run(oid, t.id);
  }
  if (b.president !== undefined) db.prepare('UPDATE teams SET president = ? WHERE id = ?').run(str(b.president, 40) || null, t.id);
}));

app.delete('/api/admin/teams/:id', wrap((req) => {
  needAdmin(req);
  const id = int(req.params.id);
  db.transaction(() => {
    db.prepare('UPDATE players SET team_id = NULL, for_sale = 0, unlisted = 0 WHERE team_id = ?').run(id);
    db.prepare('DELETE FROM teams WHERE id = ?').run(id);
  })();
}));

app.post('/api/admin/teams/:id/balance', wrap((req) => {
  needAdmin(req);
  const t = getTeam(int(req.params.id));
  if (!t) fail(404, 'Time não encontrado.');
  const amount = int(req.body.amount);
  if (!amount) fail(400, 'Informe um valor (positivo ou negativo).');
  const reason = str(req.body.reason, 120) || (amount > 0 ? 'Crédito da administração' : 'Débito da administração');
  ledger(t.id, amount, reason);
  if (req.body.announce) addNews('mercado', `${t.emoji} ${t.name} ${amount > 0 ? 'recebeu' : 'pagou'} R$ ${Math.abs(amount)} — ${reason}.`);
}));

app.post('/api/admin/players', wrap((req) => {
  needAdmin(req);
  const teamId = req.body.team_id ? int(req.body.team_id) : null;
  if (teamId && !getTeam(teamId)) fail(400, 'Time inválido.');
  const list = parsePlayerLines(req.body.lines);
  const ins = db.prepare('INSERT INTO players (name, origin, position, overall, team_id) VALUES (?,?,?,?,?)');
  db.transaction(() => { for (const p of list) ins.run(p.name, p.origin, p.position, p.overall, teamId); })();
  return { ok: true, added: list.length };
}));

app.get('/api/admin/players/all', wrap((req) => {
  needAdmin(req);
  return db.prepare(`SELECT p.*, t.name team_name, t.status team_status FROM players p LEFT JOIN teams t ON t.id = p.team_id
                     ORDER BY t.name IS NULL DESC, t.name, p.overall DESC, p.name`).all();
}));

app.delete('/api/admin/players/:id', wrap((req) => {
  needAdmin(req);
  const p = getPlayer(int(req.params.id));
  if (!p) fail(404, 'Jogador não encontrado.');
  if (p.team_id) removeFromLineup(p.team_id, p.id);
  db.prepare("UPDATE transfers SET status = 'cancelada', admin_note = 'Jogador removido' WHERE status IN ('aguardando_dono','aguardando_admin') AND player_id = ?").run(p.id);
  db.prepare('DELETE FROM players WHERE id = ?').run(p.id);
}));

app.get('/api/admin/settings', wrap((req) => { needAdmin(req); return settingsObj(); }));
app.post('/api/admin/settings', wrap((req) => {
  needAdmin(req);
  const allowed = ['season', 'market_open', 'market_deadline', 'transfer_needs_admin', 'season_start', 'initial_balance', 'home_advantage', 'neutral_final'];
  for (const k of allowed) if (req.body[k] !== undefined) setSetting(k, str(req.body[k], 40));
  const s = str(req.body.season, 10);
  if (s && !db.prepare('SELECT 1 FROM seasons WHERE edition = ?').get(s)) {
    const ord = (db.prepare('SELECT MAX(ord) m FROM seasons').get().m || 0) + 1;
    db.prepare('INSERT INTO seasons (edition, ord) VALUES (?,?)').run(s, ord);
  }
}));

app.get('/api/admin/users', wrap((req) => {
  needAdmin(req);
  return db.prepare(`SELECT u.id, u.username, u.display_name, u.is_admin, u.created_at, t.name team_name
                     FROM users u LEFT JOIN teams t ON t.owner_id = u.id AND t.status = 'aprovado' ORDER BY u.id`).all();
}));
app.post('/api/admin/users/:id', wrap((req) => {
  const me = needAdmin(req);
  const id = int(req.params.id);
  if (req.body.is_admin !== undefined) {
    if (id === me.id && !req.body.is_admin) fail(400, 'Você não pode tirar seu próprio acesso de admin.');
    db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(req.body.is_admin ? 1 : 0, id);
  }
  if (req.body.password) {
    if (String(req.body.password).length < 6) fail(400, 'Senha muito curta.');
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(String(req.body.password), 10), id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }
}));

// Partidas
app.post('/api/admin/matches', wrap((req) => {
  needAdmin(req);
  const home = int(req.body.home_id), away = int(req.body.away_id);
  if (!getTeam(home) || !getTeam(away) || home === away) fail(400, 'Escolha dois times diferentes.');
  const stage = ['liga', 'playoff', 'quartas', 'semi', 'final'].includes(req.body.stage) ? req.body.stage : 'liga';
  db.prepare('INSERT INTO matches (season, stage, round, home_id, away_id) VALUES (?,?,?,?,?)')
    .run(getSetting('season'), stage, int(req.body.round, 1), home, away);
}));

app.put('/api/admin/matches/:id', wrap((req) => {
  needAdmin(req);
  const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(int(req.params.id));
  if (!m) fail(404, 'Partida não encontrada.');
  const hg = req.body.home_goals === '' ? null : int(req.body.home_goals);
  const ag = req.body.away_goals === '' ? null : int(req.body.away_goals);
  const played = hg != null && ag != null ? 1 : 0;
  db.prepare('UPDATE matches SET home_goals = ?, away_goals = ?, played = ?, events = ?, headline = ? WHERE id = ?')
    .run(hg, ag, played, str(req.body.events, 1500) || null, str(req.body.headline, 300) || null, m.id);
  if (played && !m.played) {
    const h = getTeam(m.home_id), a = getTeam(m.away_id);
    addNews('resultado', `${h.emoji} ${h.name} ${hg} x ${ag} ${a.name} ${a.emoji}${req.body.headline ? ` — ${str(req.body.headline, 300)}` : ''}`);
  }
}));

// ----- Colar resultados do grupo (formato das mensagens do WhatsApp) -----
function findFixture(season, homeId, awayId, preferPlayed = false) {
  const rows = db.prepare(`SELECT * FROM matches WHERE season = ? AND ((home_id = ? AND away_id = ?) OR (home_id = ? AND away_id = ?))
                           ORDER BY played, round, id`).all(season, homeId, awayId, awayId, homeId);
  return rows;
}

app.post('/api/admin/results/parse', wrap((req) => {
  needAdmin(req);
  const season = str(req.body.season, 10) || getSetting('season');
  const teams = db.prepare("SELECT id, name, short FROM teams WHERE status = 'aprovado'").all();
  let items = parseResults(String(req.body.text || '').slice(0, 300000), teams);
  // Narração lance a lance repete o mesmo placar várias vezes: fica só o último.
  items = items.filter((it, i) => {
    const nx = items[i + 1];
    return !(nx && it.home && it.away && nx.home && nx.away
      && [it.home.id, it.away.id].sort().join() === [nx.home.id, nx.away.id].sort().join());
  });
  const used = new Set();
  return items.map((it) => {
    if (!it.home || !it.away) return { ...it, status: 'time_desconhecido' };
    if (it.home.id === it.away.id) return { ...it, status: 'time_desconhecido' };
    const rows = findFixture(season, it.home.id, it.away.id).filter((m) => !used.has(m.id));
    const same = rows.find((m) => m.played && ((m.home_id === it.home.id && m.home_goals === it.home_goals && m.away_goals === it.away_goals)
      || (m.home_id === it.away.id && m.home_goals === it.away_goals && m.away_goals === it.home_goals)));
    if (same) { used.add(same.id); return { ...it, match_id: same.id, stage: same.stage, round: same.round, status: 'duplicado' }; }
    const open = rows.find((m) => !m.played);
    if (open) { used.add(open.id); return { ...it, match_id: open.id, stage: open.stage, round: open.round, status: 'agendado' }; }
    return { ...it, match_id: null, stage: it.agg ? 'quartas' : 'liga', round: null, status: 'novo' };
  });
}));

app.post('/api/admin/results/import', wrap((req) => {
  needAdmin(req);
  const season = str(req.body.season, 10) || getSetting('season');
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  const stages = ['liga', 'playoff', 'quartas', 'semi', 'final'];
  let saved = 0;
  db.transaction(() => {
    for (const it of items) {
      const home = getTeam(int(it.home_id)), away = getTeam(int(it.away_id));
      if (!home || !away || home.id === away.id) continue;
      let hg = int(it.home_goals), ag = int(it.away_goals);
      if (hg == null || ag == null || hg < 0 || ag < 0) continue;
      const events = str(it.events, 1500) || null, headline = str(it.headline, 300) || null;
      const m = it.match_id ? db.prepare('SELECT * FROM matches WHERE id = ?').get(int(it.match_id)) : null;
      if (m) {
        if (m.home_id !== home.id) [hg, ag] = [ag, hg]; // jogo agendado com mando invertido
        db.prepare('UPDATE matches SET home_goals = ?, away_goals = ?, played = 1, events = ?, headline = ?, stage = ? WHERE id = ?')
          .run(hg, ag, events, headline, stages.includes(it.stage) ? it.stage : m.stage, m.id);
        if (m.home_id !== home.id) [hg, ag] = [ag, hg];
      } else {
        const stage = stages.includes(it.stage) ? it.stage : 'liga';
        db.prepare('INSERT INTO matches (season, stage, round, home_id, away_id, home_goals, away_goals, played, events, headline) VALUES (?,?,?,?,?,?,?,1,?,?)')
          .run(season, stage, int(it.round), home.id, away.id, hg, ag, events, headline);
      }
      if (!m || !m.played) addNews('resultado', `${home.emoji} ${home.name} ${hg} x ${ag} ${away.name} ${away.emoji}${headline ? ` — ${headline}` : ''}`);
      saved++;
    }
  })();
  return { ok: true, saved };
}));

// Artilharia e estatísticas tiradas das linhas de evento dos jogos.
app.get('/api/stats', wrap((req) => {
  const season = str(req.query.season, 10) || getSetting('season');
  const ms = db.prepare('SELECT home_id, away_id, events FROM matches WHERE season = ? AND played = 1 AND events IS NOT NULL AND (live_end IS NULL OR live_end <= ?)').all(season, Date.now());
  const players = db.prepare('SELECT p.name, p.team_id FROM players p').all();
  const playerTeam = new Map(players.map((p) => [norm(p.name), p.team_id]));
  const acc = new Map();
  for (const m of ms) {
    for (const e of parseEvents(m.events)) {
      if (e.own) continue;
      const k = norm(e.name);
      if (!acc.has(k)) acc.set(k, { name: e.name, gols: 0, pen: 0, vermelhos: 0, amarelos: 0, lesoes: 0, teams: new Map() });
      const r = acc.get(k);
      if (e.kind === 'gol') { r.gols++; if (e.pen) r.pen++; }
      if (e.kind === 'vermelho') r.vermelhos++;
      if (e.kind === 'amarelo') r.amarelos++;
      if (e.kind === 'lesao') r.lesoes++;
      for (const t of [m.home_id, m.away_id]) r.teams.set(t, (r.teams.get(t) || 0) + 1);
    }
  }
  const rows = [...acc.entries()].map(([k, r]) => {
    // time: pelo elenco cadastrado; se não houver, o time que mais aparece nos jogos dele
    let teamId = playerTeam.get(k) ?? null;
    if (!teamId) {
      const sorted = [...r.teams.entries()].sort((a, b) => b[1] - a[1]);
      if (sorted.length && (sorted.length === 1 || sorted[0][1] > sorted[1][1])) teamId = sorted[0][0];
    }
    return { name: r.name, gols: r.gols, pen: r.pen, vermelhos: r.vermelhos, amarelos: r.amarelos, lesoes: r.lesoes, team: teamSummary(teamId ? getTeam(teamId) : null) };
  });
  return {
    artilheiros: rows.filter((r) => r.gols).sort((a, b) => b.gols - a.gols || a.name.localeCompare(b.name)).slice(0, 20),
    expulsos: rows.filter((r) => r.vermelhos).sort((a, b) => b.vermelhos - a.vermelhos).slice(0, 10),
  };
}));

// ----- Simulação própria (motor em public/engine.js) -----
app.post('/api/admin/matches/:id/simulate', wrap((req) => {
  needAdmin(req);
  return simulateMatch(int(req.params.id), !!req.body.live);
}));

app.post('/api/admin/rounds/simulate', wrap((req) => {
  needAdmin(req);
  const season = getSetting('season');
  const round = int(req.body.round);
  const stage = ['liga', 'playoff', 'quartas', 'semi', 'final'].includes(req.body.stage) ? req.body.stage : 'liga';
  const ms = db.prepare('SELECT id FROM matches WHERE season = ? AND stage = ? AND played = 0' + (round ? ' AND round = ?' : '') + ' ORDER BY id')
    .all(...[season, stage, ...(round ? [round] : [])]);
  if (!ms.length) fail(400, 'Não há jogos pendentes nessa rodada/fase.');
  const start = Date.now() + 5000; // todos os jogos começam juntos
  const results = [];
  for (const m of ms) {
    try { results.push({ id: m.id, ...simulateMatch(m.id, !!req.body.live, start) }); } catch (e) { results.push({ id: m.id, error: e.message }); }
  }
  return { results };
}));

app.post('/api/admin/matches/:id/unsimulate', wrap((req) => {
  needAdmin(req);
  const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(int(req.params.id));
  if (!m) fail(404, 'Partida não encontrada.');
  db.transaction(() => {
    const sim = m.sim ? json(m.sim, null) : null;
    if (sim?.prevAvail) {
      const upd = db.prepare('UPDATE players SET unavailable = ?, unavailable_reason = ? WHERE id = ?');
      for (const [id, u, r] of sim.prevAvail) upd.run(u, r, id);
    }
    db.prepare('UPDATE matches SET home_goals = NULL, away_goals = NULL, played = 0, events = NULL, headline = NULL, sim = NULL, seed = NULL, live_start = NULL, live_end = NULL, news_done = 1 WHERE id = ?').run(m.id);
  })();
}));

// Transmissão: durante o ao vivo só manda os lances que já "aconteceram".
app.get('/api/matches/:id/watch', wrap((req) => {
  flushLiveNews();
  const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(int(req.params.id));
  if (!m) fail(404, 'Partida não encontrada.');
  const base = matchOut({ ...m, has_sim: !!m.sim }, null);
  delete base.sim;
  const sim = m.sim ? json(m.sim, null) : null;
  if (!sim) return { match: base, sim: null };
  const now = Date.now();
  const live = !!(m.live_end && m.live_end > now);
  if (!live) return { match: { ...base, home_goals: m.home_goals, away_goals: m.away_goals, played: 1, headline: m.headline }, sim: { ...sim, prevAvail: undefined }, live: null, now };
  const sched = Engine.schedule(sim.events, 'normal');
  const elapsed = now - m.live_start;
  const visible = sim.events.filter((_, i) => sched[i] <= elapsed);
  const strip = (l) => l.filter((p) => p.starter).map((p) => ({ name: p.name, position: p.position, slot: p.slot, overall: p.overall }));
  return {
    match: base, now, live: { start: m.live_start, end: m.live_end, elapsed },
    sim: { events: visible, offsets: sched.slice(0, visible.length), lineups: { home: strip(sim.lineups.home), away: strip(sim.lineups.away) }, formations: sim.formations, aggregate: sim.aggregate },
    next_in: sched[visible.length] != null ? Math.max(300, sched[visible.length] - elapsed) : null,
  };
}));

app.delete('/api/admin/matches/:id', wrap((req) => { needAdmin(req); db.prepare('DELETE FROM matches WHERE id = ?').run(int(req.params.id)); }));

// Gera turno e returno (método do círculo) para todos os times aprovados.
app.post('/api/admin/matches/generate', wrap((req) => {
  needAdmin(req);
  const season = getSetting('season');
  if (db.prepare("SELECT 1 FROM matches WHERE season = ? AND stage = 'liga'").get(season) && !req.body.force) {
    fail(400, `Já existem jogos da fase de liga na ${season}. Marque "substituir" para gerar de novo.`);
  }
  const ids = db.prepare("SELECT id FROM teams WHERE status = 'aprovado'").all().map((r) => r.id);
  if (ids.length < 2) fail(400, 'Precisa de pelo menos 2 times.');
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  if (ids.length % 2) ids.push(null);
  const n = ids.length, rounds = [];
  let arr = ids.slice();
  for (let r = 0; r < n - 1; r++) {
    const games = [];
    for (let i = 0; i < n / 2; i++) {
      const a = arr[i], b = arr[n - 1 - i];
      if (a && b) games.push(r % 2 ? [b, a] : [a, b]);
    }
    rounds.push(games);
    arr = [arr[0], arr[n - 1], ...arr.slice(1, n - 1)];
  }
  const both = req.body.single ? rounds : [...rounds, ...rounds.map((g) => g.map(([a, b]) => [b, a]))];
  db.transaction(() => {
    db.prepare("DELETE FROM matches WHERE season = ? AND stage = 'liga'").run(season);
    const ins = db.prepare("INSERT INTO matches (season, stage, round, home_id, away_id) VALUES (?, 'liga', ?, ?, ?)");
    both.forEach((games, i) => games.forEach(([h, a]) => ins.run(season, i + 1, h, a)));
  })();
  addNews('info', `Tabela da ${season} divulgada: ${both.length} rodadas na fase de liga.`);
  return { ok: true, rounds: both.length };
}));

// Sorteio dos playoffs: 7º ao 10º se enfrentam em 2 confrontos.
app.post('/api/admin/playoffs/draw', wrap((req) => {
  needAdmin(req);
  const season = getSetting('season');
  const st = standings(season);
  const pool = st.slice(6, 10);
  if (pool.length < 4) fail(400, 'Precisa de pelo menos 10 times na classificação.');
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const ins = db.prepare("INSERT INTO matches (season, stage, round, home_id, away_id) VALUES (?, 'playoff', 1, ?, ?)");
  db.transaction(() => { ins.run(season, pool[0].id, pool[1].id); ins.run(season, pool[2].id, pool[3].id); })();
  addNews('info', `Sorteio dos playoffs: ${pool[0].name} x ${pool[1].name} e ${pool[2].name} x ${pool[3].name}.`);
  return { pairs: [[pool[0].name, pool[1].name], [pool[2].name, pool[3].name]] };
}));

app.post('/api/admin/news', wrap((req) => {
  needAdmin(req);
  const text = str(req.body.text, 500);
  if (!text) fail(400, 'Escreva a notícia.');
  addNews(str(req.body.kind, 20) || 'info', text);
}));
app.delete('/api/admin/news/:id', wrap((req) => { needAdmin(req); db.prepare('DELETE FROM news WHERE id = ?').run(int(req.params.id)); }));

app.put('/api/admin/seasons/:edition', wrap((req) => {
  needAdmin(req);
  const ed = str(req.params.edition, 10);
  const ex = db.prepare('SELECT * FROM seasons WHERE edition = ?').get(ed);
  if (!ex) {
    const ord = (db.prepare('SELECT MAX(ord) m FROM seasons').get().m || 0) + 1;
    db.prepare('INSERT INTO seasons (edition, ord) VALUES (?,?)').run(ed, ord);
  }
  db.prepare('UPDATE seasons SET champion = ?, runner_up = ?, host = ? WHERE edition = ?')
    .run(str(req.body.champion, 40) || null, str(req.body.runner_up, 40) || null, str(req.body.host, 60) || null, ed);
}));

app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Liga Resenha rodando em http://localhost:${PORT}`));
