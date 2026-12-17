/* Liga Resenha — front-end (SPA sem framework) */
const { POSITIONS, FORMATIONS, styleOf, styleLabel, ATTR_LABELS, attrKeys, overallFrom, fitAttrs, suggestAttrs, MAX_ALT, cleanAltPositions } = window.LR;
const $app = document.getElementById('app');
const state = { me: null, myTeam: null, settings: {} };

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function api(url, opts = {}) {
  const res = await fetch(url, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  }).catch(() => { throw new Error('Sem conexão com a internet. Tente de novo quando voltar.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Algo deu errado.');
  return data;
}
let toastTimer;
function toast(msg, err = false) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}
const coin = (n) => `<span class="coin ${n < 0 ? 'neg' : ''}">${esc(n)}</span>`;
const ov = (n) => `<span class="ov ${n >= 96 ? 't96' : n === 95 ? 't95' : n === 94 ? 't94' : n === 93 ? 't93' : ''}">${esc(n)}</span>`;
const pos = (p) => `<span class="pos ${esc(p)}">${esc(p)}</span>`;
// posições extras: rende quase igual (−0,5) lá; quem define é o admin
const altsOf = (p) => (Array.isArray(p?.alt_positions) ? p.alt_positions : []);
const altTags = (p) => altsOf(p).map((x) => ` <span class="pos alt ${esc(x)}" title="Posição extra: rende só 0,5 a menos">${esc(x)}</span>`).join('');
const posTags = (p) => pos(p.position) + altTags(p);

// ---------- atributos ----------
const ATTR_SHORT = { chute: 'Chu', passe: 'Pas', drible: 'Dri', marcacao: 'Mar', velocidade: 'Vel', fisico: 'Fís', catar: 'Cat', reflexo: 'Ref', posicionamento: 'Pos', reposicao: 'Rep' };
// à venda e/ou multa rescisória (quem paga a multa leva sem o aceite do dono)
const saleTags = (p) => `${p.for_sale ? '<span class="tag sale">À venda</span> ' : ''}${p.asking_price != null ? `<span class="tag info" title="Pagando esse valor em Resenhais, a proposta vai direto pro admin, sem o aceite do dono">Multa ${esc(p.asking_price)}</span>` : ''}`;
const attrTier = (v) => (v >= 90 ? 'a90' : v >= 80 ? 'a80' : v >= 65 ? 'a65' : '');
// barras só de leitura (os atributos que importam pra posição)
function attrBars(attrs, position) {
  if (!attrs) return '<p class="muted small">Sem atributos cadastrados.</p>';
  return `<div class="attrs">${attrKeys(position).map((k) => `<div class="attr"><span>${ATTR_LABELS[k]}</span>
    <div class="bar"><i class="${attrTier(attrs[k])}" style="width:${attrs[k]}%"></i></div><b>${attrs[k]}</b></div>`).join('')}</div>`;
}
// os 2 atributos mais altos, para as tabelas
function topAttrs(p) {
  if (!p.attrs) return '';
  return `<span class="top-attrs">${attrKeys(p.position).slice().sort((a, b) => p.attrs[b] - p.attrs[a]).slice(0, 2)
    .map((k) => `${ATTR_SHORT[k]} <b>${p.attrs[k]}</b>`).join(' · ')}</span>`;
}

// Editor de atributos: sliders + número, overall calculado ao vivo e botão de sortear.
// o: { position, attrs, target (overall pedido, usado no sorteio), fitInput (admin digita o overall e os atributos se ajustam) }
function mountAttrEditor(el, o) {
  const st = { position: o.position, attrs: { ...(o.attrs || suggestAttrs(o.position, o.target ?? 90)) }, target: o.target };
  const ovr = () => overallFrom(st.attrs, st.position);
  const foot = () => {
    const f = el.querySelector('.attr-foot');
    const n = ovr();
    f.innerHTML = `<span>Overall</span>${o.fitInput ? `<input type="number" min="1" max="99" value="${n}" data-fit title="Digite um overall e os atributos se ajustam">` : ov(n)}
      ${st.target != null && n !== st.target ? `<span class="tag warn">pedido: ${st.target}</span>` : ''}
      <span class="spacer"></span><button type="button" class="btn sm" data-roll>🎲 Sortear</button>`;
    f.querySelector('[data-roll]').onclick = () => { st.attrs = suggestAttrs(st.position, st.target ?? ovr()); draw(); };
    const fit = f.querySelector('[data-fit]');
    if (fit) fit.onchange = () => { const t = Math.max(1, Math.min(99, +fit.value || ovr())); st.attrs = fitAttrs(st.attrs, st.position, t); draw(); };
    o.onChange?.(n);
  };
  const draw = () => {
    el.innerHTML = `<div class="attr-ed">${attrKeys(st.position).map((k) => `<div class="attr-row"><label>${ATTR_LABELS[k]}</label>
      <input type="range" min="1" max="99" value="${st.attrs[k]}" data-k="${k}"><input type="number" min="1" max="99" value="${st.attrs[k]}" data-kn="${k}"></div>`).join('')}
      <div class="row attr-foot"></div></div>`;
    const set = (k, v) => {
      st.attrs[k] = Math.max(1, Math.min(99, Math.round(+v || 1)));
      el.querySelector(`[data-k="${k}"]`).value = st.attrs[k];
      el.querySelector(`[data-kn="${k}"]`).value = st.attrs[k];
      foot();
    };
    el.querySelectorAll('[data-k]').forEach((r) => r.oninput = () => set(r.dataset.k, r.value));
    el.querySelectorAll('[data-kn]').forEach((r) => r.onchange = () => set(r.dataset.kn, r.value));
    foot();
  };
  draw();
  return {
    get: () => ({ ...st.attrs }),
    overall: ovr,
    setPosition(p) { st.position = p; draw(); },
  };
}

// Escolha das posições extras (até 2). o.primary: posição principal; o.selected: extras atuais.
function altPicker(el, o) {
  const st = { primary: o.primary, sel: cleanAltPositions(o.selected, o.primary) };
  const draw = () => {
    if (st.primary === 'GOL') { el.innerHTML = '<div class="small muted">Goleiro não tem posição extra.</div>'; return; }
    el.innerHTML = `<div class="alt-pick">${POSITIONS.filter((x) => x !== 'GOL' && x !== st.primary).map((x) => {
      const on = st.sel.includes(x);
      return `<button type="button" class="alt-opt ${on ? 'on' : ''}" data-ap="${x}" ${!on && st.sel.length >= MAX_ALT ? 'disabled' : ''}>${x}</button>`;
    }).join('')}</div><div class="small muted" style="margin-top:4px">Até ${MAX_ALT}. Nelas o jogador rende só 0,5 a menos que na posição dele${st.sel.length ? ` · escolhidas: <b>${st.sel.join(', ')}</b>` : ''}.</div>`;
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ap]');
    if (!b) return;
    const x = b.dataset.ap;
    st.sel = st.sel.includes(x) ? st.sel.filter((y) => y !== x) : st.sel.concat(x).slice(0, MAX_ALT);
    draw(); o.onChange?.(st.sel);
  });
  draw();
  return { get: () => st.sel.slice(), setPrimary(p) { st.primary = p; st.sel = cleanAltPositions(st.sel, p); draw(); } };
}

function viewPlayerModal(p) {
  openModal(`<div class="row" style="gap:10px;margin-bottom:6px">${p.image_url ? `<img class="avatar" src="${esc(p.image_url)}" alt="" onerror="this.remove()">` : ''}
      <h2 style="margin:0">${esc(p.name)}</h2><span class="spacer"></span>${posTags(p)} ${ov(p.overall)}</div>
    ${p.origin ? `<p class="muted small" style="margin-top:0">${esc(p.origin)}</p>` : ''}
    ${attrBars(p.attrs, p.position)}
    <div class="row" style="margin-top:16px"><span class="spacer"></span><button class="btn ghost" data-close>Fechar</button></div>`);
}
const shield = (t, size = '') => t && t.logo_v ? `<img class="crest ${size}" src="/api/teams/${t.id}/logo?v=${t.logo_v}" alt="${esc(t.name)}" loading="lazy">` : t ? `<span class="shield ${size}" style="background:linear-gradient(135deg, ${esc(t.color1)} 0 55%, ${esc(t.color2)} 55%)">${esc(t.emoji)}</span>` : `<span class="shield ${size}" style="background:#26365c">—</span>`;
const teamChip = (t, size = 'sm') => t ? `<a class="team-chip" href="#/time/${t.id}">${shield(t, size)}<span>${esc(t.name)}</span></a>` : '<span class="muted">Sem clube</span>';
const fmtDate = (s) => { if (!s) return ''; const d = new Date(s.replace(' ', 'T') + 'Z'); return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); };
const STAGES = { liga: 'Fase de liga', playoff: 'Playoffs', quartas: 'Quartas de final', semi: 'Semifinal', final: 'Final', amistoso: 'Amistoso' };
const LEAGUE_STAGES = Object.entries(STAGES).filter(([k]) => k !== 'amistoso');
const STATUS = {
  aguardando_dono: ['Aguardando o dono', 'warn'], aguardando_admin: ['Aguardando admin', 'info'], concluida: ['Concluída', 'ok'],
  recusada: ['Recusada', 'bad'], cancelada: ['Cancelada', ''], vetada: ['Vetada pelo admin', 'bad'],
  pendente: ['Pendente', 'warn'], aprovada: ['Aprovada', 'ok'],
};
const statusTag = (s) => { const [l, c] = STATUS[s] || [s, '']; return `<span class="tag ${c}">${esc(l)}</span>`; };
const REQ_LABEL = { criar_time: 'Criar time', assumir_time: 'Assumir time', novo_jogador: 'Novo(s) personagem(ns)', renovacao: 'Aumento de overall', posicoes: 'Posições extras', outro: 'Outro pedido' };

function openModal(html) {
  document.getElementById('modalBox').innerHTML = html;
  document.getElementById('modal').classList.remove('hidden');
}
function closeModal() { document.getElementById('modal').classList.add('hidden'); }
document.getElementById('modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
document.getElementById('menuBtn').addEventListener('click', () => document.getElementById('nav').classList.toggle('open'));

function formData(form) {
  const o = {};
  new FormData(form).forEach((v, k) => { o[k] = v; });
  form.querySelectorAll('input[type=checkbox][name]').forEach((c) => { if (!c.dataset.multi) o[c.name] = c.checked; });
  return o;
}
// Submete um form com tratamento de erro padrão
function onSubmit(form, fn) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    if (btn) btn.disabled = true;
    try { await fn(formData(form)); } catch (err) { toast(err.message, true); } finally { if (btn) btn.disabled = false; }
  });
}
async function act(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); await refreshMe(); route(); } catch (err) { toast(err.message, true); }
}

// ---------- sessão e navegação ----------
async function refreshMe() {
  const d = await api('/api/me');
  state.me = d.user; state.myTeam = d.team && d.team.status === 'aprovado' ? d.team : null; state.pendingTeam = d.team && d.team.status === 'pendente' ? d.team : null;
  state.pendingOffers = d.pendingOffers; state.pendingAdmin = d.pendingAdmin;
  renderNav();
}
function renderNav() {
  const cur = location.hash.split('/')[1] || '';
  const link = (h, label, extra = '') => `<a href="#/${h}" class="${cur === h.split('/')[0] ? 'active' : ''}">${label}${extra}</a>`;
  let html = link('', 'Início') + link('times', 'Times') + link('mercado', 'Mercado') + link('tabela', 'Tabela') + link('amistosos', 'Amistosos') + link('historia', 'História');
  if (state.me) {
    if (state.myTeam) html += link(`time/${state.myTeam.id}`, 'Meu time');
    html += link('negociacoes', 'Negociações', state.pendingOffers ? `<span class="badge">${state.pendingOffers}</span>` : '');
    if (state.me.is_admin) html += link('admin', 'Admin', state.pendingAdmin ? `<span class="badge">${state.pendingAdmin}</span>` : '');
    html += link('conta', esc(state.me.display_name));
  } else {
    html += link('entrar', 'Entrar') + `<a class="cta" href="#/cadastro">Criar conta</a>`;
  }
  if (canInstall()) html += `<a href="#" class="install-link" id="installBtn">📲 Instalar app</a>`;
  const nav = document.getElementById('nav');
  nav.innerHTML = html; nav.classList.remove('open');
  const ib = document.getElementById('installBtn');
  if (ib) ib.onclick = (e) => { e.preventDefault(); installApp(); };
}

// ---------- app instalável (PWA) ----------
let installPrompt = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const canInstall = () => !isStandalone() && (!!installPrompt || isIOS());
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; renderNav(); });
window.addEventListener('appinstalled', () => { installPrompt = null; renderNav(); toast('App instalado! Procure a Liga Resenha na tela inicial.'); });
async function installApp() {
  if (installPrompt) {
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => null);
    installPrompt = null; renderNav();
    return;
  }
  openModal(`<h2>📲 Instalar a Liga Resenha</h2>
    <p class="muted">No iPhone/iPad, pelo <b>Safari</b>:</p>
    <ol class="install-steps"><li>Toque em <b>Compartilhar</b> (o quadrado com a seta ⬆️) na barra do Safari.</li>
      <li>Role e toque em <b>Adicionar à Tela de Início</b>.</li><li>Toque em <b>Adicionar</b>. O ícone LR aparece junto com os seus apps.</li></ol>
    <div class="row"><button type="button" class="btn primary" data-close>Entendi</button></div>`);
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

const routes = {};
async function route() {
  const [name, ...args] = location.hash.replace(/^#\/?/, '').split('/');
  renderNav();
  const view = routes[name || ''] || routes[''];
  try { await view(...args); } catch (err) { $app.innerHTML = `<div class="empty">${esc(err.message)}</div>`; }
}
window.addEventListener('hashchange', () => { window.scrollTo(0, 0); route(); });

function needLogin() {
  if (state.me) return false;
  $app.innerHTML = `<div class="card auth"><h2>Entre para continuar</h2><p class="muted">Você precisa estar logado para isso.</p><a class="btn primary" href="#/entrar">Entrar</a> <a class="btn" href="#/cadastro">Criar conta</a></div>`;
  return true;
}

// ---------- INÍCIO ----------
routes[''] = async () => {
  const d = await api('/api/overview');
  state.settings = d.settings;
  const s = d.settings;
  const open = s.market_open === '1';
  const deadline = s.market_deadline ? new Date(s.market_deadline + 'T23:59:59') : null;
  const days = deadline ? Math.ceil((deadline - new Date()) / 86400000) : null;
  document.getElementById('ticker').innerHTML = d.news.length ? `<span>${d.news.map((n) => `<i>⚽ ${esc(n.text)}</i>`).join('')}</span>` : '';

  const me = state.myTeam;
  $app.innerHTML = `
  <section class="hero">
    <div class="hero-emblem" role="img" aria-label="Escudo da ${esc(s.season)}"></div>
    <div class="hero-body">
    <div class="kicker">Liga Resenha · ${esc(s.season)}</div>
    <h1>O mercado ${open ? '<em>está aberto</em>' : 'está fechado'}.</h1>
    <p class="muted" style="max-width:640px;position:relative;z-index:1">Solicite personagens dos outros times, negocie em <b style="color:var(--gold)">Resenhais</b>, e o dono decide. Toda transferência passa pela homologação da administração.</p>
    <div class="hero-stats">
      <div class="stat"><b>${d.standings.length}</b><span>clubes</span></div>
      <div class="stat"><b>${open && days != null && days >= 0 ? days : '—'}</b><span>${open ? 'dias de mercado' : 'mercado fechado'}</span></div>
      <div class="stat"><b>${d.forSale}</b><span>jogadores à venda</span></div>
      <div class="stat"><b>${s.season_start ? new Date(s.season_start + 'T12:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '—'}</b><span>início da ${esc(s.season)}</span></div>
    </div>
    <div class="row" style="margin-top:18px;position:relative;z-index:1">
      ${me ? `<a class="btn primary" href="#/time/${me.id}">Gerenciar ${esc(me.name)}</a> <span class="muted">Saldo:</span> ${coin(me.balance)}`
        : state.me ? (state.pendingTeam ? `<span class="tag warn">Seu time ${esc(state.pendingTeam.name)} aguarda aprovação</span>` : `<a class="btn primary" href="#/times">Assumir ou criar meu time</a>`)
        : `<a class="btn primary" href="#/cadastro">Criar conta</a> <a class="btn" href="#/entrar">Entrar</a>`}
      <a class="btn" href="#/mercado">Ir ao mercado</a>
    </div>
    </div>
  </section>

  <div class="grid g2">
    <div class="stack">
      <div class="card">
        <div class="card-head"><h2>Classificação</h2><a class="btn sm ghost" href="#/tabela">Tabela completa →</a></div>
        ${standingsTable(d.standings, true)}
      </div>
      <div class="card">
        <div class="card-head"><h2>${d.round ? `Rodada ${d.round.n} <span class="small muted">de ${d.round.total}</span>` : 'Jogos'}</h2><a class="btn sm ghost" href="#/tabela">Todas as rodadas →</a></div>
        ${d.round ? `${d.round.finished ? '<div class="small muted" style="margin-bottom:6px">Fase de liga encerrada.</div>' : ''}${d.round.matches.map(matchRow).join('')}` : ''}
        ${d.upcoming.length ? `<div class="round-title">Mata-mata</div>${d.upcoming.map(matchRow).join('')}` : ''}
        ${d.recent.filter((m) => !d.round || m.round !== d.round.n || m.stage !== 'liga').length ? `<div class="round-title">Últimos resultados</div>${d.recent.filter((m) => !d.round || m.round !== d.round.n || m.stage !== 'liga').map(matchRow).join('')}` : ''}
        ${!d.round && !d.recent.length && !d.upcoming.length ? `<div class="empty">A tabela da ${esc(s.season)} sai sozinha quando houver pelo menos 2 times com 11 jogadores.</div>` : ''}
      </div>
    </div>
    <div class="stack">
      <div class="card">
        <div class="card-head"><h2>Notícias</h2></div>
        <ul class="feed">${d.news.map((n) => `<li><span class="k ${esc(n.kind)}"></span><div>${esc(n.text)}<br><time>${fmtDate(n.created_at)}</time></div></li>`).join('') || '<li class="muted">Nada por aqui ainda.</li>'}</ul>
      </div>
      <div class="card">
        <div class="card-head"><h2>Últimas transferências</h2><a class="btn sm ghost" href="#/mercado/feed">Ver todas →</a></div>
        ${d.transfers.length ? d.transfers.map(transferLine).join('') : '<div class="empty">Nenhuma transferência concluída ainda.</div>'}
      </div>
      <div class="card">
        <div class="card-head"><h2>Cofre dos clubes</h2></div>
        <table>${d.balances.map((t) => `<tr><td>${teamChip(t)}</td><td class="num" style="text-align:right">${coin(t.balance)}</td></tr>`).join('')}</table>
      </div>
    </div>
  </div>`;
};

function standingsTable(rows, compact = false) {
  if (!rows.length) return '<div class="empty">Sem times.</div>';
  const n = rows.length;
  const zone = (i) => (n >= 10 ? (i < 6 ? 'zone-g6' : i < 10 ? 'zone-po' : 'zone-z4') : '');
  return `<div class="table-wrap"><table>
    <thead><tr><th></th><th>Clube</th><th class="num">P</th><th class="num">J</th><th class="num">V</th><th class="num">E</th><th class="num">D</th>${compact ? '' : '<th class="num">GP</th><th class="num">GC</th>'}<th class="num">SG</th>${compact ? '' : '<th>Últimos</th>'}</tr></thead>
    <tbody>${rows.map((r, i) => `<tr class="${zone(i)}"><td class="pos-cell">${i + 1}</td><td>${teamChip(r)}</td><td class="num"><b>${r.pts}</b>${r.adj ? `<sup class="adj ${r.adj < 0 ? 'neg' : ''}" title="${esc(r.adjustments.map((a) => `${a.points > 0 ? '+' : ''}${a.points}: ${a.reason}`).join(' · '))}">${r.adj > 0 ? '+' : ''}${r.adj}</sup>` : ''}</td><td class="num">${r.j}</td><td class="num">${r.v}</td><td class="num">${r.e}</td><td class="num">${r.d}</td>${compact ? '' : `<td class="num">${r.gp}</td><td class="num">${r.gc}</td>`}<td class="num">${r.sg > 0 ? '+' : ''}${r.sg}</td>${compact ? '' : `<td><span class="form-dots">${r.form.map((f) => `<i class="f-${f}">${f}</i>`).join('')}</span></td>`}</tr>`).join('')}</tbody>
  </table></div>
  ${adjustmentsNote(rows, compact)}
  ${n >= 10 ? '<div class="legend"><span><i style="background:var(--green)"></i>G6 — classificados</span><span><i style="background:var(--yellow)"></i>7º ao 10º — playoffs</span><span><i style="background:var(--red)"></i>Z4 — desclassificados</span></div>' : ''}`;
}

// Punições/bônus de pontos: na tabela completa aparece cada motivo; na compacta, só um aviso.
function adjustmentsNote(rows, compact) {
  const list = rows.flatMap((r) => r.adjustments.map((a) => ({ ...a, team: r })));
  if (!list.length) return '';
  if (compact) return `<div class="small muted" style="margin-top:8px">* Pontos ajustados pela administração. <a href="#/tabela">Ver motivos</a></div>`;
  return `<div class="adj-list"><div class="round-title">Ajustes de pontos</div>${list.map((a) => `<div class="adj-row">
    <span class="adj-pts ${a.points < 0 ? 'neg' : ''}">${a.points > 0 ? '+' : ''}${a.points}</span>${teamChip(a.team)}<span class="adj-reason">${esc(a.reason)}</span></div>`).join('')}</div>`;
}

function matchRow(m) {
  const played = m.played;
  return `<div class="match">
    <div class="home">${teamChip(m.home)}</div>
    ${m.live ? `<a class="score pending live-tag" href="#/jogo/${m.id}">🔴 AO VIVO</a>` : !played && m.live_start ? `<a class="score pending" href="#/jogo/${m.id}" title="Agendado">⏰ ${new Date(Number(m.live_start)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</a>` : m.has_sim && played ? `<a class="score" href="#/jogo/${m.id}" title="Assistir">${m.home_goals} – ${m.away_goals}</a>` : `<div class="score ${played ? '' : 'pending'}">${played ? `${m.home_goals} – ${m.away_goals}` : (m.stage === 'liga' && m.round ? `R${m.round}` : esc(STAGES[m.stage]))}</div>`}
    <div>${teamChip(m.away)}</div>
    ${m.headline || m.events ? `<div class="events">${m.headline ? `<b style="color:var(--text)">${esc(m.headline)}</b>\n` : ''}${esc(m.events || '')}</div>` : ''}
  </div>`;
}

function transferLine(t) {
  const extras = [];
  if (t.amount) extras.push(coin(t.amount));
  if (t.offer_players?.length) extras.push(t.offer_players.map((p) => esc(p.name)).join(', '));
  return `<div class="offer" style="padding:10px 12px">
    <div class="swap"><b>${esc(t.player?.name)}</b> ${t.player ? ov(t.player.overall) : ''}
      <span class="spacer"></span>${t.seller ? teamChip(t.seller) : '<span class="muted">Livre</span>'} <span class="arrow">→</span> ${teamChip(t.buyer)}</div>
    ${extras.length ? `<div class="small muted" style="margin-top:4px">Valor: ${extras.join(' + ')}</div>` : ''}
  </div>`;
}

// ---------- AUTENTICAÇÃO ----------
routes.entrar = async () => {
  $app.innerHTML = `<div class="card auth"><h2>Entrar</h2>
    <form id="f"><div class="field"><label>Usuário</label><input name="username" autocomplete="username" required></div>
    <div class="field"><label>Senha</label><input name="password" type="password" autocomplete="current-password" required></div>
    <button class="btn primary" type="submit">Entrar</button> <a class="btn ghost" href="#/cadastro">Não tenho conta</a></form></div>`;
  onSubmit(document.getElementById('f'), async (d) => {
    await api('/api/login', { body: d });
    await refreshMe(); location.hash = '#/';
  });
};
routes.cadastro = async () => {
  $app.innerHTML = `<div class="card auth"><h2>Criar conta</h2>
    <p class="muted small">Depois de criar a conta você pode assumir um dos times da liga (o admin aprova) ou criar um time novo.</p>
    <form id="f"><div class="field"><label>Seu nome (como a galera te chama)</label><input name="display_name" required maxlength="40"></div>
    <div class="field"><label>Usuário</label><input name="username" autocomplete="username" required></div>
    <div class="field"><label>Senha (mín. 6)</label><input name="password" type="password" autocomplete="new-password" required></div>
    <button class="btn primary" type="submit">Criar conta</button></form></div>`;
  onSubmit(document.getElementById('f'), async (d) => {
    await api('/api/register', { body: d });
    await refreshMe(); toast('Conta criada! Agora escolha seu time.'); location.hash = '#/times';
  });
};
routes.conta = async () => {
  if (needLogin()) return;
  $app.innerHTML = `<div class="card auth"><h2>Minha conta</h2>
    <p>${esc(state.me.display_name)} <span class="muted">@${esc(state.me.username)}</span> ${state.me.is_admin ? '<span class="tag info">admin</span>' : ''}</p>
    <form id="f"><h3>Trocar senha</h3>
    <div class="field"><label>Senha atual</label><input name="current" type="password" required></div>
    <div class="field"><label>Nova senha</label><input name="password" type="password" required></div>
    <button class="btn primary" type="submit">Salvar</button></form>
    <hr style="border-color:var(--line);margin:20px 0"><button class="btn danger" id="out">Sair</button></div>`;
  onSubmit(document.getElementById('f'), async (d) => { await api('/api/me/password', { body: d }); toast('Senha alterada!'); });
  document.getElementById('out').onclick = async () => { await api('/api/logout', { method: 'POST' }); await refreshMe(); location.hash = '#/'; };
};

// ---------- TIMES ----------
routes.times = async () => {
  const teams = await api('/api/teams');
  const canClaim = state.me && !state.myTeam && !state.pendingTeam;
  $app.innerHTML = `
    <div class="card-head"><h1>Clubes</h1>${canClaim ? '<a class="btn primary" href="#/criar-time">+ Criar time novo</a>' : ''}</div>
    ${canClaim ? '<div class="notice" style="margin-bottom:16px">Você ainda não tem time. Se você já é presidente de um clube abaixo, clique em <b>Assumir</b> — o admin confirma. Se é novato, crie um time novo.</div>' : ''}
    ${state.pendingTeam ? `<div class="notice warn" style="margin-bottom:16px">Seu time <b>${esc(state.pendingTeam.name)}</b> está aguardando aprovação do admin.</div>` : ''}
    <div class="cards">${teams.map((t) => `
      <div class="card team-card">
        <div class="stripe" style="background:linear-gradient(90deg, ${esc(t.color1)}, ${esc(t.color2)})"></div>
        <a href="#/time/${t.id}" style="text-decoration:none" class="row">${shield(t, '')}<div style="min-width:0"><h3>${esc(t.name)}</h3>
          <div class="small muted">Pres. ${esc(t.owner_name || t.president || '—')}${t.owner_id ? '' : ' · <i>sem conta</i>'}</div></div></a>
        <div class="trophies">${t.titles.map((e) => `<span class="tag sale">🏆 ${esc(e)}</span>`).join('')}${t.finals.map((e) => `<span class="tag">🥈 ${esc(e)}</span>`).join('')}</div>
        <div class="row small" style="margin-top:12px"><span>${t.n_players} jogadores</span>${t.avg_overall ? `<span class="muted">· média ${t.avg_overall}</span>` : ''}<span class="spacer"></span>${coin(t.balance)}</div>
        ${canClaim && !t.owner_id ? `<button class="btn sm" style="margin-top:12px;width:100%" data-claim="${t.id}" data-name="${esc(t.name)}">Assumir este time</button>` : ''}
      </div>`).join('')}</div>`;
  $app.querySelectorAll('[data-claim]').forEach((b) => b.onclick = () => {
    openModal(`<h2>Assumir ${esc(b.dataset.name)}</h2><p class="muted">O admin vai confirmar que você é o presidente desse clube.</p>
      <form id="cf"><div class="field"><label>Mensagem pro admin (opcional)</label><input name="message" maxlength="300"></div>
      <div class="row"><button class="btn primary" type="submit">Enviar pedido</button><button type="button" class="btn ghost" data-close>Cancelar</button></div></form>`);
    onSubmit(document.getElementById('cf'), async (d) => {
      const r = await api(`/api/teams/${b.dataset.claim}/claim`, { body: d });
      closeModal(); toast(r.approved ? 'Time assumido!' : 'Pedido enviado ao admin!'); await refreshMe(); route();
    });
  });
};

routes['criar-time'] = async () => {
  if (needLogin()) return;
  $app.innerHTML = `<div class="card" style="max-width:640px;margin:0 auto"><h1>Fundar um clube</h1>
    <p class="muted">Seu time entra na liga assim que o admin aprovar. Você começa com ${coin(state.settings.initial_balance || 50)} Resenhais.</p>
    <form id="f">
      <div class="fields"><div><label>Nome do time</label><input name="name" required maxlength="40"></div><div><label>Sigla (3 letras)</label><input name="short" maxlength="3"></div></div>
      <div class="fields" style="margin-top:12px"><div><label>Mascote</label><input name="mascot" maxlength="40" placeholder="Ex.: Lobo"></div><div><label>Estádio</label><input name="stadium" maxlength="60"></div><div><label>Emoji do escudo</label><input name="emoji" maxlength="8" value="⚽"></div></div>
      <div class="row" style="margin:14px 0"><div><label>Cor 1</label><input type="color" name="color1" value="#1d4ed8"></div><div><label>Cor 2</label><input type="color" name="color2" value="#ffffff"></div></div>
      <button class="btn primary" type="submit">Enviar para aprovação</button>
    </form></div>`;
  onSubmit(document.getElementById('f'), async (d) => {
    await api('/api/teams', { body: d }); await refreshMe(); toast('Pedido enviado! Aguarde o admin.'); location.hash = '#/times';
  });
};

// ---------- PÁGINA DO TIME ----------
let teamTab = 'escalacao';
routes.time = async (id, tab) => {
  if (tab) teamTab = tab;
  const d = await api(`/api/teams/${id}`);
  const t = d.team;
  const mine = d.canManage;
  const tabs = [['escalacao', 'Escalação'], ['elenco', `Elenco (${d.players.length})`], ['jogos', 'Jogos'], ['transferencias', 'Transferências']];
  if (mine) tabs.push(['extrato', 'Extrato'], ['editar', 'Editar clube']);
  if (!tabs.some(([k]) => k === teamTab)) teamTab = 'escalacao';
  $app.innerHTML = `
    <section class="team-hero" style="background:linear-gradient(120deg, ${esc(t.color1)}cc, #0a0205 70%)">
      ${shield(t, 'lg')}
      <div style="flex:1;min-width:200px">
        <div class="small" style="opacity:.8;font-weight:700;letter-spacing:.1em">${esc(t.short)}${t.mascot ? ' · ' + esc(t.mascot) : ''}${t.stadium ? ' · 🏟️ ' + esc(t.stadium) : ''}</div>
        <h1>${esc(t.name)}</h1>
        <div>Presidente: <b>${esc(d.owner?.display_name || t.president || '—')}</b>${d.owner ? '' : ' <span class="tag">sem conta vinculada</span>'}${t.status !== 'aprovado' ? ` <span class="tag warn">${esc(t.status)}</span>` : ''}</div>
        <div class="trophies">${d.titles.map((e) => `<span class="tag sale">🏆 Campeão ${esc(e)}</span>`).join('')}${d.finals.map((e) => `<span class="tag">🥈 Vice ${esc(e)}</span>`).join('')}</div>
      </div>
      <div style="text-align:right"><div class="small muted">Cofre</div><div style="font-size:26px">${coin(t.balance)}</div></div>
    </section>
    <div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${k === teamTab ? 'active' : ''}">${l}</button>`).join('')}</div>
    <div id="tabBody"></div>`;
  $app.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { teamTab = b.dataset.tab; routes.time(id); });
  const body = document.getElementById('tabBody');
  ({ escalacao: renderLineup, elenco: renderSquad, jogos: renderTeamMatches, transferencias: renderTeamTransfers, extrato: renderLedger, editar: renderEditTeam })[teamTab](body, d);
};

// o que cada estilo de formação faz no motor das partidas
const STYLE_TIP = {
  Retranca: 'Fecha a casinha: sofre bem menos, cria pouco e mata no contra-ataque quem se lança. Jogo de poucos gols e muito empate.',
  Defensivo: 'Mais protegido: sofre menos e cria menos. Bom pra segurar um favorito.',
  Equilibrado: 'Nem lá, nem cá: o jogo depende dos jogadores.',
  Ofensivo: 'Vai pra cima: cria mais, mas deixa espaço atrás. Jogo mais aberto.',
  'Tudo pro ataque': 'Abafa: chega muito, mas se expõe a contra-ataques. Bom quando precisa do gol.',
};

function renderLineup(body, d) {
  const t = d.team, mine = d.canManage;
  let formation = FORMATIONS[t.formation] ? t.formation : '4-3-3';
  let lineup = (t.lineup || []).slice();
  const byId = new Map(d.players.map((p) => [p.id, p]));
  // overall que o jogador rende naquela posição do campo (mesma conta do motor das partidas)
  const effAt = (p, slotPos) => Math.round(window.LREngine.effective(p, slotPos) * 10) / 10;
  const fmtN = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));
  const draw = () => {
    const slots = FORMATIONS[formation];
    while (lineup.length < slots.length) lineup.push(null);
    lineup = lineup.slice(0, slots.length).map((id) => (byId.has(id) && !byId.get(id).unlisted ? id : null));
    const inXI = new Set(lineup.filter(Boolean));
    const bench = d.players.filter((p) => !inXI.has(p.id) && !p.unlisted);
    const unl = d.players.filter((p) => p.unlisted);
    const filled = slots.map((s, i) => (lineup[i] ? { p: byId.get(lineup[i]), s } : null)).filter(Boolean);
    const avgRaw = filled.length ? filled.reduce((sum, x) => sum + x.p.overall, 0) / filled.length : null;
    const avgEff = filled.length ? filled.reduce((sum, x) => sum + effAt(x.p, x.s.pos), 0) / filled.length : null;
    const improv = filled.filter((x) => x.p.position !== x.s.pos);
    const isAlt = (p, sp) => altsOf(p).includes(sp);
    const totalLoss = improv.reduce((sum, x) => sum + (x.p.overall - effAt(x.p, x.s.pos)), 0);
    body.innerHTML = `<div class="grid g2">
      <div>
        <div class="row" style="margin-bottom:12px">
          <label style="margin:0">Formação</label>
          <select id="fm" ${mine ? '' : 'disabled'} style="width:auto">${Object.keys(FORMATIONS).map((f) => `<option value="${f}" ${f === formation ? 'selected' : ''}>${f} · ${styleLabel(styleOf(f))}</option>`).join('')}</select>
          <span class="tag ${styleOf(formation) < -0.2 ? 'info' : styleOf(formation) > 0.2 ? 'sale' : ''}" title="${esc(STYLE_TIP[styleLabel(styleOf(formation))])}">${styleLabel(styleOf(formation))}</span>
          <span class="spacer"></span><span class="muted small">Média do XI</span> ${avgEff != null ? ov(avgEff.toFixed(1)) : '—'}
          ${avgEff != null && avgRaw - avgEff >= 0.05 ? `<span class="small muted" title="Média sem contar os improvisos">(${avgRaw.toFixed(1)} sem improvisos)</span>` : ''}
        </div>
        <p class="small muted" style="margin:-4px 0 12px"><b>${styleLabel(styleOf(formation))}:</b> ${esc(STYLE_TIP[styleLabel(styleOf(formation))])}</p>
        ${improv.length ? `<div class="notice ${totalLoss >= 10 ? 'warn' : ''}" style="margin-bottom:12px">
          ${improv.map((x) => `<b>${esc(x.p.name)}</b> (${x.p.position}) ${isAlt(x.p, x.s.pos) ? 'na posição extra' : 'improvisado de'} ${x.s.pos}: ${x.p.overall} → <b>${fmtN(effAt(x.p, x.s.pos))}</b>`).join('<br>')}
        </div>` : ''}
        <div class="pitch-wrap"><div class="pitch" style="--shirt:${esc(t.color1)};--shirt-text:${esc(t.color2)}">
          ${slots.map((s, i) => {
            const p = lineup[i] ? byId.get(lineup[i]) : null;
            const off = p && p.position !== s.pos;
            const alt = off && isAlt(p, s.pos);
            const loss = off ? Math.round((p.overall - effAt(p, s.pos)) * 10) / 10 : 0;
            return `<div class="slot ${p ? '' : 'vacant'} ${mine ? 'editable' : ''} ${off ? (alt ? 'altpos' : 'mismatch') : ''} ${loss >= 10 ? 'bigloss' : ''}" data-slot="${i}" style="left:${s.x}%;top:${s.y}%"
                ${off ? `title="${esc(p.name)} é ${p.position}${alt ? ` e joga de ${s.pos} como posição extra` : ''}: aqui rende ${fmtN(effAt(p, s.pos))} (perde ${fmtN(loss)})"` : ''}>
              <div class="dot ${off && !Number.isInteger(effAt(p, s.pos)) ? 'dec' : ''}">${p ? `${fmtN(off ? effAt(p, s.pos) : p.overall)}${p.image_url ? `<img src="${esc(p.image_url)}" alt="" onerror="this.remove()">` : ''}` : '+'}${loss ? `<span class="loss ${loss >= 10 ? 'big' : ''} ${alt ? 'alt' : ''}">-${fmtN(loss)}</span>` : ''}</div>
              <div class="nm">${p ? (p.unavailable ? (p.unavailable_reason?.startsWith('Suspenso') ? '🟥 ' : '🤕 ') : '') + esc(p.name) : (mine ? 'Escolher' : '—')}</div><div class="sp">${s.pos}${off ? ` (${p.position})` : ''}</div></div>`;
          }).join('')}
        </div></div>
        ${mine ? '<div class="row" style="margin-top:14px;justify-content:center"><button class="btn primary" id="saveXI">Salvar escalação</button><button class="btn ghost" id="autoXI">Escalar automaticamente</button></div><p class="muted small" style="text-align:center">Clique numa posição para escolher o jogador. Fora da posição de origem o jogador rende menos: o selo mostra quanto ele perde (posição extra −0,5; posição vizinha −1,5; mesmo setor −2,5; outro setor −4,5; goleiro na linha −16; jogador de linha no gol −24).</p>' : ''}
      </div>
      <div class="stack">
        <div class="card flat"><h3>Banco (${bench.length})</h3>${bench.length ? `<table>${bench.map((p) => `<tr><td>${pos(p.position)}</td><td>${esc(p.name)}</td><td class="num">${ov(p.overall)}</td></tr>`).join('')}</table>` : '<p class="muted small">Ninguém no banco.</p>'}</div>
        <div class="card flat"><h3>Não relacionados (${unl.length})</h3>${unl.length ? `<table>${unl.map((p) => `<tr><td>${pos(p.position)}</td><td>${esc(p.name)}</td><td class="num">${ov(p.overall)}</td></tr>`).join('')}</table>` : '<p class="muted small">Marque no Elenco quem fica fora da lista.</p>'}</div>
      </div></div>`;
    if (!mine) return;
    document.getElementById('fm').onchange = (e) => { formation = e.target.value; draw(); };
    body.querySelectorAll('[data-slot]').forEach((el) => el.onclick = () => pickForSlot(+el.dataset.slot));
    document.getElementById('autoXI').onclick = () => {
      const used = new Set(); lineup = slots.map(() => null);
      const pool = d.players.filter((p) => !p.unlisted).sort((a, b) => b.overall - a.overall);
      slots.forEach((s, i) => { const p = pool.find((x) => !used.has(x.id) && x.position === s.pos); if (p) { used.add(p.id); lineup[i] = p.id; } });
      slots.forEach((s, i) => { if (!lineup[i]) { const p = pool.find((x) => !used.has(x.id) && altsOf(x).includes(s.pos)); if (p) { used.add(p.id); lineup[i] = p.id; } } });
      slots.forEach((s, i) => { if (!lineup[i]) { const p = pool.find((x) => !used.has(x.id) && (s.pos === 'GOL') === (x.position === 'GOL')) || pool.find((x) => !used.has(x.id)); if (p) { used.add(p.id); lineup[i] = p.id; } } });
      draw();
    };
    document.getElementById('saveXI').onclick = () => act(() => api(`/api/teams/${t.id}/lineup`, { method: 'PUT', body: { formation, lineup } }), 'Escalação salva!');
    function pickForSlot(i) {
      const s = slots[i];
      // ordena pelo que cada um rende nessa posição, e mostra a perda de quem seria improvisado
      const opts = d.players.filter((p) => !p.unlisted).sort((a, b) => effAt(b, s.pos) - effAt(a, s.pos) || b.overall - a.overall);
      openModal(`<h2>${s.pos} — escolher jogador</h2><div class="pick-list">
        <button data-pid=""><span class="muted">— Deixar vazio —</span></button>
        ${opts.map((p) => { const e = effAt(p, s.pos); return `<button data-pid="${p.id}">${posTags(p)} <span style="flex:1">${esc(p.name)}${p.unavailable ? ` <span class="tag bad">${esc(p.unavailable_reason || 'fora')}</span>` : ''}</span>${lineup.includes(p.id) ? '<span class="tag">no XI</span>' : ''}
          ${e !== p.overall ? `<span class="eff-old">${p.overall}</span> ${ov(fmtN(e))} <span class="tag ${isAlt(p, s.pos) ? 'info' : p.overall - e >= 10 ? 'bad' : 'warn'}">-${fmtN(Math.round((p.overall - e) * 10) / 10)}</span>` : ov(p.overall)}</button>`; }).join('')}
      </div><div class="row" style="margin-top:12px"><button class="btn ghost" data-close>Fechar</button></div>`);
      document.querySelectorAll('[data-pid]').forEach((b) => b.onclick = () => {
        const pid = b.dataset.pid ? +b.dataset.pid : null;
        const prev = lineup.indexOf(pid);
        if (pid && prev >= 0) lineup[prev] = lineup[i]; // troca de lugar
        lineup[i] = pid; closeModal(); draw();
      });
    }
  };
  draw();
}

function renderSquad(body, d) {
  const mine = d.canManage;
  const isAdmin = state.me?.is_admin;
  const canBuy = state.myTeam && state.myTeam.id !== d.team.id;
  const owner = state.myTeam && state.myTeam.id === d.team.id; // dono pede aumento; o admin aprova
  const xi = new Set(d.team.lineup.filter(Boolean));
  body.innerHTML = `
    ${mine ? `<div class="notice" style="margin-bottom:14px">Para trazer personagens novos (de fora da liga), use <a href="#/negociacoes/pedidos">Negociações → Pedidos ao admin</a>. Para subir o overall de alguém, clique em <b>⬆️ Pedir aumento</b>; para ele ganhar até ${MAX_ALT} posições extras (onde rende quase igual), em <b>➕ Posições</b>. Venda, multa e "não relacionado" você muda aqui mesmo. A posição só o admin muda; na escalação você pode improvisar qualquer um, mas fora das posições dele ele rende menos.</div>` : ''}
    ${d.players.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Pos</th><th>Personagem</th><th class="num">OVR</th><th>Destaques</th><th>Situação</th><th>Mercado</th><th></th></tr></thead>
      <tbody>${d.players.map((p) => `<tr>
        <td>${isAdmin ? `<select data-pos="${p.id}" style="width:auto;padding:4px 6px">${POSITIONS.map((x) => `<option ${x === p.position ? 'selected' : ''}>${x}</option>`).join('')}</select>${altTags(p)}` : posTags(p)}</td>
        <td><div class="row" style="gap:8px;flex-wrap:nowrap">${p.image_url ? `<img class="avatar" src="${esc(p.image_url)}" alt="" onerror="this.remove()">` : ''}<div><button class="linkish" data-view="${p.id}" title="Ver atributos">${esc(p.name)}</button>${p.origin ? `<div class="small muted">${esc(p.origin)}</div>` : ''}</div></div></td>
        <td class="num">${ov(p.overall)}</td>
        <td>${topAttrs(p)}</td>
        <td>${p.unlisted ? '<span class="tag">Não relacionado</span>' : xi.has(p.id) ? '<span class="tag ok">Titular</span>' : '<span class="tag info">Reserva</span>'}${p.unavailable ? ` <span class="tag bad">${p.unavailable_reason && p.unavailable_reason.startsWith('Suspenso') ? '🟥' : '🤕'} ${esc(p.unavailable_reason || 'Fora')}</span>` : ''}</td>
        <td>${saleTags(p)}</td>
        <td style="text-align:right;white-space:nowrap">
          ${owner ? `<button class="btn sm" data-raise="${p.id}" title="Pedir ao admin para subir o overall">⬆️ Pedir aumento</button>` : ''}
          ${owner && p.position !== 'GOL' ? `<button class="btn sm" data-alt="${p.id}" title="Pedir ao admin posições extras para esse jogador">➕ Posições</button>` : ''}
          ${mine ? `<button class="btn sm" data-edit="${p.id}">Gerenciar</button>` : ''}
          ${canBuy ? `<button class="btn sm gold" data-buy="${p.id}">Solicitar</button>` : ''}
          ${isAdmin && !mine ? `<button class="btn sm" data-edit="${p.id}">Admin</button>` : ''}
        </td></tr>`).join('')}</tbody></table></div>` : `<div class="empty">Elenco vazio. ${mine ? 'Peça seus personagens em <a href="#/negociacoes/pedidos">Pedidos ao admin</a>.' : ''}</div>`}`;
  body.querySelectorAll('[data-pos]').forEach((s) => s.onchange = () => {
    const p = d.players.find((x) => x.id === +s.dataset.pos);
    // o overall sai dos atributos na posição: avisa antes se ele muda
    const novo = p.attrs ? overallFrom(p.attrs, s.value) : p.overall;
    if (novo !== p.overall && !confirm(`Como ${s.value}, ${p.name} fica com overall ${novo} (hoje é ${p.overall} como ${p.position}), por causa dos atributos dele. Mudar mesmo?`)) { s.value = p.position; return; }
    act(() => api(`/api/players/${s.dataset.pos}`, { method: 'PUT', body: { position: s.value } }), novo !== p.overall ? `Posição atualizada · overall ${novo}` : 'Posição atualizada');
  });
  body.querySelectorAll('[data-view]').forEach((b) => b.onclick = () => viewPlayerModal(d.players.find((p) => p.id === +b.dataset.view)));
  body.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => editPlayerModal(d.players.find((p) => p.id === +b.dataset.edit)));
  body.querySelectorAll('[data-buy]').forEach((b) => b.onclick = () => offerModal(d.players.find((p) => p.id === +b.dataset.buy), d.team));
  body.querySelectorAll('[data-raise]').forEach((b) => b.onclick = () => raiseModal(d.players.find((p) => p.id === +b.dataset.raise)));
  body.querySelectorAll('[data-alt]').forEach((b) => b.onclick = () => altModal(d.players.find((p) => p.id === +b.dataset.alt)));
}

// Pedido de posições extras: o dono marca até 2 e o admin aprova (pode mudar a escolha).
function altModal(p) {
  openModal(`<h2>➕ Posições extras</h2>
    <div class="row" style="margin-bottom:12px">${posTags(p)} <b>${esc(p.name)}</b> <span class="spacer"></span>${ov(p.overall)}</div>
    <form id="alf">
      <label>Onde ${esc(p.name)} também pode jogar</label><div id="alPick"></div>
      <div class="field" style="margin-top:12px"><label>Motivo / observação</label><input name="note" maxlength="300" placeholder="Ex.: na obra ele joga de ponta também"></div>
      <p class="small muted">Desmarque todas para pedir que ele volte a jogar só de ${p.position}. O admin aprova (e pode mudar a escolha).</p>
      <div class="row" style="margin-top:14px"><button class="btn primary" type="submit">Enviar pedido ao admin</button><button type="button" class="btn ghost" data-close>Cancelar</button></div>
    </form>`);
  const pk = altPicker(document.getElementById('alPick'), { primary: p.position, selected: altsOf(p) });
  onSubmit(document.getElementById('alf'), async (d) => {
    await api('/api/requests', { body: { type: 'posicoes', player_id: p.id, alt_positions: pk.get(), note: d.note } });
    closeModal(); toast('Pedido enviado ao admin!'); await refreshMe();
  });
}

// Pedido de aumento de overall: o dono escolhe o overall novo e vê como os atributos ficariam.
// O admin aprova (pode ajustar o número) e os atributos da posição sobem até ele.
function raiseModal(p) {
  if (p.overall >= 99) { toast(`${p.name} já está no 99.`, true); return; }
  const base = p.attrs || suggestAttrs(p.position, p.overall);
  openModal(`<h2>⬆️ Aumento de overall</h2>
    <div class="row" style="margin-bottom:12px">${posTags(p)} <b>${esc(p.name)}</b> <span class="spacer"></span><span class="muted small">hoje</span> ${ov(p.overall)}</div>
    <form id="raf">
      <div class="fields"><div><label>Overall pedido</label><input name="new_overall" id="raTo" type="number" min="${p.overall + 1}" max="99" value="${Math.min(99, p.overall + 1)}" required></div>
      <div><label>Motivo / observação</label><input name="note" maxlength="300" placeholder="Ex.: craque da rodada, evolução na obra"></div></div>
      <div style="margin-top:14px"><label>Como os atributos ficariam</label><div id="raPrev"></div>
        <div class="small muted" style="margin-top:6px">Prévia: o admin decide o overall final e pode ajustar os atributos antes de aprovar.</div></div>
      <div class="row" style="margin-top:14px"><button class="btn primary" type="submit">Enviar pedido ao admin</button><button type="button" class="btn ghost" data-close>Cancelar</button></div>
    </form>`);
  const toEl = document.getElementById('raTo');
  const prev = () => {
    const to = Math.max(p.overall + 1, Math.min(99, +toEl.value || p.overall + 1));
    document.getElementById('raPrev').innerHTML = attrBars(fitAttrs(base, p.position, to), p.position);
  };
  toEl.oninput = prev; prev();
  onSubmit(document.getElementById('raf'), async (d) => {
    await api('/api/requests', { body: { type: 'renovacao', player_id: p.id, new_overall: d.new_overall, note: d.note } });
    closeModal(); toast('Pedido enviado ao admin!'); await refreshMe();
  });
}

async function editPlayerModal(p) {
  const isAdmin = state.me?.is_admin;
  const teams = isAdmin ? await api('/api/teams') : [];
  openModal(`<h2>${esc(p.name)}</h2>
    <form id="pf">
      ${isAdmin ? `<div class="fields"><div><label>Nome</label><input name="name" value="${esc(p.name)}"></div><div><label>Obra / origem</label><input name="origin" value="${esc(p.origin || '')}"></div></div>
      <div class="fields" style="margin-top:12px">
      <div><label>Time</label><select name="team_id"><option value="">— Sem clube —</option>${teams.map((t) => `<option value="${t.id}" ${t.id === p.team_id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div></div>` : ''}
      <div class="fields" style="margin-top:12px"><div><label>Posição</label>${isAdmin ? `<select name="position" id="pfpos">${POSITIONS.map((x) => `<option ${x === p.position ? 'selected' : ''}>${x}</option>`).join('')}</select>` : `<div style="padding:8px 0">${posTags(p)} <span class="small muted">só o admin muda</span></div>`}</div>
      <div><label>Foto (URL, opcional)</label><input name="image_url" value="${esc(p.image_url || '')}" placeholder="https://..."></div></div>
      ${isAdmin ? '<div style="margin-top:12px"><label>Posições extras</label><div id="pfalt"></div></div>' : ''}
      <div style="margin-top:14px"><label>Atributos${isAdmin ? ' (o overall é calculado por eles; digite um overall para ajustar todos de uma vez)' : ''}</label>
        <div id="pfattrs"></div><div id="pfnote" class="small muted" style="margin-top:6px"></div></div>
      <div style="margin:14px 0" class="stack">
        <label class="check"><input type="checkbox" name="unlisted" ${p.unlisted ? 'checked' : ''}> Não relacionado (fora da lista de jogo)</label>
        <label class="check"><input type="checkbox" name="for_sale" ${p.for_sale ? 'checked' : ''}> Colocar à venda no mercado</label>
        <div><label>Multa rescisória em Resenhais (opcional)</label><input name="asking_price" type="number" min="0" value="${p.asking_price ?? ''}" placeholder="Sem multa">
          <div class="small muted" style="margin-top:4px">Quem oferecer esse valor (só em Resenhais) leva o jogador <b>sem precisar do seu aceite</b>; o admin ainda homologa. Vale mesmo sem marcar "à venda" e aparece pra todo mundo. Deixe vazio para não ter multa.</div></div>
      </div>
      <div class="row"><button class="btn primary" type="submit">Salvar</button><button type="button" class="btn ghost" data-close>Cancelar</button>
      ${isAdmin ? '<span class="spacer"></span><button type="button" class="btn danger" id="delP">Excluir</button>' : ''}</div>
    </form>`);
  const posSel = document.getElementById('pfpos');
  const note = document.getElementById('pfnote');
  let editor = null;
  if (isAdmin) {
    editor = mountAttrEditor(document.getElementById('pfattrs'), { position: p.position, attrs: p.attrs || suggestAttrs(p.position, p.overall), fitInput: true });
    const alt = altPicker(document.getElementById('pfalt'), { primary: p.position, selected: altsOf(p) });
    posSel.onchange = () => { editor.setPosition(posSel.value); alt.setPrimary(posSel.value); };
    editor.alt = alt;
  } else {
    // dono: só vê os atributos (posição e atributos são do admin)
    document.getElementById('pfattrs').innerHTML = attrBars(p.attrs, p.position);
    note.innerHTML = 'Só o admin altera posição, posições extras e atributos. Para pedir, use ⬆️ Pedir aumento ou ➕ Posições no elenco. Na escalação dá para improvisar o jogador em outra posição, mas lá ele rende menos.';
  }
  onSubmit(document.getElementById('pf'), async (d) => {
    if (editor) { d.attrs = editor.get(); d.alt_positions = editor.alt.get(); }
    await api(`/api/players/${p.id}`, { method: 'PUT', body: d }); closeModal(); toast('Salvo!'); route();
  });
  const del = document.getElementById('delP');
  if (del) del.onclick = () => { if (confirm(`Excluir ${p.name} de vez?`)) act(async () => { await api(`/api/admin/players/${p.id}`, { method: 'DELETE' }); closeModal(); }, 'Jogador excluído'); };
}

async function offerModal(p, seller) {
  if (!state.myTeam) { toast('Você precisa ter um time aprovado para negociar.', true); return; }
  const mine = await api(`/api/teams/${state.myTeam.id}`);
  const free = !p.team_id;
  openModal(`<h2>Solicitar ${esc(p.name)}</h2>
    <div class="row" style="margin-bottom:12px">${posTags(p)} ${ov(p.overall)} ${seller ? teamChip(seller) : '<span class="tag">Sem clube</span>'}
      ${saleTags(p)}</div>
    ${!free && p.asking_price != null ? `<div class="notice" style="margin-bottom:12px">💰 <b>Multa rescisória: ${esc(p.asking_price)} Resenhais.</b>
      Oferecendo esse valor, só em Resenhais (sem jogadores na troca), a proposta vai <b>direto pro admin</b>, sem precisar do aceite do dono.
      ${mine.team.balance >= p.asking_price ? '<div style="margin-top:8px"><button type="button" class="btn sm gold" id="payClause">Pagar a multa</button></div>' : `<div class="small" style="color:var(--yellow);margin-top:6px">Seu saldo (${mine.team.balance}) não cobre a multa.</div>`}</div>` : ''}
    <form id="of">
      <div class="field"><label>Resenhais oferecidos (seu saldo: ${mine.team.balance})</label><input name="amount" type="number" min="0" max="${mine.team.balance}" value="${p.asking_price != null && p.asking_price <= mine.team.balance ? p.asking_price : 0}">
        <div class="small" id="clauseHint" style="margin-top:4px"></div></div>
      ${free ? '' : `<label>Jogadores do seu time na troca (opcional)</label>
      <div class="pick-list" style="max-height:220px;margin-bottom:12px">${mine.players.map((x) => `<label class="check" style="padding:7px 10px;border-bottom:1px solid var(--line)"><input type="checkbox" data-multi="1" name="op" value="${x.id}"> ${pos(x.position)} <span style="flex:1">${esc(x.name)}</span> ${ov(x.overall)}</label>`).join('') || '<p class="muted small" style="padding:10px">Seu elenco está vazio.</p>'}</div>`}
      <div class="field"><label>Recado pro dono (opcional)</label><input name="message" maxlength="300" placeholder="Ex.: troca pau a pau, você ainda sai ganhando"></div>
      <p class="small muted">${free ? 'Jogador sem clube: o pedido vai direto pro admin.' : 'O dono do time recebe a proposta e aceita ou recusa. Depois, o admin homologa.'}</p>
      <div class="row"><button class="btn gold" type="submit">Enviar proposta</button><button type="button" class="btn ghost" data-close>Cancelar</button></div>
    </form>`);
  // diz na hora se a oferta cobre a multa (vai direto pro admin) ou se o dono decide
  const form = document.getElementById('of');
  const hint = () => {
    const h = document.getElementById('clauseHint');
    if (free || p.asking_price == null) { h.textContent = ''; return; }
    const amt = +form.amount.value || 0, withPlayers = !!form.querySelector('input[name=op]:checked');
    h.innerHTML = amt >= p.asking_price && !withPlayers ? '<span style="color:var(--green)">✔ Cobre a multa: vai direto pro admin.</span>'
      : `<span class="muted">${withPlayers ? 'Com jogadores na troca' : `Abaixo da multa (${esc(p.asking_price)})`}: o dono decide se aceita.</span>`;
  };
  form.addEventListener('input', hint); form.addEventListener('change', hint); hint();
  const pay = document.getElementById('payClause');
  if (pay) pay.onclick = () => { form.amount.value = p.asking_price; form.querySelectorAll('input[name=op]').forEach((c) => { c.checked = false; }); hint(); };
  onSubmit(form, async (d) => {
    const offer_players = [...document.querySelectorAll('#of input[name=op]:checked')].map((c) => +c.value);
    const r = await api('/api/transfers', { body: { player_id: p.id, amount: +d.amount || 0, offer_players, message: d.message } });
    closeModal(); toast(r.status === 'aguardando_admin' ? 'Proposta enviada direto para homologação!' : 'Proposta enviada ao dono!'); await refreshMe();
  });
}

function renderTeamMatches(body, d) {
  body.innerHTML = `<div class="card">${d.matches.length ? d.matches.map(matchRow).join('') : '<div class="empty">Sem jogos nesta temporada ainda.</div>'}</div>`;
}
function renderTeamTransfers(body, d) {
  body.innerHTML = d.transfers.length ? d.transfers.map(transferLine).join('') : '<div class="empty">Nenhuma transferência concluída.</div>';
}
function renderLedger(body, d) {
  body.innerHTML = `<div class="card"><h3>Extrato de Resenhais</h3><table><thead><tr><th>Data</th><th>Descrição</th><th class="num">Valor</th></tr></thead>
    <tbody>${d.ledger.map((l) => `<tr><td class="small muted">${fmtDate(l.created_at)}</td><td>${esc(l.reason)}</td><td class="num">${coin(l.amount)}</td></tr>`).join('')}</tbody></table></div>`;
}
function renderEditTeam(body, d) {
  const t = d.team;
  body.innerHTML = `<div class="card" style="max-width:640px;margin-bottom:16px"><h3>Escudo</h3>
    <div class="row">${shield(t, 'lg')}<div class="stack" style="flex:1">
      <p class="small muted" style="margin:0">PNG com fundo transparente fica melhor. A imagem é ajustada para 256×256.</p>
      <div class="row"><label class="btn primary" style="margin:0">Enviar escudo<input type="file" id="logoIn" accept="image/*" hidden></label>
      ${t.logo_v ? '<button class="btn danger" id="logoDel" type="button">Remover</button>' : ''}</div></div></div></div>
    <div class="card" style="max-width:640px"><form id="ef">
    ${state.me.is_admin ? `<div class="field"><label>Nome (só admin)</label><input name="name" value="${esc(t.name)}"></div>` : ''}
    <div class="fields"><div><label>Sigla</label><input name="short" maxlength="3" value="${esc(t.short)}"></div><div><label>Emoji do escudo</label><input name="emoji" maxlength="8" value="${esc(t.emoji)}"></div></div>
    <div class="fields" style="margin-top:12px"><div><label>Mascote</label><input name="mascot" value="${esc(t.mascot || '')}"></div><div><label>Estádio</label><input name="stadium" value="${esc(t.stadium || '')}"></div></div>
    <div class="row" style="margin:14px 0"><div><label>Cor 1</label><input type="color" name="color1" value="${esc(t.color1)}"></div><div><label>Cor 2</label><input type="color" name="color2" value="${esc(t.color2)}"></div></div>
    <button class="btn primary" type="submit">Salvar</button></form></div>`;
  onSubmit(document.getElementById('ef'), async (f) => { await api(`/api/teams/${t.id}`, { method: 'PUT', body: f }); toast('Clube atualizado!'); route(); });
  bindLogoUpload(document.getElementById('logoIn'), t.id);
  const del = document.getElementById('logoDel');
  if (del) del.onclick = () => act(() => api(`/api/teams/${t.id}/logo`, { method: 'PUT', body: { logo: null } }), 'Escudo removido');
}

// Lê a imagem, ajusta para 256x256 (sem cortar) e envia como data URL
function imageToDataURL(file, size = 256) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('Escolha um arquivo de imagem.'));
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = size;
      const k = Math.min(size / img.width, size / img.height);
      const w = img.width * k, h = img.height * k;
      c.getContext('2d').drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Não consegui ler essa imagem.'));
    img.src = URL.createObjectURL(file);
  });
}
function bindLogoUpload(input, teamId) {
  if (!input) return;
  input.onchange = async () => {
    const f = input.files[0]; if (!f) return;
    act(async () => api(`/api/teams/${teamId}/logo`, { method: 'PUT', body: { logo: await imageToDataURL(f) } }), 'Escudo atualizado!');
  };
}

// ---------- MERCADO ----------
const mkt = { q: '', pos: '', team: '', for_sale: false, sort: 'overall' };
routes.mercado = async (sub) => {
  const settings = await api('/api/settings'); state.settings = settings;
  const open = settings.market_open === '1';
  if (sub === 'feed') {
    const feed = await api('/api/transfers/feed');
    $app.innerHTML = `<div class="card-head"><h1>Transferências</h1><a class="btn" href="#/mercado">← Voltar ao mercado</a></div>
      ${feed.length ? feed.map((t) => `${transferLine(t)}<div class="small muted" style="margin:-4px 0 10px 4px">${fmtDate(t.updated_at)}</div>`).join('') : '<div class="empty">Nenhuma transferência ainda.</div>'}`;
    return;
  }
  const teams = await api('/api/teams');
  $app.innerHTML = `
    <div class="card-head"><h1>Mercado</h1><div class="row"><span class="tag ${open ? 'ok' : 'bad'}">${open ? `Aberto${settings.market_deadline ? ' até ' + new Date(settings.market_deadline + 'T12:00').toLocaleDateString('pt-BR') : ''}` : 'Fechado'}</span><a class="btn sm" href="#/mercado/feed">Transferências concluídas</a></div></div>
    ${state.myTeam ? `<div class="notice" style="margin-bottom:14px">Seu saldo: ${coin(state.myTeam.balance)} · Clique em <b>Solicitar</b> para fazer uma proposta. O dono decide, o admin homologa.</div>` : ''}
    <div class="card" style="margin-bottom:14px"><div class="fields">
      <div><label>Buscar</label><input id="mq" placeholder="Nome ou obra" value="${esc(mkt.q)}"></div>
      <div><label>Posição</label><select id="mpos"><option value="">Todas</option>${POSITIONS.map((p) => `<option ${p === mkt.pos ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
      <div><label>Time</label><select id="mteam"><option value="">Todos</option><option value="livre" ${mkt.team === 'livre' ? 'selected' : ''}>Sem clube</option>${teams.map((t) => `<option value="${t.id}" ${String(t.id) === mkt.team ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
      <div><label>Ordenar</label><select id="msort"><option value="overall">Overall</option><option value="name" ${mkt.sort === 'name' ? 'selected' : ''}>Nome</option><option value="price" ${mkt.sort === 'price' ? 'selected' : ''}>Preço</option></select></div>
    </div><label class="check" style="margin-top:12px"><input type="checkbox" id="msale" ${mkt.for_sale ? 'checked' : ''}> Só quem está à venda</label></div>
    <div id="mlist" class="card"><div class="loading">Carregando…</div></div>`;
  const load = async () => {
    const qs = new URLSearchParams({ q: mkt.q, pos: mkt.pos, team: mkt.team, sort: mkt.sort, ...(mkt.for_sale ? { for_sale: 1 } : {}) });
    const list = await api('/api/players?' + qs);
    const el = document.getElementById('mlist');
    el.innerHTML = list.length ? `<div class="table-wrap"><table><thead><tr><th>Pos</th><th>Personagem</th><th class="num">OVR</th><th>Destaques</th><th>Clube</th><th>Mercado</th><th></th></tr></thead><tbody>
      ${list.map((p) => {
        const team = p.team_id ? { id: p.team_id, name: p.team_name, emoji: p.team_emoji, color1: p.team_color1, color2: p.team_color2, logo_v: p.team_logo_v } : null;
        const own = state.myTeam && p.team_id === state.myTeam.id;
        return `<tr><td>${posTags(p)}</td><td><button class="linkish" data-view="${p.id}" title="Ver atributos">${esc(p.name)}</button>${p.origin ? `<div class="small muted">${esc(p.origin)}</div>` : ''}</td><td class="num">${ov(p.overall)}</td>
        <td>${topAttrs(p)}</td>
        <td>${teamChip(team)}</td><td>${saleTags(p)}</td>
        <td style="text-align:right">${state.myTeam && !own && open ? `<button class="btn sm gold" data-buy="${p.id}">Solicitar</button>` : own ? '<span class="tag">seu</span>' : ''}</td></tr>`;
      }).join('')}</tbody></table></div>` : '<div class="empty">Nenhum personagem encontrado.</div>';
    el.querySelectorAll('[data-view]').forEach((b) => b.onclick = () => viewPlayerModal(list.find((x) => x.id === +b.dataset.view)));
    el.querySelectorAll('[data-buy]').forEach((b) => b.onclick = () => {
      const p = list.find((x) => x.id === +b.dataset.buy);
      offerModal(p, p.team_id ? { id: p.team_id, name: p.team_name, emoji: p.team_emoji, color1: p.team_color1, color2: p.team_color2, logo_v: p.team_logo_v } : null);
    });
  };
  let deb;
  document.getElementById('mq').oninput = (e) => { mkt.q = e.target.value; clearTimeout(deb); deb = setTimeout(load, 250); };
  document.getElementById('mpos').onchange = (e) => { mkt.pos = e.target.value; load(); };
  document.getElementById('mteam').onchange = (e) => { mkt.team = e.target.value; load(); };
  document.getElementById('msort').onchange = (e) => { mkt.sort = e.target.value; load(); };
  document.getElementById('msale').onchange = (e) => { mkt.for_sale = e.target.checked; load(); };
  load();
};

// ---------- NEGOCIAÇÕES ----------
routes.negociacoes = async (sub) => {
  if (needLogin()) return;
  if (!state.myTeam) {
    $app.innerHTML = `<div class="empty">Você precisa de um time aprovado para negociar. <a href="#/times">Escolher time</a></div>`;
    return;
  }
  const [mine, reqs] = await Promise.all([api('/api/transfers/mine'), api('/api/requests/mine')]);
  const tabs = [['recebidas', `Recebidas${state.pendingOffers ? ` (${state.pendingOffers})` : ''}`], ['enviadas', 'Enviadas'], ['pedidos', 'Pedidos ao admin']];
  const cur = tabs.some(([k]) => k === sub) ? sub : 'recebidas';
  $app.innerHTML = `<h1>Negociações</h1>
    <div class="tabs">${tabs.map(([k, l]) => `<button class="${k === cur ? 'active' : ''}" onclick="location.hash='#/negociacoes/${k}'">${l}</button>`).join('')}</div><div id="nb"></div>`;
  const nb = document.getElementById('nb');
  const offerCard = (t, side) => `<div class="offer">
    <div class="swap">${side === 'received' ? teamChip(t.buyer) : teamChip(t.seller)} <span class="muted small">${side === 'received' ? 'quer' : 'você pediu'}</span>
      <b>${esc(t.player?.name)}</b> ${t.player ? pos(t.player.position) + ' ' + ov(t.player.overall) : ''}<span class="spacer"></span>${statusTag(t.status)}</div>
    <div class="small" style="margin-top:8px">Oferta: ${t.amount ? coin(t.amount) : ''}${t.amount && t.offer_players.length ? ' + ' : ''}${t.offer_players.map((p) => `<b>${esc(p.name)}</b> (${p.position} ${p.overall})`).join(', ')}${!t.amount && !t.offer_players.length ? '<span class="muted">nada (de graça)</span>' : ''}</div>
    ${t.message ? `<div class="small muted" style="margin-top:4px">“${esc(t.message)}”</div>` : ''}
    ${t.admin_note ? `<div class="small" style="margin-top:4px;color:var(--yellow)">Obs.: ${esc(t.admin_note)}</div>` : ''}
    <div class="row small muted" style="margin-top:8px">${fmtDate(t.created_at)}<span class="spacer"></span>
      ${side === 'received' && t.status === 'aguardando_dono' ? `<button class="btn sm primary" data-acc="${t.id}">Aceitar</button><button class="btn sm danger" data-rej="${t.id}">Recusar</button>` : ''}
      ${side === 'sent' && ['aguardando_dono', 'aguardando_admin'].includes(t.status) ? `<button class="btn sm ghost" data-can="${t.id}">Cancelar</button>` : ''}
    </div></div>`;
  if (cur === 'recebidas') {
    nb.innerHTML = mine.received.length ? mine.received.map((t) => offerCard(t, 'received')).join('') : '<div class="empty">Nenhuma proposta recebida.</div>';
  } else if (cur === 'enviadas') {
    nb.innerHTML = mine.sent.length ? mine.sent.map((t) => offerCard(t, 'sent')).join('') : '<div class="empty">Você não fez propostas. Vá ao <a href="#/mercado">mercado</a>.</div>';
  } else {
    const team = await api(`/api/teams/${state.myTeam.id}`);
    nb.innerHTML = `<div class="grid g2"><div class="card"><h2>Novo pedido</h2>
      <form id="rf">
        <div class="field"><label>Tipo</label><select name="type" id="rtype">
          <option value="novo_jogador">Cadastrar personagem(ns) no meu time</option>
          <option value="renovacao">Aumento de overall de um jogador</option>
          <option value="posicoes">Posições extras de um jogador</option>
          <option value="outro">Outro pedido</option></select></div>
        <div id="rfields"></div>
        <button class="btn primary" type="submit">Enviar ao admin</button>
      </form></div>
      <div class="card"><h2>Meus pedidos</h2>${reqs.length ? reqs.map((r) => `<div class="offer">
        <div class="row"><b>${esc(REQ_LABEL[r.type] || r.type)}</b><span class="spacer"></span>${statusTag(r.status)}</div>
        <div class="small muted" style="margin-top:6px">${requestSummary(r)}</div>
        ${r.admin_note ? `<div class="small" style="color:var(--yellow)">Admin: ${esc(r.admin_note)}</div>` : ''}
        <div class="row small muted" style="margin-top:6px">${fmtDate(r.created_at)}<span class="spacer"></span>${r.status === 'pendente' ? `<button class="btn sm ghost" data-rc="${r.id}">Cancelar</button>` : ''}</div></div>`).join('') : '<div class="empty">Nenhum pedido.</div>'}</div></div>`;
    // pedido de personagem: a lista vira cartões com atributos sorteados, que o dono confere antes de enviar
    let parsed = null, parsedLines = null, editors = [], alts = [], altPk = null;
    const genAttrs = async () => {
      const lines = document.querySelector('#rf [name=lines]').value;
      parsed = await api('/api/players/parse', { body: { lines } });
      parsedLines = lines;
      const box = document.getElementById('rplayers');
      box.innerHTML = `<div class="notice warn" style="margin:12px 0">⚠️ Os atributos definem o overall. Sorteie de novo ou ajuste como quiser,
        mas o <b>admin pode mexer nos atributos antes de aprovar</b>, e aí o overall pode mudar.</div>
        ${parsed.map((p, i) => `<div class="pcard"><div class="row" style="margin-bottom:8px">${pos(p.position)} <b>${esc(p.name)}</b>
          ${p.origin ? `<span class="small muted">${esc(p.origin)}</span>` : ''}</div><div data-ped="${i}"></div>
          <div style="margin-top:8px"><label>Posições extras (opcional)</label><div data-palt="${i}"></div></div></div>`).join('')}`;
      editors = parsed.map((p, i) => mountAttrEditor(box.querySelector(`[data-ped="${i}"]`), { position: p.position, attrs: p.attrs, target: p.requested }));
      alts = parsed.map((p, i) => altPicker(box.querySelector(`[data-palt="${i}"]`), { primary: p.position, selected: p.alt_positions }));
    };
    const fields = () => {
      const type = document.getElementById('rtype').value;
      parsed = null; editors = []; alts = []; altPk = null;
      document.getElementById('rfields').innerHTML = type === 'novo_jogador' ? `
        <div class="field"><label>Um personagem por linha: <code>Nome (POS) OVER [Obra]</code></label>
        <textarea name="lines" placeholder="Theodore (MEI) 96 [Alvin e os Esquilos]\nSuperman Leiteiro (PE/PD) 95\nGojo (ATA/PE/MEI) 94 [Jujutsu Kaisen]"></textarea></div>
        <button type="button" class="btn" id="rgen">🎲 Gerar atributos</button>
        <div id="rplayers"></div>
        <div class="field" style="margin-top:12px"><label>Observação (ex.: pick 1 da LR9, contratação de fora)</label><input name="note" maxlength="300"></div>
        <p class="small muted">Posições: ${POSITIONS.join(', ')}. Para até ${MAX_ALT} posições extras, separe com barra: <code>(ATA/PE/MEI)</code>. Cada personagem ganha atributos (chute, passe, marcação, catar…) sorteados para o overall pedido.</p>`
        : type === 'renovacao' ? `
        <div class="fields"><div><label>Jogador</label><select name="player_id">${team.players.map((p) => `<option value="${p.id}">${esc(p.name)} (${p.overall})</option>`).join('')}</select></div>
        <div><label>Overall pedido</label><input name="new_overall" type="number" min="1" max="99" value="96"></div></div>
        <p class="small muted">Se aprovado, os atributos principais da posição sobem junto até chegar no overall novo.</p>
        <div class="field" style="margin-top:12px"><label>Observação</label><input name="note" maxlength="300"></div>`
        : type === 'posicoes' ? `
        <div class="field"><label>Jogador</label><select name="player_id" id="rapl">${team.players.filter((p) => p.position !== 'GOL').map((p) => `<option value="${p.id}">${esc(p.name)} (${p.position}${altsOf(p).length ? '/' + altsOf(p).join('/') : ''})</option>`).join('')}</select></div>
        <div class="field"><label>Posições extras</label><div id="rapk"></div></div>
        <div class="field" style="margin-top:12px"><label>Observação</label><input name="note" maxlength="300"></div>`
        : `<div class="field"><label>Descreva o pedido</label><textarea name="note" style="font-family:inherit"></textarea></div>`;
    };
    const mountAltReq = () => {
      const sel = document.getElementById('rapl');
      if (!sel) return;
      const pick = () => { const p = team.players.find((x) => x.id === +sel.value); const box = document.getElementById('rapk'); box.replaceWith(box.cloneNode(false)); altPk = p ? altPicker(document.getElementById('rapk'), { primary: p.position, selected: altsOf(p) }) : null; };
      sel.onchange = pick; pick();
    };
    document.getElementById('rtype').onchange = () => { fields(); mountAltReq(); }; fields(); mountAltReq();
    document.getElementById('rfields').addEventListener('click', (e) => {
      if (e.target.id === 'rgen') genAttrs().catch((err) => toast(err.message, true));
    });
    onSubmit(document.getElementById('rf'), async (d) => {
      if (d.type === 'novo_jogador') {
        // sem conferir os atributos (ou a lista mudou depois): gera primeiro e pede pra conferir
        if (!parsed || parsedLines !== d.lines) { await genAttrs(); toast('Confira os atributos e clique em "Enviar ao admin" de novo.'); return; }
        d = { type: d.type, note: d.note, players: parsed.map((p, i) => ({ name: p.name, position: p.position, alt_positions: alts[i].get(), origin: p.origin, attrs: editors[i].get() })) };
      }
      if (d.type === 'posicoes') d.alt_positions = altPk ? altPk.get() : [];
      await api('/api/requests', { body: d }); toast('Pedido enviado ao admin!'); route();
    });
    nb.querySelectorAll('[data-rc]').forEach((b) => b.onclick = () => act(() => api(`/api/requests/${b.dataset.rc}/cancel`, { method: 'POST' }), 'Pedido cancelado'));
  }
  nb.querySelectorAll('[data-acc]').forEach((b) => b.onclick = () => { if (confirm('Aceitar essa proposta? Ela vai para homologação do admin.')) act(() => api(`/api/transfers/${b.dataset.acc}/accept`, { method: 'POST' }), 'Proposta aceita!'); });
  nb.querySelectorAll('[data-rej]').forEach((b) => b.onclick = () => { const note = prompt('Quer deixar um recado? (opcional)') ?? null; if (note !== null) act(() => api(`/api/transfers/${b.dataset.rej}/reject`, { body: { note } }), 'Proposta recusada'); });
  nb.querySelectorAll('[data-can]').forEach((b) => b.onclick = () => act(() => api(`/api/transfers/${b.dataset.can}/cancel`, { method: 'POST' }), 'Proposta cancelada'));
};

function requestSummary(r) {
  const p = r.payload || {};
  if (r.type === 'novo_jogador') return (p.players || []).map((x) => `${esc(x.name)} (${[x.position, ...altsOf(x)].join('/')} ${x.overall})`).join(', ') + (p.note ? ` — ${esc(p.note)}` : '');
  if (r.type === 'renovacao') return `${esc(p.player_name)}: ${p.from} → ${p.to}${p.note ? ` — ${esc(p.note)}` : ''}`;
  if (r.type === 'posicoes') { const l = (a) => (a && a.length ? a.join(', ') : 'nenhuma'); return `${esc(p.player_name)} (${esc(p.position)}): extras ${l(p.from)} → <b>${l(p.to)}</b>${p.note ? ` — ${esc(p.note)}` : ''}`; }
  if (r.type === 'assumir_time') return `Assumir ${esc(p.team)}${p.message ? ` — “${esc(p.message)}”` : ''}`;
  if (r.type === 'criar_time') return `Fundar ${esc(p.name)}`;
  return esc(p.note || '');
}

// ---------- TRANSMISSÃO DA PARTIDA ----------
let watchTimer = null;
function stopWatch() { if (watchTimer) { clearTimeout(watchTimer); watchTimer = null; } }
window.addEventListener('hashchange', stopWatch);

// pausa do lance no relógio (se o engine.js em cache for antigo, não quebra)
const holdOf = (e, sp) => (typeof LREngine.holdAfter === 'function' ? LREngine.holdAfter(e, sp) : 0);
const EV_ICON = { goal: '⚽', red: '🟥', yellow: '🟨', injury: '🤕', sub: '🔁', save: '🧤', penSave: '🧤', woodwork: '🥅', miss: '😱', penalty: '⚠️', penMiss: '❌',
  half: '⏸', end: '🏁', kickoff: '▶', second: '▶', added: '⏱', shootGoal: '✅', shootMiss: '❌', shootoutStart: '🎯', shootoutEnd: '🏆', shot: '👟', info: '·' };
const RESTART_ICON = { lateral: '↔️', falta: '✋', escanteio: '🚩' };
const evIcon = (e) => (e.type === 'restart' ? RESTART_ICON[e.kind] || '·' : EV_ICON[e.type] || '·');
const clockOf = (e) => (e.min === 120 ? 'Pên.' : e.add ? `${e.min}+${e.add}'` : `${e.min}'`);

// Campo ao vivo: titulares como botõezinhos e um jogo contínuo por baixo da narração.
// Inspirado no Haxball: a bola quase nunca para. Quem marca encosta no portador, há divididas,
// dribles, inversões, recuo pro goleiro, bola pela lateral e pela linha de fundo.
// Os lances narrados (chute, gol, defesa...) entram por cima, cada um construído do jeito que o
// motor descreveu: tabela, ponta e cruzamento, contra-ataque, chute de fora, jogada individual,
// lançamento, escanteio, falta ou rebote. É só ilustração: o resultado vem do motor.
// O mandante ataca para a direita.
function makeLivePitch(el, m, sim) {
  const other = (s) => (s === 'home' ? 'away' : 'home');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  // profundidade: 0 = próprio gol, 100 = gol adversário; vira coordenada de tela conforme o lado
  const X = (side, depth) => (side === 'home' ? depth : 100 - depth);
  const depthOf = (side, x) => (side === 'home' ? x : 100 - x);
  el.innerHTML = `<div class="lp"><div class="lp-lines"><i class="lp-mid"></i><i class="lp-circle"></i><i class="lp-box l"></i><i class="lp-box r"></i><i class="lp-goal l"></i><i class="lp-goal r"></i></div>
    <div class="lp-ball"></div><div class="lp-flash"></div><div class="lp-cap"></div></div>`;
  const root = el.querySelector('.lp'), ballEl = root.querySelector('.lp-ball'), flash = root.querySelector('.lp-flash'), cap = root.querySelector('.lp-cap');
  const dots = { home: [], away: [] };
  for (const side of ['home', 'away']) {
    const team = m[side];
    const slots = FORMATIONS[sim.formations?.[side]] || FORMATIONS['4-3-3'];
    const used = new Set();
    for (const p of (sim.lineups?.[side] || []).filter((x) => x.starter !== false)) {
      const want = p.slot || p.position;
      let i = slots.findIndex((s, k) => !used.has(k) && s.pos === want);
      if (i < 0) i = slots.findIndex((s, k) => !used.has(k));
      used.add(i);
      const s = slots[i] || { x: 50, y: 50, pos: want };
      const lat = side === 'home' ? s.x : 100 - s.x;
      const d = { side, name: p.name, gk: s.pos === 'GOL', base: clamp(4 + (92 - s.y) * 0.55, 3, 50), top: 8 + lat * 0.84, wob: 0, run: false, out: false, el: document.createElement('div') };
      d.el.className = 'lp-dot';
      d.el.style.setProperty('--c1', team.color1); d.el.style.setProperty('--c2', team.color2);
      d.el.innerHTML = `<b>${s.pos === 'GOL' ? 'G' : ''}</b><span>${esc(p.name)}</span>`;
      root.appendChild(d.el);
      dots[side].push(d);
    }
  }
  const all = () => dots.home.concat(dots.away);
  const onField = (side) => dots[side].filter((d) => !d.out);
  const outfield = (side) => onField(side).filter((d) => !d.gk);
  const gkOf = (side) => onField(side).find((d) => d.gk) || null;
  const homeShare = sim.stats ? clamp(sim.stats.home.poss / 100, 0.25, 0.75) : 0.5;
  const share = (side) => (side === 'home' ? homeShare : 1 - homeShare);

  let ball = { x: 50, y: 50 }, owner = null, poss = null;
  // bola parada: posições travadas (pênalti, falta, escanteio, lateral) e a cobrança armada
  const fixed = new Map();
  let pen = null; // { side, taker } enquanto o pênalti não foi batido
  let halted = true, playing = true, speed = 1, busyUntil = 0, timers = [];
  // fila de lances: um lance só começa quando a jogada anterior termina (nada de bola pulando de um lance pro outro)
  let lockUntil = 0, stopped = false;
  // quem vai atacar no próximo lance (o campo já sabe uns segundos antes): o jogo corrido vai pendendo pra ele
  let lean = null;
  const q = [];
  // o lance aparece no placar e no lance a lance só quando acontece no campo (o gol, quando a bola entra)
  let pendingReveal = null;
  const firePending = () => { const f = pendingReveal; pendingReveal = null; if (f) f(); };
  const holdReveal = (fn, ms) => { firePending(); pendingReveal = fn; later(firePending, ms); };
  const now = () => Date.now();
  const later = (fn, ms) => timers.push(setTimeout(fn, ms / speed));
  const clearLater = (fire = true) => { timers.forEach(clearTimeout); timers = []; if (fire) firePending(); else pendingReveal = null; };
  const busy = (ms) => { busyUntil = Math.max(busyUntil, now() + ms / speed); };
  const isBusy = () => now() < busyUntil;
  const lock = (ms) => { lockUntil = Math.max(lockUntil, now() + ms / speed); busy(ms); };
  // bola parada recolocada longe de onde estava: some e reaparece no lugar, em vez de atravessar o campo
  let lastBall = { x: 50, y: 50 }, jump = false, carryMove = false;
  const place = (x, y) => { if (Math.hypot(x - lastBall.x, (y - lastBall.y) * 0.62) > 10) jump = true; ball = { x, y }; };

  // onde cada um estaria pela formação: o bloco todo anda com a bola; quem "dá a corrida" passa da linha
  function baseSpot(d) {
    const bd = depthOf(d.side, ball.x);
    const attacking = poss === d.side;
    let depth;
    if (d.gk) depth = clamp(4 + (bd - 50) * 0.07, 2.5, 10);
    else {
      depth = d.base + (bd - 50) * (attacking ? 0.62 : 0.4) + (attacking ? 5 : poss ? -3 : 0) + (attacking && d.run ? 9 : 0);
      depth = clamp(Math.max(depth, 6 + d.base * 0.4), 4, 94);
    }
    const top = d.gk ? 50 + (ball.y - 50) * 0.2 : d.top + (ball.y - d.top) * 0.18 + d.wob;
    return { left: X(d.side, depth), top: clamp(top, 5, 95) };
  }
  // marcação: os dois mais perto da bola saem da posição; um encosta no portador, o outro fecha o caminho do gol
  let press = new Map();
  function computePress() {
    press = new Map();
    if (!poss || !owner || halted || fixed.size || owner.gk) return;
    const def = other(poss);
    const back = X(def, 0) < 50 ? -1 : 1;
    outfield(def).map((d) => ({ d, p: baseSpot(d) }))
      .sort((a, b) => Math.hypot(a.p.left - ball.x, a.p.top - ball.y) - Math.hypot(b.p.left - ball.x, b.p.top - ball.y))
      .slice(0, 2).forEach(({ d, p }, i) => {
        const k = i ? 0.55 : 0.85;
        press.set(d, { left: clamp(p.left + (ball.x + back * (i ? 7 : 3) - p.left) * k, 2, 98), top: clamp(p.top + (ball.y + d.wob - p.top) * k, 4, 96) });
      });
  }
  function spot(d) {
    if (fixed.has(d)) return fixed.get(d);
    if (d === owner) return { left: ball.x, top: ball.y };
    if (press.has(d)) return press.get(d);
    return baseSpot(d);
  }
  function draw(force = false) {
    computePress();
    const W = root.clientWidth, H = root.clientHeight;
    const at = (x, y) => `translate3d(${(x * W) / 100}px, ${(y * H) / 100}px, 0) translate(-50%, -50%)`;
    for (const d of all()) {
      const p = spot(d);
      d.el.style.transform = at(p.left, p.top);
      d.el.classList.toggle('out', d.out);
    }
    // a bola anda numa velocidade que depende da distância (chute, passe, lançamento),
    // e quem conduz anda junto com ela
    const dd = Math.hypot(ball.x - lastBall.x, (ball.y - lastBall.y) * 0.62);
    if (jump) {
      ballEl.style.transition = 'none'; ballEl.style.opacity = '0';
      ballEl.style.transform = at(ball.x, ball.y);
      void ballEl.offsetWidth;
      ballEl.style.transition = 'opacity .35s'; ballEl.style.opacity = '1';
    } else if (dd > 0.01 || force) {
      let dur, ease = 'ease-out';
      if (ballEl.classList.contains('fast')) dur = clamp(dd * 0.0045, 0.15, 0.45);
      else if (ballEl.classList.contains('long')) { dur = clamp(dd * 0.014, 0.55, 1.2); ease = 'ease-in-out'; }
      else if (carryMove) { dur = 0.75; ease = 'ease-in-out'; }
      else dur = clamp(dd * 0.011, 0.25, 0.8);
      ballEl.style.transition = `transform ${(dur / speed).toFixed(3)}s ${ease}, opacity .35s`;
      ballEl.style.transform = at(ball.x, ball.y);
    }
    jump = false; carryMove = false; lastBall = { x: ball.x, y: ball.y };
  }
  const setBall = (x, y, o = null) => { ball = { x: clamp(x, 0.5, 99.5), y: clamp(y, 1, 99) }; carryMove = !!o; owner = o; if (o) poss = o.side; draw(); };
  const give = (d) => { if (!d) return; owner = null; const p = spot(d); owner = d; poss = d.side; ball = { x: p.left, y: p.top }; draw(); };
  const dist = (d, x, y) => { const p = spot(d); return Math.hypot(p.left - x, p.top - y); };
  const nearest = (list, x, y) => list.slice().sort((a, b) => dist(a, x, y) - dist(b, x, y))[0] || null;
  const byName = (side, text) => {
    if (!text) return null;
    const list = side ? onField(side) : onField('home').concat(onField('away'));
    return list.slice().sort((a, b) => b.name.length - a.name.length).find((d) => text.includes(d.name)) || null;
  };
  const pulse = (d) => {
    if (!d) return;
    d.el.classList.remove('act'); void d.el.offsetWidth; d.el.classList.add('act');
    clearTimeout(d.pulseT); d.pulseT = setTimeout(() => d.el.classList.remove('act'), 1600);
  };
  let flashT = null;
  const showFlash = (txt, ms = 1600) => {
    flash.textContent = txt; flash.classList.add('on');
    clearTimeout(flashT); flashT = setTimeout(() => flash.classList.remove('on'), ms / speed);
  };
  const kickoff = (side) => {
    fixed.clear(); poss = side; owner = null; place(50, 50);
    const c = outfield(side).sort((a, b) => b.base - a.base)[0];
    if (c) { owner = c; }
    draw();
  };
  const restartFrom = (side) => { const g = gkOf(side); if (g) give(g); else give(nearest(outfield(side), X(side, 10), 50)); };
  // bola longa: viaja mais devagar que um passe
  const longBall = (x, y) => { owner = null; ballEl.classList.add('long'); setBall(x, y); later(() => ballEl.classList.remove('long'), 900); };

  // dividida: a bola fica solta e quem chegar primeiro leva (o mais perto tem mais chance)
  function loose(x, y, favor, ms = 450) {
    owner = null; setBall(x, y);
    later(() => {
      const a = nearest(outfield(favor), ball.x, ball.y), b = nearest(outfield(other(favor)), ball.x, ball.y);
      const da = a ? dist(a, ball.x, ball.y) : 999, db = b ? dist(b, ball.x, ball.y) : 999;
      const win = Math.random() < (db + 4) / (da + db + 8) ? a : b;
      if (win) { pulse(win); give(win); }
    }, ms);
  }
  // lateral: o cobrador vai até a linha, cobra com as mãos para o companheiro mais perto
  function throwIn(side, x, edge) {
    busy(1900);
    const tx = clamp(x, 5, 95), ty = edge < 50 ? 1.5 : 98.5;
    const thrower = nearest(outfield(side), tx, ty);
    if (!thrower) return;
    fixed.set(thrower, { left: tx, top: ty });
    place(tx, ty); owner = thrower; poss = side; draw();
    later(() => {
      fixed.delete(thrower);
      const mate = nearest(outfield(side).filter((d) => d !== thrower), tx, ty < 50 ? 20 : 80);
      give(mate || thrower);
    }, 1200);
  }
  // tiro de meta: o goleiro ajeita a bola na pequena área e sai curto ou dá o chutão
  function goalKick(side) {
    busy(2800);
    fixed.clear();
    const g = gkOf(side);
    owner = null; poss = side;
    place(X(side, 6), rnd(40, 60));
    if (g) { fixed.set(g, { left: X(side, 4.5), top: ball.y }); owner = g; }
    draw();
    later(() => {
      fixed.clear();
      if (Math.random() < 0.4) { give(nearest(outfield(side).filter((d) => d.base < 25), X(side, 14), rnd(20, 80)) || outfield(side)[0]); return; }
      longBall(X(side, rnd(48, 64)), rnd(22, 78));
      later(() => loose(ball.x, ball.y, side, 0), 850);
    }, 1200);
  }
  // escanteio: cobrador na bandeirinha, atacantes e zagueiros misturados na área, goleiro na linha
  function stageCorner(side, topFlank, taker) {
    fixed.clear(); owner = null; poss = side;
    const ty = topFlank ? 1.5 : 98.5, cx = X(side, 99.3);
    const att = outfield(side).slice().sort((a, b) => b.base - a.base);
    const t = taker && !taker.out ? taker : att[3] || att[0];
    if (!t) return null;
    fixed.set(t, { left: cx, top: ty });
    place(cx, ty); owner = t;
    att.filter((d) => d !== t).slice(0, 4).forEach((d, i) => fixed.set(d, { left: X(side, rnd(85, 92)), top: 35 + i * 9.5 + rnd(-2, 2) }));
    outfield(other(side)).sort((a, b) => a.base - b.base).slice(0, 5).forEach((d, i) => fixed.set(d, { left: X(side, rnd(88, 95)), top: 33 + i * 8.5 + rnd(-2, 2) }));
    const g = gkOf(other(side)); if (g) fixed.set(g, { left: X(side, 98), top: 50 });
    draw();
    return t;
  }
  // escanteio que não vira chute: cruzamento, a defesa afasta (ou o goleiro sai e pega)
  function corner(side) {
    clearLater(); busy(4200);
    stageCorner(side, Math.random() < 0.5);
    later(() => { owner = null; ballEl.classList.add('long'); setBall(X(side, rnd(87, 93)), rnd(38, 62)); }, 1100);
    later(() => {
      ballEl.classList.remove('long');
      const def = other(side), g = gkOf(def);
      fixed.clear();
      if (g && Math.random() < 0.3) { pulse(g); give(g); return; }
      pulse(nearest(outfield(def), ball.x, ball.y));
      loose(X(side, rnd(58, 72)), rnd(18, 82), def, 600);
    }, 1900);
  }
  // falta: bola parada no lugar, cobrador atrás dela e barreira se for perto da área
  function stageFreeKick(kick, taker, fouler) {
    fixed.clear(); owner = null; poss = kick;
    const t = taker || nearest(outfield(kick), ball.x, ball.y);
    if (t) fixed.set(t, { left: X(kick, depthOf(kick, ball.x) - 2.5), top: ball.y + 1 });
    if (depthOf(kick, ball.x) > 62) {
      const goalX = X(kick, 100);
      const wall = outfield(other(kick)).filter((d) => d !== fouler).sort((a, b) => dist(a, ball.x, ball.y) - dist(b, ball.x, ball.y)).slice(0, 3);
      const wx = ball.x + (goalX - ball.x) * 0.28, wy = ball.y + (50 - ball.y) * 0.28;
      wall.forEach((d, i) => fixed.set(d, { left: wx, top: wy + (i - 1) * 3.2 }));
    }
    pulse(fouler);
    draw();
    return t;
  }
  // a cobrança: de perto da área é cruzamento na área; de longe, passe curto
  function takeFreeKick(kick, t) {
    fixed.clear();
    if (depthOf(kick, ball.x) > 66) { longBall(X(kick, rnd(86, 92)), rnd(35, 65)); later(() => loose(ball.x, ball.y, kick, 0), 900); }
    else if (t) give(t);
    else draw();
  }
  // Falta com cartão: a bola para onde estava, quem sofreu cobra dali.
  function stageFoul(foulSide, fouler) {
    clearLater(); busy(3000);
    const kick = other(foulSide);
    const t = stageFreeKick(kick, null, fouler);
    later(() => takeFreeKick(kick, t), 2300);
  }

  // Antes de uma bola parada que acontece longe de onde a bola está (pênalti, falta no ataque, escanteio),
  // o time que ataca leva a bola até lá em toques curtos: nada de pênalti com a bola no outro campo.
  // Devolve quanto tempo (ms) a chegada leva.
  function approach(side, depth, y, who) {
    const bd = depthOf(side, ball.x);
    if (bd >= depth - 12 && Math.abs(ball.y - y) < 30) return 0;
    const carrier = who && !who.out ? who : nearest(outfield(side), X(side, depth), y);
    if (!carrier) return 0;
    const steps = [];
    if (poss !== side || !owner || owner.side !== side) steps.push(() => give(nearest(outfield(side), ball.x, ball.y)));
    // do campo de defesa: um passe pro meio primeiro
    if (bd < 45) steps.push(() => { const mid = outfield(side).filter((d) => d !== carrier).sort((a, b) => Math.abs(depthOf(side, spot(a).left) - 55) - Math.abs(depthOf(side, spot(b).left) - 55))[0]; if (mid) give(mid); });
    steps.push(() => { pulse(carrier); setBall(X(side, Math.max(depthOf(side, ball.x) + 4, depth - 14)), clamp(y + rnd(-12, 12), 8, 92), carrier); });
    steps.push(() => setBall(X(side, depth), y, carrier));
    steps.forEach((fn, i) => later(fn, i * 520));
    return steps.length * 520;
  }

  // um passo de jogo corrido
  function step() {
    if (halted || !playing || isBusy() || fixed.size) return;
    for (const d of all()) d.wob = clamp(d.wob * 0.7 + rnd(-1.2, 1.2), -2.5, 2.5);
    if (!poss || !owner || owner.out) { give(nearest(outfield(poss || 'home'), ball.x, ball.y)); return; }
    const side = poss, opp = other(side), bd = depthOf(side, ball.x), here = spot(owner);
    // o próximo lance é do outro time: ele aperta e recupera a bola
    if (lean && lean !== side && !owner.gk) {
      if (Math.random() < 0.55) { const t = [...press.keys()][0] || nearest(outfield(lean), ball.x, ball.y); pulse(t); give(t); }
      else setBall(X(side, bd + rnd(-4, 3)), clamp(here.top + rnd(-6, 6), 6, 94), owner);
      return;
    }
    // o próximo lance é nosso: o time vai subindo, sem perder a bola, até perto da área
    if (lean === side && !owner.gk) {
      if (bd > 78) { const m2 = nearest(outfield(side).filter((d) => d !== owner && depthOf(side, spot(d).left) > 60), here.left, here.top); if (m2 && Math.random() < 0.5) give(m2); return; }
      if (Math.random() < 0.45) { setBall(X(side, bd + rnd(6, 11)), clamp(here.top + rnd(-8, 8), 8, 92), owner); return; }
      const fwd = outfield(side).filter((d) => d !== owner && depthOf(side, spot(d).left) > bd + 3)
        .sort((a, b) => dist(a, here.left, here.top) - dist(b, here.left, here.top))[0];
      if (fwd) give(fwd); else setBall(X(side, bd + rnd(5, 9)), here.top, owner);
      return;
    }
    // de vez em quando um atacante dá a corrida nas costas da zaga
    if (Math.random() < 0.3) {
      outfield(side).forEach((d) => { d.run = false; });
      const fw = outfield(side).filter((d) => d.base > 28 && d !== owner);
      if (fw.length && Math.random() < 0.6) fw[Math.floor(Math.random() * fw.length)].run = true;
    }
    // goleiro com a bola: sai curto com o zagueiro ou dá o chutão pro meio
    if (owner.gk) {
      if (Math.random() < 0.35) { busy(1400); longBall(X(side, rnd(45, 62)), rnd(20, 80)); later(() => loose(ball.x, ball.y, side, 0), 850); }
      else give(nearest(outfield(side).filter((d) => d.base < 25), ball.x, ball.y) || outfield(side)[0]);
      return;
    }
    let q = Math.random();
    // desarme: quem está marcando rouba (mais comum contra quem tem menos posse e perto da área)
    const pLose = 0.08 * (share(opp) / 0.5) + (bd > 70 ? 0.07 : 0);
    if ((q -= pLose) < 0) { const t = [...press.keys()][0] || nearest(outfield(opp), ball.x, ball.y); pulse(t); give(t); return; }
    // dividida: a bola espirra
    if ((q -= 0.07) < 0) { busy(700); loose(here.left + rnd(-6, 6), here.top + rnd(-9, 9), side); return; }
    // bola pela lateral (mais comum quando a jogada está colada na linha)
    const wide = here.top < 18 || here.top > 82;
    if ((q -= wide ? 0.1 : 0.025) < 0) {
      const edge = here.top < 50 ? 0 : 100;
      busy(2600); owner = null; setBall(X(side, bd + rnd(2, 8)), edge < 50 ? 1 : 99);
      later(() => throwIn(Math.random() < 0.7 ? opp : side, ball.x, edge), 450);
      return;
    }
    // passou do ponto e saiu pela linha de fundo: tiro de meta
    if (bd > 80 && (q -= 0.08) < 0) { busy(3400); owner = null; setBall(X(side, 100), rnd(15, 85)); later(() => goalKick(opp), 500); return; }
    // inversão de jogo: bola longa pro outro lado do campo
    if (bd > 30 && bd < 78 && (q -= 0.08) < 0) {
      const far = outfield(side).filter((d) => d !== owner).sort((a, b) => Math.abs(spot(b).top - here.top) - Math.abs(spot(a).top - here.top))[0];
      if (far && Math.abs(spot(far).top - here.top) > 30) { busy(900); ballEl.classList.add('long'); give(far); later(() => ballEl.classList.remove('long'), 900); return; }
    }
    // pressionado no campo de defesa: recua pro zagueiro ou pro goleiro
    if (bd < 45 && press.size && (q -= 0.05) < 0) {
      const g = gkOf(side), back = nearest(outfield(side).filter((d) => d !== owner && d.base < 20), X(side, 10), 50);
      give(Math.random() < 0.5 && g ? g : back || g); return;
    }
    // drible: passa pelo marcador
    if (bd < 85 && (q -= 0.13) < 0) { pulse([...press.keys()][0]); setBall(X(side, bd + rnd(6, 11)), clamp(here.top + rnd(-12, 12), 6, 94), owner); return; }
    // conduz
    if (bd < 75 && (q -= 0.18) < 0) { setBall(X(side, bd + rnd(4, 8)), here.top + rnd(-5, 5), owner); return; }
    // passe: prefere quem está à frente (e quem deu a corrida), sem ser longe demais; perto da área recua às vezes
    const cands = outfield(side).filter((d) => d !== owner).map((d) => {
      const p = spot(d);
      const gain = depthOf(side, p.left) - bd;
      const w = Math.max(0.05, (bd > 72 ? 1 : 1 + gain / 12) * Math.exp(-Math.hypot(p.left - here.left, p.top - here.top) / 28)) * (d.run ? 1.8 : 1);
      return { d, w };
    });
    let r = Math.random() * cands.reduce((a, c) => a + c.w, 0);
    const pick = cands.find((c) => (r -= c.w) <= 0) || cands[0];
    if (pick) give(pick.d);
  }
  let nextStep = 0;
  const loop = setInterval(() => {
    if (!document.body.contains(root)) { clearInterval(loop); clearLater(false); q.length = 0; return; }
    pump();
    if (now() >= nextStep) { step(); nextStep = now() + rnd(550, 900) / speed; }
  }, 100);

  // jogadas antigas (sem o tipo) ganham um tipo coerente com a narração
  function inferPlay(e) {
    if (e.play) return e.play;
    const t = e.text || '';
    if (/cabece/i.test(t)) return Math.random() < 0.3 ? 'escanteio' : 'ponta';
    if (/de longe|fora da área|bomba|indefens/i.test(t)) return 'longe';
    return ['troca', 'troca', 'ponta', 'contra', 'individual', 'lancamento', 'rebote'][Math.floor(Math.random() * 7)];
  }
  // A finalização: a jogada é construída do jeito descrito e termina no chute pro alvo.
  function shot(side, e, target, after) {
    clearLater(); fixed.clear();
    const opp = other(side);
    const play = inferPlay(e);
    const shooter = byName(side, e.player) || byName(side, e.text) || outfield(side).sort((a, b) => b.base - a.base)[0];
    if (!shooter) return 0;
    const creator = byName(side, e.by) || outfield(side).filter((d) => d !== shooter).sort((a, b) => Math.abs(b.top - 50) - Math.abs(a.top - 50))[0] || shooter;
    const steps = [];
    const S = (fn, ms = 480) => steps.push([fn, ms]);
    const recover = () => { if (poss !== side || !owner || owner.side !== side) give(nearest(outfield(side), ball.x, ball.y)); };
    const relay = (depth) => () => {
      if (depthOf(side, ball.x) >= depth - 4) return;
      const best = outfield(side).filter((d) => d !== shooter && d !== owner)
        .sort((a, b) => Math.abs(depthOf(side, spot(a).left) - depth) - Math.abs(depthOf(side, spot(b).left) - depth))[0];
      if (best) give(best);
    };
    // d fica com a bola naquele ponto do campo (os outros se ajeitam em volta)
    const carry = (d, depth, y) => () => { const who = d && !d.out ? d : shooter; pulse(who); setBall(X(side, depth), y, who); };
    const beat = () => pulse(nearest(outfield(opp), ball.x, ball.y));
    const flank = spot(creator).top < 50 ? 9 : 91;
    let shotMs = 150;
    switch (play) {
      case 'ponta': // vai à linha de fundo pela ponta e cruza; o finalizador cabeceia
        S(recover, 380); S(relay(50)); S(carry(creator, rnd(66, 72), flank)); S(carry(creator, rnd(90, 94), flank < 50 ? 7 : 93), 520);
        S(() => { owner = null; ballEl.classList.add('long'); setBall(X(side, rnd(87, 91)), rnd(40, 60)); }, 560);
        S(() => { ballEl.classList.remove('long'); carry(shooter, depthOf(side, ball.x), ball.y)(); }, 200);
        break;
      case 'contra': // rouba lá atrás, bola longa e arrancada
        S(() => { const d = nearest(outfield(side).filter((x) => x.base < 35), X(side, 30), ball.y) || creator; carry(d, rnd(24, 34), rnd(30, 70))(); }, 380);
        S(() => { ballEl.classList.add('long'); carry(shooter, rnd(55, 62), rnd(28, 72))(); }, 560);
        S(() => { ballEl.classList.remove('long'); carry(shooter, rnd(71, 76), clamp(ball.y + rnd(-10, 10), 30, 70))(); }, 400);
        S(carry(shooter, rnd(84, 88), rnd(38, 62)), 360);
        break;
      case 'longe': // toca até a intermediária e solta a bomba
        S(recover, 380); S(relay(48)); S(relay(60)); S(carry(shooter, rnd(67, 73), rnd(30, 70)), 600); shotMs = 300;
        break;
      case 'individual': // recebe e parte pra cima, passando por dois
        S(recover, 380); S(relay(50)); S(carry(shooter, rnd(58, 63), rnd(28, 72)));
        S(() => { beat(); carry(shooter, rnd(70, 74), clamp(ball.y + rnd(-14, 14), 18, 82))(); });
        S(() => { beat(); carry(shooter, rnd(79, 83), clamp(ball.y + rnd(-12, 12), 26, 74))(); });
        S(carry(shooter, rnd(86, 89), rnd(38, 62)), 360);
        break;
      case 'lancamento': // lá de trás, por cima da zaga
        S(recover, 380); S(carry(creator, rnd(36, 46), rnd(30, 70)));
        S(() => { owner = null; ballEl.classList.add('long'); setBall(X(side, rnd(80, 85)), rnd(34, 66)); }, 700);
        S(() => { ballEl.classList.remove('long'); carry(shooter, depthOf(side, ball.x) + 2, ball.y)(); }, 380);
        S(carry(shooter, rnd(87, 90), rnd(40, 60)), 340);
        break;
      case 'escanteio': // cobrança na área e cabeçada
        S(() => stageCorner(side, Math.random() < 0.5, creator !== shooter ? creator : null), 1100);
        S(() => { owner = null; ballEl.classList.add('long'); const p = { left: X(side, rnd(88, 92)), top: rnd(40, 60) }; fixed.set(shooter, p); setBall(p.left, p.top); }, 650);
        S(() => { ballEl.classList.remove('long'); pulse(shooter); }, 150);
        break;
      case 'falta': // falta perto da área, barreira e cobrança direta
        S(() => { owner = null; place(X(side, rnd(71, 78)), rnd(28, 72)); stageFreeKick(side, shooter, null); pulse(shooter); }, 1500);
        S(() => { fixed.set(shooter, { left: X(side, depthOf(side, ball.x) - 0.8), top: ball.y }); draw(); }, 350);
        shotMs = 250;
        break;
      case 'rebote': // primeiro chute no goleiro, a sobra fica na área
        S(recover, 380); S(relay(55)); S(relay(70)); S(carry(shooter, rnd(80, 84), rnd(34, 66)), 380);
        S(() => { const g = gkOf(opp); const p = g ? spot(g) : { left: X(side, 97), top: 50 }; owner = null; ballEl.classList.add('fast'); setBall(p.left, p.top); }, 380);
        S(() => { pulse(gkOf(opp)); ballEl.classList.remove('fast'); setBall(X(side, rnd(86, 91)), rnd(34, 66)); }, 420);
        S(() => carry(shooter, depthOf(side, ball.x), ball.y)(), 220);
        break;
      default: // troca de passes até a área, tabela e finalização
        S(recover, 380); S(relay(48)); S(relay(62));
        S(carry(creator, rnd(70, 76), rnd(28, 72)), 420);
        S(carry(shooter, rnd(82, 87), rnd(34, 66)), 360);
    }
    let t = 0;
    for (const [fn, ms] of steps) { later(fn, t); t += ms; }
    const tShot = t + shotMs;
    busy(tShot + 1500);
    later(() => { const [tx, ty] = target(); owner = null; ballEl.classList.add('fast'); setBall(tx, ty); }, tShot);
    later(() => { ballEl.classList.remove('fast'); fixed.clear(); if (after) after(); }, tShot + 600);
    return tShot;
  }
  const atGk = (side) => { const g = gkOf(side); const p = g ? spot(g) : { left: X(side, 4), top: 50 }; return [p.left, p.top]; };

  // Pênalti: bola na marca, goleiro na linha, cobrador atrás da bola, o resto fora da área.
  // dir = time que ataca aquele gol (na disputa de pênaltis é sempre o mesmo gol).
  function stagePenalty(dir, kickSide, taker) {
    clearLater(); fixed.clear();
    const keeperSide = other(kickSide);
    owner = null; poss = kickSide;
    place(X(dir, 89.5), 50);
    const g = gkOf(keeperSide);
    if (g) fixed.set(g, { left: X(dir, 98.6), top: 50 });
    if (taker) fixed.set(taker, { left: X(dir, 85.5), top: 51.5 });
    // demais jogadores espalhados fora da área: nas laterais dela e em volta da meia-lua,
    // sem ninguém em cima do outro
    const myGk = gkOf(kickSide);
    if (myGk) fixed.set(myGk, { left: X(dir, dir === kickSide ? 22 : 50), top: 50 }); // o do time que bate fica lá atrás
    const rest = onField('home').concat(onField('away')).filter((d) => d !== g && d !== taker && d !== myGk)
      .sort((a, b) => spot(a).top - spot(b).top);
    const taken = [];
    const free = (x, y) => taken.every(([a, b]) => Math.hypot((a - x) * 1.6, b - y) > 7);
    rest.forEach((d) => {
      let x = 0, y = 0;
      for (let k = 0; k < 40; k++) {
        y = rnd(12, 88);
        // dentro da faixa da área (22–78) fica antes da linha (≤ 83); fora dela pode avançar até o fundo
        x = y > 24 && y < 76 ? rnd(68, 82.5) : rnd(72, 92);
        if (Math.hypot((x - 79) * 1.6, y - 50) < 9) continue; // meia-lua livre
        if (free(x, y)) break;
      }
      taken.push([x, y]);
      fixed.set(d, { left: X(dir, x), top: y });
    });
    pen = { dir, kickSide, taker };
    draw();
  }
  // a cobrança: corrida, chute e o resultado ('goal' | 'save' | 'miss')
  function takePenalty(result, after) {
    const { dir, kickSide } = pen;
    const g = gkOf(other(kickSide));
    const corner = Math.random() < 0.5 ? -1 : 1;
    let taker = pen.taker;
    if (!taker) taker = outfield(kickSide)[0];
    fixed.set(taker, { left: X(dir, 85.5), top: 51.5 }); draw();
    busy(4200);
    later(() => { fixed.set(taker, { left: X(dir, 88.6), top: 50.6 }); pulse(taker); draw(); }, 650);
    later(() => {
      ballEl.classList.add('fast');
      // goleiro pula: pro lado certo na defesa, pro errado no gol
      const dive = result === 'save' ? corner : -corner;
      if (g) { fixed.set(g, { left: X(dir, 98.2), top: 50 + dive * 7 }); }
      if (result === 'goal') setBall(X(dir, 99.4), 50 + corner * rnd(4, 6.5));
      else if (result === 'save') setBall(X(dir, 97.6), 50 + corner * 6.5);
      else setBall(X(dir, 100), 50 + corner * rnd(11, 18));
    }, 1150);
    later(() => { ballEl.classList.remove('fast'); if (result === 'save') pulse(g); }, 1750);
    later(() => { fixed.clear(); pen = null; if (after) after(); }, 2600);
  }

  // bolas paradas que o motor narra (lateral, falta, escanteio)
  function restart(e) {
    if (halted || pen) return;
    cap.textContent = `${clockOf(e)} ${evIcon(e)} ${e.text}`.slice(0, 140);
    const side = e.side;
    if (e.kind === 'lateral') { clearLater(); throwIn(side, ball.x, ball.y < 50 ? 0 : 100); }
    else if (e.kind === 'escanteio') {
      // escanteio só depois de a bola chegar lá no ataque
      clearLater();
      const t = approach(side, 88, ball.y < 50 ? 25 : 75);
      busy(t + 4300);
      if (t) later(() => corner(side), t); else corner(side);
      return t;
    }
    else if (e.kind === 'falta') {
      clearLater(); fixed.clear();
      const foulSide = other(side);
      const fouler = byName(foulSide, e.fouler);
      const victim = byName(side, e.player);
      const fy = clamp(ball.y + rnd(-15, 15), 15, 85);
      const t = approach(side, e.at ?? clamp(depthOf(side, ball.x), 30, 75), fy, victim);
      busy(t + 3000);
      later(() => {
        owner = null;
        if (fouler) fixed.set(fouler, { left: ball.x + (X(side, 0) < 50 ? 2 : -2), top: ball.y + 3 });
        draw();
        pulse(victim);
        later(() => { const k = stageFreeKick(side, victim, fouler); later(() => takeFreeKick(side, k), 1500); }, 800);
      }, t);
      return t;
    }
  }

  function run(e, animate, reveal) {
    firePending(); // o lance anterior já tem que estar no placar
    // o que muda o estado acontece sempre; a animação só no lance mais recente
    if (e.type === 'sub') { const d = byName(e.side, e.out); if (d) { d.name = e.in; d.el.querySelector('span').textContent = e.in; if (animate) pulse(d); } }
    if (e.type === 'red') { const d = byName(e.side, e.player || e.text); if (d) { if (owner === d) owner = null; fixed.delete(d); d.out = true; } }
    if (e.type === 'half' || e.type === 'end' || e.type === 'shootoutStart' || e.type === 'shootoutEnd' || e.type === 'kickoff' || e.type === 'second') { fixed.clear(); pen = null; }
    if (e.type === 'half' || e.type === 'end' || e.type === 'shootoutStart' || e.type === 'shootoutEnd') { clearLater(); halted = true; poss = null; owner = null; place(50, 50); draw(); }
    if (e.type === 'kickoff' || e.type === 'second') { halted = false; busyUntil = 0; kickoff(e.type === 'kickoff' ? 'home' : 'away'); }
    if (!animate) { draw(); reveal(); return; }
    if (e.type === 'restart') { const t = restart(e) || 0; if (t) holdReveal(reveal, t); else reveal(); return; }
    cap.textContent = `${clockOf(e)} ${evIcon(e)} ${e.text}`.slice(0, 140);
    const side = e.side, opp = side ? other(side) : null;
    switch (e.type) {
      case 'goal':
        if (e.pen && pen) {
          const t = byName(side, e.player); if (t && t !== pen.taker) { fixed.delete(pen.taker); pen.taker = t; }
          takePenalty('goal', () => kickoff(opp));
          holdReveal(() => { showFlash(`GOL! ${m[side].short || m[side].name}`); reveal(); }, 1300);
          lock(2800);
        } else if (e.own) { clearLater(); lock(3200); holdReveal(() => { showFlash(`GOL! ${m[side].short || m[side].name}`); reveal(); }, 900); later(() => kickoff(opp), 3000); poss = side; const og = byName(opp, e.player); pulse(og); owner = og; place(X(side, 90), 50); draw(); later(() => { owner = null; setBall(X(side, 99.3), 50); }, 600); }
        else {
          const t = shot(side, e, () => [X(side, 99.3), rnd(45, 55)]);
          lock(t + 2800);
          holdReveal(() => { showFlash(`GOL! ${m[side].short || m[side].name}`); reveal(); }, t + 300);
          later(() => kickoff(opp), t + 2600);
        }
        break;
      case 'save':
        // defesa: o goleiro segura e repõe; se espalmou pra escanteio (narração antiga), vem o escanteio
        lock(shot(side, e, () => atGk(opp), () => { pulse(gkOf(opp)); if (!e.play && /escanteio/i.test(e.text)) corner(side); else restartFrom(opp); }) + 700);
        break;
      case 'miss': case 'shot': {
        const blocked = e.blocked || (!e.play && /bloque|trava/i.test(e.text));
        if (blocked) lock(shot(side, e, () => [X(side, depthOf(side, ball.x) + rnd(3, 6)), clamp(ball.y + rnd(-6, 6), 10, 90)], () => loose(ball.x + (X(side, 0) < 50 ? -8 : 8), clamp(ball.y + rnd(-12, 12), 8, 92), opp)) + 700);
        else lock(shot(side, e, () => [X(side, rnd(99, 100)), Math.random() < 0.5 ? rnd(22, 38) : rnd(62, 78)], () => goalKick(opp)) + 700);
        break;
      }
      case 'woodwork': lock(shot(side, e, () => [X(side, 99), Math.random() < 0.5 ? 42 : 58], () => loose(X(side, rnd(86, 92)), rnd(30, 70), opp, 400)) + 700); break;
      case 'penalty': {
        clearLater(); fixed.clear();
        const fouler = byName(opp, e.text), victim = byName(side, e.text);
        // a jogada chega na área, o defensor derruba e só então a bola vai pra marca
        const t = approach(side, rnd(85, 89), rnd(36, 64), victim);
        lock(t + 1100);
        later(() => {
          const v = victim && !victim.out ? victim : owner;
          if (fouler && !fouler.out) fixed.set(fouler, { left: ball.x + (X(side, 0) < 50 ? 1.5 : -1.5), top: ball.y + 2.5 });
          pulse(fouler); pulse(v); showFlash('PÊNALTI!', 1100); draw();
        }, t);
        holdReveal(reveal, t); // o "PÊNALTI!" entra no lance a lance quando o defensor derruba
        later(() => {
          busy(60000); // fica armado até a cobrança
          // o cobrador provável: o atacante mais avançado; a cobrança corrige se for outro
          stagePenalty(side, side, outfield(side).sort((a, b) => b.base - a.base)[0]);
        }, t + 1100);
        busy(t + 1100);
        break;
      }
      case 'penMiss': case 'penSave': {
        const kick = e.type === 'penSave' ? opp : side;
        const t = byName(kick, e.text);
        if (!pen) stagePenalty(kick, kick, t);
        else if (t && t !== pen.taker) { fixed.delete(pen.taker); pen.taker = t; }
        takePenalty(e.type === 'penSave' ? 'save' : 'miss', () => restartFrom(other(kick)));
        holdReveal(reveal, 1300); lock(2800);
        break;
      }
      case 'shootGoal': case 'shootMiss': {
        // disputa de pênaltis: sempre no mesmo gol (o da direita)
        const t = byName(side, e.text);
        stagePenalty('home', side, t);
        later(() => takePenalty(e.type === 'shootGoal' ? 'goal' : (Math.random() < 0.6 ? 'save' : 'miss')), 500);
        holdReveal(reveal, 1800); lock(3200);
        break;
      }
      case 'yellow': case 'red': {
        const d = byName(side, e.player || e.text);
        if (pen) { pulse(d); break; } // cartão no lance do pênalti: segue armado
        stageFoul(side, d);
        break;
      }
      case 'injury': { clearLater(); busy(2200); const d = byName(side, e.player || e.text); pulse(d); owner = null; draw(); break; }
      case 'info': if (side && !halted) { const d = byName(side, e.text); if (d) { pulse(d); give(d); } else poss = side; } break;
      default: break;
    }
    if (e.type !== 'goal' && !pendingReveal) reveal();
  }
  const once = (fn) => { let done = false; return () => { if (!done) { done = true; try { fn(); } catch (err) { console.error('lance', err); } } }; };
  // roda a fila: espera a jogada em andamento; bola parada (lateral etc.) só entra com o campo livre
  function pump() {
    while (!stopped && playing && q.length && now() >= lockUntil) {
      const it = q[0];
      if (it.animate && it.e.type === 'restart' && (isBusy() || pen)) {
        if (q.length > 1) { q.shift(); it.reveal(); continue; } // já tem lance esperando: pula a lateral
        return;
      }
      q.shift();
      try { run(it.e, it.animate, it.reveal); } catch (err) { console.error('campo', err); it.reveal(); }
    }
  }
  // lances em que um time ataca (o campo vai preparando a jogada dele)
  function attackerOf(e) {
    if (!e || !e.side || e.own) return null;
    if (['goal', 'save', 'miss', 'shot', 'woodwork', 'penalty'].includes(e.type)) return e.side;
    if (e.type === 'restart' && (e.kind === 'falta' || e.kind === 'escanteio')) return e.side;
    return null;
  }
  function event(e, animate, onShow) {
    const reveal = once(onShow || (() => {}));
    if (stopped) { try { run(e, false, reveal); } catch (err) { console.error('campo', err); reveal(); } return; }
    q.push({ e, animate, reveal });
    // ficou muito para trás (velocidade alta): corta a jogada atual e passa o que está esperando sem animar, na ordem
    if (q.filter((x) => x.animate).length > 2) {
      clearLater(); lockUntil = 0; busyUntil = 0; fixed.clear(); pen = null;
      while (q.length > 1) { const it = q.shift(); try { run(it.e, false, it.reveal); } catch (err) { console.error('campo', err); it.reveal(); } }
    }
    pump();
  }
  draw();
  // ao redimensionar, reposiciona sem animar
  if (window.ResizeObserver) {
    // só "teletransporta" se o campo mudou muito de tamanho (girar o celular); a barra de rolagem aparecendo não
    let lastW = root.clientWidth;
    const ro = new ResizeObserver(() => {
      const big = Math.abs(root.clientWidth - lastW) > 60; lastW = root.clientWidth;
      if (big) root.classList.add('noanim');
      draw(true);
      if (big) requestAnimationFrame(() => root.classList.remove('noanim'));
    });
    ro.observe(root);
  }
  return {
    event,
    setPlaying(v) { playing = v; },
    // próximo lance que ainda vai aparecer (ou null): o jogo corrido já vai pendendo pro time que ataca
    preview(e) { lean = attackerOf(e); },
    setSpeed(s) { speed = s === 'rapido' ? 2.2 : 1; root.style.setProperty('--lp-t', `${0.75 / speed}s`); },
    // fim (ou "direto pro resultado"): mostra na hora tudo que estava na fila, na ordem
    stop() {
      clearLater();
      while (q.length) { const it = q.shift(); try { run(it.e, false, it.reveal); } catch (err) { console.error('campo', err); it.reveal(); } }
      stopped = true; fixed.clear(); pen = null; halted = true; poss = null; owner = null; place(50, 50); draw();
    },
  };
}

routes.jogo = async (id) => {
  stopWatch();
  const first = await api(`/api/matches/${id}/watch`);
  const m = first.match;
  if (!first.sim && !m.played && m.live_start) {
    // amistoso agendado: conta até o apito e aí carrega a transmissão
    const at = Number(m.live_start), skew = (first.now || Date.now()) - Date.now();
    $app.innerHTML = `<div class="card broadcast" style="text-align:center">
      <div class="small muted">${esc(STAGES[m.stage] || '')} agendado</div>
      <div class="bc-board">
        <a class="bc-team" href="#/time/${m.home.id}">${shield(m.home, 'lg')}<b>${esc(m.home.name)}</b></a>
        <div class="bc-center"><div class="bc-score" id="cdT">--:--</div><div class="bc-clock">para o apito inicial</div></div>
        <a class="bc-team" href="#/time/${m.away.id}">${shield(m.away, 'lg')}<b>${esc(m.away.name)}</b></a>
      </div>
      <p class="small muted">Começa às <b>${new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</b>. Até lá dá pra mexer na escalação; vale a que estiver salva no apito.</p></div>`;
    const tickCd = () => {
      if (!location.hash.startsWith(`#/jogo/${id}`)) return;
      const left = at - (Date.now() + skew);
      if (left <= 0) { document.getElementById('cdT').textContent = '0:00'; watchTimer = setTimeout(() => routes.jogo(id), 1200); return; }
      const sec = Math.ceil(left / 1000);
      document.getElementById('cdT').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
      watchTimer = setTimeout(tickCd, 250);
    };
    tickCd();
    return;
  }
  if (!first.sim) {
    $app.innerHTML = `<div class="empty">Esse jogo ${m.played ? 'foi lançado manualmente, não tem transmissão' : 'ainda não foi simulado'}.</div>`;
    return;
  }
  const st = { speed: 'normal', idx: 0, t: 0, playing: true, events: first.sim.events, live: first.live, sim: first.sim, done: false, last: Date.now(), skew: first.now - Date.now() };
  $app.innerHTML = `
    <div class="card broadcast">
      <div class="bc-top"><span class="small muted">${m.stage === 'liga' ? `${esc(m.season)} · Rodada ${m.round ?? ''}` : `${esc(m.season)} · ${esc(STAGES[m.stage])}`}</span>
        <span id="bcStatus"></span></div>
      <div class="bc-board">
        <a class="bc-team" href="#/time/${m.home.id}">${shield(m.home, 'lg')}<b>${esc(m.home.name)}</b></a>
        <div class="bc-center"><div class="bc-score" id="bcScore">0 – 0</div><div class="bc-clock" id="bcClock">0'</div><div class="small muted" id="bcAgg"></div></div>
        <a class="bc-team" href="#/time/${m.away.id}">${shield(m.away, 'lg')}<b>${esc(m.away.name)}</b></a>
      </div>
      <div class="bc-bar"><i id="bcBar"></i></div>
      <div id="bcPitch" class="bc-pitch"></div>
      <div class="row" id="bcCtrl" style="justify-content:center;margin-top:12px">
        <button class="btn sm" data-speed="normal">Normal</button><button class="btn sm" data-speed="rapido">Rápido</button>
        <button class="btn sm" data-speed="direto">Direto pro resultado</button><button class="btn sm ghost" id="bcPause">⏸ Pausar</button></div>
    </div>
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><h2>Lance a lance</h2><ol class="feed bc-feed" id="bcFeed"></ol></div>
      <div class="stack"><div class="card" id="bcSide">
        <div class="tabs sm-tabs"><button data-side="lineups" class="active">Escalações</button><button data-side="mvp">⭐ Melhor jogador</button></div>
        <div id="bcLineups"></div><div id="bcMvp" class="hidden"><div class="empty">O craque do jogo sai no apito final.</div></div></div>
        <div class="card hidden" id="bcStats"></div></div>
    </div>`;
  const $ = (x) => document.getElementById(x);
  const feed = $('bcFeed');
  if (first.sim.aggregate) $('bcAgg').textContent = `Ida: ${m.away.short} ${first.sim.aggregate.away} x ${first.sim.aggregate.home} ${m.home.short}`;

  const lineupsHtml = (final) => ['home', 'away'].map((side) => {
    const team = m[side]; const list = st.sim.lineups[side] || [];
    const starters = list.filter((p) => p.starter !== false); const subs = final ? list.filter((p) => p.starter === false) : [];
    const marks = (p) => (!final ? '' : `${p.goals ? ' ' + '⚽'.repeat(p.goals) : ''}${p.red ? ' 🟥' : p.yellow ? ' 🟨' : ''}${p.injured ? ' 🤕' : ''}${p.subOff != null && !p.injured && !p.red ? ` <span class="muted small">↓${p.subOff}'</span>` : ''}${p.subOn != null ? ` <span class="muted small">↑${p.subOn}'</span>` : ''}`);
    const row = (p) => `<tr><td>${pos(p.slot || p.position)}</td><td>${esc(p.name)}${marks(p)}</td>
      <td class="num">${final && p.rating != null ? `<span class="ov ${p.rating >= 8 ? 't95' : p.rating >= 7 ? 't94' : ''}">${p.rating.toFixed(1)}</span>` : ov(p.overall)}</td></tr>`;
    return `<div style="margin-bottom:14px"><div class="row" style="margin-bottom:6px">${teamChip(team)}<span class="spacer"></span><span class="tag">${esc(st.sim.formations?.[side] || '')}</span></div>
      <table>${starters.map(row).join('')}${subs.length ? `<tr><td colspan="3" class="small muted">Entraram</td></tr>${subs.map(row).join('')}` : ''}</table></div>`;
  }).join('');
  $('bcLineups').innerHTML = lineupsHtml(false);
  document.querySelectorAll('[data-side]').forEach((b) => b.onclick = () => {
    document.querySelectorAll('[data-side]').forEach((x) => x.classList.toggle('active', x === b));
    $('bcLineups').classList.toggle('hidden', b.dataset.side !== 'lineups');
    $('bcMvp').classList.toggle('hidden', b.dataset.side !== 'mvp');
  });
  // aba do melhor jogador: foto (se tiver), nota e o que fez; embaixo, as maiores notas do jogo
  // as fotos vêm com o jogo encerrado; quem assistiu ao vivo recebe no apito final
  let photos = first.photos || {};
  const mvpHtml = (sim) => {
    const everyone = ['home', 'away'].flatMap((side) => (sim.lineups?.[side] || []).map((p) => ({ ...p, side })));
    const mv = sim.mvp && (everyone.find((p) => sim.mvp.id != null && p.id === sim.mvp.id) || everyone.find((p) => p.name === sim.mvp.name && p.side === sim.mvp.side));
    if (!mv) return '<div class="empty">Sem craque do jogo nessa partida.</div>';
    const img = photos[mv.id];
    const did = [mv.goals ? `⚽ ${mv.goals} gol${mv.goals > 1 ? 's' : ''}` : '', mv.assists ? `🅰️ ${mv.assists} assist.` : '', mv.saves ? `🧤 ${mv.saves} defesa${mv.saves > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
    const top = everyone.filter((p) => p.rating != null && p !== mv).sort((a, b) => b.rating - a.rating).slice(0, 5);
    return `<div class="mvp-card">
        <div class="mvp-photo">${img ? `<img src="${esc(img)}" alt="" onerror="this.remove()">` : ''}<span>${esc(mv.name.slice(0, 1))}</span></div>
        <div style="flex:1;min-width:0"><div class="small muted">⭐ Craque do jogo</div><div class="mvp-name">${esc(mv.name)}</div>
          <div class="row" style="gap:8px;margin-top:4px">${pos(mv.slot || mv.position)} ${teamChip(m[mv.side])}</div>
          ${did ? `<div class="small" style="margin-top:6px">${did}</div>` : ''}</div>
        <div class="mvp-rating">${mv.rating.toFixed(1)}<small>nota</small></div></div>
      ${top.length ? `<h3 style="margin-top:14px">Outros destaques</h3><table>${top.map((p) => `<tr><td>${pos(p.slot || p.position)}</td><td>${esc(p.name)} <span class="small muted">${esc(m[p.side].short || '')}</span></td><td class="num"><span class="ov ${p.rating >= 8 ? 't95' : p.rating >= 7 ? 't94' : ''}">${p.rating.toFixed(1)}</span></td></tr>`).join('')}</table>` : ''}`;
  };
  let pitch = makeLivePitch($('bcPitch'), m, st.sim);

  const evHtml = (e) => {
    const side = e.side ? m[e.side] : null;
    return `<li class="bc-ev ${e.important ? 'imp' : ''} ev-${e.type}"><span class="bc-min">${clockOf(e)}</span><span class="bc-ic">${evIcon(e)}</span>
      <div style="flex:1">${side && e.type !== 'info' && e.type !== 'restart' ? `<span class="small muted">${esc(side.short || side.name)} · </span>` : ''}${esc(e.text)}</div></li>`;
  };
  // o lance entra no lance a lance e no placar quando acontece no campo (o gol, quando a bola entra)
  st.scoreIdx = -1;
  const revealEv = (k, e) => {
    if (!e.quiet) feed.insertAdjacentHTML('afterbegin', evHtml(e)); // lateral só aparece no campo
    if (k > st.scoreIdx && e.score) {
      st.scoreIdx = k;
      $('bcScore').textContent = `${e.score[0]} – ${e.score[1]}`;
      if (e.type === 'goal') { $('bcScore').classList.remove('flash'); void $('bcScore').offsetWidth; $('bcScore').classList.add('flash'); }
    }
  };
  const showUpTo = (n) => {
    const evs = st.events, end = Math.min(n, evs.length), p = pitch;
    // campo: aplica tudo que saiu (substituições, expulsões) e anima só o lance mais recente
    for (let k = st.idx; k < end; k++) {
      const e = evs[k];
      let shown = false;
      const show = () => { if (!shown && p === pitch) { shown = true; revealEv(k, e); } };
      try { p.event(e, k === end - 1, show); } catch (err) { console.error('campo', err); show(); }
    }
    st.idx = Math.max(st.idx, end);
  };
  const setClock = (minute) => { $('bcClock').textContent = minute; };
  const finish = () => {
    st.done = true; stopWatch(); pitch.stop();
    const sim = st.sim; const s = sim.stats;
    if (!s) return; // ao vivo acabou: recarrega para pegar estatísticas
    showUpTo(st.events.length);
    $('bcScore').textContent = `${sim.score.home} – ${sim.score.away}`;
    setClock(sim.shootout ? `Pênaltis ${sim.shootout.home} x ${sim.shootout.away}` : 'Fim de jogo');
    $('bcBar').style.width = '100%';
    $('bcStatus').innerHTML = '<span class="tag">Encerrado</span>';
    $('bcLineups').innerHTML = lineupsHtml(true);
    $('bcMvp').innerHTML = mvpHtml(sim);
    const bar = (label, h, a, pct) => { const tot = h + a || 1; return `<div class="bc-stat"><div class="row small"><b>${h}${pct ? '%' : ''}</b><span class="spacer"></span><span class="muted">${label}</span><span class="spacer"></span><b>${a}${pct ? '%' : ''}</b></div>
      <div class="bc-sbar"><i style="width:${(h / tot) * 100}%;background:${esc(m.home.color1)}"></i><i style="width:${(a / tot) * 100}%;background:${esc(m.away.color1)}"></i></div></div>`; };
    $('bcStats').classList.remove('hidden');
    $('bcStats').innerHTML = `<h2>Estatísticas</h2>
      ${sim.mvp ? `<div class="notice" style="margin-bottom:12px">⭐ Craque do jogo: <b>${esc(sim.mvp.name)}</b> (${esc(m[sim.mvp.side].name)}) — nota ${sim.mvp.rating.toFixed(1)}</div>` : ''}
      ${bar('Posse de bola', s.home.poss, s.away.poss, true)}${bar('Finalizações', s.home.shots, s.away.shots)}${bar('No gol', s.home.onTarget, s.away.onTarget)}
      ${bar('Defesas', s.home.saves, s.away.saves)}${bar('Escanteios', s.home.corners, s.away.corners)}${bar('Faltas', s.home.fouls, s.away.fouls)}
      ${bar('Amarelos', s.home.yellows, s.away.yellows)}${bar('Vermelhos', s.home.reds, s.away.reds)}`;
  };

  // ----- modo AO VIVO: o servidor libera os lances no tempo certo -----
  if (st.live) {
    $('bcCtrl').innerHTML = '<span class="small muted">Transmissão ao vivo: todo mundo vê os lances ao mesmo tempo. Depois do apito final dá pra rever em qualquer velocidade.</span>';
    $('bcStatus').innerHTML = '<span class="tag bad live-tag">🔴 AO VIVO</span>';
    const perMin = LREngine.SPEEDS.normal.perMin;
    let base = { elapsed: first.live.elapsed, at: Date.now(), offsets: first.sim.offsets };
    // a tela anda 3 s atrás do servidor: o lance já chegou, mas só aparece depois,
    // e nesse meio tempo o campo prepara a jogada (todo mundo vê com o mesmo atraso)
    const DELAY = 3000;
    const advance = (elapsed) => {
      let n = st.idx;
      while (n < st.events.length && (base.offsets[n] ?? Infinity) <= elapsed) n++;
      showUpTo(n);
      pitch.preview(st.events[st.idx] || null);
    };
    const tick = () => {
      const elapsed = base.elapsed + (Date.now() - base.at) - DELAY;
      advance(elapsed);
      const lastI = st.idx - 1; const lastE = st.events[lastI];
      if (elapsed < 0) setClock(`Começa em ${Math.ceil(-elapsed / 1000)}s`);
      else if (lastE) {
        const extra = Math.floor(Math.max(0, elapsed - (base.offsets[lastI] || 0) - holdOf(lastE, 'normal')) / perMin);
        const halfCap = lastE.min < 45 ? 45 : 90;
        const mm = lastE.type === 'half' ? 'Intervalo' : lastE.type === 'end' ? 'Fim de jogo' : lastE.min >= 120 ? 'Pênaltis'
          : lastE.add ? `${lastE.min}+${Math.min(lastE.add + extra, 9)}'` : `${Math.min(lastE.min + extra, halfCap)}'`;
        setClock(mm);
      }
      const total = first.live.end - first.live.start - DELAY;
      $('bcBar').style.width = `${Math.min(100, Math.max(0, (elapsed / total) * 100))}%`;
    };
    const poll = async () => {
      try {
        const d = await api(`/api/matches/${id}/watch`);
        if (!d.live) { st.sim = d.sim; st.events = d.sim.events; photos = d.photos || photos; finish(); return; }
        st.events = d.sim.events; base = { elapsed: d.live.elapsed, at: Date.now(), offsets: d.sim.offsets };
        // busca logo que o próximo lance sai no servidor, pra ele chegar antes de aparecer na tela
        watchTimer = setTimeout(poll, Math.min(1500, Math.max(400, d.next_in ?? 1500)));
      } catch { watchTimer = setTimeout(poll, 3000); }
    };
    advance(base.elapsed - DELAY);
    const clockLoop = () => { if (location.hash.startsWith(`#/jogo/${id}`) && !st.done) { try { tick(); } catch (err) { console.error('relógio', err); } setTimeout(clockLoop, 250); } };
    clockLoop();
    watchTimer = setTimeout(poll, Math.min(1500, Math.max(400, first.next_in ?? 1500)));
    return;
  }

  // ----- replay: velocidade escolhida pelo torcedor -----
  let offsets = LREngine.schedule(st.events, 'normal');
  const total = () => offsets[offsets.length - 1] || 1;
  const markSpeed = () => { pitch.setSpeed(st.speed); document.querySelectorAll('[data-speed]').forEach((b) => b.classList.toggle('primary', b.dataset.speed === st.speed)); };
  const loop = () => {
    if (!location.hash.startsWith(`#/jogo/${id}`)) return;
    try { loopBody(); } catch (err) { console.error('transmissão', err); }
    if (!st.done && watchTimer !== false) watchTimer = setTimeout(loop, 60);
  };
  const loopBody = () => {
    const now = Date.now();
    const dt = now - st.last; st.last = now;
    if (st.playing && !st.done) {
      st.t += dt;
      let n = st.idx; while (n < offsets.length && offsets[n] <= st.t) n++;
      showUpTo(n);
      // o campo fica sabendo do próximo lance ~2,5 s antes, pra jogada não surgir do nada
      const nx = st.events[st.idx];
      pitch.preview(nx && offsets[st.idx] - st.t < 2500 ? nx : null);
      const lastE = st.events[st.idx - 1];
      if (lastE) {
        const perMin = LREngine.SPEEDS[st.speed].perMin;
        const extra = Math.floor(Math.max(0, st.t - offsets[st.idx - 1] - holdOf(lastE, st.speed)) / perMin);
        const next = st.events[st.idx];
        const cap = next ? (next.add ? next.min : next.min) : lastE.min;
        setClock(lastE.type === 'half' ? 'Intervalo' : lastE.min >= 120 ? 'Pênaltis' : lastE.add ? `${lastE.min}+${lastE.add}'` : `${Math.min(lastE.min + extra, Math.max(cap, lastE.min))}'`);
      }
      $('bcBar').style.width = `${Math.min(100, (st.t / total()) * 100)}%`;
      if (st.idx >= st.events.length && st.t >= total()) { finish(); }
    }
  };
  document.querySelectorAll('[data-speed]').forEach((b) => b.onclick = () => {
    if (st.done) { // recomeçar
      st.done = false; st.idx = 0; st.t = 0; st.scoreIdx = -1; $('bcScore').textContent = '0 – 0'; feed.innerHTML = ''; pitch = makeLivePitch($('bcPitch'), m, st.sim); $('bcStats').classList.add('hidden'); $('bcLineups').innerHTML = lineupsHtml(false); $('bcMvp').innerHTML = '<div class="empty">O craque do jogo sai no apito final.</div>'; $('bcStatus').innerHTML = '';
      if (b.dataset.speed === 'direto') { finish(); return; }
      st.speed = b.dataset.speed; offsets = LREngine.schedule(st.events, st.speed); markSpeed(); st.playing = true; st.last = Date.now(); watchTimer = setTimeout(loop, 60); return;
    }
    if (b.dataset.speed === 'direto') { finish(); return; }
    const newOff = LREngine.schedule(st.events, b.dataset.speed);
    st.t = st.idx ? newOff[st.idx - 1] : 0; offsets = newOff; st.speed = b.dataset.speed; markSpeed();
  });
  $('bcPause').onclick = () => { st.playing = !st.playing; pitch.setPlaying(st.playing); $('bcPause').textContent = st.playing ? '⏸ Pausar' : '▶ Continuar'; st.last = Date.now(); };
  markSpeed();
  $('bcStatus').innerHTML = '<span class="tag info">Replay</span>';
  watchTimer = setTimeout(loop, 60);
};

// ---------- TABELA ----------
routes.tabela = async () => {
  const [st, matches, settings, stats] = await Promise.all([api('/api/standings'), api('/api/matches'), api('/api/settings'), api('/api/stats')]);
  const groups = new Map();
  const curRound = (matches.find((m) => m.stage === 'liga' && (!m.played || m.live)) || {}).round;
  for (const m of matches) {
    const key = m.stage === 'liga' ? (m.round ? `Rodada ${m.round}${m.round === curRound ? ' · atual' : ''}` : 'Fase de liga') : STAGES[m.stage] || m.stage;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  $app.innerHTML = `<h1>${esc(settings.season)} — Tabela</h1>
    <div class="grid g2"><div class="stack"><div class="card">${standingsTable(st)}</div>
      <div class="card"><h2>Estatísticas</h2><div class="stat-tabs" id="statTabs"></div><div id="statBody"></div></div></div>
    <div class="card"><h2>Jogos</h2>${groups.size ? [...groups].map(([k, ms]) => `<div class="round-title ${k.endsWith('atual') ? 'cur' : ''}" ${k.endsWith('atual') ? 'id="rodada-atual"' : ''}>${esc(k)}</div>${ms.map(matchRow).join('')}`).join('') : '<div class="empty">A tabela sai sozinha quando houver pelo menos 2 times com 11 jogadores.</div>'}</div></div>`;
  renderStatTabs(stats);
  const cur = document.getElementById('rodada-atual');
  if (cur && curRound > 1) cur.scrollIntoView({ block: 'start' });
};

// Artilharia, assistências, notas, craque do jogo, goleiros e expulsões, cada um numa aba.
let statTab = 'gols';
function renderStatTabs(stats) {
  const who = (r) => `${r.image_url ? `<img class="stat-photo" src="${esc(r.image_url)}" alt="" onerror="this.remove()">` : ''}<b>${esc(r.name)}</b>`;
  const club = (r) => (r.team ? teamChip(r.team) : '<span class="muted">—</span>');
  const table = (rows, cols, empty) => (rows?.length ? `<div class="table-wrap"><table><thead><tr><th></th><th>Jogador</th><th>Clube</th>${cols.map(([h]) => `<th class="num">${h}</th>`).join('')}</tr></thead><tbody>
    ${rows.map((r, i) => `<tr><td class="pos-cell">${i + 1}</td><td>${who(r)}</td><td>${club(r)}</td>${cols.map(([, f], j) => `<td class="num">${j === 0 ? `<b>${f(r)}</b>` : f(r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : `<div class="empty">${empty}</div>`);
  const tabs = {
    gols: ['⚽ Artilharia', () => table(stats.artilheiros, [['Gols', (r) => r.gols + (r.pen ? ` <span class="small muted">(${r.pen} pên.)</span>` : '')]], 'Sem gols registrados ainda.')],
    assist: ['🅰️ Assistências', () => table(stats.assistencias, [['Assist.', (r) => r.assist], ['Gols', (r) => r.gols], ['Jogos', (r) => r.jogos]], 'Ninguém deu assistência ainda.')],
    notas: ['📈 Melhores', () => table(stats.melhores, [['Nota média', (r) => r.nota.toFixed(2)], ['Jogos', (r) => r.jogos], ['⭐', (r) => r.motm || '']], 'Sem jogos simulados ainda.')
      + (stats.melhores?.length ? `<p class="small muted" style="margin-top:8px">Média das notas, só de quem fez pelo menos ${stats.min_jogos} jogo${stats.min_jogos > 1 ? 's' : ''}. O primeiro é o melhor da competição até aqui.</p>` : '')],
    motm: ['⭐ Craque do jogo', () => table(stats.craques, [['Vezes', (r) => r.motm], ['Nota média', (r) => r.nota.toFixed(2)], ['Jogos', (r) => r.jogos]], 'Nenhum craque do jogo ainda.')],
    gk: ['🧤 Paredões', () => table(stats.paredoes, [['Sem sofrer gol', (r) => r.semSofrer], ['Defesas', (r) => r.defesas], ['Jogos', (r) => r.jogos]], 'Sem dados de goleiros ainda.')],
    red: ['🟥 Expulsões', () => table(stats.expulsos, [['Vermelhos', (r) => r.vermelhos]], 'Ninguém foi expulso.')],
  };
  if (!tabs[statTab]) statTab = 'gols';
  const draw = () => {
    document.getElementById('statTabs').innerHTML = Object.entries(tabs).map(([k, [l]]) => `<button class="btn sm ${k === statTab ? 'primary' : 'ghost'}" data-st="${k}">${l}</button>`).join('');
    document.getElementById('statBody').innerHTML = tabs[statTab][1]();
    document.querySelectorAll('[data-st]').forEach((b) => b.onclick = () => { statTab = b.dataset.st; draw(); });
  };
  draw();
}

// ---------- AMISTOSOS ----------
routes.amistosos = async () => {
  const [teams, list] = await Promise.all([api('/api/teams'), api('/api/friendlies')]);
  const ok = teams.filter((t) => t.n_players >= 7);
  const mine = state.myTeam?.id;
  const opts = (sel) => ok.map((t) => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)} (${t.n_players} jog. · média ${t.avg_overall ?? '—'})</option>`).join('');
  const other = (ok.find((t) => t.id !== mine) || {}).id;
  $app.innerHTML = `<h1>Amistosos</h1>
    <div class="grid g2"><div class="card">
      <h2>Marcar amistoso</h2>
      <p class="small muted">Jogo-treino pra testar escalação e o motor. <b>Não conta</b> na tabela nem na artilharia, não gera notícia e não deixa ninguém lesionado ou suspenso para os jogos de verdade. Cada time usa a escalação salva.</p>
      ${!state.me ? '<div class="notice">Entre na sua conta para marcar amistosos.</div>' : ok.length < 2 ? '<div class="notice">Precisa de pelo menos 2 times com 7 jogadores disponíveis.</div>' : `
      <form id="ff"><div class="fields">
        <div><label>Mandante</label><select name="home_id">${opts(mine || ok[0].id)}</select></div>
        <div><label>Visitante</label><select name="away_id">${opts(mine ? other : ok[1].id)}</select></div></div>
        <div class="fields" style="margin-top:12px"><div><label>Começar em</label><select name="start_in" id="fstart">
          <option value="0">Agora</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}">Daqui a ${n} min</option>`).join('')}</select></div></div>
        <label class="check" style="margin-top:12px" id="flive"><input type="checkbox" name="live"> Ao vivo (todo mundo assiste junto, placar escondido)</label>
        <p class="small muted hidden" id="fsched" style="margin:8px 0 0">Jogo agendado é sempre ao vivo. A escalação vale como estiver salva na hora do apito, então dá tempo de mexer.</p>
        <button class="btn primary" type="submit" style="margin-top:12px">⚽ Jogar</button></form>`}
    </div>
    <div class="card"><h2>Últimos amistosos</h2>${list.length ? list.map((m) => `<div class="row" style="flex-wrap:nowrap;align-items:center">
        <div style="flex:1">${matchRow({ ...m, events: null })}</div>${m.mine ? `<button class="btn sm ghost" data-fdel="${m.id}" title="Apagar">✕</button>` : ''}</div>`).join('') : '<div class="empty">Nenhum amistoso ainda.</div>'}</div></div>`;
  const f = document.getElementById('ff');
  if (f) {
    const fs = document.getElementById('fstart');
    fs.onchange = () => {
      const later = +fs.value > 0;
      document.getElementById('flive').classList.toggle('hidden', later);
      document.getElementById('fsched').classList.toggle('hidden', !later);
      document.querySelector('#ff button[type=submit]').textContent = later ? '⏰ Agendar' : '⚽ Jogar';
    };
    onSubmit(f, async (d) => {
      if (d.home_id === d.away_id) throw new Error('Escolha dois times diferentes.');
      const r = await api('/api/friendlies', { body: { home_id: +d.home_id, away_id: +d.away_id, live: !!f.querySelector('[name=live]').checked, start_in: +fs.value } });
      location.hash = `#/jogo/${r.id}`;
    });
  }
  document.querySelectorAll('[data-fdel]').forEach((b) => b.onclick = () => act(() => api(`/api/friendlies/${b.dataset.fdel}`, { method: 'DELETE' }), 'Amistoso apagado'));
};

// ---------- HISTÓRIA ----------
routes.historia = async () => {
  const [seasons, teams] = await Promise.all([api('/api/seasons'), api('/api/teams')]);
  const byName = new Map(teams.map((t) => [t.name, t]));
  const chip = (n) => (byName.get(n) ? teamChip(byName.get(n)) : `<b>${esc(n || '—')}</b>`);
  const ranking = teams.filter((t) => t.titles.length || t.finals.length).sort((a, b) => b.titles.length - a.titles.length || b.finals.length - a.finals.length);
  $app.innerHTML = `<h1>Galeria da Liga Resenha</h1><div class="grid g2">
    <div class="card"><h2>Todas as finais</h2><div class="table-wrap"><table><thead><tr><th>Edição</th><th>🏆 Campeão</th><th>🥈 Vice</th><th>Sede</th></tr></thead>
      <tbody>${seasons.slice().reverse().map((s) => `<tr><td><b>${esc(s.edition)}</b></td><td>${s.champion ? chip(s.champion) : '<span class="muted">em disputa</span>'}</td><td>${s.runner_up ? chip(s.runner_up) : '—'}</td><td class="muted">${esc(s.host || '—')}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="card"><h2>Ranking de títulos</h2><table><thead><tr><th>Clube</th><th class="num">🏆</th><th class="num">🥈</th></tr></thead>
      <tbody>${ranking.map((t) => `<tr><td>${teamChip(t)}</td><td class="num"><b>${t.titles.length}</b></td><td class="num">${t.finals.length}</td></tr>`).join('')}</tbody></table>
      <p class="small muted" style="margin-top:12px">Pontuação histórica usada pelo admin: Campeão 5 · Vice 4 · 3º 3 · Semi 3 · Quartas 2 · Eliminado na fase de liga −1 · Último −3.</p></div></div>`;
};

// ---------- ADMIN ----------
let adminTab = 'pendencias';
routes.admin = async (tab) => {
  if (needLogin()) return;
  if (!state.me.is_admin) { $app.innerHTML = '<div class="empty">Área restrita ao admin.</div>'; return; }
  if (tab) adminTab = tab;
  const tabs = [['pendencias', `Pendências${state.pendingAdmin ? ` (${state.pendingAdmin})` : ''}`], ['times', 'Times & Resenhais'], ['pontos', 'Pontos'], ['jogadores', 'Personagens'], ['partidas', 'Partidas'], ['noticias', 'Notícias'], ['temporadas', 'Temporadas'], ['usuarios', 'Usuários'], ['config', 'Configurações']];
  $app.innerHTML = `<h1>Painel do Admin</h1><div class="tabs">${tabs.map(([k, l]) => `<button class="${k === adminTab ? 'active' : ''}" onclick="location.hash='#/admin/${k}'">${l}</button>`).join('')}</div><div id="ab"></div>`;
  await adminViews[adminTab](document.getElementById('ab'));
};

const adminSim = { live: false, key: null };
const adminPlayersFilter = { q: '', team: '', pos: '', problems: false, min: 17 };
const adminViews = {
  async pendencias(el) {
    const d = await api('/api/admin/pending');
    el.innerHTML = `<div class="grid g2"><div class="stack">
      <div class="card"><h2>Transferências para homologar</h2>${d.transfers.length ? d.transfers.map((t) => `<div class="offer">
        <div class="swap"><b>${esc(t.player?.name)}</b> ${ov(t.player?.overall)} <span class="spacer"></span>${t.seller ? teamChip(t.seller) : '<span class="muted">Livre</span>'} <span class="arrow">→</span> ${teamChip(t.buyer)}</div>
        <div class="small" style="margin-top:6px">Pagamento: ${coin(t.amount)}${t.offer_players.length ? ' + ' + t.offer_players.map((p) => `<b>${esc(p.name)}</b> (${p.overall})`).join(', ') : ''}</div>
        ${t.message ? `<div class="small muted">“${esc(t.message)}”</div>` : ''}
        <div class="row" style="margin-top:8px"><button class="btn sm primary" data-tok="${t.id}">Homologar</button><button class="btn sm danger" data-tno="${t.id}">Vetar</button></div></div>`).join('') : '<div class="empty">Nada para homologar.</div>'}</div>
      <div class="card"><h2>Propostas aguardando os donos</h2>${d.openOffers.length ? d.openOffers.map((t) => `<div class="small" style="padding:6px 0;border-bottom:1px solid var(--line)">${esc(t.buyer?.name)} quer <b>${esc(t.player?.name)}</b> do ${esc(t.seller?.name)} — ${t.amount} R + ${t.offer_players.length} jogador(es) <button class="btn sm ghost" data-tno="${t.id}">Vetar</button></div>`).join('') : '<p class="muted small">Nenhuma.</p>'}</div>
    </div>
    <div class="stack"><div class="card"><h2>Pedidos</h2>${d.requests.length ? d.requests.map((r) => `<div class="offer">
        <div class="row"><b>${esc(REQ_LABEL[r.type] || r.type)}</b><span class="spacer"></span>${r.team ? teamChip(r.team) : ''}</div>
        <div class="small muted">por ${esc(r.user?.display_name || '?')} (@${esc(r.user?.username || '?')}) · ${fmtDate(r.created_at)}</div>
        <div class="small" style="margin-top:6px">${requestSummary(r)}</div>
        ${r.type === 'novo_jogador' ? `<div style="margin-top:8px">${r.payload.players.map((p, i) => `<div class="pcard" data-np="${r.id}:${i}">
          <div class="fields"><div><label>Nome</label><input data-f="name" value="${esc(p.name)}"></div>
          <div><label>Posição</label><select data-f="position">${POSITIONS.map((x) => `<option ${x === p.position ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
          <div><label>Obra</label><input data-f="origin" value="${esc(p.origin || '')}"></div></div>
          <div style="margin:8px 0"><label>Posições extras</label><div data-alt-ed></div></div>
          <div data-ae></div></div>`).join('')}
          <div class="small muted" style="margin-top:6px">Ajuste os atributos (ou digite o overall) antes de aprovar. O overall final sai dos atributos.</div></div>` : ''}
        ${r.type === 'posicoes' ? `<div style="margin-top:8px"><label>Posições extras que ele vai ganhar</label><div data-rpos="${r.id}"></div></div>` : ''}
        ${r.type === 'renovacao' ? `<div class="row" style="margin-top:8px"><label style="margin:0">Overall final</label><input type="number" data-ov="${r.id}" value="${r.payload.to}" style="width:90px"></div>` : ''}
        <div class="row" style="margin-top:8px"><button class="btn sm primary" data-rok="${r.id}">${r.type === 'outro' ? 'Marcar como resolvido' : 'Aprovar'}</button><button class="btn sm danger" data-rno="${r.id}">Recusar</button></div></div>`).join('') : '<div class="empty">Nenhum pedido pendente.</div>'}</div>
      <div class="card"><h3>Histórico recente</h3>${d.history.map((r) => `<div class="small" style="padding:5px 0;border-bottom:1px solid var(--line)">${statusTag(r.status)} ${esc(REQ_LABEL[r.type] || r.type)} — ${esc(r.team?.name || '')}: ${requestSummary(r)}</div>`).join('') || '<p class="muted small">Vazio.</p>'}</div>
    </div></div>`;
    el.querySelectorAll('[data-tok]').forEach((b) => b.onclick = () => act(() => api(`/api/admin/transfers/${b.dataset.tok}/approve`, { method: 'POST' }), 'Transferência concluída!'));
    el.querySelectorAll('[data-tno]').forEach((b) => b.onclick = () => { const note = prompt('Motivo do veto (opcional)'); if (note !== null) act(() => api(`/api/admin/transfers/${b.dataset.tno}/reject`, { body: { note } }), 'Transferência vetada'); });
    // editores de atributos dos personagens pedidos (pedidos antigos, sem atributos, ganham um sorteio)
    const npEditors = {};
    el.querySelectorAll('[data-np]').forEach((card) => {
      const [rid, i] = card.dataset.np.split(':');
      const p = d.requests.find((r) => String(r.id) === rid).payload.players[+i];
      const ed = mountAttrEditor(card.querySelector('[data-ae]'), { position: p.position, attrs: p.attrs || suggestAttrs(p.position, p.overall), target: p.overall, fitInput: true });
      const alt = altPicker(card.querySelector('[data-alt-ed]'), { primary: p.position, selected: p.alt_positions });
      card.querySelector('[data-f=position]').onchange = (e) => { ed.setPosition(e.target.value); alt.setPrimary(e.target.value); };
      (npEditors[rid] ||= []).push({ card, ed, alt });
    });
    const posEditors = {};
    el.querySelectorAll('[data-rpos]').forEach((box) => {
      const r = d.requests.find((x) => String(x.id) === box.dataset.rpos);
      posEditors[r.id] = altPicker(box, { primary: r.payload.position, selected: r.payload.to });
    });
    el.querySelectorAll('[data-rok]').forEach((b) => b.onclick = () => {
      const id = b.dataset.rok; const o = el.querySelector(`[data-ov="${id}"]`);
      const players = npEditors[id]?.map(({ card, ed, alt }) => ({
        name: card.querySelector('[data-f=name]').value, position: card.querySelector('[data-f=position]').value,
        alt_positions: alt.get(), origin: card.querySelector('[data-f=origin]').value, attrs: ed.get(),
      }));
      const pe = posEditors[id];
      act(() => api(`/api/admin/requests/${id}/approve`, { body: { ...(players ? { players } : {}), ...(o ? { overall: o.value } : {}), ...(pe ? { alt_positions: pe.get() } : {}) } }), 'Aprovado!');
    });
    el.querySelectorAll('[data-rno]').forEach((b) => b.onclick = () => { const note = prompt('Motivo (opcional)'); if (note !== null) act(() => api(`/api/admin/requests/${b.dataset.rno}/reject`, { body: { note } }), 'Recusado'); });
  },

  async times(el) {
    const [teams, users] = await Promise.all([api('/api/teams?all=1'), api('/api/admin/users')]);
    el.innerHTML = `<div class="card"><div class="table-wrap"><table><thead><tr><th>Clube</th><th>Status</th><th>Dono (conta)</th><th>Presidente (nome exibido)</th><th class="num">Saldo</th><th></th></tr></thead><tbody>
      ${teams.map((t) => `<tr><td>${teamChip(t)}</td><td>${t.status === 'aprovado' ? '<span class="tag ok">ativo</span>' : `<span class="tag warn">${esc(t.status)}</span>`}</td>
        <td><select data-owner="${t.id}" style="min-width:140px"><option value="">— ninguém —</option>${users.map((u) => `<option value="${u.id}" ${u.id === t.owner_id ? 'selected' : ''}>${esc(u.display_name)} (@${esc(u.username)})</option>`).join('')}</select></td>
        <td><input data-pres="${t.id}" value="${esc(t.president || '')}" style="min-width:120px"></td>
        <td class="num">${coin(t.balance)}</td>
        <td style="white-space:nowrap"><label class="btn sm" style="margin:0" title="Enviar escudo">🛡️ Escudo<input type="file" accept="image/*" hidden data-logo="${t.id}"></label> <button class="btn sm gold" data-bal="${t.id}" data-name="${esc(t.name)}">± Resenhais</button> <button class="btn sm danger" data-del="${t.id}" data-name="${esc(t.name)}">Excluir</button></td></tr>`).join('')}
      </tbody></table></div><p class="small muted">Os elencos ficam no perfil de cada time (entre como admin e use “Gerenciar”/“Admin” em cada jogador).</p></div>`;
    el.querySelectorAll('[data-logo]').forEach((i) => bindLogoUpload(i, i.dataset.logo));
    el.querySelectorAll('[data-owner]').forEach((s) => s.onchange = () => act(() => api(`/api/admin/teams/${s.dataset.owner}`, { body: { owner_id: s.value } }), 'Dono atualizado'));
    el.querySelectorAll('[data-pres]').forEach((i) => i.onchange = () => act(() => api(`/api/admin/teams/${i.dataset.pres}`, { body: { president: i.value } }), 'Presidente atualizado'));
    el.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { if (confirm(`Excluir ${b.dataset.name}? Os jogadores ficam sem clube.`)) act(() => api(`/api/admin/teams/${b.dataset.del}`, { method: 'DELETE' }), 'Time excluído'); });
    el.querySelectorAll('[data-bal]').forEach((b) => b.onclick = () => {
      openModal(`<h2>Resenhais — ${esc(b.dataset.name)}</h2><form id="bf">
        <div class="fields"><div><label>Valor (use negativo para tirar)</label><input name="amount" type="number" required></div><div><label>Motivo</label><input name="reason" placeholder="Ex.: premiação, multa por demora"></div></div>
        <label class="check" style="margin:12px 0"><input type="checkbox" name="announce"> Anunciar nas notícias</label>
        <div class="row"><button class="btn primary" type="submit">Lançar</button><button type="button" class="btn ghost" data-close>Cancelar</button></div></form>`);
      onSubmit(document.getElementById('bf'), async (d) => { await api(`/api/admin/teams/${b.dataset.bal}/balance`, { body: d }); closeModal(); toast('Lançado!'); route(); });
    });
  },

  async pontos(el) {
    const [teams, d, st] = await Promise.all([api('/api/teams'), api('/api/admin/points'), api('/api/standings')]);
    const pts = new Map(st.map((r) => [r.id, r.pts]));
    el.innerHTML = `<div class="grid g2">
      <div class="card"><h2>Ajustar pontos — ${esc(d.season)}</h2>
        <p class="small muted">Punição (ex.: <b>-3</b> por W.O.) ou bônus. O motivo fica visível para todos embaixo da tabela.</p>
        <form id="pf">
          <div class="fields"><div><label>Time</label><select name="team_id" required><option value="">— escolha —</option>${teams.map((t) => `<option value="${t.id}">${esc(t.name)} (${pts.get(t.id) ?? 0} pts)</option>`).join('')}</select></div>
          <div><label>Pontos (negativo tira)</label><input name="points" type="number" min="-99" max="99" value="-3" required></div></div>
          <div class="field"><label>Motivo / observação</label><input name="reason" maxlength="200" required placeholder="Ex.: escalou jogador suspenso na rodada 4"></div>
          <label class="check" style="margin:12px 0"><input type="checkbox" name="announce" checked> Anunciar nas notícias</label>
          <button class="btn primary" type="submit">Aplicar</button>
        </form></div>
      <div class="card"><h2>Ajustes da temporada</h2>${d.list.length ? `<div class="adj-list">${d.list.map((a) => `<div class="adj-row">
          <span class="adj-pts ${a.points < 0 ? 'neg' : ''}">${a.points > 0 ? '+' : ''}${a.points}</span>${teamChip(a.team)}<span class="adj-reason">${esc(a.reason)}<br><time class="small muted">${fmtDate(a.created_at)}</time></span>
          <button class="btn sm danger" data-undo="${a.id}">Desfazer</button></div>`).join('')}</div>` : '<div class="empty">Nenhum ajuste nesta temporada.</div>'}</div></div>`;
    onSubmit(document.getElementById('pf'), async (f) => { await api('/api/admin/points', { body: f }); toast('Pontos ajustados!'); route(); });
    el.querySelectorAll('[data-undo]').forEach((b) => b.onclick = () => { if (confirm('Desfazer este ajuste? Os pontos voltam para a tabela.')) act(() => api(`/api/admin/points/${b.dataset.undo}`, { method: 'DELETE' }), 'Ajuste desfeito'); });
  },

  async jogadores(el) {
    const [teams, players] = await Promise.all([api('/api/teams?all=1'), api('/api/admin/players/all')]);
    const f = adminPlayersFilter;
    const norm = (n) => String(n).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const byName = new Map();
    players.forEach((p) => { const k = norm(p.name); byName.set(k, (byName.get(k) || 0) + 1); });
    const isDup = (p) => byName.get(norm(p.name)) > 1;
    const teamStats = teams.map((t) => {
      const ps = players.filter((p) => p.team_id === t.id);
      const gk = ps.filter((p) => p.position === 'GOL').length;
      const alerts = [];
      if (!ps.length) alerts.push(['Elenco vazio', 'bad']);
      else if (ps.length < f.min) alerts.push([`Faltam ${f.min - ps.length}`, 'warn']);
      if (ps.length && !gk) alerts.push(['Sem goleiro', 'bad']);
      if (ps.length && ps.length < 11) alerts.push(['Não fecha 11', 'bad']);
      if (t.status !== 'aprovado') alerts.push([t.status, '']);
      const avg = ps.length ? (ps.reduce((s, p) => s + p.overall, 0) / ps.length).toFixed(1) : '—';
      return { t, n: ps.length, gk, avg, alerts };
    });
    const free = players.filter((p) => !p.team_id);
    const dups = players.filter(isDup);
    const teamOpts = (sel) => `<option value="">— Sem clube —</option>${teams.map((t) => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}`;
    const visible = players.filter((p) => {
      if (f.q && !norm(p.name + ' ' + (p.origin || '')).includes(norm(f.q))) return false;
      if (f.team === 'livre' && p.team_id) return false;
      if (f.team && f.team !== 'livre' && String(p.team_id) !== f.team) return false;
      if (f.pos && p.position !== f.pos && !altsOf(p).includes(f.pos)) return false;
      if (f.problems && p.team_id && !isDup(p)) return false;
      return true;
    }).sort((a, b) => (a.team_name || '').localeCompare(b.team_name || '') || POSITIONS.indexOf(a.position) - POSITIONS.indexOf(b.position) || b.overall - a.overall);

    el.innerHTML = `
      <div class="hero-stats" style="margin:0 0 16px">
        <div class="stat"><b>${players.length}</b><span>personagens</span></div>
        <div class="stat" style="${free.length ? 'border-color:rgba(255,210,63,.5)' : ''}"><b>${free.length}</b><span>sem clube</span></div>
        <div class="stat" style="${dups.length ? 'border-color:rgba(255,93,108,.5)' : ''}"><b>${dups.length}</b><span>nomes duplicados</span></div>
        <div class="stat"><b>${teamStats.filter((x) => x.alerts.length).length}</b><span>times com alerta</span></div>
      </div>
      <div class="grid g2">
        <div class="card"><div class="card-head"><h2>Conferência por time</h2>
          <div class="row small"><label style="margin:0">Elenco mínimo</label><input id="pmin" type="number" min="1" max="40" value="${f.min}" style="width:70px"></div></div>
          <div class="table-wrap"><table><thead><tr><th>Clube</th><th class="num">Jog.</th><th class="num">GOL</th><th class="num">Média</th><th>Alertas</th></tr></thead><tbody>
          ${teamStats.map((x) => `<tr style="cursor:pointer" data-ft="${x.t.id}"><td>${teamChip(x.t)}</td><td class="num"><b>${x.n}</b></td><td class="num">${x.gk}</td><td class="num">${x.avg}</td>
            <td>${x.alerts.map(([l, c]) => `<span class="tag ${c}">${esc(l)}</span>`).join(' ') || '<span class="tag ok">OK</span>'}</td></tr>`).join('')}
          </tbody></table></div><p class="small muted">Clique num time para filtrar a lista abaixo.</p></div>
        <div class="card"><h2>Criar personagens direto</h2>
          <form id="af"><div class="field"><label>Time</label><select name="team_id">${teamOpts(null)}</select></div>
          <div class="field"><label>Um por linha: <code>Nome (POS) OVER [Obra]</code></label><textarea name="lines" placeholder="Okarun (ATA) 95 [Dandadan]\nBrimstone (PD) 94 [Valorant]\nDenji (PE) 93 [Chainsaw Man]"></textarea></div>
          <p class="small muted">Dá pra colar a lista que o pessoal manda no grupo, tipo <code>Pick 19: Gabo Moretti (MEI) - 95</code>.</p>
          <button class="btn primary" type="submit">Adicionar</button></form></div>
      </div>
      <div class="card" style="margin-top:16px">
        <div class="card-head"><h2>Todos os personagens (${visible.length}${visible.length !== players.length ? ` de ${players.length}` : ''})</h2></div>
        <div class="fields" style="margin-bottom:12px">
          <div><label>Buscar</label><input id="pq" value="${esc(f.q)}" placeholder="Nome ou obra"></div>
          <div><label>Time</label><select id="pteam"><option value="">Todos</option><option value="livre" ${f.team === 'livre' ? 'selected' : ''}>Sem clube</option>${teams.map((t) => `<option value="${t.id}" ${String(t.id) === f.team ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
          <div><label>Posição</label><select id="ppos"><option value="">Todas</option>${POSITIONS.map((p) => `<option ${p === f.pos ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
        </div>
        <label class="check" style="margin-bottom:12px"><input type="checkbox" id="pprob" ${f.problems ? 'checked' : ''}> Só com problema (sem clube ou nome duplicado)</label>
        ${visible.length ? `<div class="table-wrap"><table><thead><tr><th>Pos</th><th>Personagem</th><th class="num">OVR</th><th>Clube</th><th>Alertas</th><th></th></tr></thead><tbody>
          ${visible.map((p) => `<tr><td>${posTags(p)}</td><td><b>${esc(p.name)}</b>${p.origin ? `<div class="small muted">${esc(p.origin)}</div>` : ''}<div>${topAttrs(p)}</div></td><td class="num">${ov(p.overall)}</td>
            <td><select data-pt="${p.id}" style="min-width:150px">${teamOpts(p.team_id)}</select></td>
            <td>${!p.team_id ? '<span class="tag warn">Sem clube</span> ' : ''}${isDup(p) ? '<span class="tag bad">Duplicado</span> ' : ''}${p.unlisted ? '<span class="tag">Não relac.</span> ' : ''}${saleTags(p)}</td>
            <td style="text-align:right"><button class="btn sm" data-pe="${p.id}">Editar</button></td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty">Nenhum personagem com esses filtros.</div>'}
      </div>`;

    const rerender = () => adminViews.jogadores(el);
    let deb;
    document.getElementById('pq').oninput = (e) => { f.q = e.target.value; clearTimeout(deb); deb = setTimeout(async () => { await rerender(); const i = document.getElementById('pq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300); };
    document.getElementById('pteam').onchange = (e) => { f.team = e.target.value; rerender(); };
    document.getElementById('ppos').onchange = (e) => { f.pos = e.target.value; rerender(); };
    document.getElementById('pprob').onchange = (e) => { f.problems = e.target.checked; rerender(); };
    document.getElementById('pmin').onchange = (e) => { f.min = Math.max(1, +e.target.value || 17); rerender(); };
    el.querySelectorAll('[data-ft]').forEach((r) => r.onclick = (e) => { if (e.target.closest('a')) return; f.team = r.dataset.ft; f.problems = false; rerender(); });
    el.querySelectorAll('[data-pt]').forEach((s) => s.onchange = async () => {
      try { await api(`/api/players/${s.dataset.pt}`, { method: 'PUT', body: { team_id: s.value } }); toast('Clube atualizado'); rerender(); } catch (err) { toast(err.message, true); }
    });
    el.querySelectorAll('[data-pe]').forEach((b) => b.onclick = () => editPlayerModal(players.find((p) => p.id === +b.dataset.pe)));
    onSubmit(document.getElementById('af'), async (d) => { const r = await api('/api/admin/players', { body: d }); toast(`${r.added} personagem(ns) adicionado(s)!`); rerender(); });
  },

  async partidas(el) {
    const [teams, matches, settings, sch] = await Promise.all([api('/api/teams'), api('/api/matches'), api('/api/settings'), api('/api/admin/schedule')]);
    const apt = sch.teams.filter((t) => t.n >= sch.min), out = sch.teams.filter((t) => t.n < sch.min);
    const opts = teams.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
    const keyOf = (m) => (m.stage === 'liga' ? (m.round ? `Rodada ${m.round}` : 'Fase de liga') : STAGES[m.stage]);
    const groupKeys = [...new Set(matches.map(keyOf))];
    const pendingIn = (k) => matches.filter((m) => keyOf(m) === k && !m.played).length;
    let curKey = adminSim.key && groupKeys.includes(adminSim.key) ? adminSim.key : (groupKeys.find((k) => pendingIn(k)) || groupKeys[groupKeys.length - 1]);
    const shown = matches.filter((m) => keyOf(m) === curKey);
    el.innerHTML = `<div class="card" style="margin-bottom:16px"><h2>📋 Colar resultados do grupo</h2>
        <p class="small muted">Cole aqui a(s) mensagem(ns) de resultado do WhatsApp do jeito que foram postadas (pode colar várias de uma vez). O site acha o jogo na tabela e lança placar, gols, cartões e lesões. Você confere antes de salvar.</p>
        <textarea id="ptext" style="min-height:140px;font-family:inherit" placeholder="Brutal... o Stunamata sofreu as consequências.\n\n⚽️Rimuru 12'\n⚽️Godzilla 40'\n🟥Denji 55'\n\nGodzlima 4-0 Stunamata"></textarea>
        <div class="row" style="margin-top:10px"><label style="margin:0">Temporada</label><input id="pseason" value="${esc(settings.season)}" style="width:90px"><button class="btn primary" id="pparse">Ler resultados</button></div>
        <div id="ppreview"></div></div>
      <div class="grid g2"><div class="stack">
      <div class="card"><h2>Tabela da ${esc(settings.season)}</h2>
        <label class="check"><input type="checkbox" id="gauto" ${sch.auto ? 'checked' : ''}> <b>Tabela automática</b></label>
        <p class="small muted">${sch.auto ? (sch.started ? 'A fase de liga já começou: a tabela está congelada.' : `Sorteia turno e returno sozinha entre os times com ${sch.min}+ jogadores, e sorteia de novo se entrar ou sair time, até o primeiro jogo ser disputado.`) : 'Desligada: a tabela só muda quando você gerar abaixo.'}</p>
        <div class="small" style="margin:6px 0"><b>Na tabela (${apt.length}):</b> ${apt.map((t) => esc(t.name)).join(', ') || '—'}</div>
        ${out.length ? `<div class="small muted" style="margin-bottom:8px"><b>De fora, menos de ${sch.min} jogadores:</b> ${out.map((t) => `${esc(t.name)} (${t.n})`).join(', ')}</div>` : ''}
        <details style="margin-top:8px"><summary class="small">Gerar na mão (desliga o automático)</summary>
        <label class="check"><input type="checkbox" id="gall"> Incluir todos os times aprovados, mesmo sem elenco (${teams.length})</label>
        <label class="check"><input type="checkbox" id="gsingle"> Só turno (sem returno)</label>
        <label class="check"><input type="checkbox" id="gforce"> Substituir os jogos da fase de liga já existentes</label>
        <div class="row" style="margin-top:10px"><button class="btn primary" id="gen">Gerar tabela</button></div></details>
        <div class="row" style="margin-top:10px"><button class="btn" id="draw">Sortear playoffs (7º–10º)</button></div></div>
      <div class="card"><h2>Adicionar jogo</h2><form id="mf"><div class="fields">
        <div><label>Mandante</label><select name="home_id">${opts}</select></div><div><label>Visitante</label><select name="away_id">${opts}</select></div></div>
        <div class="fields" style="margin-top:12px"><div><label>Fase</label><select name="stage">${LEAGUE_STAGES.map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div><div><label>Rodada / jogo nº</label><input name="round" type="number" value="1" min="1"></div></div>
        <button class="btn primary" type="submit" style="margin-top:12px">Adicionar</button></form></div></div>
      <div class="card"><h2>⚡ Simular jogos</h2>
        <p class="small muted">O motor da Liga Resenha usa as escalações salvas (overall, posição, lesionados e suspensos) e a forma do dia. Pode dar zebra.</p>
        <label class="check"><input type="checkbox" id="slive" ${adminSim.live ? 'checked' : ''}> Transmitir ao vivo (placar escondido até o fim; todos assistem juntos)</label>
        <div class="row" style="margin:10px 0"><label style="margin:0">Mostrar</label><select id="sround" style="width:auto">${groupKeys.map((k) => `<option value="${esc(k)}" ${k === curKey ? 'selected' : ''}>${esc(k)}${pendingIn(k) ? ` (${pendingIn(k)} pendentes)` : ' ✓'}</option>`).join('')}</select>
          ${pendingIn(curKey) ? `<button class="btn primary" id="sall">Simular ${esc(curKey)}</button>` : ''}</div>
        ${shown.length ? shown.map((m) => `<div class="offer">
          <div class="row" style="flex-wrap:nowrap">${teamChip(m.home)}<span class="spacer"></span>
            <span class="score ${m.played ? '' : 'pending'}">${m.played ? `${m.home_goals} – ${m.away_goals}` : 'x'}</span><span class="spacer"></span>${teamChip(m.away)}</div>
          <div class="row" style="margin-top:8px">
            ${m.live ? '<span class="tag bad">🔴 ao vivo</span>' : ''}
            ${!m.played ? `<button class="btn sm primary" data-sim="${m.id}">⚡ Simular</button>` : ''}
            ${m.has_sim ? `<a class="btn sm" href="#/jogo/${m.id}">▶ Assistir</a><button class="btn sm ghost" data-unsim="${m.id}">Desfazer</button>` : ''}
            <span class="spacer"></span><button class="btn sm ghost" data-mdel="${m.id}">Excluir</button></div>
          <details style="margin-top:6px"><summary class="small muted" style="cursor:pointer">✏️ Lançar/editar manualmente</summary>
            <div class="row" style="margin-top:6px"><input data-hg="${m.id}" type="number" min="0" value="${m.home_goals ?? ''}" style="width:60px"> x <input data-ag="${m.id}" type="number" min="0" value="${m.away_goals ?? ''}" style="width:60px"></div>
            <input data-hl="${m.id}" placeholder="Manchete (opcional)" value="${esc(m.headline || '')}" style="margin-top:6px">
            <textarea data-ev="${m.id}" placeholder="⚽️ Sukuna 12'\n🟥 Shadow 32'\n🤕 Jonas 59'" style="min-height:60px;margin-top:6px">${esc(m.events || '')}</textarea>
            <button class="btn sm primary" data-msave="${m.id}" style="margin-top:6px">Salvar</button></details></div>`).join('') : '<div class="empty">Sem jogos. Gere a tabela ou adicione jogos.</div>'}
      </div></div>`;
    const teamSel = (sel) => teams.map((t) => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.name)}</option>`).join('');
    const ST = { agendado: ['Jogo da tabela', 'info'], novo: ['Jogo novo', 'warn'], duplicado: ['Já lançado', ''], time_desconhecido: ['Time não reconhecido', 'bad'] };
    document.getElementById('pparse').onclick = async () => {
      try {
        const season = document.getElementById('pseason').value;
        const items = await api('/api/admin/results/parse', { body: { text: document.getElementById('ptext').value, season } });
        const pv = document.getElementById('ppreview');
        if (!items.length) { pv.innerHTML = '<div class="empty" style="margin-top:12px">Não achei nenhum placar no texto. O placar precisa estar numa linha tipo <code>Godzlima 4-0 Stunamata</code>.</div>'; return; }
        pv.innerHTML = `<div style="margin-top:14px">${items.map((it, i) => `<div class="offer" data-it="${i}">
          <div class="row"><label class="check" style="margin:0"><input type="checkbox" data-use ${it.status === 'agendado' || it.status === 'novo' ? 'checked' : ''}> Lançar</label>
            <span class="tag ${ST[it.status][1]}">${ST[it.status][0]}${it.match_id && it.round ? ` · R${it.round}` : ''}</span><span class="spacer"></span>
            <select data-stage style="width:auto">${LEAGUE_STAGES.map(([k, v]) => `<option value="${k}" ${k === it.stage ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
          <div class="row" style="margin-top:8px;flex-wrap:nowrap">
            <select data-home style="min-width:0">${it.home ? '' : `<option value="">? ${esc(it.raw_home)}</option>`}${teamSel(it.home?.id)}</select>
            <input data-hg type="number" min="0" value="${it.home_goals}" style="width:56px"> x <input data-ag type="number" min="0" value="${it.away_goals}" style="width:56px">
            <select data-away style="min-width:0">${it.away ? '' : `<option value="">? ${esc(it.raw_away)}</option>`}${teamSel(it.away?.id)}</select></div>
          ${it.headline ? `<div class="small" style="margin-top:6px"><b>${esc(it.headline)}</b></div>` : ''}
          ${it.events ? `<div class="small muted" style="white-space:pre-line;margin-top:4px">${esc(it.events)}</div>` : ''}
        </div>`).join('')}
        <button class="btn primary" id="pimport" style="margin-top:12px">Salvar resultados marcados</button></div>`;
        document.getElementById('pimport').onclick = () => {
          const out = [...pv.querySelectorAll('[data-it]')].filter((d) => d.querySelector('[data-use]').checked).map((d) => {
            const it = items[+d.dataset.it];
            return { match_id: it.status === 'agendado' ? it.match_id : null, home_id: d.querySelector('[data-home]').value, away_id: d.querySelector('[data-away]').value,
              home_goals: d.querySelector('[data-hg]').value, away_goals: d.querySelector('[data-ag]').value, stage: d.querySelector('[data-stage]').value,
              round: it.round, headline: it.headline, events: it.events };
          });
          if (!out.length) { toast('Marque pelo menos um jogo.', true); return; }
          act(async () => { const r = await api('/api/admin/results/import', { body: { items: out, season } }); toast(`${r.saved} resultado(s) salvo(s)!`); });
        };
      } catch (err) { toast(err.message, true); }
    };
    document.getElementById('slive').onchange = (e) => { adminSim.live = e.target.checked; };
    document.getElementById('sround').onchange = (e) => { adminSim.key = e.target.value; route(); };
    const sall = document.getElementById('sall');
    if (sall) sall.onclick = () => {
      const ms = shown.filter((m) => !m.played);
      const m0 = ms[0];
      if (!confirm(`Simular ${ms.length} jogo(s) de ${curKey}${adminSim.live ? ' AO VIVO' : ''}?`)) return;
      act(async () => {
        const r = await api('/api/admin/rounds/simulate', { body: { round: m0.stage === 'liga' ? m0.round : null, stage: m0.stage, live: adminSim.live } });
        const errs = r.results.filter((x) => x.error);
        toast(errs.length ? `Simulados ${r.results.length - errs.length}. Erro: ${errs[0].error}` : `${r.results.length} jogo(s) simulado(s)!`, !!errs.length);
      });
    };
    el.querySelectorAll('[data-sim]').forEach((b) => b.onclick = () => act(async () => {
      await api(`/api/admin/matches/${b.dataset.sim}/simulate`, { body: { live: adminSim.live } });
      location.hash = `#/jogo/${b.dataset.sim}`;
    }));
    el.querySelectorAll('[data-unsim]').forEach((b) => b.onclick = () => { if (confirm('Desfazer o resultado? Lesões e suspensões geradas nele também são desfeitas.')) act(() => api(`/api/admin/matches/${b.dataset.unsim}/unsimulate`, { method: 'POST' }), 'Resultado desfeito'); });
    document.getElementById('gen').onclick = () => act(() => api('/api/admin/matches/generate', { body: { single: document.getElementById('gsingle').checked, force: document.getElementById('gforce').checked, all: document.getElementById('gall').checked } }), 'Tabela gerada!');
    document.getElementById('gauto').onchange = (e) => act(() => api('/api/admin/settings', { body: { auto_schedule: e.target.checked ? '1' : '0' } }), e.target.checked ? 'Tabela automática ligada' : 'Tabela automática desligada');
    document.getElementById('draw').onclick = () => { if (confirm('Sortear os confrontos dos playoffs com a classificação atual?')) act(() => api('/api/admin/playoffs/draw', { method: 'POST' }), 'Playoffs sorteados!'); };
    onSubmit(document.getElementById('mf'), async (d) => { await api('/api/admin/matches', { body: d }); toast('Jogo adicionado'); route(); });
    el.querySelectorAll('[data-msave]').forEach((b) => b.onclick = () => {
      const id = b.dataset.msave; const g = (k) => el.querySelector(`[data-${k}="${id}"]`).value;
      act(() => api(`/api/admin/matches/${id}`, { method: 'PUT', body: { home_goals: g('hg'), away_goals: g('ag'), headline: g('hl'), events: g('ev') } }), 'Resultado salvo!');
    });
    el.querySelectorAll('[data-mdel]').forEach((b) => b.onclick = () => { if (confirm('Excluir jogo?')) act(() => api(`/api/admin/matches/${b.dataset.mdel}`, { method: 'DELETE' }), 'Excluído'); });
  },

  async noticias(el) {
    const d = await api('/api/overview');
    el.innerHTML = `<div class="grid g2"><div class="card"><h2>Publicar notícia</h2><form id="nf">
      <div class="field"><label>Tipo</label><select name="kind"><option value="info">Geral</option><option value="mercado">Mercado</option><option value="resultado">Resultado</option><option value="transferencia">Transferência</option></select></div>
      <div class="field"><label>Texto</label><textarea name="text" style="font-family:inherit" placeholder="ALERTA DE RESENHA 🚨"></textarea></div>
      <button class="btn primary" type="submit">Publicar</button></form></div>
      <div class="card"><h2>Recentes</h2><ul class="feed">${d.news.map((n) => `<li><span class="k ${esc(n.kind)}"></span><div style="flex:1">${esc(n.text)}<br><time>${fmtDate(n.created_at)}</time></div><button class="btn sm ghost" data-nd="${n.id}">✕</button></li>`).join('')}</ul></div></div>`;
    onSubmit(document.getElementById('nf'), async (f) => { await api('/api/admin/news', { body: f }); toast('Publicado!'); route(); });
    el.querySelectorAll('[data-nd]').forEach((b) => b.onclick = () => act(() => api(`/api/admin/news/${b.dataset.nd}`, { method: 'DELETE' })));
  },

  async temporadas(el) {
    const [seasons, teams] = await Promise.all([api('/api/seasons'), api('/api/teams')]);
    const sel = (name, v) => `<select name="${name}"><option value="">—</option>${teams.map((t) => `<option ${t.name === v ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}${v && !teams.some((t) => t.name === v) ? `<option selected>${esc(v)}</option>` : ''}</select>`;
    el.innerHTML = `<div class="card"><h2>Finais e sedes</h2>${seasons.map((s) => `<form class="fields" data-ed="${esc(s.edition)}" style="padding:10px 0;border-bottom:1px solid var(--line);align-items:end">
      <div><label>Edição</label><b>${esc(s.edition)}</b></div><div><label>Campeão</label>${sel('champion', s.champion)}</div><div><label>Vice</label>${sel('runner_up', s.runner_up)}</div>
      <div><label>Sede da final</label><input name="host" value="${esc(s.host || '')}"></div><div><button class="btn sm primary" type="submit">Salvar</button></div></form>`).join('')}
      <form class="row" id="newS" style="margin-top:14px"><input name="edition" placeholder="Nova edição (ex.: LR10)" style="max-width:220px"><button class="btn" type="submit">Adicionar edição</button></form></div>`;
    el.querySelectorAll('[data-ed]').forEach((f) => onSubmit(f, async (d) => { await api(`/api/admin/seasons/${encodeURIComponent(f.dataset.ed)}`, { method: 'PUT', body: d }); toast('Salvo!'); }));
    onSubmit(document.getElementById('newS'), async (d) => { await api(`/api/admin/seasons/${encodeURIComponent(d.edition)}`, { method: 'PUT', body: {} }); route(); });
  },

  async usuarios(el) {
    const users = await api('/api/admin/users');
    el.innerHTML = `<div class="card"><div class="table-wrap"><table><thead><tr><th>Nome</th><th>Usuário</th><th>Time</th><th>Admin</th><th></th></tr></thead><tbody>
      ${users.map((u) => `<tr><td>${esc(u.display_name)}</td><td class="muted">@${esc(u.username)}</td><td>${esc(u.team_name || '—')}</td>
      <td><input type="checkbox" data-adm="${u.id}" ${u.is_admin ? 'checked' : ''}></td><td><button class="btn sm" data-pw="${u.id}">Redefinir senha</button></td></tr>`).join('')}</tbody></table></div></div>`;
    el.querySelectorAll('[data-adm]').forEach((c) => c.onchange = () => act(() => api(`/api/admin/users/${c.dataset.adm}`, { body: { is_admin: c.checked } }), 'Atualizado'));
    el.querySelectorAll('[data-pw]').forEach((b) => b.onclick = () => { const p = prompt('Nova senha (mín. 6):'); if (p) act(() => api(`/api/admin/users/${b.dataset.pw}`, { body: { password: p } }), 'Senha redefinida'); });
  },

  async config(el) {
    const s = await api('/api/admin/settings');
    el.innerHTML = `<div class="card" style="max-width:640px"><form id="sf">
      <div class="fields"><div><label>Temporada atual</label><input name="season" value="${esc(s.season)}"></div><div><label>Início da temporada</label><input type="date" name="season_start" value="${esc(s.season_start || '')}"></div></div>
      <div class="fields" style="margin-top:12px"><div><label>Mercado aberto até</label><input type="date" name="market_deadline" value="${esc(s.market_deadline || '')}"></div><div><label>Saldo inicial de times novos</label><input type="number" name="initial_balance" value="${esc(s.initial_balance || 50)}"></div></div>
      <div class="stack" style="margin:16px 0">
        <label class="check"><input type="checkbox" id="mo" ${s.market_open === '1' ? 'checked' : ''}> Mercado de transferências aberto</label>
        <label class="check"><input type="checkbox" id="tna" ${s.transfer_needs_admin === '1' ? 'checked' : ''}> Transferências precisam da homologação do admin</label>
      </div>
      <h3>Simulação das partidas</h3>
      <div class="field"><label>Vantagem de jogar em casa</label>
        <select name="home_advantage">${[['0', 'Nenhuma (campo neutro)'], ['0.3', 'Leve (padrão)'], ['0.6', 'Média'], ['1', 'Forte']].map(([v, l]) => `<option value="${v}" ${String(s.home_advantage ?? '0.3') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <p class="small muted" style="margin-top:-4px">Entre dois times iguais: nenhuma ≈ 37% casa / 25% empate / 37% fora · leve ≈ 41% / 25% / 34% · média ≈ 45% / 25% / 30% · forte ≈ 50% / 24% / 26%.</p>
      <div class="stack" style="margin:12px 0 16px">
        <label class="check"><input type="checkbox" id="nfin" ${s.neutral_final !== '0' ? 'checked' : ''}> Final em campo neutro (sem vantagem para o mandante)</label>
      </div><button class="btn primary" type="submit">Salvar</button></form></div>`;
    onSubmit(document.getElementById('sf'), async (d) => {
      await api('/api/admin/settings', { body: { ...d, market_open: document.getElementById('mo').checked ? '1' : '0', transfer_needs_admin: document.getElementById('tna').checked ? '1' : '0', neutral_final: document.getElementById('nfin').checked ? '1' : '0' } });
      toast('Configurações salvas!');
    });
  },
};

// ---------- start ----------
(async () => {
  try { state.settings = await api('/api/settings'); await refreshMe(); } catch (e) { /* segue */ }
  route();
})();
