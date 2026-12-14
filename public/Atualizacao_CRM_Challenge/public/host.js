'use strict';
// Central privada do host (/host): cria a sala, comanda as rodadas e guarda a cópia de segurança.

const app = $('#app');
const socket = io({ reconnectionDelay: 800, reconnectionDelayMax: 4000 });
const K_CHAVE = 'sfc-host-chave', K_SALA = 'sfc-host-sala', K_COPIA = 'sfc-copia-';
const UM_DIA = 24 * 60 * 60 * 1000;

const ler = (onde, k) => { try { return onde.getItem(k); } catch (e) { return null; } };
const gravar = (onde, k, v) => { try { onde.setItem(k, v); } catch (e) { /* sem armazenamento */ } };
const apagar = (onde, k) => { try { onde.removeItem(k); } catch (e) { /* nada a apagar */ } };

let chave = ler(sessionStorage, K_CHAVE);   // sessão do host: vale até fechar o navegador e nunca vai para a URL
let codigo = ler(localStorage, K_SALA);
let estado = null, aviso = '', ocupado = false, pendente = null;

const mostrar = (...nos) => { pararCronometro(); app.replaceChildren(...nos); };

/* ---------- cópia de segurança da sala, guardada neste navegador */
const lerCopia = (c) => { try { return JSON.parse(localStorage.getItem(K_COPIA + c)); } catch (e) { return null; } };
function copiasGuardadas() {
  const lista = [];
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(K_COPIA)) continue;
      const c = lerCopia(k.slice(K_COPIA.length));
      if (!c || !c.criada || Date.now() - c.criada > UM_DIA) localStorage.removeItem(k); else lista.push(c);
    }
  } catch (e) { /* sem armazenamento */ }
  return lista;
}
socket.on('copia', (c) => { if (c && c.codigo) gravar(localStorage, K_COPIA + c.codigo, JSON.stringify(c)); });

/* ---------- conexão e entrada */
ligarConexao(socket);
socket.on('connect', () => (chave ? login({ chave }) : telaLogin()));
socket.on('estado', (e) => { relogioDoEstado(e); estado = e; codigo = e.codigo; painel(); });
socket.on('contagem', (c) => {
  const a = $('#respondidas'), b = $('#conectados');
  if (a) a.textContent = c.respondidas;
  if (b) b.textContent = c.conectados;
  const marca = c.token && document.querySelector(`[data-resp="${CSS.escape(c.token)}"]`);
  if (marca) marca.textContent = 'sim';
});
socket.on('fechada', (d) => {
  apagar(localStorage, K_COPIA + d.codigo);
  if (d.codigo !== codigo) return;
  codigo = null; estado = null; pendente = null;
  apagar(localStorage, K_SALA);
  pedirSalas('A sala foi fechada.');
});

function login(dados) {
  socket.timeout(10000).emit('host:entrar', dados, (falha, r) => {
    if (falha) { telaLogin('O servidor não respondeu. Tente de novo.'); return; }
    if (!r.ok) { chave = null; apagar(sessionStorage, K_CHAVE); telaLogin(r.erro, r.motivo === 'config'); return; }
    chave = r.chave;
    gravar(sessionStorage, K_CHAVE, chave);
    if (codigo) abrir(codigo); else telaSalas(r.salas);
  });
}
function pedirSalas(mensagem) {
  socket.timeout(10000).emit('host:salas', null, (falha, r) => {
    if (falha || !r.ok) { telaLogin(falha ? 'O servidor não respondeu. Tente de novo.' : r.erro); return; }
    telaSalas(r.salas, mensagem);
  });
}
function abrir(c) {
  socket.timeout(10000).emit('host:abrir', { codigo: c }, (falha, r) => {
    if (falha) { pedirSalas('O servidor não respondeu. Tente abrir a sala de novo.'); return; }
    if (r.ok) { codigo = r.codigo; gravar(localStorage, K_SALA, codigo); return; }
    // A sala sumiu do servidor (ele reiniciou ou dormiu): devolve a cópia guardada aqui.
    const copia = lerCopia(limparCodigo(c));
    if (r.motivo === 'sala' && copia) { restaurar(copia); return; }
    codigo = null; estado = null;
    apagar(localStorage, K_SALA);
    pedirSalas(r.motivo === 'sala' ? `A sala ${c} não existe mais no servidor.` : r.erro);
  });
}
function restaurar(copia) {
  socket.timeout(15000).emit('host:restaurar', { copia }, (falha, r) => {
    if (falha) { pedirSalas('O servidor não respondeu. Tente recuperar a sala de novo.'); return; }
    if (r.ok) {
      codigo = r.codigo;
      gravar(localStorage, K_SALA, codigo);
      aviso = r.pausada
        ? 'O servidor reiniciou. A sala foi recuperada e o jogo voltou pausado: clique em “Retomar” quando todos estiverem de volta.'
        : 'O servidor reiniciou. A sala foi recuperada da cópia guardada neste navegador, com os mesmos participantes e pontos.';
      return;
    }
    if (r.motivo === 'existe') { abrir(copia.codigo); return; }
    apagar(localStorage, K_COPIA + copia.codigo);
    codigo = null; estado = null;
    apagar(localStorage, K_SALA);
    pedirSalas(r.erro);
  });
}

/* ---------- comandos */
function acao(nome, valor) {
  if (ocupado) return;   // um clique repetido não manda o comando duas vezes
  ocupado = true; aviso = ''; pendente = null;
  travar(true);
  socket.timeout(10000).emit('host:acao', { codigo, acao: nome, valor }, (falha, r) => {
    ocupado = false;
    if (falha) aviso = 'O servidor não respondeu. Confira a conexão e tente de novo.';
    else if (r.erro) aviso = r.erro;
    if (falha || r.erro) { if (estado) painel(); return; }
    travar(false);
  });
}
function travar(sim) { document.querySelectorAll('[data-acao]').forEach((b) => { b.disabled = sim; }); }
// Ações que não têm volta pedem uma confirmação na própria tela.
function confirmar(texto, rotulo, nome, valor) { pendente = { texto, rotulo, nome, valor }; aviso = ''; painel(); }
function exportar(tipo) {
  socket.timeout(15000).emit('host:exportar', { codigo, tipo }, (falha, r) => {
    if (falha || r.erro) { aviso = falha ? 'O servidor não respondeu. Tente baixar de novo.' : r.erro; painel(); return; }
    const url = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv;charset=utf-8' }));
    const link = h('a', { href: url, download: r.nome });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  });
}
const botao = (texto, nome, valor, classe = '') => h('button', { class: ('botao ' + classe).trim(), type: 'button', 'data-acao': nome, disabled: ocupado, text: texto, onclick: () => acao(nome, valor) });
const botaoConfirma = (texto, classe, pergunta, rotulo, nome, valor) => h('button', { class: ('botao ' + classe).trim(), type: 'button', 'data-acao': nome, disabled: ocupado, text: texto, onclick: () => confirmar(pergunta, rotulo, nome, valor) });

/* ---------- telas de entrada */
function telaLogin(erro, semSenha) {
  estado = null;
  if (semSenha) {
    mostrar(h('div', { class: 'pilha estreita' }, h('h1', { text: 'Central do host' }),
      h('div', { class: 'cartao pilha' }, h('p', { class: 'aviso', text: erro }), h('p', { class: 'suave', text: 'No Render, abra o serviço, entre em “Environment”, crie HOST_PASSWORD com a senha que você quiser e salve. O site reinicia sozinho.' }))));
    return;
  }
  const senha = h('input', { id: 'senha', type: 'password', autocomplete: 'current-password' });
  const entrar = () => { if (socket.connected) login({ senha: senha.value }); };
  senha.addEventListener('keydown', (e) => { if (e.key === 'Enter') entrar(); });
  mostrar(h('div', { class: 'pilha estreita' },
    h('h1', { text: 'Central do host' }),
    h('div', { class: 'cartao pilha' },
      h('div', { class: 'campo' }, h('label', { for: 'senha', text: 'Senha do host' }), senha),
      h('p', { class: 'erro', role: 'alert', text: erro || '' }),
      h('div', { class: 'fila' }, h('button', { class: 'botao grande', type: 'button', text: 'Entrar', onclick: entrar })))));
  senha.focus();
}
function telaSalas(lista, mensagem) {
  estado = null;
  const noServidor = new Set(lista.map((s) => s.codigo));
  const guardadas = copiasGuardadas().filter((c) => !noServidor.has(c.codigo));
  const campo = h('input', { class: 'codigo', id: 'novo', maxlength: '8', autocomplete: 'off', spellcheck: 'false', placeholder: 'AUTOMÁTICO' });
  const erro = h('p', { class: 'erro', role: 'alert', text: mensagem || '' });
  const criar = () => socket.timeout(10000).emit('host:criar', { codigo: campo.value }, (falha, r) => {
    if (falha || r.erro) { erro.textContent = falha ? 'O servidor não respondeu. Tente de novo.' : r.erro; return; }
    codigo = r.codigo;
    gravar(localStorage, K_SALA, codigo);
  });
  campo.addEventListener('keydown', (e) => { if (e.key === 'Enter') criar(); });
  const hora = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  mostrar(h('div', { class: 'pilha estreita' },
    h('h1', { text: 'Salas' }),
    h('div', { class: 'cartao pilha' },
      h('h2', { text: 'Criar uma sala' }),
      h('div', { class: 'campo' }, h('label', { for: 'novo', text: 'Código da sala (opcional)' }), campo),
      h('p', { class: 'nota', text: 'Deixe em branco para gerar um código. Ou escolha o seu, com 4 a 8 letras e números, para já deixar escrito no slide.' }),
      erro,
      h('div', { class: 'fila' }, h('button', { class: 'botao grande', type: 'button', text: 'Criar sala', onclick: criar }))),
    lista.length > 0 && h('div', { class: 'cartao pilha' },
      h('h2', { text: 'Salas abertas' }),
      lista.map((s) => h('div', { class: 'fila' }, h('b', { text: s.codigo }), h('span', { class: 'suave', text: `${s.total} participantes, criada às ${hora(s.criada)}` }),
        h('button', { class: 'botao secundario pequeno fim', type: 'button', text: 'Abrir', onclick: () => abrir(s.codigo) })))),
    guardadas.length > 0 && h('div', { class: 'cartao pilha' },
      h('h2', { text: 'Salas para recuperar' }),
      h('p', { class: 'nota', text: 'Estas salas não estão mais no servidor, mas este navegador guardou uma cópia com participantes e pontos.' }),
      guardadas.map((c) => h('div', { class: 'fila' }, h('b', { text: c.codigo }), h('span', { class: 'suave', text: `${Object.keys(c.jogadores || {}).length} participantes, cópia das ${hora(c.salvaEm)}` }),
        h('button', { class: 'botao secundario pequeno fim', type: 'button', text: 'Recuperar', onclick: () => restaurar(c) }))))));
}

/* ---------- painel da sala */
function gabarito(q, distribuicao) {
  const total = distribuicao ? Math.max(1, distribuicao.reduce((s, n) => s + n, 0)) : 0;
  return h('div', { class: 'gabarito' }, q.opcoes.map((t, i) => h('div', { class: i === q.correta ? 'certa' : '' },
    h('b', { text: LETRAS[i] }), h('span', { text: t }),
    i === q.correta && h('span', { class: 'marca-certa', text: 'certa' }),
    distribuicao && h('span', { class: 'qtd', text: `${distribuicao[i]} (${Math.round((distribuicao[i] / total) * 100)}%)` }))));
}
function linkCopia(rotulo, url) {
  return h('div', { class: 'campo' }, h('label', { text: rotulo }),
    h('div', { class: 'link-copia' }, h('span', { text: url }),
      h('button', { class: 'botao secundario pequeno', type: 'button', text: 'Copiar', onclick: (e) => { const b = e.currentTarget; navigator.clipboard.writeText(url).then(() => { b.textContent = 'Copiado'; }, () => { b.textContent = 'Copie à mão'; }); } })));
}
// Frases prontas do guia, na hora em que cada uma faz sentido.
function fala(e) {
  if (e.fase === 'lobby') return '“Todo mundo entrou? Os cinco primeiros colocados serão premiados. Vamos começar com duas perguntas para aquecer.”';
  if (e.fase !== 'resultado') return '';
  if (e.ultima) return '“E o top 5 do CRM Challenge 2026 é...”';
  if (e.proxima && e.proxima.multiplicador > 1) return '“Agora vale o dobro. Mesmo quem está fora do top 5 ainda pode virar o jogo.”';
  if (e.rankingVisivel) return '“Tem mudança no ranking. Ainda dá para entrar no top 5 premiado.”';
  if (e.rodada === 1) return '“A partir de agora, a velocidade começa a fazer diferença.”';
  return '';
}
// Em quais perguntas o top 5 aparece no avanço automático: a cada 4 e antes da final (mesma regra do servidor).
function perguntasDoTop5(total) {
  const lista = [];
  for (let r = 0; r < total - 1; r++) if ((r + 1) % 4 === 0 || r === total - 2) lista.push(r + 1);
  return lista.length > 1 ? lista.slice(0, -1).join(', ') + ' e ' + lista[lista.length - 1] : String(lista[0] || '');
}
function cartaoRodada() {
  const e = estado, q = e.pergunta, prox = e.proxima;
  const dica = fala(e);
  const falaSugerida = dica && h('p', { class: 'suave' }, 'Fala sugerida: ', h('span', { text: dica }));
  const previa = prox && h('div', { class: 'pilha justa' },
    h('h3', { text: `A seguir, pergunta ${e.rodada + 2} de ${e.perguntas}: ${prox.nivel}, ${prox.tempo} segundos${prox.multiplicador > 1 ? ', vale o dobro' : ''}` }),
    h('p', { text: prox.texto }), gabarito(prox));
  if (e.fase === 'lobby') {
    return h('div', { class: 'cartao pilha' }, h('h2', { text: 'Lobby: esperando os participantes' }),
      h('p', { class: 'suave', text: e.automatico
        ? 'O placar público mostra o código e quem já entrou. Quando todos estiverem na sala, clique em “Começar o jogo”. Daí em diante o jogo anda sozinho: cada pergunta abre, o tempo corre, a resposta certa aparece por alguns segundos e a próxima pergunta começa. O top 5 aparece depois das perguntas ' + perguntasDoTop5(e.perguntas) + '. Depois da última pergunta, o jogo para e espera você clicar em “Revelar o ranking final”.'
        : 'O placar público mostra o código e quem já entrou. Comece quando todos estiverem na sala. Com o avanço automático desligado, você inicia cada pergunta.' }),
      h('div', { class: 'fila' }, botao(e.automatico ? 'Começar o jogo' : 'Iniciar a pergunta 1', 'iniciar', 0, 'grande')), falaSugerida, previa);
  }
  if (e.fase === 'pergunta') {
    const titulo = e.pausada ? `Pergunta ${q.numero} de ${q.total} pausada` : `Pergunta ${q.numero} de ${q.total} no ar`;
    return h('div', { class: 'cartao pilha', id: 'rodada' }, h('h2', { text: titulo }), blocoTempo(),
      h('p', { text: q.texto }), gabarito(q),
      h('p', {}, 'Respostas: ', h('b', { id: 'respondidas', text: e.respondidas }), ' de ', h('b', { id: 'conectados', text: e.conectados }), ' conectados. A distribuição aparece quando a pergunta for encerrada.'),
      e.automatico && h('p', { class: 'suave', text: 'Quando o tempo acabar, ou todos responderem, a resposta aparece e o jogo segue sozinho.' }),
      h('div', { class: 'fila' },
        e.pausada ? botao('Retomar', 'retomar', null, 'grande') : botao('Pausar', 'pausar', null, 'secundario'),
        botao('Encerrar agora', 'encerrar', null, 'secundario')));
  }
  if (e.fase === 'resultado') {
    const anulada = e.resultado.anulada;
    // Depois da última pergunta o jogo para: o ranking final (top 5 premiado) só aparece quando o host revelar.
    const comandos = e.ultima
      ? [botao('Revelar o ranking final', 'podio', null, 'grande')]
      : e.automatico
        ? [e.pausada ? botao('Retomar', 'retomar', null, 'grande') : botao('Pausar', 'pausar', null, 'secundario'),
          botao('Avançar agora', 'pular', null, 'secundario')]
        : [botao(`Iniciar a pergunta ${e.rodada + 2}`, 'iniciar', e.rodada + 1, 'grande')];
    return h('div', { class: 'cartao pilha' }, h('h2', { text: `Pergunta ${q.numero} de ${q.total} encerrada${anulada ? ' e anulada' : ''}` }),
      h('p', { text: q.texto }), gabarito(q, e.resultado.distribuicao),
      e.ultima
        ? h('p', { class: 'proxima-host', text: 'Era a última pergunta. O placar mostra a resposta e guarda o ranking. Revele o top 5 premiado quando quiser.' })
        : e.automatico && h('p', { class: 'proxima-host', id: 'proxima', 'aria-live': 'polite' }),
      h('div', { class: 'fila' }, comandos,
        !e.ultima && (e.rankingVisivel ? botao('Tirar o top 5 do placar', 'ranking', false, 'secundario') : botao('Mostrar o top 5 no placar', 'ranking', true, 'secundario'))),
      falaSugerida,
      h('div', { class: 'fila' },
        botao(anulada ? 'Desfazer a anulação' : 'Anular esta pergunta', 'anular', !anulada, 'secundario pequeno'),
        e.reservas > 0 && botao(`Incluir pergunta reserva (${e.reservas})`, 'reserva', e.reservas, 'secundario pequeno')),
      previa);
  }
  return h('div', { class: 'cartao pilha' }, h('h2', { text: 'Jogo encerrado' }),
    h('p', { class: 'suave', text: 'O ranking final está no placar público. Baixe as planilhas de resultado antes de fechar a sala.' }),
    h('div', { class: 'fila' },
      botaoConfirma('Reiniciar o jogo nesta sala', 'secundario', 'Reiniciar apaga as respostas e volta para o lobby. Os participantes continuam na sala.', 'Reiniciar o jogo', 'reiniciar', null)));
}
function painel() {
  const e = estado, origem = location.origin;
  const rolagem = $('.rolagem') ? $('.rolagem').scrollTop : 0;
  const hora = (t) => new Date(t).toLocaleTimeString('pt-BR');
  const perguntaFechar = 'Fechar a sala apaga a partida e desconecta todo mundo. Baixe as planilhas antes.';
  mostrar(h('div', { class: 'host-grade' },
    h('div', { class: 'pilha' },
      aviso && h('p', { class: 'aviso', role: 'alert', text: aviso }),
      pendente && h('div', { class: 'cartao pilha' }, h('p', { text: pendente.texto }),
        h('div', { class: 'fila' }, botao(pendente.rotulo, pendente.nome, pendente.valor, 'perigo'),
          h('button', { class: 'botao secundario', type: 'button', text: 'Cancelar', onclick: () => { pendente = null; painel(); } }))),
      cartaoRodada(),
      h('div', { class: 'cartao pilha' },
        h('div', { class: 'fila' },
          h('div', {}, h('div', { class: 'suave', text: 'Código da sala' }), h('div', { class: 'codigo-host', text: e.codigo })),
          h('div', { class: 'fim' }, h('div', {}, h('b', { text: e.conectados }), ` conectados de ${e.total}`), h('div', { class: 'suave', text: e.aberta ? 'Entradas abertas' : 'Entradas fechadas' }))),
        linkCopia('Link direto da sala, para colar no chat do Teams', `${origem}/play?sala=${e.codigo}`),
        linkCopia('Placar público: compartilhe só esta janela', `${origem}/scoreboard?sala=${e.codigo}`),
        h('div', { class: 'fila' },
          h('a', { class: 'botao secundario pequeno', href: `/scoreboard?sala=${e.codigo}`, target: '_blank', rel: 'noopener', text: 'Abrir o placar em outra janela' }),
          botao(e.aberta ? 'Fechar entradas' : 'Reabrir entradas', 'entradas', !e.aberta, 'secundario pequeno')),
        h('div', { class: 'fila' },
          h('span', {}, 'Avanço automático: ', h('b', { text: e.automatico ? 'ligado' : 'desligado' })),
          botao(e.automatico ? 'Desligar e passar as perguntas à mão' : 'Ligar o avanço automático', 'automatico', !e.automatico, 'secundario pequeno')),
        h('h3', { text: 'Planilhas de resultado' }),
        h('div', { class: 'fila' },
          h('button', { class: 'botao secundario pequeno', type: 'button', text: 'Respostas', onclick: () => exportar('respostas') }),
          h('button', { class: 'botao secundario pequeno', type: 'button', text: 'Ranking', onclick: () => exportar('ranking') }),
          h('button', { class: 'botao secundario pequeno', type: 'button', text: 'Acertos por pergunta', onclick: () => exportar('perguntas') }),
          botaoConfirma('Fechar a sala', 'perigo pequeno fim', perguntaFechar, 'Fechar a sala', 'fecharSala', null)))),
    h('div', { class: 'pilha' },
      h('div', { class: 'cartao pilha' },
        h('h2', { text: `Participantes (${e.total})` }),
        e.total === 0 ? h('p', { class: 'suave', text: 'Ninguém entrou ainda. Mostre o código da sala na apresentação ou cole o link direto no chat.' })
          : h('div', { class: 'rolagem' }, h('table', { class: 'tabela' },
            h('thead', {}, h('tr', {}, h('th', { text: '#' }), h('th', { text: 'Jogador' }), h('th', { text: 'Conexão' }), e.fase === 'pergunta' && h('th', { text: 'Respondeu' }), h('th', { class: 'num', text: 'Pontos' }), h('th', {}, h('span', { class: 'so-leitor', text: 'Ações' })))),
            h('tbody', {}, e.jogadores.map((j) => h('tr', {},
              h('td', { text: j.posicao }),
              h('td', {}, h('span', { class: 'celula-jogador' }, h('img', { src: `/img/mascotes/${mascoteValido(j.mascote)}.webp`, alt: '' }), h('span', { class: 'nome-jogador', text: j.nome, title: j.nome }))),
              h('td', { class: j.conectado ? 'estado-ok' : 'estado-fora', text: j.conectado ? 'online' : 'fora' }),
              e.fase === 'pergunta' && h('td', { 'data-resp': j.token, text: j.respondeu ? 'sim' : 'ainda não' }),
              h('td', { class: 'num', text: fmt(j.pontos) }),
              h('td', { class: 'num' }, h('button', { class: 'botao secundario mini', type: 'button', 'data-acao': 'remover', disabled: ocupado, text: '✕', title: `Remover ${j.nome}`, 'aria-label': `Remover ${j.nome}`, onclick: () => confirmar(`Remover ${j.nome} da sala? Os pontos dessa pessoa são apagados.`, `Remover ${j.nome}`, 'remover', j.token) }))))))) ),
      h('div', { class: 'cartao pilha justa' },
        h('h3', { text: 'Registro das ações' }),
        h('ul', { class: 'registro' }, [...e.registro].reverse().map((r) => h('li', {}, h('time', { text: hora(r.t) }), r.texto)))))));
  const lista = $('.rolagem'); if (lista) lista.scrollTop = rolagem;
  if (e.fase === 'pergunta') cronometro(e.pergunta, app);
  if (e.fase === 'resultado') contagemProxima(e, $('#proxima'), { pergunta: `A pergunta ${e.rodada + 2} começa sozinha em`, ranking: 'O top 5 aparece no placar em', podio: 'O ranking final aparece em' });
}
