// Motor de partidas da Liga Resenha (usado no servidor para simular e no navegador para transmitir).
// Determinístico: mesma semente + mesmas escalações = mesma partida.
(function (root) {
  // ---------- aleatoriedade com semente ----------
  function rng(seed) {
    let a = seed >>> 0;
    const next = () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const r = {
      next,
      chance: (p) => next() < p,
      int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
      pick: (arr) => arr[Math.floor(next() * arr.length)],
      normal: () => { let u = 0, v = 0; while (!u) u = next(); while (!v) v = next(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); },
      weighted: (items, w) => {
        const ws = items.map(w); const tot = ws.reduce((s, x) => s + x, 0);
        let x = next() * tot;
        for (let i = 0; i < items.length; i++) { x -= ws[i]; if (x <= 0) return items[i]; }
        return items[items.length - 1];
      },
    };
    return r;
  }
  const logistic = (x) => 1 / (1 + Math.exp(-x));
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  // ---------- posições ----------
  const GROUP = { GOL: 'G', ZAG: 'D', LD: 'D', LE: 'D', VOL: 'M', MC: 'M', MEI: 'M', MD: 'M', ME: 'M', PD: 'A', PE: 'A', ATA: 'A' };
  const NEAR = { LD: ['ZAG', 'MD', 'VOL'], LE: ['ZAG', 'ME', 'VOL'], ZAG: ['LD', 'LE', 'VOL'], VOL: ['MC', 'ZAG'], MC: ['VOL', 'MEI'], MEI: ['MC', 'ATA', 'PD', 'PE'],
    MD: ['PD', 'LD', 'MC'], ME: ['PE', 'LE', 'MC'], PD: ['PE', 'MD', 'ATA', 'MEI'], PE: ['PD', 'ME', 'ATA', 'MEI'], ATA: ['PD', 'PE', 'MEI'] };
  const ALT_LOSS = 0.5; // nas posições extras o jogador rende quase como na de origem
  // overall efetivo do jogador numa função do campo
  function effective(p, slotPos) {
    if (!slotPos || p.position === slotPos) return p.overall;
    if (Array.isArray(p.alt_positions) && p.alt_positions.includes(slotPos)) return p.overall - ALT_LOSS; // posição extra
    if (slotPos === 'GOL') return p.overall - 24;          // linha no gol: o "sem goleiro"
    if (p.position === 'GOL') return p.overall - 16;       // goleiro na linha
    if ((NEAR[slotPos] || []).includes(p.position)) return p.overall - 1.5;
    if (GROUP[p.position] === GROUP[slotPos]) return p.overall - 2.5;
    return p.overall - 4.5;
  }
  // Atributos: puxam o overall efetivo um pouco para cima ou para baixo em cada tipo de lance.
  // Ex.: atacante de overall 94 com chute 99 finaliza como ~95,75. Peso leve de propósito:
  // o overall continua mandando e a calibragem de zebras não muda na média.
  const ATTR_PULL = 0.35;
  function tilt(p, keys) {
    if (!p || !p.attrs) return 0;
    // atributos de goleiro só valem para goleiro de ofício, e os de linha só para jogador de linha
    // (o improviso já é penalizado em effective())
    if ((p.position === 'GOL') !== keys.includes('catar')) return 0;
    let s = 0, n = 0;
    for (const k of keys) if (p.attrs[k] != null) { s += p.attrs[k]; n++; }
    return n ? (s / n - p.overall) * ATTR_PULL : 0;
  }
  const skill = (p, keys) => p.eff + tilt(p, keys);
  const K_SHOT = ['chute'], K_PASS = ['passe'], K_GK = ['catar', 'reflexo'];
  const K_ATT = ['chute', 'drible', 'velocidade'], K_MID = ['passe', 'drible'], K_DEF = ['marcacao', 'fisico'];

  // peso de cada função para finalizar / dar assistência / cometer falta
  const SHOOT = { ATA: 5, PE: 3.4, PD: 3.4, MEI: 2.6, ME: 1.6, MD: 1.6, MC: 1.3, VOL: 0.6, LD: 0.5, LE: 0.5, ZAG: 0.55, GOL: 0.01 };
  const ASSIST = { MEI: 4, PE: 3, PD: 3, MC: 2.6, ME: 2.4, MD: 2.4, ATA: 1.8, LD: 1.4, LE: 1.4, VOL: 1.1, ZAG: 0.4, GOL: 0.1 };
  const FOUL = { ZAG: 3, VOL: 3, LD: 2, LE: 2, MC: 1.6, MD: 1, ME: 1, MEI: 0.8, PD: 0.8, PE: 0.8, ATA: 0.9, GOL: 0.2 };

  // ---------- narração ----------
  const T = {
    kickoff: ['Bola rolando! Começa {home} x {away}.', 'Apita o árbitro e a bola rola: {home} x {away}!', 'Tudo pronto, começa o jogo: {home} x {away}.'],
    build: ['{team} troca passes com paciência no meio-campo.', '{p} tenta a jogada individual, mas a defesa corta.', '{team} pressiona a saída de bola.',
      '{p} lança longo, a bola sai pela linha de fundo.', 'Jogo truncado, muita disputa no meio.', '{p} recupera a bola e o {team} sobe.',
      '{team} gira a bola de um lado pro outro procurando espaço.', '{p} tenta o passe em profundidade, mas a zaga intercepta.'],
    offTarget: ['{p} arrisca de longe... pra fora!', '{p} cabeceia por cima do travessão.', '{p} bate cruzado e a bola passa raspando a trave!', '{p} finaliza, mas pega mal na bola. Tiro de meta.', '{p} chuta mascado, sem perigo.'],
    blocked: ['{p} chuta e a zaga bloqueia!', 'A defesa trava o chute de {p} na hora certa.'],
    saved: ['{p} bate firme, mas {gk} segura.', '{gk} defende o chute de {p} sem dar rebote.', '{p} finaliza no canto e {gk} espalma para escanteio.'],
    bigSave: ['DEFESAÇA DE {GK}! {p} soltou a bomba e o goleiro voou!', 'QUE DEFESA! {gk} salva o {defteam} no chute à queima-roupa de {p}!', '{gk} FAZ MILAGRE! {p} já comemorava!'],
    woodwork: ['NA TRAVE! {p} acerta o poste e a bola não entra!', 'NO TRAVESSÃO! O chute de {p} explode no travessão!'],
    miss: ['INACREDITÁVEL! {p} perde gol feito, cara a cara com {gk}!', 'COMO NÃO ENTROU?! {p} chuta em cima de {gk} com o gol aberto!', '{p} tinha tudo pra marcar e manda pra fora! Que chance!'],
    goal: ['GOOOOOOL DO {TEAM}! {p}{assist}!', 'É GOL! {p} balança a rede pro {team}{assist}!', 'GOOOOL! {p} não perdoa{assist}! Explode a torcida do {team}!', 'GOLAÇO! {p} acerta um chute indefensável{assist}!'],
    goalLate: ['NO APAGAR DAS LUZES! GOOOOL DO {TEAM}! {p}{assist}!', 'AOS {min}, GOOOOOL! {p} marca pro {team}{assist}!'],
    ownGoal: ['GOL CONTRA! {p} desvia pro próprio gol e o {team} agradece!', 'Que azar! {p} tenta cortar e manda contra a própria meta!'],
    penaltyAward: ['PÊNALTI! {f} derruba {p} dentro da área!', 'PÊNALTI PARA O {TEAM}! {f} chega atrasado em {p}!'],
    penGoal: ['{p} bate... GOOOOL! Converte o pênalti!', '{p} desloca {gk} e marca de pênalti!'],
    penSaved: ['{p} bate... {GK} DEFENDE O PÊNALTI!', 'PEGOU! {gk} adivinha o canto e para a cobrança de {p}!'],
    penMiss: ['{p} bate... PRA FORA! Desperdiça o pênalti!'],
    yellow: ['Cartão amarelo para {p}, que chegou forte.', '{p} leva amarelo por falta dura.', 'Amarelo para {p}, que reclamou demais.'],
    secondYellow: ['SEGUNDO AMARELO! {p} está EXPULSO! O {team} fica com um a menos!'],
    red: ['VERMELHO DIRETO! {p} entra com tudo e é expulso!', 'EXPULSO! {p} perde a cabeça e recebe o vermelho!'],
    injury: ['{p} sente a lesão e não tem condições de continuar.', '{p} cai no gramado sentindo dores... vai ter que sair.'],
    injuryNoSub: ['{p} se machuca, mas o {team} não tem mais substituições. Fica com um a menos.'],
    sub: ['Substituição no {team}: sai {out}, entra {in}.'],
    half: ['Fim do primeiro tempo: {home} {h} x {a} {away}.'],
    second: ['Começa o segundo tempo!'],
    added: ['Placa levantada: mais {n} minutos de acréscimo.'],
    end: ['FIM DE JOGO! {home} {h} x {a} {away}.'],
    shootout: ['Empate no agregado! A decisão vai para os pênaltis!'],
  };
  // Como a chance foi construída (estilo Haxball: cada gol nasce de um jeito).
  // Frase de construção + desfecho; {c} = quem criou (assistência, cruzamento, cobrança).
  const PLAY = {
    troca: { w: 1.0, lead: ['{team} troca passes até a entrada da área, {p} recebe e bate', 'Tabela rápida do {team}: {c} devolve e {p} finaliza'], goal: ['GOOOOL DO {TEAM}! Troca de passes envolvente e {p} só completa{assist}!', 'GOOOOL! Tabelinha entre {c} e {p}, que bate firme pro fundo da rede!'], needC: false },
    ponta: { w: 0.9, lead: ['{c} vai à linha de fundo e cruza, {p} cabeceia', '{c} cruza da ponta, {p} sobe no meio da zaga'], goal: ['GOOOOL! {c} vai à linha de fundo, cruza na medida e {p} cabeceia pro gol!', 'GOOOOL DE CABEÇA! Cruzamento de {c} e {p} sobe mais que todo mundo!'], needC: true },
    contra: { w: 0.55, lead: ['Contra-ataque do {team}! {p} sai em velocidade e bate', 'O {team} rouba no meio e puxa o contra-ataque, {p} finaliza'], goal: ['GOOOOL DE CONTRA-ATAQUE! O {team} rouba, sai em velocidade e {p} finaliza{assist}!', 'GOOOOL! Contra-ataque fulminante e {p} não perdoa{assist}!'], needC: false },
    longe: { w: 0.5, lead: ['{p} arrisca de fora da área', '{p} solta a bomba de longe'], goal: ['GOLAÇO DE FORA DA ÁREA! {p} solta a bomba e a bola morre no ângulo!', 'QUE PANCADA! {p} arrisca de longe e acerta um chute indefensável{assist}!'], needC: false, far: true },
    individual: { w: 0.45, lead: ['{p} passa pelo marcador e chuta', '{p} dribla dois e finaliza'], goal: ['QUE JOGADA! {p} passa por dois marcadores e bate pro gol!', 'GOOOOL! {p} parte pra cima, deixa a zaga no chão e marca!'], needC: false, solo: true },
    lancamento: { w: 0.45, lead: ['{c} lança nas costas da zaga, {p} domina e finaliza', 'Bola longa de {c}, {p} ganha na corrida e bate'], goal: ['GOOOOL! {c} lança nas costas da zaga e {p} toca na saída do goleiro!', 'GOOOOL! Lançamento de {c} e {p} ganha na corrida pra marcar!'], needC: true },
    escanteio: { w: 0.4, lead: ['Escanteio cobrado por {c}, {p} sobe e cabeceia', '{c} cobra o escanteio e {p} desvia'], goal: ['GOOOOL DE ESCANTEIO! {c} cobra e {p} sobe mais que todo mundo!', 'GOOOOL! Na cobrança de escanteio de {c}, {p} testa firme!'], needC: true, corner: true },
    falta: { w: 0.16, lead: ['Falta perigosa: {p} cobra direto', '{p} bate a falta por cima da barreira'], goal: ['GOLAÇO DE FALTA! {p} bate por cima da barreira e não dá chance!', 'GOOOOL DE FALTA! {p} coloca a bola onde o goleiro não alcança!'], needC: false, far: true, solo: true },
    rebote: { w: 0.25, lead: ['Bate-rebate na área, {p} pega a sobra e chuta'], goal: ['GOOOOL! O goleiro solta o rebote e {p} aproveita!', 'GOOOOL! Bate-rebate na área e {p} empurra pras redes!'], needC: false, solo: true },
  };
  const OUT = {
    save: [', mas {gk} defende.', ' — {gk} segura firme.', ', {gk} espalma.'],
    bigSave: [' — DEFESAÇA DE {GK}!', ' — QUE DEFESA DE {GK}!'],
    blocked: [', mas a zaga trava!', ', mas o zagueiro se joga na frente!'],
    blockedWall: [' e a bola explode na barreira!'],
    off: [' pra fora.', ' por cima do gol.', ' e a bola passa raspando a trave!'],
    miss: [' — E PERDE GOL FEITO!', ' — COMO NÃO ENTROU?!'],
    woodwork: [' — NA TRAVE!', ' — NO TRAVESSÃO!'],
  };
  const RESTART = {
    lateral: ['Lateral para o {team}.', 'Bola pela lateral: é do {team}.'],
    falta: ['Falta de {f} em {p}. Bola parada para o {team}.', '{f} para {p} com falta. Cobrança para o {team}.'],
    escanteio: ['Escanteio para o {team}.', 'A bola desvia e sai: escanteio para o {team}.'],
  };
  const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? ''));

  // ---------- montagem dos times ----------
  function prepTeam(t, side) {
    const starters = t.players.slice(0, 11).map((p) => ({ ...p, slot: p.slotPos || p.position }));
    // sem goleiro escalado? o pior da linha vai pro gol
    if (!starters.some((p) => p.slot === 'GOL') && starters.length) {
      const worst = starters.slice().sort((a, b) => a.overall - b.overall)[0];
      worst.slot = 'GOL';
    }
    starters.forEach((p) => { p.eff = effective(p, p.slot); p.yc = 0; p.on = true; p.rating = 6.5; p.goals = 0; p.assists = 0; p.saves = 0; });
    const bench = (t.bench || []).map((p) => ({ ...p, slot: p.position, eff: p.overall, yc: 0, on: false, rating: 6.5, goals: 0, assists: 0, saves: 0 }));
    return { side, name: t.name, short: t.short || t.name, field: starters, bench, used: [], subs: 0, reds: 0, form: 0, all: [...starters, ...bench] };
  }
  function lines(team) {
    const f = team.field.filter((p) => p.on);
    const avg = (arr, def) => (arr.length ? arr.reduce((s, x) => s + x[1] * x[0].eff, 0) / arr.reduce((s, x) => s + x[1], 0) : def);
    const base = f.length ? f.reduce((s, p) => s + p.eff, 0) / f.length : 80;
    const w = (p, map) => map[GROUP[p.slot]] || 0;
    // cada linha usa os atributos que importam pra ela (ataque: chute/drible/velocidade; meio: passe/drible; defesa: marcação/físico)
    const withTilt = (keys) => (x) => [{ eff: x[0].eff + tilt(x[0], keys) }, x[1]];
    const att = avg(f.map((p) => [p, w(p, { A: 1, M: p.slot === 'MEI' ? 0.7 : 0.25 })]).filter((x) => x[1]).map(withTilt(K_ATT)), base);
    const mid = avg(f.map((p) => [p, w(p, { M: 1, A: 0.3, D: p.slot === 'VOL' ? 0.6 : 0.2 })]).filter((x) => x[1]).map(withTilt(K_MID)), base);
    const def = avg(f.map((p) => [p, w(p, { D: 1, M: p.slot === 'VOL' ? 0.8 : 0.2 })]).filter((x) => x[1]).map(withTilt(K_DEF)), base);
    const gkP = f.find((p) => p.slot === 'GOL');
    const missing = 11 - f.length; // expulsões/lesões sem reposição
    const pen = missing * 1.8;
    return { att: att + team.form - pen, mid: mid + team.form - pen, def: def + team.form - pen, gk: gkP ? skill(gkP, K_GK) + team.form * 0.5 : 60, gkP };
  }

  // ---------- simulação ----------
  function simulate(opts) {
    const R = rng(opts.seed || 1);
    // Sequência separada só para o "como" (tipo de jogada, bolas paradas, frases):
    // não consome a sequência do resultado, então placares e calibragem não mudam.
    const P = rng((((opts.seed || 1) ^ 0x5bd1e995) >>> 0) || 7);
    const H = prepTeam(opts.home, 'home'), A = prepTeam(opts.away, 'away');
    const teams = { home: H, away: A };
    // forma do dia: o que permite zebra. Desvio ~1 ponto de overall.
    H.form = R.normal() * 1.25 + (opts.homeAdvantage ?? 0.3);
    A.form = R.normal() * 1.25;
    // estilo da formação (−1 retranca … +1 tudo pro ataque); 0 = equilibrado, igual ao motor antigo
    H.off = clamp(+opts.home.style || 0, -1, 1); A.off = clamp(+opts.away.style || 0, -1, 1);
    const score = { home: 0, away: 0 };
    const stats = { home: { shots: 0, onTarget: 0, poss: 0, corners: 0, fouls: 0, yellows: 0, reds: 0, saves: 0 }, away: { shots: 0, onTarget: 0, poss: 0, corners: 0, fouls: 0, yellows: 0, reds: 0, saves: 0 } };
    const events = [];
    const injuries = [], suspensions = [];
    let momentum = 0; // -1..1 (positivo = mandante)
    const fmtMin = (m, add) => (add ? `${m}+${add}'` : `${m}'`);
    const push = (e) => { events.push({ ...e, score: [score.home, score.away] }); };
    const vars = () => ({ home: H.name, away: A.name, h: score.home, a: score.away });
    const other = (s) => (s === 'home' ? 'away' : 'home');

    const onField = (t) => t.field.filter((p) => p.on);
    const pickShooter = (t) => R.weighted(onField(t), (p) => (SHOOT[p.slot] || 1) * Math.exp((skill(p, K_SHOT) - 92) * 0.12));
    const pickAssist = (t, shooter) => { const c = onField(t).filter((p) => p !== shooter); return c.length ? R.weighted(c, (p) => (ASSIST[p.slot] || 1) * Math.exp((skill(p, K_PASS) - 92) * 0.1)) : null; };
    const pickFouler = (t) => R.weighted(onField(t), (p) => (FOUL[p.slot] || 1) * (p.yc ? 0.45 : 1)); // amarelado se cuida

    // tipo de jogada coerente com o lance: chance clara não sai de longe; com assistência
    // vale cruzamento/lançamento/escanteio, sem assistência a jogada é individual
    function choosePlay(att, defT, shooter, assist, minute, { big = false, blocked = false } = {}) {
      const kinds = Object.keys(PLAY).filter((k) => {
        const pl = PLAY[k];
        if (pl.needC && !assist) return false;
        if (pl.solo && assist && k !== 'falta') return false;
        if (k === 'falta' && assist) return false;
        if (big && pl.far) return false;
        if (blocked && k === 'rebote') return false;
        return true;
      });
      const g = GROUP[shooter.slot];
      const losingDef = score[defT.side] < score[att.side] && minute > 55; // quem perde se lança e toma contra-ataque
      const play = P.weighted(kinds, (k) => {
        let w = PLAY[k].w;
        if (k === 'longe') w *= g === 'M' ? 1.6 : g === 'A' ? 0.6 : 1;
        if (k === 'escanteio' || k === 'ponta') w *= g === 'D' ? 2.2 : shooter.slot === 'ATA' ? 1.4 : 1;
        if (k === 'individual') w *= Math.exp(((shooter.attrs?.drible ?? shooter.overall) - shooter.overall) * 0.08);
        if (k === 'contra') w *= losingDef ? 2 : 1;
        if (k === 'troca') w *= assist && GROUP[assist.slot] === 'M' ? 1.3 : 1;
        return w;
      });
      return play;
    }
    function playVars(att, defT, shooter, assist, gk) {
      return { team: att.name, TEAM: att.name.toUpperCase(), p: shooter.name, c: assist?.name || '', gk: gk?.name || 'o goleiro', GK: (gk?.name || 'o goleiro').toUpperCase(), assist: assist ? `, passe de ${assist.name}` : '' };
    }
    // frase que cita quem deu o passe ({c}) só entra quando teve passe
    const pickT = (list, v) => { const ok = v.c ? list : list.filter((t) => !t.includes('{c}')); return P.pick(ok.length ? ok : list); };
    const leadText = (play, v) => fill(pickT(PLAY[play].lead, v), v);

    function doSub(t, out, minute, add, reason) {
      if (t.subs >= 5) return null;
      const avail = t.bench.filter((p) => !t.used.includes(p));
      if (!avail.length) return null;
      const want = out.slot;
      const inn = avail.slice().sort((a, b) => effective(b, want) - effective(a, want))[0];
      t.used.push(inn); t.subs++;
      out.on = false; out.subbedOff = minute;
      inn.on = true; inn.slot = want; inn.eff = effective(inn, want); inn.subbedOn = minute;
      t.field.push(inn);
      push({ min: minute, add, side: t.side, type: 'sub', text: fill(R.pick(T.sub), { team: t.name, out: out.name, in: inn.name }), out: out.name, in: inn.name, reason });
      return inn;
    }

    function goal(att, defT, shooter, assist, minute, add, kind, play) {
      score[att.side]++;
      shooter.goals++; shooter.rating += 1.1;
      if (assist) { assist.assists++; assist.rating += 0.6; }
      const gk = lines(defT).gkP; if (gk) gk.rating -= 0.35;
      onField(defT).filter((p) => GROUP[p.slot] === 'D').forEach((p) => { p.rating -= 0.1; });
      momentum += att.side === 'home' ? 0.25 : -0.25;
      const late = minute >= 85;
      const isLate = kind !== 'pen' && late && R.chance(0.6);
      const pool = kind === 'pen' ? T.penGoal : isLate ? T.goalLate : T.goal;
      let text = fill(R.pick(pool), { TEAM: att.name.toUpperCase(), team: att.name, p: shooter.name, gk: gk?.name || 'o goleiro', min: fmtMin(minute, add), assist: assist ? `, assistência de ${assist.name}` : '' });
      if (play) {
        { const v = playVars(att, defT, shooter, assist, gk); text = fill(pickT(PLAY[play].goal, v), v); }
        if (isLate) text = `AOS ${fmtMin(minute, add)}! ${text}`;
      }
      push({ min: minute, add, side: att.side, type: 'goal', important: true, player: shooter.name, assist: assist?.name, pen: kind === 'pen', play, by: assist?.name,
        text });
    }

    function card(t, p, minute, add, straight) {
      const s = stats[t.side];
      if (straight || p.yc === 1) {
        p.on = false; p.sentOff = minute; t.reds++; s.reds++; p.rating -= 2;
        if (!straight) { p.yc = 2; s.yellows++; }
        suspensions.push({ id: p.id, name: p.name, side: t.side, matches: straight && R.chance(0.3) ? 2 : 1 });
        momentum += t.side === 'home' ? -0.2 : 0.2;
        push({ min: minute, add, side: t.side, type: 'red', important: true, player: p.name,
          text: fill(R.pick(straight ? T.red : T.secondYellow), { p: p.name, team: t.name }) });
      } else {
        p.yc = 1; s.yellows++; p.rating -= 0.3;
        push({ min: minute, add, side: t.side, type: 'yellow', player: p.name, text: fill(R.pick(T.yellow), { p: p.name }) });
      }
    }

    function attack(att, minute, add) {
      const defT = teams[other(att.side)];
      const La = lines(att), Ld = lines(defT);
      const losing = score[att.side] < score[defT.side];
      const urgency = minute > 60 && losing ? 0.35 : 0;
      // chegar com perigo depende do ataque contra a defesa
      // estilo: quem joga pra frente chega mais, e quem se lança deixa espaço atrás (o adversário também chega mais)
      const danger = logistic(-0.25 + 0.16 * (La.att - Ld.def) + urgency * 0.5 + 0.24 * (att.off + defT.off));
      if (!R.chance(danger)) {
        if (R.chance(0.16)) push({ min: minute, add, side: att.side, type: 'info', text: fill(R.pick(T.build), { team: att.name, p: pickShooter(att).name }) });
        return;
      }
      // pênalti
      if (R.chance(0.022)) {
        const victim = pickShooter(att), fouler = pickFouler(defT);
        stats[defT.side].fouls++;
        push({ min: minute, add, side: att.side, type: 'penalty', important: true, text: fill(R.pick(T.penaltyAward), { TEAM: att.name.toUpperCase(), f: fouler.name, p: victim.name }) });
        if (R.chance(0.18)) card(defT, fouler, minute, add, R.chance(0.15));
        const taker = onField(att).slice().sort((a, b) => (SHOOT[b.slot] * skill(b, K_SHOT)) - (SHOOT[a.slot] * skill(a, K_SHOT)))[0];
        const gk = lines(defT).gkP;
        stats[att.side].shots++;
        const pGoal = clamp(0.78 + 0.02 * (skill(taker, K_SHOT) - (gk ? skill(gk, K_GK) : 60)), 0.6, 0.95);
        if (R.chance(pGoal)) { stats[att.side].onTarget++; goal(att, defT, taker, null, minute, add, 'pen'); }
        else if (gk && R.chance(0.7)) { stats[att.side].onTarget++; stats[defT.side].saves++; gk.saves++; gk.rating += 0.8; taker.rating -= 0.5;
          push({ min: minute, add, side: defT.side, type: 'penSave', important: true, text: fill(R.pick(T.penSaved), { p: taker.name, gk: gk.name, GK: gk.name.toUpperCase() }) }); }
        else { taker.rating -= 0.6; push({ min: minute, add, side: att.side, type: 'penMiss', important: true, text: fill(R.pick(T.penMiss), { p: taker.name }) }); }
        return;
      }
      const shooter = pickShooter(att);
      const assist = R.chance(0.72) ? pickAssist(att, shooter) : null;
      // contra-ataque: time fechado pega o adversário que se lançou desarrumado (chance clara)
      const big = R.chance(0.17 + urgency * 0.1 + (att.off < 0 && defT.off > 0 ? 0.12 * -att.off * defT.off : 0));
      stats[att.side].shots++;
      const gkP = Ld.gkP;
      // descreve a jogada: construção + desfecho (a sequência R continua sendo consumida igual)
      const described = (base, out, opt) => {
        const play = choosePlay(att, defT, shooter, assist, minute, opt);
        if (play === 'escanteio') stats[att.side].corners++;
        const v = playVars(att, defT, shooter, assist, gkP);
        const pool = out === 'blocked' && play === 'falta' ? OUT.blockedWall : OUT[out];
        return { play, by: assist?.name, player: shooter.name, text: leadText(play, v) + fill(P.pick(pool), v), base };
      };
      if (!big && R.chance(0.22)) { const base = R.pick(T.blocked); const d = described(base, 'blocked', { blocked: true }); push({ min: minute, add, side: att.side, type: 'shot', blocked: true, play: d.play, by: d.by, player: d.player, text: d.text }); return; }
      const onTarget = R.chance(big ? 0.58 : 0.4);
      const gk = Ld.gkP;
      const gkEff = Ld.gk;
      if (!onTarget) {
        if (R.chance(0.08)) { R.pick(T.woodwork); const d = described(null, 'woodwork', { big }); push({ min: minute, add, side: att.side, type: 'woodwork', important: true, play: d.play, by: d.by, player: d.player, text: d.text }); return; }
        if (big) { shooter.rating -= 0.35; R.pick(T.miss); const d = described(null, 'miss', { big: true }); push({ min: minute, add, side: att.side, type: 'miss', important: true, play: d.play, by: d.by, player: d.player, text: d.text }); }
        else if (R.chance(0.5)) { R.pick(T.offTarget); const d = described(null, 'off', {}); push({ min: minute, add, side: att.side, type: 'shot', off: true, play: d.play, by: d.by, player: d.player, text: d.text }); }
        return;
      }
      stats[att.side].onTarget++;
      if (R.chance(0.012)) { // gol contra raro
        const og = R.pick(onField(defT).filter((p) => GROUP[p.slot] === 'D') .concat(onField(defT)).slice(0, 6));
        score[att.side]++; og.rating -= 0.8;
        push({ min: minute, add, side: att.side, type: 'goal', own: true, important: true, player: og.name, text: fill(R.pick(T.ownGoal), { p: og.name, team: att.name }) });
        return;
      }
      const pGoal = clamp((big ? 0.56 : 0.31) * Math.exp(0.075 * (skill(shooter, K_SHOT) + att.form - gkEff)), 0.08, 0.85);
      if (R.chance(pGoal)) { goal(att, defT, shooter, assist, minute, add, null, choosePlay(att, defT, shooter, assist, minute, { big })); if (PLAY[events[events.length - 1].play]?.corner) stats[att.side].corners++; return; }
      stats[defT.side].saves++;
      if (gk) { gk.saves++; gk.rating += big ? 0.45 : 0.15; }
      const toCorner = R.chance(0.35);
      if (toCorner) stats[att.side].corners++;
      const v = { p: shooter.name, gk: gk?.name || 'o zagueiro', GK: (gk?.name || 'o zagueiro').toUpperCase(), defteam: defT.name };
      R.pick(big ? T.bigSave : T.saved);
      const d = described(null, big ? 'bigSave' : 'save', { big });
      push({ min: minute, add, side: att.side, type: 'save', important: big || undefined, play: d.play, by: d.by, player: d.player, corner: toCorner || undefined, text: d.text });
      if (toCorner) push({ min: minute, add, side: att.side, type: 'restart', kind: 'escanteio', text: fill(P.pick(RESTART.escanteio), { team: att.name }) });
    }

    function minuteTick(minute, add) {
      // posse
      const LH = lines(H), LA = lines(A);
      const pHome = clamp(logistic(0.2 * (LH.mid - LA.mid) + momentum * 0.4 + (minute > 60 ? (score.away - score.home) * 0.12 : 0)), 0.2, 0.8);
      stats.home.poss += pHome; stats.away.poss += 1 - pHome;
      momentum = clamp(momentum * 0.93 + R.normal() * 0.05, -1, 1);
      // ataques (jogo mais aberto no fim quando alguém está perdendo)
      const open = minute > 70 && score.home !== score.away ? 0.06 : 0;
      const before = events.length;
      // dois times abertos = jogo lá e cá; dois fechados = jogo truncado
      if (R.chance((0.36 + open) * (1 + 0.1 * (H.off + A.off)))) attack(R.chance(pHome) ? H : A, minute, add);
      // faltas e cartões
      for (const t of [H, A]) {
        if (R.chance(0.13)) {
          stats[t.side].fouls++;
          const f = pickFouler(t);
          if (R.chance(f.yc ? 0.07 : 0.12)) card(t, f, minute, add, R.chance(0.015));
          // falta sem cartão: às vezes vira lance de bola parada na transmissão
          else if (events.length === before && P.chance(0.45)) {
            const kickT = teams[other(t.side)];
            const victim = P.pick(onField(kickT).filter((x) => x.slot !== 'GOL'));
            if (victim) push({ min: minute, add, side: kickT.side, type: 'restart', kind: 'falta', at: P.int(25, 80), fouler: f.name, player: victim.name,
              text: fill(P.pick(RESTART.falta), { f: f.name, p: victim.name, team: kickT.name }) });
          }
        }
        // lesões
        if (R.chance(0.0022)) {
          const p = R.pick(onField(t).filter((x) => x.slot !== 'GOL').concat(onField(t)).slice(0, 10));
          if (p) {
            p.injured = true; p.rating -= 0.2;
            injuries.push({ id: p.id, name: p.name, side: t.side, matches: R.int(1, 4) });
            push({ min: minute, add, side: t.side, type: 'injury', player: p.name, text: fill(R.pick(T.injury), { p: p.name }) });
            if (!doSub(t, p, minute, add, 'lesão')) { p.on = false; push({ min: minute, add, side: t.side, type: 'info', text: fill(T.injuryNoSub[0], { p: p.name, team: t.name }) }); }
          }
        }
      }
      // lateral (só em minuto sem outro lance, para não atropelar a jogada na transmissão)
      if (events.length === before && P.chance(0.16)) {
        const t = P.chance(pHome) ? H : A;
        push({ min: minute, add, side: t.side, type: 'restart', kind: 'lateral', quiet: true, text: fill(P.pick(RESTART.lateral), { team: t.name }) });
      } else if (events.length === before && P.chance(0.04)) {
        const t = P.chance(pHome) ? H : A;
        stats[t.side].corners++;
        push({ min: minute, add, side: t.side, type: 'restart', kind: 'escanteio', text: fill(P.pick(RESTART.escanteio), { team: t.name }) });
      }
      // substituições táticas entre 58' e 80'
      if (!add && minute >= 58 && minute <= 80) {
        for (const t of [H, A]) {
          if (t.subs >= 3 || !R.chance(0.09)) continue;
          const avail = t.bench.filter((p) => !t.used.includes(p));
          if (!avail.length) continue;
          const candidates = onField(t).filter((p) => p.slot !== 'GOL' && !p.subbedOn);
          if (!candidates.length) continue;
          const out = candidates.sort((a, b) => (a.rating + a.eff / 40) - (b.rating + b.eff / 40))[0];
          const best = avail.slice().sort((a, b) => effective(b, out.slot) - effective(a, out.slot))[0];
          if (effective(best, out.slot) >= out.eff - 1.5 || (score[t.side] < score[other(t.side)] && GROUP[best.position] === 'A')) doSub(t, out, minute, add, 'tática');
        }
      }
    }

    push({ min: 0, type: 'kickoff', text: fill(R.pick(T.kickoff), vars()) });
    const add1 = R.int(1, 4), add2 = R.int(2, 6);
    for (let m = 1; m <= 45; m++) minuteTick(m);
    push({ min: 45, type: 'added', text: fill(T.added[0], { n: add1 }) });
    for (let a = 1; a <= add1; a++) minuteTick(45, a);
    push({ min: 45, add: add1, type: 'half', important: true, text: fill(T.half[0], vars()) });
    push({ min: 46, type: 'second', text: T.second[0] });
    for (let m = 46; m <= 90; m++) minuteTick(m);
    push({ min: 90, type: 'added', text: fill(T.added[0], { n: add2 }) });
    for (let a = 1; a <= add2; a++) minuteTick(90, a);
    push({ min: 90, add: add2, type: 'end', important: true, text: fill(T.end[0], vars()) });

    // pênaltis (jogo que precisa de vencedor)
    let shootout = null;
    const agg = opts.aggregate || { home: 0, away: 0 };
    if (opts.needsWinner && score.home + agg.home === score.away + agg.away) {
      push({ min: 90, add: add2, type: 'shootoutStart', important: true, text: T.shootout[0] });
      shootout = { home: 0, away: 0, kicks: [] };
      const takers = (t) => onField(t).slice().sort((a, b) => (b.slot === 'GOL') - (a.slot === 'GOL') || skill(b, K_SHOT) - skill(a, K_SHOT)).reverse();
      const order = { home: takers(H), away: takers(A) };
      const gks = { home: lines(H).gkP, away: lines(A).gkP };
      const taken = { home: 0, away: 0 };
      let done = false;
      for (let round = 0; round < 30 && !done; round++) {
        for (const side of ['home', 'away']) {
          const t = order[side]; const p = t[round % t.length]; const gk = gks[other(side)];
          const ok = R.chance(clamp(0.76 + 0.015 * (skill(p, K_SHOT) - (gk ? skill(gk, K_GK) : 60)), 0.55, 0.92));
          taken[side]++;
          if (ok) shootout[side]++;
          shootout.kicks.push({ side, name: p.name, ok });
          push({ min: 120, type: ok ? 'shootGoal' : 'shootMiss', side, important: true,
            text: `${p.name} ${ok ? 'converte!' : (gk && R.chance(0.6) ? `para em ${gk.name}!` : 'manda pra fora!')} (${H.short} ${shootout.home} x ${shootout.away} ${A.short})` });
          if (round < 5) { // série regular: acaba quando não dá mais para alcançar
            const remH = 5 - taken.home, remA = 5 - taken.away;
            if (shootout.home > shootout.away + remA || shootout.away > shootout.home + remH) { done = true; break; }
          }
        }
        if (!done && round >= 4 && shootout.home !== shootout.away) done = true; // alternadas
      }
      push({ min: 120, type: 'shootoutEnd', important: true, text: `${shootout.home > shootout.away ? H.name : A.name} vence nos pênaltis: ${shootout.home} x ${shootout.away}!` });
    }

    // notas e craque do jogo
    const res = score.home > score.away ? 'home' : score.home < score.away ? 'away' : null;
    const everyone = [...H.all, ...A.all].filter((p) => p.on || p.subbedOff != null || p.sentOff != null || p.subbedOn != null || p.injured);
    for (const p of everyone) {
      const side = H.all.includes(p) ? 'home' : 'away';
      if (res === side) p.rating += 0.3; else if (res) p.rating -= 0.2;
      const conceded = score[other(side)];
      if (p.slot === 'GOL' && conceded === 0) p.rating += 0.6;
      p.rating = Math.round(clamp(p.rating + (p.eff - 92) * 0.04, 3, 10) * 10) / 10;
    }
    const mvp = everyone.slice().sort((a, b) => b.rating - a.rating)[0];
    const totPoss = stats.home.poss + stats.away.poss;
    stats.home.poss = Math.round((stats.home.poss / totPoss) * 100); stats.away.poss = 100 - stats.home.poss;
    const lineup = (t) => t.all.filter((p) => p.on || p.subbedOff != null || p.sentOff != null || p.subbedOn != null || p.injured || t.field.includes(p))
      .map((p) => ({ id: p.id, name: p.name, position: p.position, slot: p.slot, overall: p.overall, rating: p.rating, goals: p.goals, assists: p.assists, saves: p.saves || 0,
        starter: !p.subbedOn, subOn: p.subbedOn ?? null, subOff: p.subbedOff ?? null, red: p.sentOff ?? null, yellow: p.yc >= 1, injured: !!p.injured }));
    return {
      score, shootout, events, stats, mvp: mvp ? { id: mvp.id, name: mvp.name, rating: mvp.rating, side: H.all.includes(mvp) ? 'home' : 'away' } : null,
      lineups: { home: lineup(H), away: lineup(A) }, injuries, suspensions, form: { home: +H.form.toFixed(2), away: +A.form.toFixed(2) },
    };
  }

  // Linha do tempo de exibição (ms) para cada velocidade. Pausa nos lances importantes.
  const SPEEDS = { normal: { perMin: 1000, pause: 3000, hold: 2000, step: 700 }, rapido: { perMin: 333, pause: 1600, hold: 1000, step: 300 } };
  // lances que seguram o relógio um pouco (dá tempo de ver a jogada no campo)
  const HOLD = new Set(['yellow', 'red', 'injury', 'save', 'miss', 'shot', 'woodwork', 'penalty', 'penSave', 'penMiss', 'goal', 'shootGoal', 'shootMiss']);
  function holdAfter(e, speed = 'normal') {
    const s = SPEEDS[speed] || SPEEDS.normal;
    return e.important ? s.pause : HOLD.has(e.type) ? s.hold : 0;
  }
  function schedule(events, speed = 'normal') {
    const s = SPEEDS[speed] || SPEEDS.normal;
    const out = [];
    let t = 0, lastMin = 0, lastAdd = 0;
    for (const e of events) {
      const gm = e.min + (e.add || 0) * (e.min === 90 || e.min === 45 ? 1 : 0);
      const lm = lastMin + lastAdd;
      if (e.type === 'second') t += s.pause;
      if (gm > lm) t += (gm - lm) * s.perMin; else t += s.step;
      out.push(t);
      t += holdAfter(e, speed);
      lastMin = e.min; lastAdd = e.add || 0;
    }
    return out;
  }

  // Texto no formato das mensagens do grupo (alimenta artilharia e cartões)
  function eventsText(sim) {
    const lines = [];
    for (const e of sim.events) {
      const m = e.add ? `${e.min}+${e.add}'` : `${e.min}'`;
      if (e.type === 'goal') lines.push(`⚽️${e.player}${e.own ? ' (GC)' : e.pen ? ' (P)' : ''} ${m}`);
      if (e.type === 'red') lines.push(`🟥${e.player} ${m}`);
      if (e.type === 'injury') lines.push(`🤕${e.player} ${m}`);
    }
    return lines.join('\n');
  }

  const api = { simulate, schedule, holdAfter, eventsText, effective, SPEEDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LREngine = api;
})(this);
