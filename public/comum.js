'use strict';
// Funções usadas pelas três telas do Salesforce Challenge.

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
const MASCOTES = [['astro', 'Astro'], ['einstein', 'Einstein'], ['codey', 'Codey'], ['appy', 'Appy'], ['cloudy', 'Cloudy'], ['max', 'Max'], ['ruth', 'Ruth'], ['zig', 'Zig'], ['brandy', 'Brandy'], ['koa', 'Koa'], ['flo', 'Flo'], ['saasy', 'SaaSy']];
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
// Avanço automático: "Próxima pergunta em 7 s" (ou top 5, ou pódio), contando no relógio do servidor.
const ROTULO_PROXIMA = { pergunta: 'Próxima pergunta em', ranking: 'Top 5 em', podio: 'Pódio em' };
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
  h('span', { class: 'selo', text: q.nivel }),
  q.multiplicador > 1 && h('span', { class: 'selo cheio', text: q.multiplicador === 2 ? 'Vale o dobro' : `Vale ${q.multiplicador}x` }));

function linhaRanking(e, eu) {
  return h('div', { class: 'linha-rank' + (eu ? ' eu' : '') },
    h('div', { class: 'pos', text: e.posicao + 'º' }), avatar(e.mascote),
    h('div', { class: 'nome', text: e.nome }), h('div', { class: 'pts', text: fmt(e.pontos) + ' pts' }));
}
function blocoPodio(podio, revelar) {
  const ordem = [[podio[1], 'p2'], [podio[0], 'p1'], [podio[2], 'p3']];
  return h('div', { class: 'podio' + (revelar ? ' revela' : '') }, ordem.map(([e, classe]) => (e
    ? h('div', { class: 'degrau ' + classe }, avatar(e.mascote, 'gg'), h('div', { class: 'nome', text: e.nome }), h('div', { class: 'pts', text: fmt(e.pontos) + ' pts' }), h('div', { class: 'bloco', text: e.posicao + 'º' }))
    : h('div'))));
}
function ligarConexao(socket) {
  const ponto = $('#ponto'), texto = $('#conexao');
  socket.on('connect', () => { ponto.classList.remove('fora'); texto.textContent = 'Conectado'; });
  socket.on('disconnect', () => { ponto.classList.add('fora'); texto.textContent = 'Reconectando'; });
  ligarRelogio(socket);
}
