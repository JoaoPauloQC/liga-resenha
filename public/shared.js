// Compartilhado entre servidor e navegador: posições, formações (x/y em % do campo; y=0 é o ataque) e atributos.
(function (root) {
  const POSITIONS = ['GOL', 'LD', 'ZAG', 'LE', 'VOL', 'MC', 'MEI', 'MD', 'ME', 'PD', 'PE', 'ATA'];
  const s = (pos, x, y) => ({ pos, x, y });
  const back4 = [s('GOL', 50, 91), s('LD', 86, 70), s('ZAG', 62, 76), s('ZAG', 38, 76), s('LE', 14, 70)];
  const back3 = [s('GOL', 50, 91), s('ZAG', 72, 75), s('ZAG', 50, 78), s('ZAG', 28, 75)];
  const back5 = [s('GOL', 50, 91), s('LD', 89, 64), s('ZAG', 69, 75), s('ZAG', 50, 78), s('ZAG', 31, 75), s('LE', 11, 64)];
  // O nome diz o desenho; "defensivo"/"ofensivo" troca volante por meia (o motor já pesa: VOL ajuda a defesa, MEI o ataque).
  const FORMATIONS = {
    '4-3-3': [...back4, s('MC', 68, 52), s('MC', 32, 52), s('MEI', 50, 40), s('PD', 82, 20), s('PE', 18, 20), s('ATA', 50, 11)],
    '4-3-3 defensivo': [...back4, s('VOL', 64, 58), s('VOL', 36, 58), s('MEI', 50, 40), s('PD', 82, 20), s('PE', 18, 20), s('ATA', 50, 11)],
    '4-3-3 falso 9': [...back4, s('MC', 68, 52), s('MC', 32, 52), s('MEI', 50, 40), s('PD', 82, 20), s('PE', 18, 20), s('MEI', 50, 23)],
    '4-3-3 ofensivo': [...back4, s('VOL', 50, 58), s('MEI', 67, 40), s('MEI', 33, 40), s('PD', 85, 20), s('PE', 15, 20), s('ATA', 50, 11)],
    '4-4-2': [...back4, s('MD', 86, 44), s('MC', 61, 50), s('MC', 39, 50), s('ME', 14, 44), s('ATA', 62, 14), s('ATA', 38, 14)],
    '4-4-2 ofensivo': [...back4, s('MD', 86, 40), s('MC', 60, 50), s('MEI', 40, 38), s('ME', 14, 40), s('ATA', 62, 14), s('ATA', 38, 14)],
    '4-4-2 defensivo': [...back4, s('MD', 86, 46), s('VOL', 61, 56), s('VOL', 39, 56), s('ME', 14, 46), s('ATA', 62, 14), s('ATA', 38, 14)],
    '4-1-2-1-2': [...back4, s('VOL', 50, 60), s('MC', 70, 46), s('MC', 30, 46), s('MEI', 50, 32), s('ATA', 62, 13), s('ATA', 38, 13)],
    '4-2-3-1': [...back4, s('VOL', 62, 58), s('VOL', 38, 58), s('PD', 82, 32), s('MEI', 50, 34), s('PE', 18, 32), s('ATA', 50, 11)],
    '4-2-2-2': [...back4, s('VOL', 62, 58), s('VOL', 38, 58), s('MEI', 72, 35), s('MEI', 28, 35), s('ATA', 62, 13), s('ATA', 38, 13)],
    '4-3-1-2': [...back4, s('MC', 70, 50), s('VOL', 50, 58), s('MC', 30, 50), s('MEI', 50, 34), s('ATA', 62, 13), s('ATA', 38, 13)],
    '4-4-1-1': [...back4, s('MD', 86, 46), s('MC', 61, 52), s('MC', 39, 52), s('ME', 14, 46), s('MEI', 50, 30), s('ATA', 50, 12)],
    '4-3-2-1': [...back4, s('MC', 70, 52), s('VOL', 50, 58), s('MC', 30, 52), s('MEI', 66, 32), s('MEI', 34, 32), s('ATA', 50, 12)],
    '4-1-3-2': [...back4, s('VOL', 50, 60), s('MD', 84, 42), s('MEI', 50, 40), s('ME', 16, 42), s('ATA', 62, 14), s('ATA', 38, 14)],
    '4-1-4-1': [...back4, s('VOL', 50, 60), s('MD', 86, 42), s('MC', 62, 46), s('MC', 38, 46), s('ME', 14, 42), s('ATA', 50, 12)],
    '4-5-1': [...back4, s('MD', 88, 40), s('MC', 68, 49), s('VOL', 50, 58), s('MC', 32, 49), s('ME', 12, 40), s('ATA', 50, 13)],
    '4-2-4': [...back4, s('MC', 62, 52), s('MC', 38, 52), s('PD', 85, 22), s('ATA', 60, 13), s('ATA', 40, 13), s('PE', 15, 22)],
    '3-5-2': [...back3, s('MD', 88, 46), s('VOL', 50, 58), s('MC', 67, 44), s('MC', 33, 44), s('ME', 12, 46), s('ATA', 62, 14), s('ATA', 38, 14)],
    '3-5-2 defensivo': [...back3, s('MD', 88, 48), s('VOL', 64, 58), s('VOL', 36, 58), s('MC', 50, 46), s('ME', 12, 48), s('ATA', 62, 14), s('ATA', 38, 14)],
    '3-4-3': [...back3, s('MD', 86, 48), s('MC', 61, 52), s('MC', 39, 52), s('ME', 14, 48), s('PD', 80, 20), s('ATA', 50, 12), s('PE', 20, 20)],
    '3-4-1-2': [...back3, s('MD', 88, 48), s('VOL', 61, 56), s('VOL', 39, 56), s('ME', 12, 48), s('MEI', 50, 34), s('ATA', 62, 13), s('ATA', 38, 13)],
    '3-4-2-1': [...back3, s('MD', 88, 50), s('VOL', 61, 57), s('VOL', 39, 57), s('ME', 12, 50), s('MEI', 67, 32), s('MEI', 33, 32), s('ATA', 50, 12)],
    '3-3-4': [...back3, s('VOL', 50, 58), s('MC', 70, 48), s('MC', 30, 48), s('PD', 86, 22), s('ATA', 62, 13), s('ATA', 38, 13), s('PE', 14, 22)],
    '5-3-2': [...back5, s('MC', 68, 46), s('VOL', 50, 54), s('MC', 32, 46), s('ATA', 62, 14), s('ATA', 38, 14)],
    '5-4-1': [...back5, s('MD', 86, 44), s('MC', 61, 48), s('MC', 39, 48), s('ME', 14, 44), s('ATA', 50, 13)],
    '5-2-3': [...back5, s('MC', 64, 50), s('MC', 36, 50), s('PD', 82, 22), s('ATA', 50, 12), s('PE', 18, 22)],
  };

  // Estilo de cada formação: −1 retranca … 0 equilibrado … +1 tudo pro ataque.
  // Ofensivo cria mais e se expõe mais; defensivo sofre menos, cria menos e puxa contra-ataque contra quem se lança.
  const FORMATION_STYLE = {
    '4-3-3': 0, '4-3-3 defensivo': -0.4, '4-3-3 ofensivo': 0.6, '4-3-3 falso 9': 0.3,
    '4-4-2': 0, '4-4-2 ofensivo': 0.4, '4-4-2 defensivo': -0.4, '4-1-2-1-2': 0.1,
    '4-2-3-1': 0, '4-2-2-2': 0.3, '4-3-1-2': 0.1, '4-4-1-1': -0.1, '4-3-2-1': 0, '4-1-3-2': 0.3,
    '4-1-4-1': -0.3, '4-5-1': -0.6, '4-2-4': 0.9,
    '3-5-2': 0.1, '3-5-2 defensivo': -0.3, '3-4-3': 0.5, '3-4-1-2': 0.3, '3-4-2-1': 0.3, '3-3-4': 1,
    '5-3-2': -0.5, '5-4-1': -0.9, '5-2-3': 0,
  };
  const styleOf = (f) => FORMATION_STYLE[f] ?? 0;
  const styleLabel = (v) => (v <= -0.75 ? 'Retranca' : v <= -0.25 ? 'Defensivo' : v < 0.25 ? 'Equilibrado' : v < 0.75 ? 'Ofensivo' : 'Tudo pro ataque');

  // ---------- atributos ----------
  // Todo personagem tem os 10; a tela mostra os de linha ou os de goleiro conforme a posição.
  const ATTR_LABELS = {
    chute: 'Chute', passe: 'Passe', drible: 'Drible', marcacao: 'Marcação', velocidade: 'Velocidade', fisico: 'Físico',
    catar: 'Catar', reflexo: 'Reflexo', posicionamento: 'Posicionamento', reposicao: 'Reposição',
  };
  const ATTRS = Object.keys(ATTR_LABELS);
  const OUTFIELD = ['chute', 'passe', 'drible', 'marcacao', 'velocidade', 'fisico'];
  const KEEPER = ['catar', 'reflexo', 'posicionamento', 'reposicao'];
  // Peso de cada atributo no overall de cada posição (soma 1).
  const WEIGHTS = {
    GOL: { catar: 0.4, reflexo: 0.3, posicionamento: 0.2, reposicao: 0.1 },
    ZAG: { marcacao: 0.45, fisico: 0.25, passe: 0.15, velocidade: 0.1, drible: 0.05 },
    LD: { marcacao: 0.3, velocidade: 0.25, passe: 0.2, fisico: 0.1, drible: 0.1, chute: 0.05 },
    LE: { marcacao: 0.3, velocidade: 0.25, passe: 0.2, fisico: 0.1, drible: 0.1, chute: 0.05 },
    VOL: { marcacao: 0.35, passe: 0.3, fisico: 0.2, velocidade: 0.05, drible: 0.05, chute: 0.05 },
    MC: { passe: 0.35, drible: 0.15, marcacao: 0.15, velocidade: 0.15, chute: 0.1, fisico: 0.1 },
    MEI: { passe: 0.35, drible: 0.25, chute: 0.2, velocidade: 0.1, fisico: 0.05, marcacao: 0.05 },
    MD: { velocidade: 0.25, passe: 0.25, drible: 0.25, chute: 0.1, marcacao: 0.1, fisico: 0.05 },
    ME: { velocidade: 0.25, passe: 0.25, drible: 0.25, chute: 0.1, marcacao: 0.1, fisico: 0.05 },
    PD: { drible: 0.3, velocidade: 0.25, chute: 0.25, passe: 0.15, fisico: 0.05 },
    PE: { drible: 0.3, velocidade: 0.25, chute: 0.25, passe: 0.15, fisico: 0.05 },
    ATA: { chute: 0.45, drible: 0.15, velocidade: 0.15, fisico: 0.15, passe: 0.1 },
  };
  const clampA = (v) => Math.max(1, Math.min(99, Math.round(v)));
  const attrKeys = (position) => (position === 'GOL' ? KEEPER : OUTFIELD);

  function rawOverall(attrs, position) {
    const w = WEIGHTS[position] || WEIGHTS.MC;
    let sum = 0;
    for (const k in w) sum += w[k] * (attrs[k] ?? 50);
    return sum;
  }
  const overallFrom = (attrs, position) => clampA(rawOverall(attrs, position));

  // Mexe nos atributos que pesam na posição até o overall bater com o alvo.
  function fitAttrs(attrs, position, target) {
    const out = { ...attrs };
    const w = WEIGHTS[position] || WEIGHTS.MC;
    const keys = Object.keys(w).sort((a, b) => w[b] - w[a]);
    target = clampA(target);
    for (let i = 0; i < 20; i++) {
      const d = target - rawOverall(out, position);
      if (Math.abs(d) < 0.5) break;
      for (const k of keys) out[k] = clampA(out[k] + d);
    }
    // ajuste fino, um ponto por vez, no atributo mais importante que ainda pode mexer
    for (let i = 0; i < 300 && overallFrom(out, position) !== target; i++) {
      const up = overallFrom(out, position) < target;
      const k = keys.find((x) => (up ? out[x] < 99 : out[x] > 1));
      if (!k) break;
      out[k] += up ? 1 : -1;
    }
    return out;
  }

  // Sorteia atributos coerentes com a posição e que dão exatamente o overall pedido.
  // rand: função que devolve [0,1) — Math.random no navegador, semeada no servidor.
  function suggestAttrs(position, overall, rand = Math.random) {
    const normal = () => { let u = 0, v = 0; while (!u) u = rand(); while (!v) v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const w = WEIGHTS[position] || WEIGHTS.MC;
    const target = clampA(overall);
    const a = {};
    for (const k of ATTRS) {
      if (w[k] >= 0.2) a[k] = target + 2 + normal() * 5;            // pontos fortes da posição
      else if (w[k] > 0) a[k] = target - 4 + normal() * 7;          // complementares
      else if (position === 'GOL') a[k] = target - 40 + normal() * 8; // goleiro na linha
      else if (KEEPER.includes(k)) a[k] = 15 + rand() * 20;         // jogador de linha no gol
      else a[k] = target - 18 + normal() * 8;                       // fora do perfil (ex.: chute de zagueiro)
      a[k] = clampA(a[k]);
    }
    return fitAttrs(a, position, target);
  }

  // Limpa o que veio do formulário: números inteiros de 1 a 99 em todos os atributos.
  function normalizeAttrs(input, fallback) {
    const out = {};
    for (const k of ATTRS) {
      const v = parseInt(input?.[k], 10);
      out[k] = Number.isFinite(v) ? clampA(v) : (fallback?.[k] ?? 50);
    }
    return out;
  }

  // Posições extras: até 2, sem repetir a principal; goleiro não mistura com jogador de linha.
  const MAX_ALT = 2;
  function cleanAltPositions(list, primary) {
    const arr = Array.isArray(list) ? list : typeof list === 'string' ? list.split(/[\s,/]+/) : [];
    const out = [];
    for (const x of arr) {
      const v = String(x || '').trim().toUpperCase();
      if (!POSITIONS.includes(v) || v === primary || out.includes(v) || (v === 'GOL') !== (primary === 'GOL')) continue;
      out.push(v);
      if (out.length === MAX_ALT) break;
    }
    return out;
  }

  // Aleatório com semente (para o servidor gerar sempre o mesmo resultado a partir do id).
  function seeded(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const api = {
    POSITIONS, FORMATIONS, FORMATION_STYLE, styleOf, styleLabel,
    ATTRS, ATTR_LABELS, OUTFIELD, KEEPER, WEIGHTS, attrKeys, overallFrom, fitAttrs, suggestAttrs, normalizeAttrs, seeded, MAX_ALT, cleanAltPositions,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LR = api;
})(this);
