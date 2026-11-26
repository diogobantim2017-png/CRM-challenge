'use strict';
// Placar público (/scoreboard): só mostra. Não tem nenhum controle do jogo.

const app = $('#app');
const socket = io({ reconnectionDelay: 800, reconnectionDelayMax: 4000 });
let codigo = limparCodigo(new URLSearchParams(location.search).get('sala'));
let estado = null, chaveTela = '';
let conhecidos = new Set();
let tentativas = 0, novaTentativa = 0;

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
    // A tela é a mesma: atualiza só os números, sem redesenhar (o ranking final não se anima de novo).
    if (e.fase === 'lobby') atualizarLobby(false);
    if (e.vivo) sincronizarVivo(e);
    const c = $('#conectados'); if (c) c.textContent = e.conectados;
    return;
  }
  chaveTela = nova;
  ({ lobby: telaLobby, pergunta: telaPergunta, resultado: telaResultado, podio: telaFinal })[e.fase]();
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
        h('div', { class: 'codigo-sala', text: estado.codigo }),
        h('p', { class: 'atencao', text: 'Fique atento: a apresentação também faz parte do desafio.' }),
        avisoPremios(estado.premios)),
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
  contagem.replaceChildren(...(n === 0 ? ['Aguardando os primeiros participantes'] : [h('b', { class: 'destaque', text: n }), n === 1 ? ' participante na sala' : ' participantes na sala']));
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
// No resultado da última pergunta, o ranking fica guardado até o host revelar o ranking final.
const comVivo = (principal, animar = false) => h('div', { class: 'jogo-vivo' }, principal,
  estado.fase === 'resultado' && estado.ultima ? painelFinalPendente(estado) : painelVivo(estado, { animar }));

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
  const animar = animarVivoAgora(estado);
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

/* ---------- ranking ao vivo (o painel em si fica em comum.js, igual ao da tela do jogador) */
// Chegou um estado com a mesma tela: se o top 5 mudou (alguém entrou ou foi removido), redesenha só o painel.
function sincronizarVivo(e) {
  const painel = $('#vivo');
  if (!painel) return;
  if (painel.dataset.assinatura !== assinaturaVivo(e.vivo)) { pararVivo(); vivoInicio = null; painel.replaceWith(painelVivo(e)); return; }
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

// Ranking final: o top 5 com os prêmios, revelado do 5º para o 1º.
function telaFinal() {
  const premios = estado.premios || [];
  mostrar(false, h('div', { class: 'pilha limite-top5' },
    h('h1', { text: `Top 5 · ${estado.titulo}` }),
    h('p', { class: 'contador', text: premios.length ? `Os ${premios.length === 5 ? 'cinco' : premios.length} premiados de ${estado.total} participantes` : `Ranking final entre ${estado.total} participantes` }),
    h('div', { class: 'ranking-final revela-final' }, estado.ranking.map((e) => linhaFinal(e, premios[e.posicao - 1])))));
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
