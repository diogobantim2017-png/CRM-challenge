'use strict';
// Funções usadas pelas três telas do CRM Challenge.

const $ = (s, raiz = document) => raiz.querySelector(s);

// Monta elementos sem innerHTML: o que os jogadores digitam nunca vira HTML.
function h(tag, attrs, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const f of filhos.flat(3)) if (f != null && f !== false) e.append(f);
  return e;
}

const fmt = (n) => Number(n || 0).toLocaleString('pt-BR');
const LETRAS = ['A', 'B', 'C', 'D'];
const MASCOTES = [['astro', 'Astro'], ['einstein', 'Einstein'], ['codey', 'Codey'], ['appy', 'Appy'], ['cloudy', 'Cloudy'], ['max', 'Max'], ['ruth', 'Ruth'], ['zig', 'Zig'], ['brandy', 'Brandy'], ['koa', 'Koa'], ['flo', 'Flo']];
const mascoteValido = (id) => (MASCOTES.some(([m]) => m === id) ? id : 'astro');
const avatar = (id, classe = '') => h('img', { class: ('avatar ' + classe).trim(), src: `/img/mascotes/${mascoteValido(id)}.webp`, alt: '', width: '256', height: '256' });
const limparCodigo = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

/* ---------- relógio: o do servidor é o que vale, igual em todas as máquinas */
const relogio = { desvio: 0, atraso: Infinity };
function medirRelogio(socket) {
  const t0 = Date.now();
  socket.timeout(3000).emit('relogio', null, (erro, noServidor) => {
    if (erro || typeof noServidor !== 'number') return;
    const ida_e_volta = Date.now() - t0;
    if (ida_e_volta <= relogio.atraso + 20) {
      relogio.atraso = Math.min(relogio.atraso, ida_e_volta);
      relogio.desvio = noServidor - (t0 + ida_e_volta / 2);
    }
  });
}
function ligarRelogio(socket) {
  socket.on('connect', () => { relogio.atraso = Infinity; for (let i = 0; i < 5; i++) setTimeout(() => medirRelogio(socket), i * 250); });
  setInterval(() => { if (socket.connected) medirRelogio(socket); }, 20000);
}
// Enquanto a medição não chega, usa a hora que veio junto com o estado do jogo.
const relogioDoEstado = (e) => { if (relogio.atraso === Infinity && typeof e.agora === 'number') relogio.desvio = e.agora - Date.now(); };
const agora = () => Date.now() + relogio.desvio;

/* ---------- cronômetro */
let quadro = 0, espera = 0, esperaProxima = 0;
function pararCronometro() { cancelAnimationFrame(quadro); clearTimeout(espera); clearTimeout(esperaProxima); quadro = 0; espera = 0; esperaProxima = 0; }
// Avanço automático: "Próxima pergunta em 7 s" (ou top 5), contando no relógio do servidor.
// O ranking final não tem contagem: aparece quando o host revela.
const ROTULO_PROXIMA = { pergunta: 'Próxima pergunta em', ranking: 'Top 5 em', podio: 'Ranking final em' };
function contagemProxima(e, el, rotulos = ROTULO_PROXIMA) {
  if (!el) return;
  clearTimeout(esperaProxima);
  if (!e.automatico || e.fase !== 'resultado') return;
  if (e.pausada) { el.textContent = 'Jogo pausado pelo host'; return; }
  if (!e.proximaEm) return;
  const passo = () => {
    const falta = e.proximaEm - agora();
    el.textContent = `${rotulos[e.proximoPasso] || 'Próxima etapa em'} ${Math.max(0, Math.ceil(falta / 1000))} s`;
    if (falta > 0) esperaProxima = setTimeout(passo, Math.min(250, falta));
  };
  passo();
}
const blocoTempo = () => h('div', { class: 'tempo', role: 'timer', 'aria-label': 'Tempo restante' }, h('div', { class: 'trilho' }, h('i')), h('div', { class: 'segundos' }));
function cronometro(q, raiz, aoZerar) {
  const bloco = $('.tempo', raiz), barra = $('.trilho i', raiz), seg = $('.segundos', raiz);
  const total = q.fim - q.inicio;
  let zerou = false;
  const passo = () => {
    const resta = Math.max(0, Math.min(total, q.fim - (q.pausadaEm || agora())));
    if (barra) barra.style.transform = `scaleX(${resta / total})`;
    if (seg) seg.textContent = Math.ceil(resta / 1000);
    if (bloco) bloco.classList.toggle('acabando', resta <= 5000);
    if (resta <= 0) { if (!zerou) { zerou = true; if (aoZerar) aoZerar(); } return; }
    if (!q.pausadaEm) quadro = requestAnimationFrame(passo);
  };
  passo();
}
// Cor do selo de nível: fáceis e médias em turquesa, a de atenção em amarelo, as demais em azul-claro.
const corDoNivel = (n) => (/^(fácil|média)$/i.test(n) ? 'nivel-turquesa' : /^atenção$/i.test(n) ? 'nivel-amarelo' : '');
// "Prepare-se": conta 3, 2, 1 e chama aoComecar no instante marcado pelo servidor.
function contagemDePreparo(q, numero, aoComecar) {
  const passo = () => {
    const falta = q.inicio - (q.pausadaEm || agora());
    if (falta <= 0) { aoComecar(); return; }
    numero.textContent = Math.ceil(falta / 1000);
    if (!q.pausadaEm) espera = setTimeout(passo, Math.min(200, falta));
  };
  passo();
}
const emPreparo = (q) => q.inicio - (q.pausadaEm || agora()) > 0;

/* ---------- blocos comuns */
const cabecalhoPergunta = (q) => h('div', { class: 'meta' },
  h('span', { text: `Pergunta ${q.numero} de ${q.total}` }),
  h('span', { class: 'selo ' + corDoNivel(q.nivel), text: q.nivel }),
  q.multiplicador > 1 && h('span', { class: 'selo cheio', text: q.multiplicador === 2 ? 'Vale o dobro' : `Vale ${q.multiplicador}x` }));

function linhaRanking(e, eu) {
  return h('div', { class: 'linha-rank' + (eu ? ' eu' : '') },
    h('div', { class: 'pos', text: e.posicao + 'º' }), avatar(e.mascote),
    h('div', { class: 'nome', text: e.nome }), h('div', { class: 'pts', text: fmt(e.pontos) + ' pts' }));
}
/* ---------- prêmios do top 5 e ranking final */
const reais = (n) => 'R$\u00a0' + Number(n).toLocaleString('pt-BR');   // espaço que não quebra: "R$ 200" nunca se separa
// "R$ 500, R$ 400, R$ 300, R$ 200 e R$ 200"
function textoPremios(premios) {
  const l = (premios || []).map(reais);
  return l.length > 1 ? l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1] : (l[0] || '');
}
// Aviso do lobby: "Os cinco primeiros colocados serão premiados: R$ 500, ...".
function avisoPremios(premios) {
  const n = (premios || []).length;
  if (!n) return null;
  const quem = { 1: 'O primeiro colocado será premiado', 3: 'Os três primeiros colocados serão premiados', 5: 'Os cinco primeiros colocados serão premiados' }[n] || `Os ${n} primeiros colocados serão premiados`;
  return h('p', { class: 'premios' }, h('b', { text: quem + ': ' }), textoPremios(premios) + '.');
}
// Uma linha do ranking final: posição, mascote, nome, pontos e o prêmio.
function linhaFinal(e, premio, eu) {
  return h('div', { class: 'linha-final' + (e.posicao === 1 ? ' campeao' : '') + (eu ? ' eu' : '') },
    h('div', { class: 'pos', text: e.posicao + 'º' }), avatar(e.mascote),
    h('div', { class: 'nome', text: e.nome }), h('div', { class: 'pts', text: fmt(e.pontos) + ' pts' }),
    premio != null ? h('div', { class: 'premio', text: reais(premio) }) : h('div'));
}
// Resultado da última pergunta: no lugar do ranking ao vivo, o suspense até o host revelar o ranking final.
function painelFinalPendente(e, rodape = '') {
  const premios = e.premios || [];
  return h('aside', { class: 'vivo final-pendente' },
    h('div', { class: 'vivo-cab' }, h('h2', { text: 'Ranking final' }), h('p', { text: `O host revela o top ${premios.length || 5} em instantes` })),
    premios.length > 0 && h('ol', { class: 'premios-lista' }, premios.map((valor, i) => h('li', {}, h('span', { class: 'premio-pos', text: (i + 1) + 'º' }), h('span', { class: 'premio-valor', text: reais(valor) })))),
    rodape && h('p', { class: 'vivo-rodape', text: rodape }));
}
function ligarConexao(socket) {
  const ponto = $('#ponto'), texto = $('#conexao');
  socket.on('connect', () => { ponto.classList.remove('fora'); texto.textContent = 'Conectado'; });
  socket.on('disconnect', () => { ponto.classList.add('fora'); texto.textContent = 'Reconectando'; });
  ligarRelogio(socket);
}

/* ---------- ranking ao vivo: os 5 primeiros, com o mascote de cada um (no placar e na tela de cada jogador) */
const semMovimento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let timersVivo = [], quadrosVivo = [], vivoInicio = null, vivoAnimado = '';
function pararVivo() { timersVivo.forEach(clearTimeout); quadrosVivo.forEach(cancelAnimationFrame); timersVivo = []; quadrosVivo = []; }
function iniciarVivo() { const comecar = vivoInicio; vivoInicio = null; if (comecar) comecar(); }
const assinaturaVivo = (v) => (v ? v.linhas.map((l) => `${l.nome}:${l.pontos}:${l.posicao}`).join('|') : '');
const naVaga = (el, vaga) => { el.style.transform = `translateY(${vaga * 100}%)`; };
// O ranking se reorganiza uma vez por resultado: se a tela for redesenhada (pausa, top 5), ele já aparece pronto.
function animarVivoAgora(e) {
  const chave = `${e.rodada}|${!!(e.resultado && e.resultado.anulada)}`;
  const animar = !semMovimento && vivoAnimado !== chave;
  vivoAnimado = chave;
  return animar;
}

function setaVivo(l) {
  if (l.antes == null || l.antes === l.posicao) return null;
  const subiu = l.antes > l.posicao, casas = Math.abs(l.antes - l.posicao);
  return h('span', { class: 'vivo-seta ' + (subiu ? 'sobe' : 'desce'), title: `${subiu ? 'Subiu' : 'Desceu'} ${casas} ${casas === 1 ? 'posição' : 'posições'}`, text: casas });
}
function itemVivo(l, comGanho, eu) {
  return h('div', { class: 'vivo-item' + (l.respondeu ? ' respondeu' : '') + (eu ? ' eu' : ''), 'data-nome': l.nome },
    h('div', { class: 'vivo-cartao' },
      h('span', { class: 'vivo-pos', text: l.posicao + 'º' }),
      h('span', { class: 'vivo-foto' }, avatar(l.mascote), h('i', { class: 'vivo-check', title: 'Já respondeu' })),
      h('span', { class: 'vivo-info' },
        h('span', { class: 'vivo-topo' }, h('span', { class: 'vivo-nome', text: l.nome }), eu && h('span', { class: 'vivo-eu', text: 'você' })),
        h('span', { class: 'vivo-linha' },
          h('span', {}, h('b', { class: 'vivo-pts', text: fmt(l.pontos) }), ' pts'),
          comGanho && l.ganhou > 0 && h('span', { class: 'vivo-ganho', text: '+' + fmt(l.ganhou) }),
          setaVivo(l)))));
}

// Monta o painel. Com "animar" (só no resultado), cada pessoa começa no lugar em que estava antes da pergunta
// e, depois que todos veem a resposta certa, desliza para a posição nova, com os pontos subindo.
// Com "voce" (tela do jogador), a linha da pessoa fica destacada; fora do top 5, ela aparece logo abaixo.
// "rodape" é uma frase no pé do painel (na tela do jogador: quanto falta para passar o próximo).
function painelVivo(e, { animar = false, voce = null, rodape = '' } = {}) {
  const v = e.vivo;
  const painel = h('aside', { class: 'vivo', id: 'vivo', 'data-assinatura': assinaturaVivo(v) },
    h('div', { class: 'vivo-cab' },
      h('h2', {}, h('span', { class: 'aovivo', 'aria-hidden': 'true' }), 'Ranking ao vivo'),
      h('p', { text: v && v.depois > 0 ? `Depois da pergunta ${v.depois} de ${e.perguntas}` : 'Começa quando a primeira pergunta terminar' })));
  if (!v || !v.linhas.length) return painel;
  const n = v.linhas.length, noResultado = e.fase === 'resultado', eu = voce && voce.nome;
  // A altura vem do número de linhas. Vai pelo CSSOM porque o site não aceita atributo style (política de segurança).
  const lista = h('div', { class: 'vivo-lista' });
  lista.style.setProperty('--n', String(n));
  const itens = v.linhas.map((l) => ({ l, el: itemVivo(l, noResultado, l.nome === eu), sai: false }));
  if (animar && noResultado) for (const l of v.saindo || []) itens.push({ l, el: itemVivo(l, false, l.nome === eu), sai: true });
  lista.append(...itens.map((it) => it.el));
  painel.append(lista);
  if (voce && !v.linhas.some((l) => l.nome === eu)) {
    painel.append(h('div', { class: 'vivo-voce' }, itemVivo({ ...voce, antes: null }, noResultado, true).firstChild));
  }
  if (rodape) painel.append(h('p', { class: 'vivo-rodape', text: rodape }));

  const chegar = (it, contando) => {
    const { l, el } = it;
    if (it.sai) { naVaga(el, n); el.style.opacity = '0'; return; }
    naVaga(el, l.posicao - 1);
    el.style.opacity = '';
    el.classList.remove('antes');
    el.classList.toggle('chegou', contando);
    el.classList.toggle('lider', l.posicao === 1);
    $('.vivo-pos', el).textContent = l.posicao + 'º';
    const pts = $('.vivo-pts', el);
    if (contando && l.ganhou > 0) contarPontos(pts, l.pontos - l.ganhou, l.pontos); else pts.textContent = fmt(l.pontos);
  };
  if (!animar) { itens.forEach((it) => chegar(it, false)); return painel; }

  // Quem acabou de entrar no top 5 surge já no lugar novo, subindo de leve; quem sobe passa por cima dos outros.
  // No primeiro resultado, os cinco aparecem um a um, do 5º para o 1º.
  const primeira = v.linhas.every((l) => l.antes == null);
  for (const it of itens) {
    const { l, el } = it;
    const estava = l.antes != null && l.antes <= n;
    naVaga(el, estava ? l.antes - 1 : l.posicao - 0.4);
    if (!estava) el.style.opacity = '0';
    el.style.zIndex = it.sai ? '0' : estava && l.antes > l.posicao ? '2' : '1';
    el.classList.add('antes');
    $('.vivo-pos', el).textContent = (estava ? l.antes : l.posicao) + 'º';
    $('.vivo-pts', el).textContent = fmt(l.pontos - l.ganhou);
  }
  vivoInicio = () => timersVivo.push(setTimeout(() => {
    for (const it of itens) {
      timersVivo.push(setTimeout(() => chegar(it, true), primeira ? (n - it.l.posicao) * 280 : 0));
      if (it.sai) timersVivo.push(setTimeout(() => it.el.remove(), 1200));
    }
  }, 1400));
  return painel;
}
function contarPontos(el, de, para) {
  const t0 = performance.now(), duracao = 900;
  const passo = (t) => {
    const k = Math.min(1, (t - t0) / duracao);
    el.textContent = fmt(Math.round(de + (para - de) * (1 - Math.pow(1 - k, 3))));
    if (k < 1) quadrosVivo.push(requestAnimationFrame(passo));
  };
  quadrosVivo.push(requestAnimationFrame(passo));
}
