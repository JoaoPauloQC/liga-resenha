// Liga Resenha — servidor
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const { db, init, getSetting, setSetting, addNews } = require('./db');
const { FORMATIONS, POSITIONS, styleOf, overallFrom, fitAttrs, suggestAttrs, normalizeAttrs, cleanAltPositions } = require('./public/shared.js');
const { parseResults, parseEvents, norm } = require('./results-parser');
const Engine = require('./public/engine.js');

// Prepara o banco uma vez por instância; se falhar, a próxima requisição tenta de novo.
let readyPromise = null;
function ensureReady() {
  if (!readyPromise) readyPromise = init().catch((e) => { readyPromise = null; throw e; });
  return readyPromise;
}

const app = express();

// Diagnóstico: diz se o banco responde, sem expor URL nem senha (só o código do erro).
app.get('/api/health', async (_req, res) => {
  const out = { database_url: !!process.env.DATABASE_URL };
  try {
    await db.prepare('SELECT 1').get();
    await ensureReady();
    out.db = 'ok';
  } catch (e) {
    out.db = 'erro';
    out.code = e.code || null;
    out.hint = {
      '28P01': 'senha do banco errada',
      'XX000': 'usuário do pooler errado (deve ser postgres.<id do projeto>)',
      ENOTFOUND: 'endereço do banco não encontrado',
      ECONNREFUSED: 'conexão recusada (porta errada?)',
      ETIMEDOUT: 'tempo esgotado ao conectar',
    }[e.code] || (/password|auth/i.test(e.message) ? 'problema de autenticação' : 'veja os logs da Vercel');
  }
  res.status(out.db === 'ok' ? 200 : 500).json(out);
});

app.use('/api', (_req, _res, next) => { ensureReady().then(() => next(), next); });
app.use(express.json({ limit: '1mb' }));
app.use((req, _res, next) => { if (!req.body || typeof req.body !== 'object') req.body = {}; next(); });
app.use(express.static(path.join(__dirname, 'public')));

// ---------- utilidades ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };
const wrap = (fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out ?? { ok: true });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    if (!res.headersSent) res.status(e.status || 500).json({ error: e instanceof HttpError ? e.message : 'Erro interno' });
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

app.use(async (req, _res, next) => {
  const token = parseCookies(req).lr_session;
  req.user = null;
  try {
    if (token) {
      req.user = await db.prepare(`SELECT u.id, u.username, u.display_name, u.is_admin FROM sessions s
                                   JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(token) || null;
    }
    next();
  } catch (e) { next(e); }
});

// Todas as colunas do time menos o escudo (que é grande e só vai pela rota /logo).
const TEAM_COLS = 'id, name, short, president, owner_id, color1, color2, emoji, mascot, stadium, formation, lineup, balance, status, created_at, logo_v';
const TEAM_COLS_T = TEAM_COLS.split(', ').map((c) => 't.' + c).join(', ');

const needUser = (req) => { if (!req.user) fail(401, 'Faça login primeiro.'); return req.user; };
const needAdmin = (req) => { const u = needUser(req); if (!u.is_admin) fail(403, 'Apenas o admin pode fazer isso.'); return u; };
const myTeam = (userId) => db.prepare(`SELECT ${TEAM_COLS} FROM teams WHERE owner_id = ? AND status = 'aprovado'`).get(userId);
const needMyTeam = async (req) => {
  const t = await myTeam(needUser(req).id);
  if (!t) fail(400, 'Você ainda não tem um time aprovado.');
  return t;
};
const getTeam = (id) => (id == null ? undefined : db.prepare(`SELECT ${TEAM_COLS} FROM teams WHERE id = ?`).get(id));
const getPlayer = (id) => (id == null ? undefined : db.prepare('SELECT * FROM players WHERE id = ?').get(id));
const canManageTeam = (user, team) => user && team && (user.is_admin || team.owner_id === user.id);

// Mapa id -> resumo do time, numa consulta só (evita uma consulta por partida/transferência).
async function teamMap() {
  const rows = await db.prepare('SELECT id, name, short, emoji, color1, color2, logo_v FROM teams').all();
  return new Map(rows.map((t) => [t.id, t]));
}

async function ledger(teamId, amount, reason) {
  await db.prepare('UPDATE teams SET balance = balance + ? WHERE id = ?').run(amount, teamId);
  await db.prepare('INSERT INTO ledger (team_id, amount, reason) VALUES (?,?,?)').run(teamId, amount, reason);
}

async function removeFromLineup(teamId, playerId) {
  const t = await getTeam(teamId);
  if (!t) return;
  const lineup = json(t.lineup, []).map((id) => (id === playerId ? null : id));
  await db.prepare('UPDATE teams SET lineup = ? WHERE id = ?').run(JSON.stringify(lineup), teamId);
}

async function movePlayer(playerId, toTeamId) {
  const p = await getPlayer(playerId);
  if (p.team_id) await removeFromLineup(p.team_id, playerId);
  await db.prepare('UPDATE players SET team_id = ?, for_sale = 0, asking_price = NULL, unlisted = 0 WHERE id = ?').run(toTeamId, playerId);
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
    let line = raw.replace(/^\s*(pick\s*)?\d{1,2}\s*[º°:.)-]\s*/i, '').trim();
    if (!line) continue;
    // "(ATA/PE/MEI)": a primeira é a posição, as outras são extras
    const group = line.match(/\(\s*((?:GOL|ZAG|LD|LE|VOL|MC|MEI|ME|MD|PD|PE|ATA)(?:\s*[/,]\s*(?:GOL|ZAG|LD|LE|VOL|MC|MEI|ME|MD|PD|PE|ATA))+)\s*\)/i);
    let alts = [];
    if (group) {
      const [first, ...rest] = group[1].split(/\s*[/,]\s*/);
      alts = rest;
      line = line.replace(group[0], ` (${first}) `).trim();
    }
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
    out.push({ name: name.slice(0, 80), position: pos[1].toUpperCase(), alt_positions: alts, overall: ovs[ovs.length - 1], origin });
  }
  if (!out.length) fail(400, 'Nenhum jogador informado.');
  return out;
}

// Personagem novo vindo de formulário: { name, position, origin, attrs } ou { ..., overall } sem atributos.
// O overall final é sempre o calculado pelos atributos.
function cleanNewPlayer(p) {
  const name = str(p?.name, 80);
  if (!name) fail(400, 'Personagem sem nome.');
  const position = normPos(p.position);
  const attrs = p.attrs && typeof p.attrs === 'object'
    ? normalizeAttrs(p.attrs, suggestAttrs(position, normOverall(p.overall ?? 90)))
    : suggestAttrs(position, normOverall(p.overall));
  return { name, position, alt_positions: cleanAltPositions(p.alt_positions, position), origin: str(p.origin, 80) || null, attrs, overall: overallFrom(attrs, position) };
}
function newPlayersFrom(body, fallback) {
  if (Array.isArray(body.players) && body.players.length) {
    if (body.players.length > 40) fail(400, 'No máximo 40 personagens por vez.');
    return body.players.map(cleanNewPlayer);
  }
  if (body.lines) return parsePlayerLines(body.lines).map(cleanNewPlayer);
  if (fallback) return fallback.map(cleanNewPlayer);
  fail(400, 'Nenhum jogador informado.');
}
const insertPlayer = (p, teamId) => db.prepare('INSERT INTO players (name, origin, position, alt_positions, overall, attrs, team_id) VALUES (?,?,?,?::jsonb,?,?::jsonb,?)')
  .run(p.name, p.origin, p.position, JSON.stringify(p.alt_positions || []), p.overall, JSON.stringify(p.attrs), teamId);

// ---------- classificação ----------
async function standings(season) {
  const teams = await db.prepare("SELECT id, name, short, emoji, color1, color2, logo_v FROM teams WHERE status = 'aprovado'").all();
  const rows = new Map(teams.map((t) => [t.id, { ...t, j: 0, v: 0, e: 0, d: 0, gp: 0, gc: 0, sg: 0, pts: 0, form: [] }]));
  const ms = await db.prepare(`SELECT id, home_id, away_id, home_goals, away_goals FROM matches WHERE season = ? AND stage = 'liga' AND played = 1
                         AND (live_end IS NULL OR live_end <= ?) ORDER BY round, id`).all(season, Date.now());
  for (const m of ms) {
    const h = rows.get(m.home_id), a = rows.get(m.away_id);
    if (!h || !a) continue;
    h.j++; a.j++; h.gp += m.home_goals; h.gc += m.away_goals; a.gp += m.away_goals; a.gc += m.home_goals;
    if (m.home_goals > m.away_goals) { h.v++; a.d++; h.pts += 3; h.form.push('V'); a.form.push('D'); }
    else if (m.home_goals < m.away_goals) { a.v++; h.d++; a.pts += 3; a.form.push('V'); h.form.push('D'); }
    else { h.e++; a.e++; h.pts++; a.pts++; h.form.push('E'); a.form.push('E'); }
  }
  // punições/bônus do admin entram nos pontos (e só nos pontos)
  const adjs = await db.prepare('SELECT id, team_id, points, reason, created_at FROM point_adjustments WHERE season = ? ORDER BY id').all(season);
  for (const r of rows.values()) { r.adj = 0; r.adjustments = []; }
  for (const a of adjs) {
    const r = rows.get(a.team_id);
    if (!r) continue;
    r.adj += a.points; r.pts += a.points;
    r.adjustments.push({ id: a.id, points: a.points, reason: a.reason, created_at: a.created_at });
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
function matchOut(m, user, teams) {
  const out = { ...m, home: teamSummary(teams.get(m.home_id)), away: teamSummary(teams.get(m.away_id)), has_sim: !!m.has_sim };
  out.live = !!(m.live_end && m.live_end > Date.now());
  if (out.live && !(user && user.is_admin)) {
    Object.assign(out, { home_goals: null, away_goals: null, events: null, headline: null, played: 0 });
  }
  return out;
}
async function matchesOut(rows, user) {
  const teams = await teamMap();
  return rows.map((m) => matchOut(m, user, teams));
}
// Notícia do resultado só sai quando a transmissão termina.
async function flushLiveNews() {
  // marca e lê na mesma instrução: duas requisições ao mesmo tempo não duplicam a notícia
  const due = await db.prepare('UPDATE matches SET news_done = 1 WHERE news_done = 0 AND live_end <= ? RETURNING *').all(Date.now());
  for (const m of due) {
    const h = await getTeam(m.home_id), a = await getTeam(m.away_id);
    if (h && a) await addNews('resultado', `${h.emoji} ${h.name} ${m.home_goals} x ${m.away_goals} ${a.name} ${a.emoji}${m.headline ? ` — ${m.headline}` : ''}`);
  }
}

// Monta os 11 + banco do time para o motor: usa a escalação salva e completa
// os buracos (lesionados, suspensos, não relacionados) com os melhores disponíveis.
async function buildSquad(teamId) {
  const t = await getTeam(teamId);
  const formation = FORMATIONS[t.formation] ? t.formation : '4-3-3';
  const slots = FORMATIONS[formation];
  const all = await db.prepare('SELECT id, name, position, alt_positions, overall, attrs, unlisted, unavailable FROM players WHERE team_id = ?').all(teamId);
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
    const p = pool.find((x) => x.position === s.pos) || pool.find((x) => (x.alt_positions || []).includes(s.pos))
      || (s.pos !== 'GOL' && pool.find((x) => GROUP[x.position] === GROUP[s.pos]))
      || (s.pos !== 'GOL' ? pool.find((x) => x.position !== 'GOL') : null) || pool[0];
    if (p) { used.add(p.id); starters[i] = { ...p, slotPos: s.pos }; }
  });
  const players = starters.filter(Boolean);
  const bench = avail.filter((p) => !used.has(p.id)).sort((a, b) => b.overall - a.overall).slice(0, 12);
  return { name: t.name, short: t.short, formation, style: styleOf(formation), players, bench };
}

function autoHeadline(sim, h, a) {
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

const LIVE_DELAY = 3000;
async function simulateMatch(matchId, live, liveStart) {
  return db.transaction(async () => {
    // trava a partida: dois cliques em "simular" não geram dois resultados
    const m = await db.prepare('SELECT * FROM matches WHERE id = ? FOR UPDATE').get(matchId);
    if (!m) fail(404, 'Partida não encontrada.');
    if (m.played) fail(400, 'Essa partida já tem resultado.');
    // mata-mata: ida e volta somam; final ou volta empatada vai pros pênaltis
    let aggregate = { home: 0, away: 0 }, needsWinner = false;
    const friendly = m.stage === 'amistoso';
    if (m.stage !== 'liga' && !friendly) {
      const first = await db.prepare(`SELECT * FROM matches WHERE season = ? AND stage = ? AND played = 1 AND id <> ? AND home_id = ? AND away_id = ?`)
        .get(m.season, m.stage, m.id, m.away_id, m.home_id);
      if (first) { aggregate = { home: first.away_goals, away: first.home_goals }; needsWinner = true; }
      else if (m.stage === 'final') needsWinner = true;
    }
    const home = await buildSquad(m.home_id), away = await buildSquad(m.away_id);
    if (home.players.length < 7 || away.players.length < 7) fail(400, `Elenco insuficiente: ${home.players.length < 7 ? home.name : away.name} precisa de pelo menos 7 jogadores disponíveis.`);
    const seed = crypto.randomInt(1, 2 ** 31 - 1);
    // vantagem de jogar em casa (escolhida pelo admin); final pode ser em campo neutro
    const advSetting = parseFloat((await getSetting('home_advantage')) ?? '0.3');
    const homeAdvantage = m.stage === 'final' && (await getSetting('neutral_final')) !== '0' ? 0 : Math.max(0, Math.min(2, Number.isFinite(advSetting) ? advSetting : 0.3));
    const sim = Engine.simulate({ home, away, seed, needsWinner, aggregate, homeAdvantage });
    sim.homeAdvantage = homeAdvantage;
    sim.formations = { home: home.formation, away: away.formation };
    sim.aggregate = needsWinner ? aggregate : null;
    // lesões e suspensões: quem já estava fora cumpre 1 jogo; os novos ficam de fora
    // (amistoso é só teste: não tira ninguém dos jogos de verdade)
    if (friendly) sim.prevAvail = [];
    else {
    const affected = await db.prepare('SELECT id, unavailable, unavailable_reason FROM players WHERE team_id IN (?, ?)').all(m.home_id, m.away_id);
    sim.prevAvail = affected.map((p) => [p.id, p.unavailable, p.unavailable_reason]);
    await db.prepare("UPDATE players SET unavailable = unavailable - 1, unavailable_reason = CASE WHEN unavailable - 1 <= 0 THEN NULL ELSE unavailable_reason END WHERE team_id IN (?, ?) AND unavailable > 0").run(m.home_id, m.away_id);
    const setOut = db.prepare('UPDATE players SET unavailable = GREATEST(unavailable, ?), unavailable_reason = ? WHERE id = ?');
    for (const i of sim.injuries) if (typeof i.id === 'number') await setOut.run(i.matches, `Lesionado (${i.matches} jogo${i.matches > 1 ? 's' : ''})`, i.id);
    for (const s2 of sim.suspensions) if (typeof s2.id === 'number') await setOut.run(s2.matches, `Suspenso (${s2.matches} jogo${s2.matches > 1 ? 's' : ''})`, s2.id);
    }
    const h = await getTeam(m.home_id), a = await getTeam(m.away_id);
    const headline = autoHeadline(sim, h, a);
    const start = live ? (liveStart || Date.now() + 5000) : null;
    const sched = Engine.schedule(sim.events, 'normal');
    // + LIVE_DELAY: a tela de quem assiste anda 3 s atrás do servidor (pro campo preparar a jogada),
    // então o placar só aparece nas listas quando a transmissão acabou pra todo mundo
    const end = live ? start + sched[sched.length - 1] + 4000 + LIVE_DELAY : null;
    await db.prepare(`UPDATE matches SET home_goals = ?, away_goals = ?, played = 1, events = ?, headline = ?, sim = ?, seed = ?, live_start = ?, live_end = ?, news_done = ? WHERE id = ?`)
      .run(sim.score.home, sim.score.away, Engine.eventsText(sim) || null, headline, JSON.stringify(sim), seed, start, end, live && !friendly ? 0 : 1, m.id);
    if (!live && !friendly) await addNews('resultado', `${h.emoji} ${h.name} ${sim.score.home} x ${sim.score.away} ${a.name} ${a.emoji} — ${headline}`);
    return { score: sim.score, live };
  })();
}

// Monta as transferências com jogadores e times, com 2 consultas no total.
async function transferViews(rows) {
  if (!rows.length) return [];
  const ids = new Set();
  for (const tr of rows) { ids.add(tr.player_id); for (const id of json(tr.offer_players, [])) ids.add(id); }
  const players = new Map((await db.prepare('SELECT * FROM players WHERE id = ANY(?::int[])').all([...ids])).map((p) => [p.id, p]));
  const teams = await teamMap();
  return rows.map((tr) => ({
    ...tr,
    offer_players: json(tr.offer_players, []).map((id) => players.get(id)).filter(Boolean),
    player: players.get(tr.player_id),
    buyer: teamSummary(teams.get(tr.buyer_team_id)),
    seller: teamSummary(teams.get(tr.seller_team_id)),
  }));
}

// ---------- autenticação ----------
async function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.prepare('INSERT INTO sessions (token, user_id) VALUES (?,?)').run(token, userId);
  res.setHeader('Set-Cookie', `lr_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${60 * 60 * 24 * 60}`);
}

app.post('/api/register', wrap(async (req, res) => {
  const username = str(req.body.username, 30);
  const password = String(req.body.password || '');
  const display = str(req.body.display_name, 40) || username;
  if (!/^[a-zA-Z0-9_.]{3,30}$/.test(username)) fail(400, 'Usuário: 3 a 30 caracteres (letras, números, _ ou .).');
  if (password.length < 6) fail(400, 'A senha precisa de pelo menos 6 caracteres.');
  if (await db.prepare('SELECT 1 FROM users WHERE lower(username) = lower(?)').get(username)) fail(400, 'Esse usuário já existe.');
  const r = await db.prepare('INSERT INTO users (username, password_hash, display_name) VALUES (?,?,?)')
    .run(username, bcrypt.hashSync(password, 10), display);
  await startSession(res, r.lastInsertRowid);
  return { ok: true };
}));

app.post('/api/login', wrap(async (req, res) => {
  const u = await db.prepare('SELECT * FROM users WHERE lower(username) = lower(?)').get(str(req.body.username, 30));
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash)) fail(401, 'Usuário ou senha incorretos.');
  await startSession(res, u.id);
  return { ok: true };
}));

app.post('/api/logout', wrap(async (req, res) => {
  const token = parseCookies(req).lr_session;
  if (token) await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.setHeader('Set-Cookie', 'lr_session=; HttpOnly; Path=/; Max-Age=0');
  return { ok: true };
}));

app.get('/api/me', wrap(async (req) => {
  if (!req.user) return { user: null };
  const team = await db.prepare(`SELECT ${TEAM_COLS} FROM teams WHERE owner_id = ? ORDER BY status = 'aprovado' DESC`).get(req.user.id);
  let pendingOffers = 0, pendingAdmin = 0;
  if (team && team.status === 'aprovado') {
    pendingOffers = (await db.prepare("SELECT COUNT(*) c FROM transfers WHERE seller_team_id = ? AND status = 'aguardando_dono'").get(team.id)).c;
  }
  if (req.user.is_admin) {
    pendingAdmin = (await db.prepare("SELECT COUNT(*) c FROM admin_requests WHERE status = 'pendente'").get()).c
      + (await db.prepare("SELECT COUNT(*) c FROM transfers WHERE status = 'aguardando_admin'").get()).c;
  }
  return { user: req.user, team, pendingOffers, pendingAdmin };
}));

app.post('/api/me/password', wrap(async (req) => {
  const u = needUser(req);
  const full = await db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
  if (!bcrypt.compareSync(String(req.body.current || ''), full.password_hash)) fail(400, 'Senha atual incorreta.');
  const nw = String(req.body.password || '');
  if (nw.length < 6) fail(400, 'A nova senha precisa de pelo menos 6 caracteres.');
  await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(nw, 10), u.id);
}));

// ---------- leitura pública ----------
async function settingsObj() {
  const o = {};
  for (const r of await db.prepare('SELECT key, value FROM settings').all()) o[r.key] = r.value;
  return o;
}

app.get('/api/overview', wrap(async (req) => {
  const season = await getSetting('season');
  await flushLiveNews();
  const now = Date.now();
  await ensureLeagueSchedule();
  const [recent, upcoming, transfers, richest, settings, table, news, seasons, forSale, teams] = await Promise.all([
    db.prepare(`SELECT ${MATCH_COLS} FROM matches WHERE season = ? AND stage <> 'amistoso' AND played = 1 AND (live_end IS NULL OR live_end <= ?) ORDER BY COALESCE(live_end, 0) DESC, id DESC LIMIT 8`).all(season, now),
    db.prepare(`SELECT ${MATCH_COLS} FROM matches WHERE season = ? AND stage NOT IN ('amistoso', 'liga') AND (played = 0 OR live_end > ?) ORDER BY live_end IS NULL, round, id LIMIT 8`).all(season, now),
    db.prepare("SELECT * FROM transfers WHERE status = 'concluida' ORDER BY updated_at DESC, id DESC LIMIT 8").all().then(transferViews),
    db.prepare("SELECT id, name, short, emoji, color1, color2, logo_v, balance FROM teams WHERE status = 'aprovado' ORDER BY balance DESC").all(),
    settingsObj(),
    standings(season),
    db.prepare('SELECT * FROM news ORDER BY id DESC LIMIT 12').all(),
    db.prepare('SELECT * FROM seasons ORDER BY ord').all(),
    db.prepare('SELECT COUNT(*) c FROM players WHERE for_sale = 1').get(),
    teamMap(),
  ]);
  const decorate = (m) => matchOut(m, req.user, teams);
  const cur = await currentRound(season);
  return {
    settings,
    round: cur && { ...cur, matches: cur.matches.map(decorate) },
    standings: table,
    recent: recent.map(decorate),
    upcoming: upcoming.map(decorate),
    transfers,
    news,
    balances: richest,
    seasons,
    forSale: forSale.c,
  };
}));

app.get('/api/settings', wrap(() => settingsObj()));

app.get('/api/teams', wrap(async (req) => {
  const all = req.user?.is_admin && req.query.all;
  const teams = await db.prepare(`SELECT ${TEAM_COLS_T}, u.display_name owner_name,
      (SELECT COUNT(*) FROM players p WHERE p.team_id = t.id) n_players,
      (SELECT ROUND(AVG(overall),1) FROM players p WHERE p.team_id = t.id) avg_overall
      FROM teams t LEFT JOIN users u ON u.id = t.owner_id
      ${all ? '' : "WHERE t.status = 'aprovado'"} ORDER BY t.name`).all();
  const seasons = await db.prepare('SELECT * FROM seasons').all();
  return teams.map((t) => ({
    ...t, lineup: undefined,
    titles: seasons.filter((s) => s.champion === t.name).map((s) => s.edition),
    finals: seasons.filter((s) => s.runner_up === t.name).map((s) => s.edition),
  }));
}));

app.get('/api/teams/:id', wrap(async (req) => {
  const t = await getTeam(int(req.params.id));
  if (!t) fail(404, 'Time não encontrado.');
  const canManage = canManageTeam(req.user, t);
  const season = await getSetting('season');
  const [owner, players, matches, seasons, transfers, ledgerRows] = await Promise.all([
    t.owner_id ? db.prepare('SELECT id, display_name, username FROM users WHERE id = ?').get(t.owner_id) : null,
    db.prepare('SELECT * FROM players WHERE team_id = ? ORDER BY overall DESC, name').all(t.id),
    db.prepare(`SELECT ${MATCH_COLS} FROM matches WHERE season = ? AND stage <> 'amistoso' AND (home_id = ? OR away_id = ?) ORDER BY round, id`).all(season, t.id, t.id)
      .then((rows) => matchesOut(rows, req.user)),
    db.prepare('SELECT * FROM seasons ORDER BY ord').all(),
    db.prepare(`SELECT * FROM transfers WHERE status = 'concluida' AND (buyer_team_id = ? OR seller_team_id = ?)
                ORDER BY updated_at DESC LIMIT 20`).all(t.id, t.id).then(transferViews),
    canManage ? db.prepare('SELECT * FROM ledger WHERE team_id = ? ORDER BY id DESC LIMIT 50').all(t.id) : null,
  ]);
  return {
    team: { ...t, lineup: json(t.lineup, []) },
    owner: owner || null,
    players,
    matches,
    transfers,
    titles: seasons.filter((s) => s.champion === t.name).map((s) => s.edition),
    finals: seasons.filter((s) => s.runner_up === t.name).map((s) => s.edition),
    canManage,
    ledger: ledgerRows,
  };
}));

app.get('/api/players', wrap((req) => {
  const where = ["(t.status = 'aprovado' OR p.team_id IS NULL)"];
  const args = [];
  if (req.query.q) { where.push('(p.name ILIKE ? OR p.origin ILIKE ?)'); args.push(`%${req.query.q}%`, `%${req.query.q}%`); }
  if (req.query.pos) { where.push('(p.position = ? OR p.alt_positions @> jsonb_build_array(?::text))'); args.push(String(req.query.pos), String(req.query.pos)); }
  if (req.query.team === 'livre') where.push('p.team_id IS NULL');
  else if (req.query.team) { where.push('p.team_id = ?'); args.push(int(req.query.team)); }
  if (req.query.for_sale) where.push('p.for_sale = 1');
  if (req.query.min) { where.push('p.overall >= ?'); args.push(int(req.query.min, 0)); }
  const sort = { overall: 'p.overall DESC, p.name', name: 'p.name', price: 'p.asking_price IS NULL, p.asking_price, p.overall DESC' }[req.query.sort] || 'p.overall DESC, p.name';
  return db.prepare(`SELECT p.*, t.name team_name, t.short team_short, t.emoji team_emoji, t.color1 team_color1, t.color2 team_color2, t.logo_v team_logo_v
                     FROM players p LEFT JOIN teams t ON t.id = p.team_id
                     WHERE ${where.join(' AND ')} ORDER BY ${sort} LIMIT 500`).all(...args);
}));

app.get('/api/matches', wrap(async (req) => {
  const season = str(req.query.season, 10) || await getSetting('season');
  await flushLiveNews();
  if (season === await getSetting('season')) await ensureLeagueSchedule();
  const rows = await db.prepare(`SELECT ${MATCH_COLS} FROM matches WHERE season = ? AND stage <> 'amistoso' ORDER BY stage = 'liga' DESC, round, id`).all(season);
  return matchesOut(rows, req.user);
}));

app.get('/api/standings', wrap(async (req) => standings(str(req.query.season, 10) || await getSetting('season'))));
app.get('/api/seasons', wrap(() => db.prepare('SELECT * FROM seasons ORDER BY ord').all()));
app.get('/api/transfers/feed', wrap(async () =>
  transferViews(await db.prepare("SELECT * FROM transfers WHERE status = 'concluida' ORDER BY updated_at DESC, id DESC LIMIT 60").all())));

// ---------- times: criar / assumir / editar ----------
app.post('/api/teams', wrap(async (req) => {
  const u = needUser(req);
  if (await db.prepare("SELECT 1 FROM teams WHERE owner_id = ? AND status IN ('aprovado','pendente')").get(u.id)) fail(400, 'Você já tem um time (ou um pedido em análise).');
  const name = str(req.body.name, 40);
  if (name.length < 3) fail(400, 'Nome do time muito curto.');
  if (await db.prepare('SELECT 1 FROM teams WHERE lower(name) = lower(?)').get(name)) fail(400, 'Já existe um time com esse nome.');
  const short = (str(req.body.short, 3) || name.replace(/[^A-Za-zÀ-ú]/g, '').slice(0, 3)).toUpperCase();
  const bal = int(await getSetting('initial_balance'), 50);
  return db.transaction(async () => {
    const r = await db.prepare(`INSERT INTO teams (name, short, president, owner_id, color1, color2, emoji, mascot, stadium, balance, status)
                          VALUES (?,?,?,?,?,?,?,?,?,0,'pendente') RETURNING id`)
      .run(name, short, u.display_name, u.id, str(req.body.color1, 9) || '#1d4ed8', str(req.body.color2, 9) || '#ffffff',
        str(req.body.emoji, 8) || '⚽', str(req.body.mascot, 40) || null, str(req.body.stadium, 60) || null);
    await db.prepare("INSERT INTO admin_requests (type, user_id, team_id, payload) VALUES ('criar_time', ?, ?, ?)")
      .run(u.id, r.lastInsertRowid, JSON.stringify({ name, initial_balance: bal }));
    return { ok: true, id: r.lastInsertRowid };
  })();
}));

app.post('/api/teams/:id/claim', wrap(async (req) => {
  const u = needUser(req);
  const t = await getTeam(int(req.params.id));
  if (!t || t.status !== 'aprovado') fail(404, 'Time não encontrado.');
  if (t.owner_id) fail(400, 'Esse time já tem dono.');
  if (await myTeam(u.id)) fail(400, 'Você já é dono de um time.');
  if (await db.prepare("SELECT 1 FROM admin_requests WHERE type='assumir_time' AND user_id=? AND status='pendente'").get(u.id)) fail(400, 'Você já tem um pedido em análise.');
  if (u.is_admin) {
    await db.prepare('UPDATE teams SET owner_id = ? WHERE id = ?').run(u.id, t.id);
    return { ok: true, approved: true };
  }
  await db.prepare("INSERT INTO admin_requests (type, user_id, team_id, payload) VALUES ('assumir_time', ?, ?, ?)")
    .run(u.id, t.id, JSON.stringify({ team: t.name, message: str(req.body.message, 300) }));
  return { ok: true };
}));

app.put('/api/teams/:id', wrap(async (req) => {
  const t = await getTeam(int(req.params.id));
  if (!canManageTeam(req.user, t)) fail(403, 'Só o dono do time pode editar.');
  const b = req.body;
  await db.prepare(`UPDATE teams SET color1 = ?, color2 = ?, emoji = ?, mascot = ?, stadium = ?, short = ? WHERE id = ?`)
    .run(str(b.color1, 9) || t.color1, str(b.color2, 9) || t.color2, str(b.emoji, 8) || t.emoji,
      str(b.mascot, 40) || null, str(b.stadium, 60) || null, (str(b.short, 3) || t.short).toUpperCase(), t.id);
  if (req.user.is_admin && b.name && str(b.name, 40) !== t.name) {
    const nn = str(b.name, 40);
    if (await db.prepare('SELECT 1 FROM teams WHERE lower(name) = lower(?) AND id <> ?').get(nn, t.id)) fail(400, 'Nome já usado.');
    await db.transaction(async () => {
      await db.prepare('UPDATE teams SET name = ? WHERE id = ?').run(nn, t.id);
      await db.prepare('UPDATE seasons SET champion = ? WHERE champion = ?').run(nn, t.name);
      await db.prepare('UPDATE seasons SET runner_up = ? WHERE runner_up = ?').run(nn, t.name);
    })();
  }
}));

// Escudo do time: guardado no banco, servido como imagem (cache pela versão logo_v)
app.get('/api/teams/:id/logo', async (req, res) => {
  try {
    const t = await db.prepare('SELECT logo FROM teams WHERE id = ?').get(int(req.params.id));
    const m = t?.logo && /^data:(image\/(png|jpeg|webp|gif));base64,(.+)$/.exec(t.logo);
    if (!m) return res.status(404).end();
    res.setHeader('Content-Type', m[1]);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.end(Buffer.from(m[3], 'base64'));
  } catch (e) {
    console.error(e);
    res.status(500).end();
  }
});

app.put('/api/teams/:id/logo', wrap(async (req) => {
  const t = await getTeam(int(req.params.id));
  if (!canManageTeam(req.user, t)) fail(403, 'Só o dono do time (ou o admin) pode trocar o escudo.');
  const logo = req.body.logo ? String(req.body.logo) : null;
  if (logo) {
    if (!/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(logo)) fail(400, 'Imagem inválida (use PNG, JPG, WEBP ou GIF).');
    if (logo.length > 700000) fail(400, 'Imagem grande demais (máx. ~500 KB).');
  }
  await db.prepare('UPDATE teams SET logo = ?, logo_v = logo_v + 1 WHERE id = ?').run(logo, t.id);
}));

app.put('/api/teams/:id/lineup', wrap(async (req) => {
  const t = await getTeam(int(req.params.id));
  if (!canManageTeam(req.user, t)) fail(403, 'Só o dono do time pode mudar a escalação.');
  const formation = str(req.body.formation, 30);
  if (!FORMATIONS[formation]) fail(400, 'Formação inválida.');
  const size = FORMATIONS[formation].length;
  const ids = (Array.isArray(req.body.lineup) ? req.body.lineup : []).slice(0, size).map((x) => int(x));
  while (ids.length < size) ids.push(null);
  const own = new Set((await db.prepare('SELECT id FROM players WHERE team_id = ?').all(t.id)).map((r) => r.id));
  const seen = new Set();
  for (const id of ids) {
    if (id == null) continue;
    if (!own.has(id)) fail(400, 'Há jogador na escalação que não é do seu time.');
    if (seen.has(id)) fail(400, 'Jogador repetido na escalação.');
    seen.add(id);
  }
  await db.transaction(async () => {
    await db.prepare('UPDATE teams SET formation = ?, lineup = ? WHERE id = ?').run(formation, JSON.stringify(ids), t.id);
    await db.prepare('UPDATE players SET unlisted = 0 WHERE team_id = ? AND id = ANY(?::int[])').run(t.id, ids.filter(Boolean));
  })();
}));

// ---------- jogadores ----------
// Lê a lista "Nome (POS) OVER [Obra]" e devolve com atributos sorteados, para o dono conferir antes de pedir.
app.post('/api/players/parse', wrap((req) => {
  needUser(req);
  return parsePlayerLines(req.body.lines).map((p) => ({ ...cleanNewPlayer(p), requested: p.overall }));
}));

app.put('/api/players/:id', wrap(async (req) => {
  const p = await getPlayer(int(req.params.id));
  if (!p) fail(404, 'Jogador não encontrado.');
  const t = p.team_id ? await getTeam(p.team_id) : null;
  const u = needUser(req);
  if (!u.is_admin && !canManageTeam(u, t)) fail(403, 'Esse jogador não é do seu time.');
  const b = req.body;
  // posição é do admin: o dono escala improvisado (e o jogador perde overall), mas não muda a posição
  if (!u.is_admin && b.position && normPos(b.position) !== p.position) fail(403, 'Só o admin muda a posição de um jogador.');
  const upd = {
    position: u.is_admin && b.position ? normPos(b.position) : p.position,
    unlisted: b.unlisted != null ? (b.unlisted ? 1 : 0) : p.unlisted,
    for_sale: b.for_sale != null ? (b.for_sale ? 1 : 0) : p.for_sale,
    asking_price: b.asking_price !== undefined ? (b.asking_price === '' || b.asking_price == null ? null : Math.max(0, int(b.asking_price, 0))) : p.asking_price,
    image_url: b.image_url !== undefined ? (str(b.image_url, 400) || null) : p.image_url,
    name: p.name, origin: p.origin, overall: p.overall, attrs: p.attrs,
  };
  // posições extras também são do admin (o dono pede pelo elenco)
  upd.alt_positions = cleanAltPositions(u.is_admin && b.alt_positions !== undefined ? b.alt_positions : p.alt_positions, upd.position);
  // Overall = atributos ponderados pela posição. Só é recalculado quando algo que pesa nele muda.
  let attrs = p.attrs || suggestAttrs(p.position, p.overall);
  let recalc = upd.position !== p.position;
  if (u.is_admin) {
    if (b.name) upd.name = str(b.name, 80);
    if (b.origin !== undefined) upd.origin = str(b.origin, 80) || null;
    if (b.attrs && typeof b.attrs === 'object') { attrs = normalizeAttrs(b.attrs, attrs); recalc = true; }
    else if (b.overall != null && normOverall(b.overall) !== p.overall) { attrs = fitAttrs(attrs, upd.position, normOverall(b.overall)); recalc = true; }
  }
  if (recalc) { upd.attrs = attrs; upd.overall = overallFrom(attrs, upd.position); }
  // asking_price é a multa rescisória: vale mesmo sem o jogador estar à venda
  let to;
  if (u.is_admin && b.team_id !== undefined) {
    to = b.team_id === '' || b.team_id == null ? null : int(b.team_id);
    if (to !== p.team_id && to && !(await getTeam(to))) fail(400, 'Time destino inválido.');
  }
  await db.transaction(async () => {
    if (t && upd.asking_price != null && upd.asking_price !== p.asking_price && !(upd.for_sale && !p.for_sale)) await addNews('mercado', `${t.emoji} ${t.name} fixou a multa rescisória de ${p.name} (${upd.overall}) em R$ ${upd.asking_price}.`);
    if (upd.for_sale && !p.for_sale && t) await addNews('mercado', `${t.emoji} ${t.name} colocou ${p.name} (${upd.overall}) à venda${upd.asking_price != null ? ` por R$ ${upd.asking_price}` : ''}.`);
    await db.prepare(`UPDATE players SET position=?, alt_positions=?::jsonb, unlisted=?, for_sale=?, asking_price=?, image_url=?, name=?, origin=?, overall=?, attrs=?::jsonb WHERE id=?`)
      .run(upd.position, JSON.stringify(upd.alt_positions), upd.unlisted, upd.for_sale, upd.asking_price, upd.image_url, upd.name, upd.origin, upd.overall, upd.attrs ? JSON.stringify(upd.attrs) : null, p.id);
    if (upd.unlisted && p.team_id) await removeFromLineup(p.team_id, p.id);
    if (to !== undefined && to !== p.team_id) await movePlayer(p.id, to);
  })();
}));

// ---------- solicitações à administração ----------
const REQ_TYPES = ['novo_jogador', 'renovacao', 'posicoes', 'outro'];
app.post('/api/requests', wrap(async (req) => {
  const u = needUser(req);
  const t = await needMyTeam(req);
  const type = str(req.body.type, 20);
  if (!REQ_TYPES.includes(type)) fail(400, 'Tipo de solicitação inválido.');
  let payload;
  if (type === 'novo_jogador') {
    // vem com os atributos que o dono conferiu (ou sorteia agora, se mandou só as linhas)
    payload = { players: newPlayersFrom(req.body), note: str(req.body.note, 300) };
  } else if (type === 'renovacao') {
    const p = await getPlayer(int(req.body.player_id));
    if (!p || p.team_id !== t.id) fail(400, 'Escolha um jogador do seu time.');
    const to = normOverall(req.body.new_overall);
    if (!(to > p.overall)) fail(400, `O overall novo precisa ser maior que o atual (${p.overall}).`);
    const dup = await db.prepare("SELECT 1 FROM admin_requests WHERE type = 'renovacao' AND status = 'pendente' AND team_id = ? AND (payload::jsonb->>'player_id')::int = ?").get(t.id, p.id);
    if (dup) fail(400, `Já existe um pedido de aumento pendente para ${p.name}.`);
    payload = { player_id: p.id, player_name: p.name, position: p.position, from: p.overall, to, note: str(req.body.note, 300) };
  } else if (type === 'posicoes') {
    const p = await getPlayer(int(req.body.player_id));
    if (!p || p.team_id !== t.id) fail(400, 'Escolha um jogador do seu time.');
    if (p.position === 'GOL') fail(400, 'Goleiro não tem posição extra.');
    const from = cleanAltPositions(p.alt_positions, p.position);
    const to = cleanAltPositions(req.body.alt_positions, p.position);
    if (from.join() === to.join()) fail(400, `${p.name} já joga nessas posições.`);
    const dup = await db.prepare("SELECT 1 FROM admin_requests WHERE type = 'posicoes' AND status = 'pendente' AND team_id = ? AND (payload::jsonb->>'player_id')::int = ?").get(t.id, p.id);
    if (dup) fail(400, `Já existe um pedido de posições pendente para ${p.name}.`);
    payload = { player_id: p.id, player_name: p.name, position: p.position, from, to, note: str(req.body.note, 300) };
  } else {
    const text = str(req.body.note, 600);
    if (!text) fail(400, 'Escreva sua solicitação.');
    payload = { note: text };
  }
  await db.prepare('INSERT INTO admin_requests (type, user_id, team_id, payload) VALUES (?,?,?,?)').run(type, u.id, t.id, JSON.stringify(payload));
}));

// Monta as solicitações com usuário e time, com 2 consultas no total.
async function requestViews(rows) {
  if (!rows.length) return [];
  const uids = [...new Set(rows.map((r) => r.user_id).filter(Boolean))];
  const users = new Map((await db.prepare('SELECT id, display_name, username FROM users WHERE id = ANY(?::int[])').all(uids))
    .map(({ id, ...u }) => [id, u]));
  const teams = await teamMap();
  return rows.map((r) => ({ ...r, payload: json(r.payload, {}), user: users.get(r.user_id) || null, team: teamSummary(teams.get(r.team_id)) }));
}

app.get('/api/requests/mine', wrap(async (req) => {
  const u = needUser(req);
  return requestViews(await db.prepare('SELECT * FROM admin_requests WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(u.id));
}));

app.post('/api/requests/:id/cancel', wrap(async (req) => {
  const u = needUser(req);
  const r = await db.prepare('SELECT * FROM admin_requests WHERE id = ?').get(int(req.params.id));
  if (!r || r.user_id !== u.id) fail(404, 'Solicitação não encontrada.');
  if (r.status !== 'pendente') fail(400, 'Essa solicitação já foi analisada.');
  await db.transaction(async () => {
    await db.prepare("UPDATE admin_requests SET status = 'cancelada', resolved_at = datetime('now') WHERE id = ?").run(r.id);
    if (r.type === 'criar_time') await db.prepare("DELETE FROM teams WHERE id = ? AND status = 'pendente'").run(r.team_id);
  })();
}));

// ---------- transferências ----------
async function marketCheck(user) {
  if ((await getSetting('market_open')) !== '1' && !user.is_admin) fail(400, 'O mercado de transferências está fechado.');
}

app.post('/api/transfers', wrap(async (req) => {
  const u = needUser(req);
  await marketCheck(u);
  const buyer = await needMyTeam(req);
  const p = await getPlayer(int(req.body.player_id));
  if (!p) fail(404, 'Jogador não encontrado.');
  if (p.team_id === buyer.id) fail(400, 'Esse jogador já é seu.');
  const amount = Math.max(0, int(req.body.amount, 0));
  if (amount > buyer.balance) fail(400, `Você só tem R$ ${buyer.balance} Resenhais.`);
  const offer = [...new Set((req.body.offer_players || []).map((x) => int(x)).filter(Boolean))];
  for (const id of offer) {
    const op = await getPlayer(id);
    if (!op || op.team_id !== buyer.id) fail(400, 'Só dá pra oferecer jogadores do seu time.');
  }
  if (!p.team_id && offer.length) fail(400, 'Jogador sem clube: ofereça só Resenhais.');
  const seller = p.team_id ? await getTeam(p.team_id) : null;
  // Multa rescisória paga (só em Resenhais), ou agente livre: pula a etapa do dono e vai pro admin.
  const paysClause = !!seller && p.asking_price != null && amount >= p.asking_price && !offer.length;
  const autoOwner = !seller || paysClause;
  const status = autoOwner ? 'aguardando_admin' : 'aguardando_dono';
  const open = await db.prepare("SELECT id, status FROM transfers WHERE buyer_team_id = ? AND player_id = ? AND status IN ('aguardando_dono','aguardando_admin')").get(buyer.id, p.id);
  if (open) {
    // pagar a multa substitui uma proposta menor que ainda esperava o dono
    if (paysClause && open.status === 'aguardando_dono') {
      await db.prepare("UPDATE transfers SET status = 'cancelada', admin_note = 'Substituída pelo pagamento da multa', updated_at = datetime('now') WHERE id = ?").run(open.id);
    } else fail(400, 'Você já tem uma proposta aberta por esse jogador. Cancele em Negociações → Enviadas para mandar outra.');
  }
  const r = await db.prepare(`INSERT INTO transfers (buyer_team_id, seller_team_id, player_id, amount, offer_players, message, status, created_by)
                        VALUES (?,?,?,?,?,?,?,?)`)
    .run(buyer.id, seller?.id ?? null, p.id, amount, JSON.stringify(offer), str(req.body.message, 300), status, u.id);
  if (status === 'aguardando_admin' && (await getSetting('transfer_needs_admin')) !== '1') await executeTransfer(r.lastInsertRowid);
  return { ok: true, id: r.lastInsertRowid, status };
}));

app.get('/api/transfers/mine', wrap(async (req) => {
  const t = await needMyTeam(req);
  const q = async (col) => transferViews(await db.prepare(`SELECT * FROM transfers WHERE ${col} = ? ORDER BY id DESC LIMIT 60`).all(t.id));
  const [sent, received] = await Promise.all([q('buyer_team_id'), q('seller_team_id')]);
  return { team: t, sent, received };
}));

async function executeTransfer(id) {
  await db.transaction(async () => {
    // FOR UPDATE: homologar duas vezes ao mesmo tempo não executa a transferência em dobro
    const tr = await db.prepare('SELECT * FROM transfers WHERE id = ? FOR UPDATE').get(id);
    if (!tr || tr.status !== 'aguardando_admin') fail(400, 'Transferência não está aguardando homologação.');
    const p = await getPlayer(tr.player_id);
    const buyer = await db.prepare(`SELECT ${TEAM_COLS} FROM teams WHERE id = ? FOR UPDATE`).get(tr.buyer_team_id);
    if ((p.team_id ?? null) !== (tr.seller_team_id ?? null)) fail(400, `${p.name} não pertence mais ao time vendedor.`);
    if (buyer.balance < tr.amount) fail(400, `${buyer.name} não tem saldo suficiente (R$ ${buyer.balance}).`);
    const offer = json(tr.offer_players, []);
    for (const oid of offer) {
      const op = await getPlayer(oid);
      if (!op || op.team_id !== buyer.id) fail(400, 'Um dos jogadores oferecidos não está mais no time comprador.');
    }
    const seller = tr.seller_team_id ? await getTeam(tr.seller_team_id) : null;
    if (tr.amount > 0) {
      await ledger(buyer.id, -tr.amount, `Compra de ${p.name}${seller ? ` (${seller.name})` : ''}`);
      if (seller) await ledger(seller.id, tr.amount, `Venda de ${p.name} para ${buyer.name}`);
    }
    await movePlayer(p.id, buyer.id);
    for (const oid of offer) await movePlayer(oid, seller.id);
    await db.prepare("UPDATE transfers SET status = 'concluida', updated_at = datetime('now') WHERE id = ?").run(id);
    // Outras propostas abertas envolvendo esses jogadores ficam inválidas.
    const moved = [p.id, ...offer];
    for (const other of await db.prepare("SELECT * FROM transfers WHERE id <> ? AND status IN ('aguardando_dono','aguardando_admin')").all(id)) {
      const ids = [other.player_id, ...json(other.offer_players, [])];
      if (ids.some((x) => moved.includes(x))) {
        await db.prepare("UPDATE transfers SET status = 'cancelada', admin_note = 'Jogador envolvido foi transferido em outra negociação', updated_at = datetime('now') WHERE id = ?").run(other.id);
      }
    }
    const extras = [];
    for (const oid of offer) extras.push((await getPlayer(oid)).name);
    const parts = [];
    if (tr.amount) parts.push(`R$ ${tr.amount}`);
    if (extras.length) parts.push(extras.join(', '));
    await addNews('transferencia', `${buyer.emoji} ${buyer.name} contratou ${p.name} (${p.overall})${seller ? ` do ${seller.name}` : ''}${parts.length ? ` por ${parts.join(' + ')}` : ''}.`);
  })();
}

app.post('/api/transfers/:id/accept', wrap(async (req) => {
  const u = needUser(req);
  const tr = await db.prepare('SELECT * FROM transfers WHERE id = ?').get(int(req.params.id));
  if (!tr) fail(404, 'Proposta não encontrada.');
  const seller = await getTeam(tr.seller_team_id);
  if (!canManageTeam(u, seller)) fail(403, 'Só o dono do time pode aceitar.');
  const r = await db.prepare("UPDATE transfers SET status = 'aguardando_admin', updated_at = datetime('now') WHERE id = ? AND status = 'aguardando_dono'").run(tr.id);
  if (!r.changes) fail(400, 'Essa proposta não está mais aberta.');
  if ((await getSetting('transfer_needs_admin')) !== '1') await executeTransfer(tr.id);
}));

app.post('/api/transfers/:id/reject', wrap(async (req) => {
  const u = needUser(req);
  const tr = await db.prepare('SELECT * FROM transfers WHERE id = ?').get(int(req.params.id));
  if (!tr) fail(404, 'Proposta não encontrada.');
  if (!canManageTeam(u, await getTeam(tr.seller_team_id))) fail(403, 'Só o dono do time pode recusar.');
  const r = await db.prepare("UPDATE transfers SET status = 'recusada', admin_note = ?, updated_at = datetime('now') WHERE id = ? AND status = 'aguardando_dono'").run(str(req.body.note, 300) || null, tr.id);
  if (!r.changes) fail(400, 'Essa proposta não está mais aberta.');
}));

app.post('/api/transfers/:id/cancel', wrap(async (req) => {
  const u = needUser(req);
  const tr = await db.prepare('SELECT * FROM transfers WHERE id = ?').get(int(req.params.id));
  if (!tr) fail(404, 'Proposta não encontrada.');
  if (!canManageTeam(u, await getTeam(tr.buyer_team_id))) fail(403, 'Só quem fez a proposta pode cancelar.');
  const r = await db.prepare("UPDATE transfers SET status = 'cancelada', updated_at = datetime('now') WHERE id = ? AND status IN ('aguardando_dono','aguardando_admin')").run(tr.id);
  if (!r.changes) fail(400, 'Essa proposta já foi encerrada.');
}));

// ---------- ADMIN ----------
app.get('/api/admin/pending', wrap(async (req) => {
  needAdmin(req);
  const [requests, transfers, openOffers, history] = await Promise.all([
    db.prepare("SELECT * FROM admin_requests WHERE status = 'pendente' ORDER BY id").all().then(requestViews),
    db.prepare("SELECT * FROM transfers WHERE status = 'aguardando_admin' ORDER BY id").all().then(transferViews),
    db.prepare("SELECT * FROM transfers WHERE status = 'aguardando_dono' ORDER BY id DESC").all().then(transferViews),
    db.prepare("SELECT * FROM admin_requests WHERE status <> 'pendente' ORDER BY resolved_at DESC NULLS LAST LIMIT 30").all().then(requestViews),
  ]);
  return { requests, transfers, openOffers, history };
}));

app.post('/api/admin/requests/:id/:action', wrap(async (req) => {
  needAdmin(req);
  if (!['approve', 'reject'].includes(req.params.action)) fail(400, 'Ação inválida.');
  const note = str(req.body.note, 300) || null;
  await db.transaction(async () => {
    const r = await db.prepare('SELECT * FROM admin_requests WHERE id = ? FOR UPDATE').get(int(req.params.id));
    if (!r || r.status !== 'pendente') fail(404, 'Solicitação não encontrada ou já analisada.');
    const payload = json(r.payload, {});
    const t = await getTeam(r.team_id);
    const done = (status) => db.prepare("UPDATE admin_requests SET status = ?, admin_note = ?, resolved_at = datetime('now') WHERE id = ?").run(status, note, r.id);

    if (req.params.action === 'reject') {
      await done('recusada');
      if (r.type === 'criar_time') await db.prepare("UPDATE teams SET status = 'recusado', owner_id = NULL WHERE id = ?").run(r.team_id);
      return;
    }
    if (r.type === 'criar_time') {
      const bal = int(payload.initial_balance, 50);
      await db.prepare("UPDATE teams SET status = 'aprovado', balance = 0 WHERE id = ?").run(r.team_id);
      await ledger(r.team_id, bal, 'Saldo inicial');
      await addNews('info', `Novo clube na Liga Resenha: ${t.emoji} ${t.name}!`);
    } else if (r.type === 'assumir_time') {
      if (t.owner_id) fail(400, 'Esse time já tem dono.');
      if (await myTeam(r.user_id)) fail(400, 'Esse usuário já é dono de outro time.');
      const u = await db.prepare('SELECT display_name FROM users WHERE id = ?').get(r.user_id);
      await db.prepare('UPDATE teams SET owner_id = ?, president = ? WHERE id = ?').run(r.user_id, u.display_name, r.team_id);
    } else if (r.type === 'novo_jogador') {
      // O admin pode ajustar nome, posição e atributos antes de aprovar (o overall sai dos atributos).
      const list = newPlayersFrom(req.body, payload.players);
      for (const p of list) await insertPlayer(p, r.team_id);
      await addNews('contratacao', `${t.emoji} ${t.name} anuncia: ${list.map((p) => `${p.name} (${p.position} ${p.overall})`).join(', ')}.`);
    } else if (r.type === 'renovacao') {
      const p = await getPlayer(payload.player_id);
      if (!p || p.team_id !== r.team_id) fail(400, 'Jogador não está mais no time.');
      const to = req.body.overall != null ? normOverall(req.body.overall) : payload.to;
      // sobe (ou desce) os atributos que pesam na posição até chegar no overall novo
      const attrs = fitAttrs(p.attrs || suggestAttrs(p.position, p.overall), p.position, to);
      const final = overallFrom(attrs, p.position);
      await db.prepare('UPDATE players SET overall = ?, attrs = ?::jsonb WHERE id = ?').run(final, JSON.stringify(attrs), p.id);
      await addNews('contratacao', `${t.emoji} ${t.name} renovou com ${p.name}: overall ${p.overall} → ${final}.`);
    } else if (r.type === 'posicoes') {
      const p = await getPlayer(payload.player_id);
      if (!p || p.team_id !== r.team_id) fail(400, 'Jogador não está mais no time.');
      // o admin pode mudar a escolha antes de aprovar
      const alts = cleanAltPositions(req.body.alt_positions !== undefined ? req.body.alt_positions : payload.to, p.position);
      await db.prepare('UPDATE players SET alt_positions = ?::jsonb WHERE id = ?').run(JSON.stringify(alts), p.id);
      await addNews('info', alts.length ? `${t.emoji} ${p.name} (${t.name}, ${p.position}) agora também joga de ${alts.join(' e ')}.`
        : `${t.emoji} ${p.name} (${t.name}) volta a jogar só de ${p.position}.`);
    }
    await done('aprovada');
  })();
}));

app.post('/api/admin/transfers/:id/approve', wrap(async (req) => { needAdmin(req); await executeTransfer(int(req.params.id)); }));
app.post('/api/admin/transfers/:id/reject', wrap(async (req) => {
  needAdmin(req);
  const r = await db.prepare("UPDATE transfers SET status = 'vetada', admin_note = ?, updated_at = datetime('now') WHERE id = ? AND status IN ('aguardando_admin','aguardando_dono')")
    .run(str(req.body.note, 300) || null, int(req.params.id));
  if (!r.changes) fail(400, 'Transferência não está pendente.');
}));

app.post('/api/admin/teams/:id', wrap(async (req) => {
  needAdmin(req);
  const t = await getTeam(int(req.params.id));
  if (!t) fail(404, 'Time não encontrado.');
  const b = req.body;
  if (b.owner_id !== undefined) {
    const oid = b.owner_id === '' || b.owner_id == null ? null : int(b.owner_id);
    if (oid && await db.prepare("SELECT 1 FROM teams WHERE owner_id = ? AND id <> ? AND status = 'aprovado'").get(oid, t.id)) fail(400, 'Esse usuário já é dono de outro time.');
    await db.prepare('UPDATE teams SET owner_id = ? WHERE id = ?').run(oid, t.id);
  }
  if (b.president !== undefined) await db.prepare('UPDATE teams SET president = ? WHERE id = ?').run(str(b.president, 40) || null, t.id);
}));

app.delete('/api/admin/teams/:id', wrap(async (req) => {
  needAdmin(req);
  const id = int(req.params.id);
  await db.transaction(async () => {
    await db.prepare('UPDATE players SET team_id = NULL, for_sale = 0, unlisted = 0 WHERE team_id = ?').run(id);
    await db.prepare('DELETE FROM teams WHERE id = ?').run(id);
  })();
}));

app.post('/api/admin/teams/:id/balance', wrap(async (req) => {
  needAdmin(req);
  const t = await getTeam(int(req.params.id));
  if (!t) fail(404, 'Time não encontrado.');
  const amount = int(req.body.amount);
  if (!amount) fail(400, 'Informe um valor (positivo ou negativo).');
  const reason = str(req.body.reason, 120) || (amount > 0 ? 'Crédito da administração' : 'Débito da administração');
  await db.transaction(async () => {
    await ledger(t.id, amount, reason);
    if (req.body.announce) await addNews('mercado', `${t.emoji} ${t.name} ${amount > 0 ? 'recebeu' : 'pagou'} R$ ${Math.abs(amount)} — ${reason}.`);
  })();
}));

app.post('/api/admin/players', wrap(async (req) => {
  needAdmin(req);
  const teamId = req.body.team_id ? int(req.body.team_id) : null;
  if (teamId && !(await getTeam(teamId))) fail(400, 'Time inválido.');
  const list = newPlayersFrom(req.body); // atributos sorteados para o overall de cada linha
  await db.transaction(async () => { for (const p of list) await insertPlayer(p, teamId); })();
  return { ok: true, added: list.length };
}));

app.get('/api/admin/players/all', wrap((req) => {
  needAdmin(req);
  return db.prepare(`SELECT p.*, t.name team_name, t.status team_status FROM players p LEFT JOIN teams t ON t.id = p.team_id
                     ORDER BY t.name IS NULL DESC, t.name, p.overall DESC, p.name`).all();
}));

app.delete('/api/admin/players/:id', wrap(async (req) => {
  needAdmin(req);
  const p = await getPlayer(int(req.params.id));
  if (!p) fail(404, 'Jogador não encontrado.');
  await db.transaction(async () => {
    if (p.team_id) await removeFromLineup(p.team_id, p.id);
    await db.prepare("UPDATE transfers SET status = 'cancelada', admin_note = 'Jogador removido' WHERE status IN ('aguardando_dono','aguardando_admin') AND player_id = ?").run(p.id);
    await db.prepare('DELETE FROM players WHERE id = ?').run(p.id);
  })();
}));

app.get('/api/admin/settings', wrap((req) => { needAdmin(req); return settingsObj(); }));
app.get('/api/admin/schedule', wrap(async (req) => {
  needAdmin(req);
  await ensureLeagueSchedule();
  const season = await getSetting('season');
  const teams = await db.prepare(`SELECT t.id, t.name, t.short, t.emoji, t.color1, t.color2, t.logo_v,
      (SELECT COUNT(*) FROM players p WHERE p.team_id = t.id) n FROM teams t WHERE t.status = 'aprovado' ORDER BY t.name`).all();
  const started = !!(await db.prepare("SELECT 1 FROM matches WHERE season = ? AND stage = 'liga' AND played = 1").get(season));
  return { auto: (await getSetting('auto_schedule')) !== '0', started, min: MIN_SQUAD, teams };
}));
app.post('/api/admin/settings', wrap(async (req) => {
  needAdmin(req);
  const allowed = ['season', 'market_open', 'market_deadline', 'transfer_needs_admin', 'season_start', 'initial_balance', 'home_advantage', 'neutral_final', 'auto_schedule'];
  for (const k of allowed) if (req.body[k] !== undefined) await setSetting(k, str(req.body[k], 40));
  const s = str(req.body.season, 10);
  if (s) await ensureSeason(s);
}));

async function ensureSeason(ed) {
  await db.prepare('INSERT INTO seasons (edition, ord) SELECT ?, COALESCE(MAX(ord), 0) + 1 FROM seasons ON CONFLICT (edition) DO NOTHING RETURNING edition').run(ed);
}

app.get('/api/admin/users', wrap((req) => {
  needAdmin(req);
  return db.prepare(`SELECT u.id, u.username, u.display_name, u.is_admin, u.created_at, t.name team_name
                     FROM users u LEFT JOIN teams t ON t.owner_id = u.id AND t.status = 'aprovado' ORDER BY u.id`).all();
}));
app.post('/api/admin/users/:id', wrap(async (req) => {
  const me = needAdmin(req);
  const id = int(req.params.id);
  if (req.body.is_admin !== undefined) {
    if (id === me.id && !req.body.is_admin) fail(400, 'Você não pode tirar seu próprio acesso de admin.');
    await db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(req.body.is_admin ? 1 : 0, id);
  }
  if (req.body.password) {
    if (String(req.body.password).length < 6) fail(400, 'Senha muito curta.');
    await db.transaction(async () => {
      await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(String(req.body.password), 10), id);
      await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    })();
  }
}));

// Partidas
app.post('/api/admin/matches', wrap(async (req) => {
  needAdmin(req);
  const home = int(req.body.home_id), away = int(req.body.away_id);
  if (!(await getTeam(home)) || !(await getTeam(away)) || home === away) fail(400, 'Escolha dois times diferentes.');
  const stage = ['liga', 'playoff', 'quartas', 'semi', 'final'].includes(req.body.stage) ? req.body.stage : 'liga';
  await db.prepare('INSERT INTO matches (season, stage, round, home_id, away_id) VALUES (?,?,?,?,?)')
    .run(await getSetting('season'), stage, int(req.body.round, 1), home, away);
}));

app.put('/api/admin/matches/:id', wrap(async (req) => {
  needAdmin(req);
  const m = await db.prepare('SELECT * FROM matches WHERE id = ?').get(int(req.params.id));
  if (!m) fail(404, 'Partida não encontrada.');
  const hg = req.body.home_goals === '' ? null : int(req.body.home_goals);
  const ag = req.body.away_goals === '' ? null : int(req.body.away_goals);
  const played = hg != null && ag != null ? 1 : 0;
  await db.transaction(async () => {
    await db.prepare('UPDATE matches SET home_goals = ?, away_goals = ?, played = ?, events = ?, headline = ? WHERE id = ?')
      .run(hg, ag, played, str(req.body.events, 1500) || null, str(req.body.headline, 300) || null, m.id);
    if (played && !m.played) {
      const h = await getTeam(m.home_id), a = await getTeam(m.away_id);
      await addNews('resultado', `${h.emoji} ${h.name} ${hg} x ${ag} ${a.name} ${a.emoji}${req.body.headline ? ` — ${str(req.body.headline, 300)}` : ''}`);
    }
  })();
}));

// ----- Colar resultados do grupo (formato das mensagens do WhatsApp) -----
app.post('/api/admin/results/parse', wrap(async (req) => {
  needAdmin(req);
  const season = str(req.body.season, 10) || await getSetting('season');
  const teams = await db.prepare("SELECT id, name, short FROM teams WHERE status = 'aprovado'").all();
  let items = parseResults(String(req.body.text || '').slice(0, 300000), teams);
  // Narração lance a lance repete o mesmo placar várias vezes: fica só o último.
  items = items.filter((it, i) => {
    const nx = items[i + 1];
    return !(nx && it.home && it.away && nx.home && nx.away
      && [it.home.id, it.away.id].sort().join() === [nx.home.id, nx.away.id].sort().join());
  });
  const fixtures = await db.prepare("SELECT * FROM matches WHERE season = ? AND stage <> 'amistoso' ORDER BY played, round, id").all(season);
  const findFixture = (a, b) => fixtures.filter((m) => (m.home_id === a && m.away_id === b) || (m.home_id === b && m.away_id === a));
  const used = new Set();
  return items.map((it) => {
    if (!it.home || !it.away) return { ...it, status: 'time_desconhecido' };
    if (it.home.id === it.away.id) return { ...it, status: 'time_desconhecido' };
    const rows = findFixture(it.home.id, it.away.id).filter((m) => !used.has(m.id));
    const same = rows.find((m) => m.played && ((m.home_id === it.home.id && m.home_goals === it.home_goals && m.away_goals === it.away_goals)
      || (m.home_id === it.away.id && m.home_goals === it.away_goals && m.away_goals === it.home_goals)));
    if (same) { used.add(same.id); return { ...it, match_id: same.id, stage: same.stage, round: same.round, status: 'duplicado' }; }
    const open = rows.find((m) => !m.played);
    if (open) { used.add(open.id); return { ...it, match_id: open.id, stage: open.stage, round: open.round, status: 'agendado' }; }
    return { ...it, match_id: null, stage: it.agg ? 'quartas' : 'liga', round: null, status: 'novo' };
  });
}));

app.post('/api/admin/results/import', wrap(async (req) => {
  needAdmin(req);
  const season = str(req.body.season, 10) || await getSetting('season');
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  const stages = ['liga', 'playoff', 'quartas', 'semi', 'final'];
  const teams = await teamMap();
  let saved = 0;
  await db.transaction(async () => {
    for (const it of items) {
      const home = teams.get(int(it.home_id)), away = teams.get(int(it.away_id));
      if (!home || !away || home.id === away.id) continue;
      let hg = int(it.home_goals), ag = int(it.away_goals);
      if (hg == null || ag == null || hg < 0 || ag < 0) continue;
      const events = str(it.events, 1500) || null, headline = str(it.headline, 300) || null;
      const m = it.match_id ? await db.prepare('SELECT * FROM matches WHERE id = ?').get(int(it.match_id)) : null;
      if (m) {
        if (m.home_id !== home.id) [hg, ag] = [ag, hg]; // jogo agendado com mando invertido
        await db.prepare('UPDATE matches SET home_goals = ?, away_goals = ?, played = 1, events = ?, headline = ?, stage = ? WHERE id = ?')
          .run(hg, ag, events, headline, stages.includes(it.stage) ? it.stage : m.stage, m.id);
        if (m.home_id !== home.id) [hg, ag] = [ag, hg];
      } else {
        const stage = stages.includes(it.stage) ? it.stage : 'liga';
        await db.prepare('INSERT INTO matches (season, stage, round, home_id, away_id, home_goals, away_goals, played, events, headline) VALUES (?,?,?,?,?,?,?,1,?,?)')
          .run(season, stage, int(it.round), home.id, away.id, hg, ag, events, headline);
      }
      if (!m || !m.played) await addNews('resultado', `${home.emoji} ${home.name} ${hg} x ${ag} ${away.name} ${away.emoji}${headline ? ` — ${headline}` : ''}`);
      saved++;
    }
  })();
  return { ok: true, saved };
}));

// Artilharia e estatísticas tiradas das linhas de evento dos jogos.
app.get('/api/stats', wrap(async (req) => {
  const season = str(req.query.season, 10) || await getSetting('season');
  const [ms, players, teams] = await Promise.all([
    db.prepare("SELECT home_id, away_id, events, sim FROM matches WHERE season = ? AND stage <> 'amistoso' AND played = 1 AND (events IS NOT NULL OR sim IS NOT NULL) AND (live_end IS NULL OR live_end <= ?)").all(season, Date.now()),
    db.prepare('SELECT p.id, p.name, p.team_id, p.image_url FROM players p').all(),
    teamMap(),
  ]);
  const playerTeam = new Map(players.map((p) => [norm(p.name), p.team_id]));
  const acc = new Map();
  for (const m of ms) {
    if (!m.events) continue;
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
    return { name: r.name, gols: r.gols, pen: r.pen, vermelhos: r.vermelhos, amarelos: r.amarelos, lesoes: r.lesoes, team: teamSummary(teamId ? teams.get(teamId) : null) };
  });
  // o resto sai das simulações guardadas: assistências, notas, craque do jogo, defesas e jogos sem sofrer gol
  const byId = new Map(players.map((p) => [p.id, p]));
  const sp = new Map();
  for (const m of ms) {
    const sim = m.sim ? json(m.sim, null) : null;
    if (!sim?.lineups) continue;
    for (const side of ['home', 'away']) {
      const teamId = side === 'home' ? m.home_id : m.away_id;
      const conceded = sim.score?.[side === 'home' ? 'away' : 'home'] ?? 0;
      for (const p of sim.lineups[side] || []) {
        const k = typeof p.id === 'number' ? `#${p.id}` : `${side}:${norm(p.name)}`;
        if (!sp.has(k)) sp.set(k, { id: typeof p.id === 'number' ? p.id : null, name: p.name, teamId, jogos: 0, notas: 0, gols: 0, assist: 0, motm: 0, defesas: 0, semSofrer: 0, gol: false });
        const r = sp.get(k);
        r.teamId = teamId; r.jogos++; r.notas += p.rating || 0; r.gols += p.goals || 0; r.assist += p.assists || 0; r.defesas += p.saves || 0;
        // goleiro que jogou o jogo todo e não levou gol
        if (p.slot === 'GOL') { r.gol = true; if (conceded === 0 && p.starter !== false && p.subOff == null && p.red == null) r.semSofrer++; }
        if (sim.mvp && ((sim.mvp.id != null && sim.mvp.id === p.id) || (sim.mvp.id == null && sim.mvp.side === side && sim.mvp.name === p.name))) r.motm++;
      }
    }
  }
  const view = (r) => {
    const cur = r.id != null ? byId.get(r.id) : null;
    return { name: cur?.name || r.name, image_url: cur?.image_url || null, jogos: r.jogos, gols: r.gols, assist: r.assist, motm: r.motm, defesas: r.defesas, semSofrer: r.semSofrer,
      nota: r.jogos ? Math.round((r.notas / r.jogos) * 100) / 100 : null, team: teamSummary(teams.get(cur?.team_id ?? r.teamId) || null) };
  };
  const all = [...sp.values()];
  const maxJogos = all.reduce((a, r) => Math.max(a, r.jogos), 0);
  const minJogos = Math.max(1, Math.ceil(maxJogos * 0.4)); // média só de quem jogou um bom tanto
  const byName = (a, b) => a.name.localeCompare(b.name);
  return {
    artilheiros: rows.filter((r) => r.gols).sort((a, b) => b.gols - a.gols || a.name.localeCompare(b.name)).slice(0, 20),
    expulsos: rows.filter((r) => r.vermelhos).sort((a, b) => b.vermelhos - a.vermelhos).slice(0, 10),
    assistencias: all.filter((r) => r.assist).sort((a, b) => b.assist - a.assist || b.gols - a.gols || byName(a, b)).slice(0, 20).map(view),
    melhores: all.filter((r) => r.jogos >= minJogos).sort((a, b) => b.notas / b.jogos - a.notas / a.jogos || byName(a, b)).slice(0, 20).map(view),
    craques: all.filter((r) => r.motm).sort((a, b) => b.motm - a.motm || b.notas / b.jogos - a.notas / a.jogos).slice(0, 20).map(view),
    paredoes: all.filter((r) => r.gol && (r.semSofrer || r.defesas)).sort((a, b) => b.semSofrer - a.semSofrer || b.defesas - a.defesas).slice(0, 15).map(view),
    min_jogos: minJogos,
  };
}));

// ----- Simulação própria (motor em public/engine.js) -----
app.post('/api/admin/matches/:id/simulate', wrap((req) => {
  needAdmin(req);
  return simulateMatch(int(req.params.id), !!req.body.live);
}));

app.post('/api/admin/rounds/simulate', wrap(async (req) => {
  needAdmin(req);
  const season = await getSetting('season');
  const round = int(req.body.round);
  const stage = ['liga', 'playoff', 'quartas', 'semi', 'final'].includes(req.body.stage) ? req.body.stage : 'liga';
  const ms = await db.prepare('SELECT id FROM matches WHERE season = ? AND stage = ? AND played = 0' + (round ? ' AND round = ?' : '') + ' ORDER BY id')
    .all(...[season, stage, ...(round ? [round] : [])]);
  if (!ms.length) fail(400, 'Não há jogos pendentes nessa rodada/fase.');
  const start = Date.now() + 5000; // todos os jogos começam juntos
  const results = [];
  for (const m of ms) {
    try { results.push({ id: m.id, ...(await simulateMatch(m.id, !!req.body.live, start)) }); } catch (e) { results.push({ id: m.id, error: e.message }); }
  }
  return { results };
}));

app.post('/api/admin/matches/:id/unsimulate', wrap(async (req) => {
  needAdmin(req);
  await db.transaction(async () => {
    const m = await db.prepare('SELECT * FROM matches WHERE id = ? FOR UPDATE').get(int(req.params.id));
    if (!m) fail(404, 'Partida não encontrada.');
    const sim = m.sim ? json(m.sim, null) : null;
    if (sim?.prevAvail) {
      const upd = db.prepare('UPDATE players SET unavailable = ?, unavailable_reason = ? WHERE id = ?');
      for (const [id, u, r] of sim.prevAvail) await upd.run(u, r, id);
    }
    await db.prepare('UPDATE matches SET home_goals = NULL, away_goals = NULL, played = 0, events = NULL, headline = NULL, sim = NULL, seed = NULL, live_start = NULL, live_end = NULL, news_done = 1 WHERE id = ?').run(m.id);
  })();
}));

// Transmissão: durante o ao vivo só manda os lances que já "aconteceram".
app.get('/api/matches/:id/watch', wrap(async (req) => {
  await flushLiveNews();
  await kickoffFriendlies();
  const m = await db.prepare('SELECT * FROM matches WHERE id = ?').get(int(req.params.id));
  if (!m) fail(404, 'Partida não encontrada.');
  const base = matchOut({ ...m, has_sim: !!m.sim }, null, await teamMap());
  delete base.sim;
  const sim = m.sim ? json(m.sim, null) : null;
  if (!sim) return { match: base, sim: null, now: Date.now() };
  const now = Date.now();
  const live = !!(m.live_end && m.live_end > now);
  if (!live) {
    // fotos de quem jogou (aba do melhor jogador)
    const ids = ['home', 'away'].flatMap((k) => (sim.lineups?.[k] || []).map((p) => p.id)).filter((x) => typeof x === 'number');
    const photos = ids.length ? Object.fromEntries((await db.prepare('SELECT id, image_url FROM players WHERE id = ANY(?::int[]) AND image_url IS NOT NULL').all(ids)).map((p) => [p.id, p.image_url])) : {};
    return { match: { ...base, home_goals: m.home_goals, away_goals: m.away_goals, played: 1, headline: m.headline }, sim: { ...sim, prevAvail: undefined }, live: null, now, photos };
  }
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

app.delete('/api/admin/matches/:id', wrap(async (req) => { needAdmin(req); await db.prepare('DELETE FROM matches WHERE id = ?').run(int(req.params.id)); }));

// Gera turno e returno (método do círculo) para todos os times aprovados.
app.post('/api/admin/matches/generate', wrap(async (req) => {
  needAdmin(req);
  const season = await getSetting('season');
  if (await db.prepare("SELECT 1 FROM matches WHERE season = ? AND stage = 'liga'").get(season) && !req.body.force) {
    fail(400, `Já existem jogos da fase de liga na ${season}. Marque "substituir" para gerar de novo.`);
  }
  const ids = req.body.all ? (await db.prepare("SELECT id FROM teams WHERE status = 'aprovado'").all()).map((r) => r.id) : await leagueTeams();
  if (ids.length < 2) fail(400, `Precisa de pelo menos 2 times com ${MIN_SQUAD}+ jogadores.`);
  const n = await writeSchedule(season, ids, !!req.body.single);
  // tabela feita na mão: o automático não pode sortear por cima dela
  await setSetting('auto_schedule', '0');
  return { ok: true, rounds: n };
}));

const MIN_SQUAD = 11; // time entra na tabela automática quando tem um XI completo
async function leagueTeams() {
  return (await db.prepare(`SELECT t.id FROM teams t WHERE t.status = 'aprovado'
    AND (SELECT COUNT(*) FROM players p WHERE p.team_id = t.id) >= ? ORDER BY t.id`).all(MIN_SQUAD)).map((r) => r.id);
}

// Sorteia turno e returno (método do círculo) e grava, trocando os jogos da fase de liga.
async function writeSchedule(season, teamIds, single) {
  const ids = teamIds.slice();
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
  const both = single ? rounds : [...rounds, ...rounds.map((g) => g.map(([a, b]) => [b, a]))];
  // um INSERT só com todos os jogos (bem mais rápido que um por jogo num banco remoto)
  const rows = [];
  both.forEach((games, i) => games.forEach(([h, a]) => rows.push([i + 1, h, a])));
  await db.transaction(async () => {
    await db.prepare("DELETE FROM matches WHERE season = ? AND stage = 'liga'").run(season);
    await db.prepare(`INSERT INTO matches (season, stage, round, home_id, away_id)
                      SELECT ?, 'liga', r, h, a FROM unnest(?::int[], ?::int[], ?::int[]) AS x(r, h, a) RETURNING id`)
      .run(season, rows.map((x) => x[0]), rows.map((x) => x[1]), rows.map((x) => x[2]));
    await addNews('info', `Tabela da ${season} sorteada: ${teamIds.length} times, ${both.length} rodadas na fase de liga.`);
  })();
  return both.length;
}

// Tabela automática: enquanto nenhum jogo da liga foi disputado, a tabela acompanha
// os times aptos (aprovados com XI completo) e é sorteada de novo quando eles mudam.
// Depois do primeiro jogo ela congela.
async function ensureLeagueSchedule() {
  if ((await getSetting('auto_schedule')) === '0') return;
  const season = await getSetting('season');
  const want = await leagueTeams();
  const cur = await db.prepare("SELECT home_id, away_id, played FROM matches WHERE season = ? AND stage = 'liga'").all(season);
  if (cur.some((m) => m.played)) return;
  const have = [...new Set(cur.flatMap((m) => [m.home_id, m.away_id]))].sort((a, b) => a - b);
  if (want.length < 2 || have.join() === want.join()) return;
  await db.transaction(async () => {
    // só uma requisição sorteia; as outras seguem sem esperar (não seguram conexão do pool)
    const got = await db.prepare('SELECT pg_try_advisory_xact_lock(724120) AS ok').get();
    if (!got.ok) return;
    const again = await db.prepare("SELECT home_id, away_id, played FROM matches WHERE season = ? AND stage = 'liga'").all(season);
    if (again.some((m) => m.played)) return;
    const now = [...new Set(again.flatMap((m) => [m.home_id, m.away_id]))].sort((a, b) => a - b);
    if (now.join() === want.join()) return;
    await writeSchedule(season, want, false);
  })();
}

// Rodada atual: a primeira com jogo sem resultado (ou ao vivo); se acabou tudo, a última.
async function currentRound(season) {
  const ms = await db.prepare(`SELECT ${MATCH_COLS} FROM matches WHERE season = ? AND stage = 'liga' AND round IS NOT NULL ORDER BY round, id`).all(season);
  if (!ms.length) return null;
  const now = Date.now();
  const pending = ms.find((m) => !m.played || (m.live_end && m.live_end > now));
  const n = pending ? pending.round : ms[ms.length - 1].round;
  return { n, total: Math.max(...ms.map((m) => m.round)), finished: !pending, matches: ms.filter((m) => m.round === n) };
}

// ----- Amistosos: qualquer dono testa o motor sem mexer na liga -----
// Amistoso agendado (até 5 min): o jogo só é simulado na hora marcada, com a escalação salva naquele momento.
// Sem servidor rodando o tempo todo, quem abrir a lista ou a partida depois do horário dá o pontapé.
async function kickoffFriendlies() {
  const due = await db.prepare("SELECT id, live_start FROM matches WHERE stage = 'amistoso' AND played = 0 AND live_start IS NOT NULL AND live_start <= ?").all(Date.now());
  for (const m of due) {
    try { await simulateMatch(m.id, true, Number(m.live_start)); } catch (e) {
      if (e.status === 400 && /já tem resultado/.test(e.message)) continue; // outra requisição chegou antes
      await db.prepare('DELETE FROM matches WHERE id = ? AND played = 0').run(m.id); // elenco ficou insuficiente: cancela
    }
  }
}

app.get('/api/friendlies', wrap(async (req) => {
  await kickoffFriendlies();
  const rows = await db.prepare(`SELECT ${MATCH_COLS}, created_by FROM matches WHERE stage = 'amistoso' ORDER BY id DESC LIMIT 40`).all();
  const out = await matchesOut(rows, req.user);
  return out.map((m, i) => ({ ...m, mine: !!req.user && (req.user.is_admin || rows[i].created_by === req.user.id) }));
}));

app.post('/api/friendlies', wrap(async (req) => {
  if (!req.user) fail(401, 'Entre na sua conta.');
  const home = int(req.body.home_id), away = int(req.body.away_id);
  const h = await getTeam(home), a = await getTeam(away);
  if (!h || !a || home === away || h.status !== 'aprovado' || a.status !== 'aprovado') fail(400, 'Escolha dois times diferentes.');
  if (!req.user.is_admin) {
    const recent = await db.prepare("SELECT COUNT(*) c FROM matches WHERE stage = 'amistoso' AND created_by = ? AND created_at > to_char(now() AT TIME ZONE 'UTC' - interval '1 hour', 'YYYY-MM-DD HH24:MI:SS')").get(req.user.id);
    if (recent.c >= 20) fail(429, 'Calma! Máximo de 20 amistosos por hora.');
  }
  const startIn = Math.max(0, Math.min(5, int(req.body.start_in, 0) || 0)); // minutos
  if (startIn) {
    // agendado: confere já se os elencos dão jogo, mas só simula na hora (dá tempo de mexer na escalação)
    const [hs, as] = [await buildSquad(home), await buildSquad(away)];
    if (hs.players.length < 7 || as.players.length < 7) fail(400, `Elenco insuficiente: ${hs.players.length < 7 ? hs.name : as.name} precisa de pelo menos 7 jogadores disponíveis.`);
    const start = Date.now() + startIn * 60000;
    const r = await db.prepare("INSERT INTO matches (season, stage, round, home_id, away_id, created_by, live_start) VALUES (?, 'amistoso', NULL, ?, ?, ?, ?)")
      .run(await getSetting('season'), home, away, req.user.id, start);
    return { id: r.lastInsertRowid, scheduled: start };
  }
  const r = await db.prepare("INSERT INTO matches (season, stage, round, home_id, away_id, created_by) VALUES (?, 'amistoso', NULL, ?, ?, ?)")
    .run(await getSetting('season'), home, away, req.user.id);
  const id = r.lastInsertRowid;
  try {
    const res = await simulateMatch(id, !!req.body.live);
    // guarda só os 100 últimos amistosos
    await db.prepare("DELETE FROM matches WHERE stage = 'amistoso' AND id NOT IN (SELECT id FROM matches WHERE stage = 'amistoso' ORDER BY id DESC LIMIT 100)").run();
    return { id, ...res };
  } catch (e) {
    await db.prepare('DELETE FROM matches WHERE id = ?').run(id);
    throw e;
  }
}));

app.delete('/api/friendlies/:id', wrap(async (req) => {
  if (!req.user) fail(401, 'Entre na sua conta.');
  const m = await db.prepare("SELECT id, created_by FROM matches WHERE id = ? AND stage = 'amistoso'").get(int(req.params.id));
  if (!m) fail(404, 'Amistoso não encontrado.');
  if (!req.user.is_admin && m.created_by !== req.user.id) fail(403, 'Só quem marcou o amistoso pode apagar.');
  await db.prepare('DELETE FROM matches WHERE id = ?').run(m.id);
}));

// Sorteio dos playoffs: 7º ao 10º se enfrentam em 2 confrontos.
app.post('/api/admin/playoffs/draw', wrap(async (req) => {
  needAdmin(req);
  const season = await getSetting('season');
  const st = await standings(season);
  const pool = st.slice(6, 10);
  if (pool.length < 4) fail(400, 'Precisa de pelo menos 10 times na classificação.');
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const ins = db.prepare("INSERT INTO matches (season, stage, round, home_id, away_id) VALUES (?, 'playoff', 1, ?, ?)");
  await db.transaction(async () => {
    await ins.run(season, pool[0].id, pool[1].id);
    await ins.run(season, pool[2].id, pool[3].id);
    await addNews('info', `Sorteio dos playoffs: ${pool[0].name} x ${pool[1].name} e ${pool[2].name} x ${pool[3].name}.`);
  })();
  return { pairs: [[pool[0].name, pool[1].name], [pool[2].name, pool[3].name]] };
}));

// Ajustes de pontos na classificação (ex.: -3 por W.O.), sempre com motivo.
app.get('/api/admin/points', wrap(async (req) => {
  needAdmin(req);
  const season = str(req.query.season, 10) || await getSetting('season');
  const teams = await teamMap();
  const rows = await db.prepare('SELECT * FROM point_adjustments WHERE season = ? ORDER BY id DESC').all(season);
  return { season, list: rows.map((a) => ({ ...a, team: teams.get(a.team_id) || null })) };
}));
app.post('/api/admin/points', wrap(async (req) => {
  needAdmin(req);
  const t = await getTeam(int(req.body.team_id));
  if (!t) fail(400, 'Escolha o time.');
  const points = int(req.body.points);
  if (!points) fail(400, 'Informe os pontos (ex.: -3 para tirar, 2 para dar).');
  if (Math.abs(points) > 99) fail(400, 'Ajuste grande demais.');
  const reason = str(req.body.reason, 200);
  if (!reason) fail(400, 'Escreva o motivo: ele aparece na tabela.');
  const season = str(req.body.season, 10) || await getSetting('season');
  await db.transaction(async () => {
    await db.prepare('INSERT INTO point_adjustments (season, team_id, points, reason, created_by) VALUES (?,?,?,?,?)').run(season, t.id, points, reason, req.user.id);
    if (req.body.announce) {
      const n = Math.abs(points), pl = n === 1 ? 'ponto' : 'pontos';
      await addNews('info', `${t.emoji} ${t.name} ${points < 0 ? `perde ${n} ${pl}` : `ganha ${n} ${pl}`} na tabela da ${season} — ${reason}.`);
    }
  })();
}));
app.delete('/api/admin/points/:id', wrap(async (req) => {
  needAdmin(req);
  await db.prepare('DELETE FROM point_adjustments WHERE id = ?').run(int(req.params.id));
}));

app.post('/api/admin/news', wrap(async (req) => {
  needAdmin(req);
  const text = str(req.body.text, 500);
  if (!text) fail(400, 'Escreva a notícia.');
  await addNews(str(req.body.kind, 20) || 'info', text);
}));
app.delete('/api/admin/news/:id', wrap(async (req) => { needAdmin(req); await db.prepare('DELETE FROM news WHERE id = ?').run(int(req.params.id)); }));

app.put('/api/admin/seasons/:edition', wrap(async (req) => {
  needAdmin(req);
  const ed = str(req.params.edition, 10);
  await ensureSeason(ed);
  await db.prepare('UPDATE seasons SET champion = ?, runner_up = ?, host = ? WHERE edition = ?')
    .run(str(req.body.champion, 40) || null, str(req.body.runner_up, 40) || null, str(req.body.host, 60) || null, ed);
}));

app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// erro que escapou de algum middleware (ex.: banco fora do ar ao ler a sessão)
app.use((err, _req, res, _next) => {
  console.error(err);
  if (!res.headersSent) res.status(500).json({ error: 'Erro interno' });
});

// Rodando direto (npm start): prepara o banco e sobe o servidor.
// Na Vercel o arquivo é importado: o app é exportado e o banco é preparado na 1ª requisição.
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  ensureReady()
    .then(() => app.listen(PORT, () => console.log(`Liga Resenha rodando em http://localhost:${PORT}`)))
    .catch((e) => { console.error('[LR] Não consegui preparar o banco:', e.message); process.exit(1); });
}

module.exports = app;
