'use strict';
// Placar público (/scoreboard): só mostra. Não tem nenhum controle do jogo.

const app = $('#app');
const socket = io({ reconnectionDelay: 800, reconnectionDelayMax: 4000 });
let codigo = limparCodigo(new URLSearchParams(location.search).get('sala'));
let estado = null, chaveTela = '';
let conhecidos = new Set();
let tentativas = 0, novaTentativa = 0;
// ranking ao vivo: animações em andamento e qual resultado já foi animado
const semMovimento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let timersVivo = [], quadrosVivo = [], vivoAnimado = '', vivoInicio = null;

function mostrar(classe, ...nos) { pararCronometro(); pararVivo(); app.className = ('conteudo ' + (classe || '')).trim(); app.replaceChildren(...nos); }
const ajustarGalera = () => { const g = $('#galera'); if (g) g.classList.toggle('transborda', g.scrollHeight > g.clientHeight + 2); };
window.addEventListener('resize', ajustarGalera);

/* ---------- conexão */
ligarConexao(socket);
socket.on('connect', () => (codigo ? entrar() : telaCodigo()));
function entrar() {
  clearTimeout(novaTentativa);
  socket.emit('placar:entrar', { codigo }, (r) => {
    if (r.ok) {
      tentativas = 0; codigo = r.codigo;
      history.replaceState(null, '', '?sala=' + codigo);
      $('#sala').textContent = 'Sala ' + codigo;
      return;
    }
    if (estado && tentativas < 60) {
      // A sala já estava no ar: pode estar sendo recuperada pelo host. Tenta de novo por até 3 minutos.
      tentativas += 1;
      if (tentativas === 1) { chaveTela = ''; mostrar(false, h('div', { class: 'pilha centro' }, h('h1', { text: 'Reconectando ao jogo' }), h('p', { class: 'contador', text: 'O placar volta sozinho em instantes.' }))); }
      novaTentativa = setTimeout(() => { if (socket.connected && codigo) entrar(); }, 3000);
      return;
    }
    const digitado = codigo;
    codigo = ''; estado = null; chaveTela = '';
    telaCodigo(r.erro, digitado);
  });
}
const chaveDe = (e) => [e.fase, e.rodada, e.pausada, e.rankingVisivel, e.resultado && e.resultado.anulada, e.automatico, e.proximaEm].join('|');
socket.on('estado', (e) => {
  relogioDoEstado(e);
  estado = e;
  const nova = chaveDe(e);
  if (nova === chaveTela) {
    // A tela é a mesma: atualiza só os números, sem redesenhar (o pódio não se anima de novo).
    if (e.fase === 'lobby') atualizarLobby(false);
    if (e.vivo) sincronizarVivo(e);
    const c = $('#conectados'); if (c) c.textContent = e.conectados;
    return;
  }
  chaveTela = nova;
  ({ lobby: telaLobby, pergunta: telaPergunta, resultado: telaResultado, podio: telaPodio })[e.fase]();
});
socket.on('contagem', (c) => {
  const a = $('#respondidas'), b = $('#conectados');
  if (a) a.textContent = c.respondidas;
  if (b) b.textContent = c.conectados;
  if (c.nome) { marcarRespondeu(c.nome); mostrarQuemRespondeu(c.mascote); }
});
socket.on('encerrada', () => { estado = null; chaveTela = ''; codigo = ''; $('#sala').textContent = ''; history.replaceState(null, '', location.pathname); telaCodigo('O host encerrou esta sala.'); });

/* ---------- telas */
function telaCodigo(aviso, digitado) {
  const campo = h('input', { class: 'codigo', id: 'codigo', maxlength: '8', autocomplete: 'off', spellcheck: 'false', value: digitado || '' });
  const abrir = () => { codigo = limparCodigo(campo.value); if (codigo && socket.connected) entrar(); };
  campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') abrir(); });
  mostrar(false, h('div', { class: 'pilha estreita' },
    h('h1', { text: 'Placar ao vivo' }),
    h('div', { class: 'cartao pilha' },
      h('div', { class: 'campo' }, h('label', { for: 'codigo', text: 'Código da sala' }), campo),
      h('p', { class: 'erro', role: 'alert', text: aviso || '' }),
      h('div', { class: 'fila' }, h('button', { class: 'botao grande', type: 'button', text: 'Abrir o placar', onclick: abrir })))));
  campo.focus();
}

function telaLobby() {
  conhecidos = new Set();
  vivoAnimado = '';
  mostrar('lobby',
    h('div', { class: 'chegada' },
      h('div', { class: 'pilha justa' },
        h('h1', { text: 'Entre no jogo' }),
        h('p', { class: 'info' }, 'Abra ', h('b', { text: location.host + '/play' }), ' no navegador do PC e digite o código, ou clique no link do chat do Teams'),
        h('div', { class: 'codigo-sala', text: estado.codigo })),
      h('img', { class: 'astro', src: '/img/astro.webp', alt: '' })),
    h('p', { class: 'contador', id: 'contagem' }),
    h('div', { class: 'galera', id: 'galera' }));
  atualizarLobby(true);
}
// No lobby, cada pessoa que entra aparece com o seu mascote. Os mais novos ficam no começo.
function atualizarLobby(primeira) {
  const galera = $('#galera'), contagem = $('#contagem');
  if (!galera || !contagem) return;
  const n = estado.total;
  contagem.replaceChildren(...(n === 0 ? ['Aguardando os primeiros Trailblazers'] : [h('b', { class: 'destaque', text: n }), n === 1 ? ' Trailblazer na sala' : ' Trailblazers na sala']));
  const nomes = new Map(estado.jogadores.map((j) => [j.nome, j.mascote]));
  for (const el of [...galera.children]) {
    if (nomes.get(el.dataset.nome) !== el.dataset.mascote) { conhecidos.delete(el.dataset.nome); el.remove(); }
  }
  for (const j of estado.jogadores) {
    if (conhecidos.has(j.nome)) continue;
    conhecidos.add(j.nome);
    galera.prepend(h('div', { class: 'gente' + (primeira ? '' : ' nova'), 'data-nome': j.nome, 'data-mascote': j.mascote },
      h('img', { src: `/img/mascotes/${mascoteValido(j.mascote)}.webp`, alt: '' }), h('span', { text: j.nome })));
  }
  ajustarGalera();
}

// Pergunta e resultado: o conteúdo à esquerda e o ranking ao vivo à direita.
const comVivo = (principal, animar = false) => h('div', { class: 'jogo-vivo' }, principal, painelVivo(estado, animar));

function telaPergunta() {
  const q = estado.pergunta;
  vivoAnimado = '';
  if (q.pausadaEm) {
    mostrar(false, comVivo(h('div', { class: 'principal pilha centro' }, cabecalhoPergunta(q), h('h1', { text: 'Jogo pausado' }), h('p', { class: 'contador', text: 'O tempo parado não conta.' }))));
    return;
  }
  if (emPreparo(q)) {
    const numero = h('div', { class: 'numero', 'aria-hidden': 'true' });
    mostrar(false, comVivo(h('div', { class: 'principal preparo' }, cabecalhoPergunta(q), h('h1', { text: 'Prepare-se' }), numero)));
    contagemDePreparo(q, numero, telaPergunta);
    return;
  }
  mostrar(false, comVivo(h('div', { class: 'principal' }, cabecalhoPergunta(q), blocoTempo(), h('h2', { class: 'enunciado', text: q.texto }),
    h('div', { class: 'opcoes' }, q.opcoes.map((t, i) => h('div', { class: 'opcao', 'data-i': i }, h('span', { class: 'letra', text: LETRAS[i] }), h('span', { class: 'texto', text: t })))),
    h('p', { class: 'contador' }, 'Respostas: ', h('b', { id: 'respondidas', text: estado.respondidas }), ' de ', h('b', { id: 'conectados', text: estado.conectados }),
      h('span', { class: 'quem', id: 'quem', 'aria-hidden': 'true' })))));
  cronometro(q, app);
}

function telaResultado() {
  const q = estado.pergunta, r = estado.resultado;
  if (estado.ranking) {
    mostrar(false, h('div', { class: 'pilha limite-top5 entra' },
      h('h1', { text: 'Top 5' }),
      h('p', { class: 'contador', text: `Depois da pergunta ${q.numero} de ${q.total}` }),
      h('div', { class: 'ranking' }, estado.ranking.map((e) => linhaRanking(e))),
      h('p', { class: 'contador proxima', id: 'proxima', 'aria-live': 'polite' })));
    contagemProxima(estado, $('#proxima'));
    return;
  }
  const total = Math.max(1, r.respostas);
  // O ranking se reorganiza uma vez por resultado: se a tela for redesenhada (pausa, top 5), ele já aparece pronto.
  const chave = `${estado.rodada}|${r.anulada}`;
  const animar = !semMovimento && vivoAnimado !== chave;
  vivoAnimado = chave;
  mostrar(false, comVivo(h('div', { class: 'principal' }, cabecalhoPergunta(q), h('h2', { class: 'enunciado', text: q.texto }),
    h('div', { class: 'opcoes' }, q.opcoes.map((t, i) => h('div', { class: 'opcao' + (i === r.correta ? ' certa' : ''), 'data-i': i },
      h('span', { class: 'letra', text: LETRAS[i] }),
      h('span', { class: 'texto' }, t, i === r.correta && h('span', { class: 'etiqueta', text: 'Resposta certa' })),
      h('span', { class: 'fatia', text: Math.round((r.distribuicao[i] / total) * 100) + '%' })))),
    h('p', { class: 'explicacao', text: r.anulada ? 'Pergunta anulada: não conta pontos para ninguém.' : r.explicacao }),
    h('p', { class: 'contador' }, h('b', { text: r.respostas }), r.respostas === 1 ? ' resposta enviada' : ' respostas enviadas',
      h('span', { class: 'proxima', id: 'proxima', 'aria-live': 'polite' }))), animar));
  iniciarVivo();
  contagemProxima(estado, $('#proxima'));
}

/* ---------- ranking ao vivo: os 5 primeiros, com o mascote de cada um */
function pararVivo() { timersVivo.forEach(clearTimeout); quadrosVivo.forEach(cancelAnimationFrame); timersVivo = []; quadrosVivo = []; }
function iniciarVivo() { const comecar = vivoInicio; vivoInicio = null; if (comecar) comecar(); }
const assinaturaVivo = (v) => (v ? v.linhas.map((l) => `${l.nome}:${l.pontos}:${l.posicao}`).join('|') : '');
const naVaga = (el, vaga) => { el.style.transform = `translateY(${vaga * 100}%)`; };

function setaVivo(l) {
  if (l.antes == null || l.antes === l.posicao) return null;
  const subiu = l.antes > l.posicao, casas = Math.abs(l.antes - l.posicao);
  return h('span', { class: 'vivo-seta ' + (subiu ? 'sobe' : 'desce'), title: `${subiu ? 'Subiu' : 'Desceu'} ${casas} ${casas === 1 ? 'posição' : 'posições'}`, text: casas });
}
function itemVivo(l, comGanho) {
  return h('div', { class: 'vivo-item' + (l.respondeu ? ' respondeu' : ''), 'data-nome': l.nome },
    h('div', { class: 'vivo-cartao' },
      h('span', { class: 'vivo-pos', text: l.posicao + 'º' }),
      h('span', { class: 'vivo-foto' }, avatar(l.mascote), h('i', { class: 'vivo-check', title: 'Já respondeu' })),
      h('span', { class: 'vivo-info' },
        h('span', { class: 'vivo-nome', text: l.nome }),
        h('span', { class: 'vivo-linha' },
          h('span', {}, h('b', { class: 'vivo-pts', text: fmt(l.pontos) }), ' pts'),
          comGanho && l.ganhou > 0 && h('span', { class: 'vivo-ganho', text: '+' + fmt(l.ganhou) }),
          setaVivo(l)))));
}

// Monta o painel. Com "animar" (só no resultado), cada pessoa começa no lugar em que estava antes da pergunta
// e, depois que o público vê a resposta certa, todos deslizam para a posição nova, com os pontos subindo.
function painelVivo(e, animar) {
  const v = e.vivo;
  const painel = h('aside', { class: 'vivo', id: 'vivo', 'data-assinatura': assinaturaVivo(v) },
    h('div', { class: 'vivo-cab' },
      h('h2', {}, h('span', { class: 'aovivo', 'aria-hidden': 'true' }), 'Ranking ao vivo'),
      h('p', { text: v && v.depois > 0 ? `Depois da pergunta ${v.depois} de ${e.perguntas}` : 'Começa quando a primeira pergunta terminar' })));
  if (!v || !v.linhas.length) return painel;
  const n = v.linhas.length, noResultado = e.fase === 'resultado';
  // A altura vem do número de linhas. Vai pelo CSSOM porque o site não aceita atributo style (política de segurança).
  const lista = h('div', { class: 'vivo-lista' });
  lista.style.setProperty('--n', String(n));
  const itens = v.linhas.map((l) => ({ l, el: itemVivo(l, noResultado), sai: false }));
  if (animar && noResultado) for (const l of v.saindo || []) itens.push({ l, el: itemVivo(l, false), sai: true });
  lista.append(...itens.map((it) => it.el));
  painel.append(lista);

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
// Chegou um estado com a mesma tela: se o top 5 mudou (alguém entrou ou foi removido), redesenha só o painel.
function sincronizarVivo(e) {
  const painel = $('#vivo');
  if (!painel) return;
  if (painel.dataset.assinatura !== assinaturaVivo(e.vivo)) { pararVivo(); vivoInicio = null; painel.replaceWith(painelVivo(e, false)); return; }
  if (e.fase === 'pergunta') for (const l of e.vivo.linhas) if (l.respondeu) marcarRespondeu(l.nome);
}
// Durante a pergunta: o ✓ aparece no mascote de quem do top 5 já respondeu,
// e o mascote de cada pessoa que responde surge ao lado da contagem.
function marcarRespondeu(nome) {
  for (const el of app.querySelectorAll('.vivo-item')) if (el.dataset.nome === nome) el.classList.add('respondeu');
}
function mostrarQuemRespondeu(mascote) {
  const quem = $('#quem');
  if (!quem) return;
  quem.prepend(avatar(mascote, 'nova'));
  while (quem.children.length > 12) quem.lastElementChild.remove();
}

function telaPodio() {
  mostrar(false, h('div', { class: 'pilha limite-podio' },
    h('h1', { text: 'Salesforce Champion 2026' }),
    blocoPodio(estado.podio, true),
    h('div', { class: 'ranking' }, estado.ranking.slice(3).map((e) => linhaRanking(e)))));
}

/* ---------- tela cheia e computador acordado durante a sessão */
const botaoTela = $('#tela-cheia');
botaoTela.addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
  manterAcordado();
});
document.addEventListener('fullscreenchange', () => { botaoTela.textContent = document.fullscreenElement ? 'Sair da tela cheia' : 'Tela cheia'; });
async function manterAcordado() {
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible') await navigator.wakeLock.request('screen'); } catch (e) { /* o navegador não permitiu: o placar funciona igual */ }
}
document.addEventListener('visibilitychange', manterAcordado);
manterAcordado();
