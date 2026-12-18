'use strict';
// Tela do participante (/play).

const app = $('#app');
const socket = io({ reconnectionDelay: 800, reconnectionDelayMax: 4000 });
const GUARDA = 'sfc-jogador';
const REGRAS = ['Responda antes do tempo acabar.', 'Acertar vale 1.000 pontos.', 'Quanto mais rápido, maior o bônus.', 'A pergunta final vale o dobro.', 'Os cinco primeiros colocados serão premiados.', 'Vale o que você viu nos slides de hoje.'];

let codigo = limparCodigo(new URLSearchParams(location.search).get('sala'));
let sessao = lerSessao();
let estado = null, chaveTela = '';
let escolha = null, enviando = false, tempoEsgotado = false, avisoEnvio = '';
let mascote = MASCOTES[Math.floor(Math.random() * MASCOTES.length)][0];
let nomeDigitado = '';
let tentativas = 0, novaTentativa = 0;
let parado = false;              // esta aba foi trocada por outra aba do mesmo jogador
let conferirJa = !!codigo;       // veio pelo link direto da sala: confere o código sem precisar clicar

function lerSessao() {
  try { const s = JSON.parse(localStorage.getItem(GUARDA)); return s && typeof s.codigo === 'string' && typeof s.token === 'string' ? s : null; } catch (e) { return null; }
}
function guardarSessao(s) { sessao = s; try { localStorage.setItem(GUARDA, JSON.stringify(s)); } catch (e) { /* sem armazenamento: a sessão vale só enquanto a aba estiver aberta */ } }
function esquecer() {
  sessao = null; estado = null; chaveTela = ''; tentativas = 0;
  clearTimeout(novaTentativa);
  try { localStorage.removeItem(GUARDA); } catch (e) { /* nada a apagar */ }
  $('#quem').textContent = '';
}
function mostrar(largo, ...nos) { pararCronometro(); pararVivo(); app.className = largo ? 'palco largo' : 'palco'; app.replaceChildren(...nos); }
function personagem(nome) { const p = $('#personagem'); p.hidden = !nome; if (nome) p.src = `/img/${nome}.webp`; }

/* ---------- conexão */
ligarConexao(socket);
socket.on('connect', () => {
  if (parado) return;
  if (sessao && (!codigo || codigo === sessao.codigo)) voltar();
  else if (!estado) telaCodigo();
});
// Volta para a sala com o token guardado neste navegador: nome, pontos e rodada são recuperados.
function voltar() {
  clearTimeout(novaTentativa);
  socket.emit('jogador:entrar', { codigo: sessao.codigo, token: sessao.token }, (r) => {
    if (r.ok) { tentativas = 0; return; }
    if (!sessao) return;
    if ((r.motivo === 'sala' || r.motivo === 'limite') && tentativas < 60) {
      // A sala pode estar sendo recuperada pelo host: tenta de novo por até 3 minutos.
      tentativas += 1;
      telaReconectando();
      novaTentativa = setTimeout(() => { if (socket.connected && sessao) voltar(); }, 3000);
      return;
    }
    const sala = sessao.codigo;
    esquecer();
    codigo = sala;
    telaCodigo(r.motivo === 'sala' ? 'Não foi possível voltar para a sala. Confira com o host se ela ainda está aberta.' : r.erro);
  });
}
const chaveDe = (e) => [e.fase, e.rodada, e.pausada, e.rankingVisivel, e.resultado && e.resultado.anulada, e.voce.respondeu, e.voce.pontos, e.voce.posicao, e.automatico, e.proximaEm].join('|');
socket.on('estado', (e) => {
  relogioDoEstado(e);
  if (!estado || estado.rodada !== e.rodada || estado.fase !== e.fase) { escolha = null; enviando = false; tempoEsgotado = false; avisoEnvio = ''; }
  estado = e;
  codigo = e.codigo;
  $('#quem').textContent = `${e.voce.nome}: ${fmt(e.voce.pontos)} pts`;
  const nova = chaveDe(e);
  if (nova === chaveTela) { atualizarTotal(e.total); return; }
  chaveTela = nova;
  ({ lobby: telaLobby, pergunta: telaPergunta, resultado: telaResultado, podio: telaFinal })[e.fase]();
});
function atualizarTotal(total) { const el = $('#total'); if (el) el.textContent = total; }
socket.on('presenca', (p) => { if (estado) estado.total = p.total; atualizarTotal(p.total); });
socket.on('removido', () => { const sala = codigo; esquecer(); codigo = sala; telaCodigo('O host removeu você da sala. Dá para entrar de novo com outro nome.'); });
socket.on('encerrada', () => { esquecer(); codigo = ''; telaCodigo('O host encerrou esta sala. Obrigado por jogar!'); });
socket.on('substituido', () => {
  estado = null; chaveTela = ''; sessao = null; parado = true;   // a outra aba continua com a sessão guardada
  personagem('astro');
  mostrar(false, h('div', { class: 'cartao pilha' }, h('h2', { text: 'O jogo foi aberto em outra aba' }), h('p', { class: 'suave', text: 'Continue por lá. Para voltar a jogar nesta aba, atualize a página.' })));
});

/* ---------- entrada */
function telaReconectando() {
  personagem('astro');
  mostrar(false, h('div', { class: 'cartao pilha' },
    h('h2', { text: `Voltando para a sala ${sessao.codigo}` }),
    h('p', { class: 'suave', text: 'Isso pode levar até um minuto. Seus pontos estão guardados: não feche esta aba.' }),
    h('div', { class: 'fila' }, h('button', { class: 'botao secundario pequeno', type: 'button', text: 'Sair desta sala', onclick: () => { esquecer(); codigo = ''; telaCodigo(); } }))));
}
function telaCodigo(aviso) {
  personagem(null);
  const campo = h('input', { class: 'codigo', id: 'codigo', maxlength: '8', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', value: codigo, 'aria-describedby': 'erro' });
  const erro = h('p', { class: 'erro', id: 'erro', role: 'alert', text: aviso || '' });
  const botao = h('button', { class: 'botao grande', type: 'button', text: 'Continuar' });
  const continuar = () => {
    const c = limparCodigo(campo.value);
    if (!c) { erro.textContent = 'Digite o código da sala que aparece na apresentação.'; campo.focus(); return; }
    if (!socket.connected) { erro.textContent = 'Sem conexão com o jogo no momento. Aguarde um instante e tente de novo.'; return; }
    botao.disabled = true;
    socket.timeout(10000).emit('sala:existe', { codigo: c }, (falha, r) => {
      botao.disabled = false;
      if (falha) { erro.textContent = 'O jogo não respondeu. Confira a sua conexão e tente de novo.'; return; }
      if (r.erro) { erro.textContent = r.erro; campo.focus(); return; }
      codigo = r.codigo;
      telaPerfil();
    });
  };
  botao.addEventListener('click', continuar);
  campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') continuar(); });
  mostrar(true, h('div', { class: 'entrada entra' },
    h('div', { class: 'pilha' },
      h('h1', { text: 'CRM Challenge 2026' }),
      h('p', { class: 'lead', text: 'Tecnologia, dados, estratégia e experiência' }),
      h('p', { class: 'chamada', text: 'Quanto você acompanhou da nossa CRM Release 2026?' }),
      h('div', { class: 'cartao pilha' },
        h('div', { class: 'campo' }, h('label', { for: 'codigo', text: 'Código da sala' }), campo),
        erro,
        h('div', { class: 'fila' }, botao)),
      h('p', { class: 'nota', text: 'O jogo guarda só o seu nome de jogador e as suas respostas, para montar o placar e o resultado que o host pode baixar. A sala é apagada quando o host a fecha ou, no máximo, 24 horas depois de criada.' })),
    h('img', { class: 'turma', src: '/capa-release.jpg', alt: 'CX no centro, conectado a IA, dados, atendimento, conteúdo e integrações', width: '1400', height: '1200' })));
  campo.focus();
  if (conferirJa && !aviso) { conferirJa = false; continuar(); }
  conferirJa = false;
}
function telaPerfil(aviso) {
  personagem(null);
  const previa = avatar(mascote, 'g');
  const nome = h('input', { id: 'nome', maxlength: '20', autocomplete: 'off', spellcheck: 'false', placeholder: 'Nome ou apelido', value: nomeDigitado, 'aria-describedby': 'erro' });
  const erro = h('p', { class: 'erro', id: 'erro', role: 'alert', text: aviso || '' });
  const grade = h('div', { class: 'mascotes', role: 'group', 'aria-label': 'Escolha o seu mascote' }, MASCOTES.map(([id, rotulo]) =>
    h('button', { class: 'mascote', type: 'button', 'data-id': id, 'aria-pressed': String(id === mascote), onclick: () => {
      mascote = id;
      previa.src = `/img/mascotes/${id}.webp`;
      for (const b of grade.children) b.setAttribute('aria-pressed', String(b.dataset.id === id));
    } }, h('img', { src: `/img/mascotes/${id}.webp`, alt: '', width: '256', height: '256' }), rotulo)));
  const botao = h('button', { class: 'botao grande', type: 'button', text: 'Entrar na sala' });
  const entrar = () => {
    nomeDigitado = nome.value;
    if (!socket.connected) { erro.textContent = 'Sem conexão com o jogo no momento. Aguarde um instante e tente de novo.'; return; }
    botao.disabled = true;
    socket.timeout(10000).emit('jogador:entrar', { codigo, nome: nome.value, mascote }, (falha, r) => {
      botao.disabled = false;
      if (falha) { erro.textContent = 'O jogo não respondeu. Confira a sua conexão e tente de novo.'; return; }
      if (r.erro) {
        if (r.motivo === 'sala' || r.motivo === 'fechada') { telaCodigo(r.erro); return; }
        erro.textContent = r.erro; nome.focus(); return;
      }
      guardarSessao({ codigo: r.codigo, token: r.token });
    });
  };
  botao.addEventListener('click', entrar);
  nome.addEventListener('keydown', (e) => { if (e.key === 'Enter') entrar(); });
  mostrar(false, h('div', { class: 'pilha entra' },
    h('h1', { text: 'Quem vai jogar?' }),
    h('p', { class: 'suave' }, 'Sala ', h('b', { text: codigo }), '. Escolha um nome e um mascote.'),
    h('div', { class: 'cartao pilha' },
      h('div', { class: 'fila' }, previa, h('div', { class: 'campo cresce' }, h('label', { for: 'nome', text: 'Seu nome de jogador' }), nome)),
      h('h3', { text: 'Seu mascote' }), grade, erro,
      h('div', { class: 'fila' }, botao, h('button', { class: 'botao secundario', type: 'button', text: 'Trocar de sala', onclick: () => telaCodigo() })))));
  nome.focus();
}

/* ---------- jogo */
function telaLobby() {
  personagem('astro');
  vivoAnimado = '';
  const v = estado.voce;
  const trocar = () => socket.timeout(10000).emit('jogador:sair', null, (falha, r) => {
    if (falha || r.erro) return;
    nomeDigitado = v.nome; mascote = v.mascote;
    const sala = estado.codigo;
    esquecer();
    codigo = sala;
    telaPerfil();
  });
  mostrar(false, h('div', { class: 'pilha entra' },
    h('div', { class: 'cartao pilha' },
      h('div', { class: 'fila' }, avatar(v.mascote, 'g'), h('div', { class: 'pilha justa' },
        h('h1', { text: `Você entrou, ${v.nome}` }),
        h('p', { class: 'suave' }, 'Sala ', h('b', { text: estado.codigo }), '. Aguarde o host começar.'))),
      h('p', { class: 'atencao', text: 'Fique atento: a apresentação também faz parte do desafio.' }),
      avisoPremios(estado.premios),
      h('p', {}, 'Participantes na sala: ', h('b', { id: 'total', text: estado.total })),
      h('div', { class: 'fila' }, h('button', { class: 'botao secundario pequeno', type: 'button', text: 'Trocar nome ou mascote', onclick: trocar }))),
    h('div', { class: 'cartao pilha' }, h('h2', { text: 'Como funciona' }), h('ul', { class: 'regras' }, REGRAS.map((r) => h('li', { text: r }))))));
}

function telaPergunta() {
  const q = estado.pergunta;
  vivoAnimado = '';
  if (q.pausadaEm) {
    personagem('astro');
    mostrar(false, h('div', { class: 'pilha' }, cabecalhoPergunta(q), h('div', { class: 'preparo' }, h('h1', { text: 'Jogo pausado' }), h('p', { class: 'lead', text: 'O host pausou a pergunta. O tempo parado não conta.' }))));
    return;
  }
  if (emPreparo(q)) {
    personagem('astro');
    const numero = h('div', { class: 'numero', 'aria-hidden': 'true' });
    mostrar(false, h('div', { class: 'pilha' }, cabecalhoPergunta(q), h('div', { class: 'preparo' },
      h('h1', { text: 'Prepare-se' }), numero, h('p', { class: 'lead', text: `Você terá ${q.tempo} segundos para responder.` }))));
    contagemDePreparo(q, numero, telaPergunta);
    return;
  }
  personagem('einstein');
  const status = h('p', { class: 'suave', role: 'status' });
  const confirmar = h('button', { class: 'botao grande', type: 'button', id: 'confirmar', text: 'Confirmar resposta' });
  const opcoes = h('div', { class: 'opcoes', role: 'group', 'aria-label': 'Alternativas' }, q.opcoes.map((t, i) =>
    h('button', { class: 'opcao', type: 'button', 'data-i': i, 'aria-pressed': 'false', onclick: () => selecionar(i) },
      h('span', { class: 'letra', text: LETRAS[i] }), h('span', { class: 'texto', text: t }))));
  const pintar = () => {
    const respondeu = estado.voce.respondeu;
    const travado = respondeu != null || tempoEsgotado || enviando;
    const marcada = respondeu != null ? respondeu : escolha;
    [...opcoes.children].forEach((b, i) => { b.setAttribute('aria-pressed', String(i === marcada)); b.disabled = travado; });
    confirmar.disabled = travado || escolha == null;
    confirmar.hidden = respondeu != null || tempoEsgotado;
    status.textContent = respondeu != null ? `Resposta enviada: ${LETRAS[respondeu]}. Aguarde o resultado.`
      : tempoEsgotado ? 'O tempo acabou. Aguarde o resultado.'
        : enviando ? 'Enviando a sua resposta.'
          : avisoEnvio || 'Depois de confirmar, não dá para trocar.';
  };
  function selecionar(i) {
    if (estado.voce.respondeu != null || tempoEsgotado || enviando) return;
    escolha = i; avisoEnvio = '';
    pintar();
  }
  confirmar.addEventListener('click', () => {
    if (escolha == null || enviando || estado.voce.respondeu != null) return;
    const rodada = estado.rodada;
    enviando = true; avisoEnvio = '';
    pintar();
    socket.timeout(6000).emit('jogador:responder', { opcao: escolha, rodada }, (falha, r) => {
      if (!estado || estado.fase !== 'pergunta' || estado.rodada !== rodada) return;   // a tela já mudou
      enviando = false;
      if (!falha && r.ok) { estado.voce.respondeu = r.opcao; chaveTela = chaveDe(estado); } else avisoEnvio = falha ? 'Não foi possível enviar. Tente de novo.' : r.erro;
      pintar();
    });
  });
  mostrar(false, h('div', { class: 'pilha' }, cabecalhoPergunta(q), blocoTempo(), h('h2', { class: 'enunciado', text: q.texto }), opcoes, h('div', { class: 'fila' }, confirmar, status)));
  pintar();
  cronometro(q, app, () => { tempoEsgotado = true; pintar(); });
}
// Atalhos de teclado: A, B, C, D (ou 1 a 4) marcam a alternativa; Enter confirma.
document.addEventListener('keydown', (e) => {
  if (!estado || estado.fase !== 'pergunta' || e.ctrlKey || e.altKey || e.metaKey || e.target.tagName === 'INPUT') return;
  const tecla = e.key.toLowerCase();
  const i = '1234'.includes(tecla) && tecla.length === 1 ? '1234'.indexOf(tecla) : 'abcd'.includes(tecla) && tecla.length === 1 ? 'abcd'.indexOf(tecla) : -1;
  const opcao = i >= 0 && document.querySelector(`button.opcao[data-i="${i}"]`);
  if (opcao && !opcao.disabled) { opcao.click(); const c = $('#confirmar'); if (c && !c.disabled) c.focus(); }
});

const FIGURAS = { codey: 343, appy: 404, astro: 352 };   // largura de cada imagem (todas com 560 de altura)
function telaResultado() {
  const v = estado.voce, r = v.rodada, res = estado.resultado, q = estado.pergunta;
  // Aqui o personagem fica dentro do cartão do veredito, para a tela não pesar de um lado só.
  personagem(null);
  const figura = res.anulada ? 'astro' : r.correta ? 'codey' : 'appy';
  const titulo = res.anulada ? ['Pergunta anulada', ''] : r.correta ? ['Acertou!', 'certo'] : r.opcao == null ? ['Sem resposta', 'errado'] : ['Não foi desta vez', 'errado'];
  const ganhou = r.correta && !res.anulada;
  const rendeu = res.anulada ? 'Esta pergunta não conta pontos para ninguém.' : ganhou ? `+${fmt(r.pontos)} pontos nesta rodada` : 'Sem pontos nesta rodada';
  const conta = ganhou ? `${fmt(r.base)} pelo acerto + ${fmt(r.velocidade)} pela velocidade` + (r.multiplicador > 1 ? ', em dobro na pergunta final' : '') + (r.bonusSeq > 0 ? ` + ${fmt(r.bonusSeq)} por ${v.sequencia} acertos seguidos` : '') : '';
  const distancia = v.acima
    ? (v.acima.diferenca > 0 ? `Faltam ${fmt(v.acima.diferenca)} pontos para alcançar o ${v.acima.posicao}º lugar.` : `Você está empatado em pontos com o ${v.acima.posicao}º lugar.`)
    : v.vantagem == null ? '' : v.vantagem > 0 ? `Você lidera com ${fmt(v.vantagem)} pontos de vantagem.` : 'Você lidera, empatado em pontos com o 2º lugar.';
  // No computador: veredito, resposta e totais à esquerda, ranking à direita, com as bordas de cima e de baixo
  // alinhadas. No celular, o ranking vem logo abaixo.
  const voce = { nome: v.nome, mascote: v.mascote, pontos: v.pontos, posicao: v.posicao, ganhou: r.pontos };
  const animar = animarVivoAgora(estado);
  const pendente = estado.ultima;   // última pergunta: a posição final só aparece quando o host revelar
  mostrar(false, h('div', { class: 'resultado-vivo entra' },
    h('div', { class: 'rv-coluna' },
      h('div', { class: 'cartao rv-veredito' },
        h('div', { class: 'meta' }, h('span', { text: `Pergunta ${q.numero} de ${q.total}` })),
        h('div', { class: 'veredito ' + titulo[1], text: titulo[0] }),
        h('p', { class: 'rv-rendeu' + (ganhou ? ' ganhou' : ''), text: rendeu }),
        conta && h('p', { class: 'rv-conta', text: conta }),
        h('img', { class: 'rv-figura', src: `/img/${figura}.webp`, alt: '', width: String(FIGURAS[figura]), height: '560' })),
      h('div', { class: 'cartao pilha justa rv-resposta' },
        h('p', {}, 'Resposta certa: ', h('b', { text: `${LETRAS[res.correta]}) ${q.opcoes[res.correta]}` })),
        r.opcao != null && !r.correta && h('p', { class: 'suave', text: `Você respondeu: ${LETRAS[r.opcao]}) ${q.opcoes[r.opcao]}` }),
        res.explicacao && h('p', { class: 'suave', text: res.explicacao })),
      h('div', { class: 'pontos rv-totais' },
        h('div', {}, h('b', { text: fmt(v.pontos) }), 'seu total de pontos'),
        pendente ? h('div', {}, h('b', { text: '?' }), 'posição revelada no placar') : h('div', {}, h('b', { text: v.posicao + 'º' }), `sua posição entre ${estado.total}`),
        h('div', {}, h('b', { text: v.acertos }), v.acertos === 1 ? 'acerto até aqui' : 'acertos até aqui'))),
    pendente ? painelFinalPendente(estado, 'A revelação é no placar da apresentação.') : painelVivo(estado, { animar, voce, rodape: distancia }),
    h('p', { class: 'suave proxima area-proxima', id: 'proxima', 'aria-live': 'polite', text: pendente ? 'Aguarde a revelação do ranking final.' : 'Aguarde a próxima pergunta.' })));
  iniciarVivo();
  contagemProxima(estado, $('#proxima'));
}

// Ranking final: a posição da pessoa, o prêmio (se ela estiver no top 5) e o top 5 com os prêmios.
function telaFinal() {
  personagem(null);
  const v = estado.voce, premios = estado.premios || [];
  const premiados = premios.length || 5;
  const premio = premios[v.posicao - 1];
  const titulo = v.posicao === 1 ? `Você é o campeão do ${estado.titulo}!` : v.posicao <= premiados ? `Você está no top ${premiados} premiado: ${v.posicao}º lugar` : `Você ficou em ${v.posicao}º lugar`;
  const noTop = estado.ranking.some((e) => e.posicao === v.posicao);
  mostrar(false, h('div', { class: 'pilha entra' },
    h('h1', { text: titulo }),
    premio != null && h('p', { class: 'premio-voce' }, 'Seu prêmio: ', h('b', { text: reais(premio) })),
    h('div', { class: 'pontos' },
      h('div', {}, h('b', { text: fmt(v.pontos) }), 'pontos'),
      h('div', {}, h('b', { text: `${v.acertos} de ${v.validas}` }), 'acertos'),
      h('div', {}, h('b', { text: estado.total }), 'participantes')),
    h('h2', { text: `Top 5 · ${estado.titulo}` }),
    h('div', { class: 'ranking-final' },
      estado.ranking.map((e) => linhaFinal(e, premios[e.posicao - 1], e.posicao === v.posicao)),
      !noTop && h('div', { class: 'separador', 'aria-hidden': 'true', text: '···' }),
      !noTop && linhaFinal({ nome: v.nome, mascote: v.mascote, pontos: v.pontos, posicao: v.posicao }, null, true))));
}
