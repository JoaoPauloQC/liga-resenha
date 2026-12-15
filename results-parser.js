// Lê as mensagens de resultado que o admin posta no grupo do WhatsApp, no formato:
//
//   <imagem ocultada> Manchete do jogo...
//
//   ⚽️Darth Vader 1'
//   ⚽️Nanami (P) 72'
//   🟥Shadow 32'
//   🤕Jonas 59'
//
//   Bahjão 1-5 Nst
//   🏟️Bahrena
//   Agg: Bahjão 3-1 Lirabol
//   @João @Nicolas
//
// Aceita uma mensagem só ou várias coladas juntas (com ou sem o prefixo "[data] nome:").

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/\bfc\b|\bf\.c\.|\bfutebol clube\b|\besporte clube\b/g, '').replace(/[^a-z0-9]/g, '');

const PREFIX = /^\[?\d{1,2}\/\d{1,2}\/\d{2,4},? [^\]]*\]?\s*(?:-\s*)?[^:\n]{1,40}:\s?/;
const EVENT = /^\s*(⚽️|⚽|🟥|🟨|🤕|❌|🧤|🅰️)/u;
const SCORE = /^\s*(.+?)\s+(\d{1,2})\s*[-x×–]\s*(\d{1,2})\s+(.+?)\s*$/;
const isTrailing = (l) => {
  if (!l || /^(🏟|agg|@)/i.test(l)) return true;
  const letters = l.replace(/[^A-Za-zÀ-ÿ]/g, '');
  return letters.length >= 8 && letters.replace(/[^A-ZÀ-Þ]/g, '').length / letters.length > 0.7; // anúncio em CAIXA ALTA
};

function teamMatcher(teams) {
  const keys = [];
  for (const t of teams) {
    const variants = new Set([norm(t.name), norm(t.short)]);
    for (const v of variants) if (v) keys.push([v, t]);
  }
  // nomes mais longos primeiro para não confundir prefixos
  keys.sort((a, b) => b[0].length - a[0].length);
  return (raw) => {
    const n = norm(raw);
    if (!n) return null;
    const exact = keys.find(([k]) => k === n);
    if (exact) return exact[1];
    const pref = keys.find(([k]) => k.length >= 3 && (n.startsWith(k) || k.startsWith(n)) && Math.min(k.length, n.length) >= 3);
    return pref ? pref[1] : null;
  };
}

function cleanLine(l) {
  return l.replace(PREFIX, '').replace(/<imagem ocultada>|<m[ií]dia oculta>|<anexado:[^>]*>|‎/gi, '').trim();
}

function parseResults(text, teams) {
  const findTeam = teamMatcher(teams);
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const items = [];
  let block = []; // linhas desde o último placar

  const isScore = (line) => {
    const m = SCORE.exec(line);
    if (!m || EVENT.test(line) || /^agg/i.test(line)) return null;
    const home = findTeam(m[1]), away = findTeam(m[4]);
    if (!home && !away) return null;
    return { m, home, away };
  };

  for (let i = 0; i < lines.length; i++) {
    const startsMessage = PREFIX.test(lines[i]);
    const line = cleanLine(lines[i]);
    if (startsMessage && block.length && !items.pendingTrail) block = [];
    const sc = line && isScore(line);
    if (!sc) {
      if (items.pendingTrail) {
        // linhas logo depois do placar (estádio, agregado, menções) pertencem a ele
        if (!startsMessage && isTrailing(line)) {
          const last = items[items.length - 1];
          if (/^🏟/.test(line)) last.stadium = line.replace(/^🏟️?\s*/, '');
          else if (/^agg/i.test(line)) last.agg = line.replace(/^agg:?\s*/i, '');
          continue;
        }
        items.pendingTrail = false;
        block = [];
      }
      block.push(line);
      continue;
    }
    const events = block.filter((l) => EVENT.test(l));
    const firstEvent = block.findIndex((l) => EVENT.test(l));
    const headLines = (firstEvent >= 0 ? block.slice(0, firstEvent) : block).filter(Boolean);
    items.push({
      raw_home: sc.m[1].trim(), raw_away: sc.m[4].trim(),
      home: sc.home ? { id: sc.home.id, name: sc.home.name } : null,
      away: sc.away ? { id: sc.away.id, name: sc.away.name } : null,
      home_goals: +sc.m[2], away_goals: +sc.m[3],
      headline: headLines.join(' ').replace(/\s+/g, ' ').slice(0, 300),
      events: events.map((l) => l.trim()).join('\n'),
      stadium: null, agg: null,
    });
    items.pendingTrail = true;
    block = [];
  }
  delete items.pendingTrail;
  return items;
}

// Artilharia a partir das linhas de evento das partidas.
function parseEvents(eventsText) {
  const out = [];
  for (const raw of String(eventsText || '').split('\n')) {
    const l = raw.trim();
    const em = EVENT.exec(l);
    if (!em) continue;
    const rest = l.slice(em[0].trim().length).trim();
    const own = /\(\s*gc\s*\)|\bcontra\b/i.test(rest);
    const pen = /\(\s*p\s*\)|\bp[eê]nalti\b/i.test(rest);
    const name = rest.replace(/\(\s*(p|gc)\s*\)/ig, '').replace(/\d+(\s*\+\s*\d+)?\s*['’]?\s*$/, '').trim();
    const kind = { '⚽️': 'gol', '⚽': 'gol', '🟥': 'vermelho', '🟨': 'amarelo', '🤕': 'lesao', '❌': 'perdido', '🧤': 'defesa', '🅰️': 'assist' }[em[1]];
    if (name) out.push({ kind, name, own, pen });
  }
  return out;
}

module.exports = { parseResults, parseEvents, norm };
