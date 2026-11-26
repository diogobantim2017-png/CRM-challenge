'use strict';
// CRM Challenge 2026 — servidor do jogo.
// Um servidor só guarda a partida e avisa todas as máquinas ao mesmo tempo:
//   /play        participantes
//   /scoreboard  placar público (só mostra, não tem controle)
//   /host        central privada do host

const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const J = require('./jogo');
const QUIZ = require('./perguntas.json');

if (!(J.perguntasValidas(QUIZ.perguntas) || []).length || !J.perguntasValidas(QUIZ.reservas || [])) {
  console.error('O arquivo perguntas.json tem um erro. Cada pergunta precisa de texto, 4 opções, a letra da resposta certa (A a D) e o tempo em segundos.');
  process.exit(1);
}

const PORTA = process.env.PORT || 3000;
const SENHA_HOST = (process.env.HOST_PASSWORD || '').trim();
const HOST_ATIVO = SENHA_HOST.length >= 6;
// A sessão do host é derivada da senha: continua valendo se o servidor reiniciar e nunca vai para a URL.
const CHAVE_HOST = HOST_ATIVO ? crypto.createHmac('sha256', SENHA_HOST).update('salesforce-challenge-host-v1').digest('hex') : '';
// Tempos do jogo (os testes encurtam pelas variáveis de ambiente; no evento valem os padrões).
const tempo = (nome, padrao) => { const v = Number(process.env[nome]); return Number.isFinite(v) && v >= 0 ? v : padrao; };
const PREPARO_MS = tempo('PREPARO_MS', 2000);       // "Prepare-se": a pergunta aparece em todas as máquinas no mesmo instante
const RESULTADO_MS = tempo('RESULTADO_MS', 6000);  // avanço automático: quanto tempo a resposta certa fica na tela
const TOP5_MS = tempo('TOP5_MS', 6000);             // avanço automático: quanto tempo o top 5 fica na tela
const TOLERANCIA_MS = 300;      // folga de rede para respostas enviadas no último instante
const LIMITE_JOGADORES = 3000;  // trava de segurança, bem acima de qualquer público real
const LIMITE_SALAS = 50;

const app = express();
const servidor = http.createServer(app);
const io = new Server(servidor, { pingInterval: 10000, pingTimeout: 15000, maxHttpBufferSize: 5e6 });

const salas = new Map();      // código -> sala
const relogios = new Map();   // código -> temporizador que encerra a pergunta
const passos = new Map();     // código -> temporizador do avanço automático (top 5, próxima pergunta)
const avisos = new Map();     // código -> envio agrupado para placar e host
const copias = new Map();     // código -> envio agrupado da cópia de segurança

/* ------------------------------------------------------------------ utilidades */
const limparCodigo = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
const buscar = (c) => salas.get(limparCodigo(c));
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
const igual = (a, b) => crypto.timingSafeEqual(hash(a), hash(b));
function codigoNovo() {
  const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do { c = Array.from(crypto.randomBytes(5), (b) => letras[b % letras.length]).join(''); } while (salas.has(c));
  return c;
}
// Limite de tentativas por conexão, em uma janela de um minuto.
function excedeu(socket, tipo, max) {
  const agora = Date.now();
  const lista = ((socket.data.limites ||= {})[tipo] ||= []);
  while (lista.length && agora - lista[0] > 60000) lista.shift();
  if (lista.length >= max) return true;
  lista.push(agora);
  return false;
}
const senhasRecentes = [];
function senhasDemais() {
  const agora = Date.now();
  while (senhasRecentes.length && agora - senhasRecentes[0] > 60000) senhasRecentes.shift();
  if (senhasRecentes.length >= 40) return true;
  senhasRecentes.push(agora);
  return false;
}
// Nenhum dado inesperado derruba o servidor no meio do jogo.
const seguro = (fn) => (dados, cb) => {
  const responder = typeof cb === 'function' ? cb : () => {};
  try { fn(dados && typeof dados === 'object' ? dados : {}, responder); } catch (e) {
    console.error('Erro ao atender um pedido:', e);
    responder({ erro: 'Algo deu errado. Tente de novo.' });
  }
};

/* ------------------------------------------------------------------ difusão */
function enviarPainel(sala) {
  const p = J.calcular(sala);
  io.to('placar:' + sala.codigo).emit('estado', J.visaoPlacar(sala, p, QUIZ));
  io.to('host:' + sala.codigo).emit('estado', J.visaoHost(sala, p, QUIZ));
  io.to('jogadores:' + sala.codigo).emit('presenca', { total: Object.keys(sala.jogadores).length, conectados: J.conectados(sala) });
  return p;
}
// Mudança de fase: todas as telas recebem na hora.
function difundir(sala) {
  clearTimeout(avisos.get(sala.codigo)); avisos.delete(sala.codigo);
  const p = enviarPainel(sala);
  for (const j of Object.values(sala.jogadores)) if (j.sid) io.to(j.sid).emit('estado', J.visaoJogador(sala, p, j, QUIZ));
  guardar(sala, true);
}
// Entradas e saídas de jogadores: placar e host recebem agrupado, no máximo 4 vezes por segundo.
function avisar(sala) {
  if (!avisos.has(sala.codigo)) {
    avisos.set(sala.codigo, setTimeout(() => { avisos.delete(sala.codigo); if (salas.get(sala.codigo) === sala) enviarPainel(sala); }, 250));
  }
  guardar(sala, false);
}
// Cópia de segurança para a central do host (na hora, ou agrupada a cada 2 segundos).
function guardar(sala, ja) {
  const enviar = () => { copias.delete(sala.codigo); if (salas.get(sala.codigo) === sala) io.to('host:' + sala.codigo).emit('copia', J.copiaDe(sala)); };
  if (ja) { clearTimeout(copias.get(sala.codigo)); enviar(); } else if (!copias.has(sala.codigo)) copias.set(sala.codigo, setTimeout(enviar, 2000));
}
const estadoDoJogador = (sala, j) => J.visaoJogador(sala, J.calcular(sala), j, QUIZ);
const listaDeSalas = () => [...salas.values()].map((s) => ({ codigo: s.codigo, fase: s.fase, total: Object.keys(s.jogadores).length, criada: s.criada }));

/* ------------------------------------------------------------------ fluxo do jogo */
function armar(sala) {
  clearTimeout(relogios.get(sala.codigo));
  const rodada = sala.rodada;
  relogios.set(sala.codigo, setTimeout(() => encerrarPergunta(sala, rodada, 'pelo tempo'), Math.max(0, sala.fim - Date.now()) + TOLERANCIA_MS));
}
function encerrarPergunta(sala, rodada, motivo) {
  if (salas.get(sala.codigo) !== sala || sala.fase !== 'pergunta' || sala.rodada !== rodada) return;
  clearTimeout(relogios.get(sala.codigo));
  sala.fase = 'resultado';
  sala.pausadaEm = null;
  J.registrar(sala, `Pergunta ${rodada + 1} encerrada ${motivo}`);
  agendar(sala, RESULTADO_MS);
  difundir(sala);
}

/* ---------- avanço automático: resultado -> (top 5) -> próxima pergunta ... -> última pergunta.
   O ranking final nunca aparece sozinho: o host revela quando quiser, com o botão “Revelar o ranking final”. */
function cancelarPasso(sala) {
  clearTimeout(passos.get(sala.codigo));
  passos.delete(sala.codigo);
  sala.proximaEm = 0;
}
// Marca a próxima etapa para daqui a "ms". Só corre no resultado, com o automático ligado e sem pausa.
function agendar(sala, ms) {
  cancelarPasso(sala);
  if (!sala.automatico || sala.fase !== 'resultado' || sala.pausadaEm) return;
  if (J.proximoPasso(sala) === 'podio') return;   // depois da última pergunta, quem decide é o host
  const marca = Date.now() + ms, rodada = sala.rodada;
  sala.proximaEm = marca;
  passos.set(sala.codigo, setTimeout(() => {
    passos.delete(sala.codigo);
    if (salas.get(sala.codigo) !== sala || sala.fase !== 'resultado' || sala.rodada !== rodada || sala.proximaEm !== marca || sala.pausadaEm) return;
    passo(sala);
    difundir(sala);
  }, ms));
}
// Faz a próxima etapa agora (sem avisar as telas: quem chama avisa).
function passo(sala) {
  cancelarPasso(sala);
  sala.restante = 0;
  sala.pausadaEm = null;
  const seguinte = J.proximoPasso(sala);
  if (seguinte === 'ranking') {
    sala.rankingVisivel = true;
    sala.top5Feito = sala.rodada;
    J.registrar(sala, `Top 5 mostrado no placar depois da pergunta ${sala.rodada + 1}`);
    agendar(sala, TOP5_MS);
  } else if (seguinte === 'podio') {
    sala.fase = 'podio';
    J.registrar(sala, 'Ranking final revelado');
  } else if (seguinte === 'pergunta') {
    ACOES.iniciar(sala, sala.rodada + 1);
  }
}

function removerSala(sala) {
  for (const mapa of [relogios, passos, avisos, copias]) { clearTimeout(mapa.get(sala.codigo)); mapa.delete(sala.codigo); }
  salas.delete(sala.codigo);
  io.to('jogadores:' + sala.codigo).to('placar:' + sala.codigo).emit('encerrada');
  io.to('host:' + sala.codigo).emit('fechada', { codigo: sala.codigo });
  io.in(['jogadores:' + sala.codigo, 'placar:' + sala.codigo, 'host:' + sala.codigo]).socketsLeave(['jogadores:' + sala.codigo, 'placar:' + sala.codigo, 'host:' + sala.codigo]);
}

// Cada ação devolve um texto de erro, ou nada quando deu certo.
const ACOES = {
  entradas(sala, valor) {
    sala.aberta = !!valor;
    J.registrar(sala, sala.aberta ? 'Entradas reabertas' : 'Entradas fechadas');
  },
  iniciar(sala, valor) {
    if (!['lobby', 'resultado'].includes(sala.fase)) return 'A pergunta atual ainda está aberta.';
    const proxima = sala.rodada + 1;
    if (proxima >= sala.fila.length) return 'Não há mais perguntas. Revele o ranking final.';
    // O host diz qual pergunta quer iniciar: um clique repetido nunca pula uma pergunta.
    if (valor != null && valor !== proxima) return 'Essa pergunta já foi iniciada.';
    cancelarPasso(sala);
    sala.restante = 0;
    sala.rodada = proxima;
    sala.fase = 'pergunta';
    sala.rankingVisivel = false;
    sala.pausadaEm = null;
    sala.inicio = Date.now() + PREPARO_MS;
    sala.fim = sala.inicio + sala.fila[proxima].tempo * 1000;
    sala.respostas[proxima] = {};
    sala.anuladas[proxima] = false;
    J.registrar(sala, `Pergunta ${proxima + 1} iniciada`);
    armar(sala);
  },
  pausar(sala) {
    if (sala.pausadaEm) return 'O jogo já está pausado.';
    if (sala.fase === 'pergunta') {
      clearTimeout(relogios.get(sala.codigo));
      sala.pausadaEm = Date.now();
      J.registrar(sala, `Pergunta ${sala.rodada + 1} pausada`);
      return;
    }
    if (sala.fase === 'resultado' && sala.proximaEm) {
      // Pausa a contagem do avanço automático: guarda quanto faltava.
      sala.restante = Math.max(1000, sala.proximaEm - Date.now());
      cancelarPasso(sala);
      sala.pausadaEm = Date.now();
      J.registrar(sala, 'Avanço automático pausado');
      return;
    }
    return 'Não há pergunta nem contagem correndo para pausar.';
  },
  retomar(sala) {
    if (!sala.pausadaEm) return 'O jogo não está pausado.';
    if (sala.fase === 'pergunta') {
      // O tempo parado não conta: início e fim andam para a frente o mesmo tanto.
      const parado = Date.now() - sala.pausadaEm;
      sala.inicio += parado;
      sala.fim += parado;
      sala.pausadaEm = null;
      J.registrar(sala, `Pergunta ${sala.rodada + 1} retomada`);
      armar(sala);
      return;
    }
    const resta = sala.restante || RESULTADO_MS;
    sala.pausadaEm = null;
    sala.restante = 0;
    J.registrar(sala, 'Avanço automático retomado');
    agendar(sala, resta);
  },
  automatico(sala, valor) {
    sala.automatico = !!valor;
    if (sala.automatico) {
      if (sala.fase === 'resultado' && !sala.pausadaEm) agendar(sala, RESULTADO_MS);
    } else {
      cancelarPasso(sala);
      if (sala.fase === 'resultado') { sala.pausadaEm = null; sala.restante = 0; }
    }
    J.registrar(sala, sala.automatico ? 'Avanço automático ligado' : 'Avanço automático desligado: o host passa as perguntas');
  },
  pular(sala) {
    if (sala.fase !== 'resultado') return 'Só dá para avançar depois que a pergunta é encerrada.';
    passo(sala);
  },
  encerrar(sala) {
    if (sala.fase !== 'pergunta') return 'Não há pergunta aberta.';
    encerrarPergunta(sala, sala.rodada, 'pelo host');
  },
  ranking(sala, valor) {
    if (sala.fase !== 'resultado') return 'O top 5 aparece depois de encerrar a pergunta.';
    if (J.finalPendente(sala)) return 'Depois da última pergunta, use “Revelar o ranking final”.';
    sala.rankingVisivel = !!valor;
    J.registrar(sala, sala.rankingVisivel ? 'Top 5 mostrado no placar' : 'Top 5 retirado do placar');
  },
  anular(sala, valor) {
    if (sala.fase !== 'resultado') return 'Só dá para anular depois de encerrar a pergunta.';
    if (sala.anuladas[sala.rodada] === !!valor) return;
    sala.anuladas[sala.rodada] = !!valor;
    J.registrar(sala, sala.anuladas[sala.rodada] ? `Pergunta ${sala.rodada + 1} anulada` : `Anulação da pergunta ${sala.rodada + 1} desfeita`);
  },
  reserva(sala, valor) {
    if (sala.fase === 'pergunta') return 'Encerre a pergunta atual primeiro.';
    if (sala.fase === 'podio') return 'O jogo já terminou.';
    if (!sala.reservas.length) return 'Não há mais perguntas reserva.';
    // O host diz quantas reservas via na tela: um clique repetido não inclui duas.
    if (valor != null && valor !== sala.reservas.length) return 'Essa pergunta reserva já foi incluída.';
    sala.fila.splice(sala.rodada + 1, 0, sala.reservas.shift());
    J.registrar(sala, `Pergunta reserva incluída como pergunta ${sala.rodada + 2}`);
    // Incluída depois da última pergunta (o jogo estava parado esperando a revelação): o avanço automático volta a contar.
    if (sala.fase === 'resultado' && !sala.proximaEm && !sala.pausadaEm) agendar(sala, RESULTADO_MS);
  },
  // Revela o ranking final (o top 5 premiado). Só depois da última pergunta.
  podio(sala) {
    if (!J.finalPendente(sala)) return 'O ranking final só pode ser revelado depois da última pergunta.';
    cancelarPasso(sala);
    sala.pausadaEm = null;
    sala.restante = 0;
    sala.fase = 'podio';
    J.registrar(sala, 'Ranking final revelado');
  },
  remover(sala, token) {
    const j = typeof token === 'string' && Object.hasOwn(sala.jogadores, token) ? sala.jogadores[token] : null;
    if (!j) return 'Jogador não encontrado.';
    if (j.sid) {
      io.to(j.sid).emit('removido');
      const s = io.sockets.sockets.get(j.sid);
      if (s) { s.leave('jogadores:' + sala.codigo); s.data.codigo = s.data.token = null; }
    }
    delete sala.jogadores[token];
    for (const r of sala.respostas) if (r) delete r[token];
    J.registrar(sala, `Jogador ${j.nome} removido`);
  },
  reiniciar(sala) {
    clearTimeout(relogios.get(sala.codigo));
    cancelarPasso(sala);
    const nova = J.novaSala(QUIZ, sala.codigo);
    Object.assign(sala, { fase: 'lobby', rodada: -1, inicio: 0, fim: 0, pausadaEm: null, rankingVisivel: false, restante: 0, top5Feito: -1, respostas: [], anuladas: [], aberta: true, fila: nova.fila, reservas: nova.reservas });
    J.registrar(sala, 'Jogo reiniciado: respostas apagadas, participantes mantidos');
  },
};

/* ------------------------------------------------------------------ conexões */
function desligar(socket) {
  const { codigo, token } = socket.data;
  socket.data.codigo = socket.data.token = null;
  const sala = codigo && salas.get(codigo);
  const j = sala && sala.jogadores[token];
  if (!j || j.sid !== socket.id) return;
  j.sid = null; j.conectado = false;
  socket.leave('jogadores:' + codigo);
  avisar(sala);
}
function entrarComoHost(socket, sala) {
  if (socket.data.salaHost && socket.data.salaHost !== sala.codigo) socket.leave('host:' + socket.data.salaHost);
  socket.data.salaHost = sala.codigo;
  socket.join('host:' + sala.codigo);
  socket.emit('estado', J.visaoHost(sala, J.calcular(sala), QUIZ));
  socket.emit('copia', J.copiaDe(sala));
}

io.on('connection', (socket) => {
  socket.on('relogio', (_, cb) => { if (typeof cb === 'function') cb(Date.now()); });

  socket.on('sala:existe', seguro((d, cb) => {
    if (excedeu(socket, 'codigo', 20)) return cb({ erro: 'Muitas tentativas. Aguarde um minuto e tente de novo.' });
    const sala = buscar(d.codigo);
    if (!sala) return cb({ erro: 'Sala não encontrada. Confira o código com o host.' });
    if (!sala.aberta) return cb({ erro: 'As entradas desta sala estão fechadas. Fale com o host.' });
    cb({ ok: true, codigo: sala.codigo });
  }));

  socket.on('jogador:entrar', seguro((d, cb) => {
    const token = typeof d.token === 'string' ? d.token : null;
    if (excedeu(socket, token ? 'volta' : 'entrada', token ? 60 : 20)) return cb({ erro: 'Muitas tentativas. Aguarde um minuto e tente de novo.', motivo: 'limite' });
    const sala = buscar(d.codigo);
    if (!sala) return cb({ erro: 'Sala não encontrada. Confira o código com o host.', motivo: 'sala' });
    let j = token && Object.hasOwn(sala.jogadores, token) ? sala.jogadores[token] : null;
    if (!j) {
      if (token && d.nome == null) return cb({ erro: 'Sua sessão não foi encontrada. Entre de novo.', motivo: 'sessao' });
      if (!sala.aberta) return cb({ erro: 'As entradas desta sala estão fechadas. Fale com o host.', motivo: 'fechada' });
      if (Object.keys(sala.jogadores).length >= LIMITE_JOGADORES) return cb({ erro: 'A sala chegou ao limite de participantes.', motivo: 'cheia' });
      const v = J.validarNome(sala, d.nome);
      if (v.erro) return cb({ erro: v.erro, motivo: 'nome' });
      desligar(socket);
      j = { token: crypto.randomBytes(12).toString('base64url'), nome: v.nome, mascote: J.MASCOTES.includes(d.mascote) ? d.mascote : 'astro', entrou: Date.now() };
      sala.jogadores[j.token] = j;
    } else {
      if (socket.data.token !== j.token) desligar(socket);
      if (j.sid && j.sid !== socket.id) {
        // A mesma pessoa abriu o jogo em outra aba: a aba antiga para.
        io.to(j.sid).emit('substituido');
        const antigo = io.sockets.sockets.get(j.sid);
        if (antigo) { antigo.leave('jogadores:' + sala.codigo); antigo.data.codigo = antigo.data.token = null; }
      }
    }
    j.sid = socket.id; j.conectado = true;
    socket.data.codigo = sala.codigo; socket.data.token = j.token;
    socket.join('jogadores:' + sala.codigo);
    cb({ ok: true, token: j.token, codigo: sala.codigo });
    socket.emit('estado', estadoDoJogador(sala, j));
    avisar(sala);
  }));

  // Só no lobby: sair para trocar o nome ou o mascote.
  socket.on('jogador:sair', seguro((d, cb) => {
    const sala = salas.get(socket.data.codigo);
    const j = sala && sala.jogadores[socket.data.token];
    if (!j) return cb({ ok: true });
    if (sala.fase !== 'lobby') return cb({ erro: 'Depois que o jogo começa, não dá para trocar o nome.' });
    socket.leave('jogadores:' + sala.codigo);
    socket.data.codigo = socket.data.token = null;
    delete sala.jogadores[j.token];
    cb({ ok: true, codigo: sala.codigo });
    avisar(sala);
  }));

  socket.on('jogador:responder', seguro((d, cb) => {
    const sala = salas.get(socket.data.codigo);
    const j = sala && sala.jogadores[socket.data.token];
    if (!j || j.sid !== socket.id) return cb({ erro: 'Sua sessão não foi encontrada. Atualize a página.' });
    const agora = Date.now();
    if (sala.fase !== 'pergunta' || d.rodada !== sala.rodada) return cb({ erro: 'Esta pergunta já foi encerrada.' });
    const resp = sala.respostas[sala.rodada];
    if (resp[j.token]) return cb({ ok: true, opcao: resp[j.token].opcao });   // a primeira resposta é a que vale
    if (sala.pausadaEm) return cb({ erro: 'O jogo está pausado. Aguarde o host.' });
    if (agora < sala.inicio) return cb({ erro: 'Aguarde a pergunta aparecer.' });
    if (agora > sala.fim + TOLERANCIA_MS) return cb({ erro: 'O tempo desta pergunta acabou.' });
    if (![0, 1, 2, 3].includes(d.opcao)) return cb({ erro: 'Escolha uma das quatro alternativas.' });
    // O tempo é medido aqui, no servidor, e não na máquina de quem responde.
    resp[j.token] = { opcao: d.opcao, ms: Math.min(sala.fila[sala.rodada].tempo * 1000, agora - sala.inicio) };
    cb({ ok: true, opcao: d.opcao });
    const n = Object.keys(resp).length;
    const presentes = Object.values(sala.jogadores).filter((x) => x.conectado);
    // O placar mostra na hora o mascote de quem respondeu (sem dizer o que a pessoa marcou).
    io.to('placar:' + sala.codigo).emit('contagem', { respondidas: n, conectados: presentes.length, nome: j.nome, mascote: j.mascote });
    io.to('host:' + sala.codigo).emit('contagem', { respondidas: n, conectados: presentes.length, token: j.token });
    guardar(sala, false);
    // Se todos os conectados já responderam, não precisa esperar o cronômetro.
    if (presentes.every((x) => resp[x.token])) { const rodada = sala.rodada; setTimeout(() => encerrarPergunta(sala, rodada, 'porque todos responderam'), 600); }
  }));

  socket.on('placar:entrar', seguro((d, cb) => {
    if (excedeu(socket, 'codigo', 20)) return cb({ erro: 'Muitas tentativas. Aguarde um minuto e tente de novo.' });
    const sala = buscar(d.codigo);
    if (!sala) return cb({ erro: 'Sala não encontrada. Confira o código com o host.', motivo: 'sala' });
    if (socket.data.placar && socket.data.placar !== sala.codigo) socket.leave('placar:' + socket.data.placar);
    socket.data.placar = sala.codigo;
    socket.join('placar:' + sala.codigo);
    cb({ ok: true, codigo: sala.codigo });
    socket.emit('estado', J.visaoPlacar(sala, J.calcular(sala), QUIZ));
  }));

  /* ---------- central do host */
  const soHost = (fn) => seguro((d, cb) => (socket.data.host ? fn(d, cb) : cb({ erro: 'Entre com a senha do host.', motivo: 'senha' })));

  socket.on('host:entrar', seguro((d, cb) => {
    if (!HOST_ATIVO) return cb({ erro: 'A senha do host ainda não foi configurada no servidor. Crie a variável HOST_PASSWORD com pelo menos 6 caracteres.', motivo: 'config' });
    const entrar = () => { socket.data.host = true; cb({ ok: true, chave: CHAVE_HOST, salas: listaDeSalas() }); };
    if (typeof d.chave === 'string' && igual(d.chave, CHAVE_HOST)) return entrar();
    if (typeof d.senha !== 'string') return cb({ erro: '', motivo: 'senha' });
    if (excedeu(socket, 'senha', 6) || senhasDemais()) return cb({ erro: 'Muitas tentativas. Aguarde um minuto e tente de novo.', motivo: 'limite' });
    if (igual(d.senha.trim(), SENHA_HOST)) return entrar();
    setTimeout(() => cb({ erro: 'Senha incorreta.', motivo: 'senha' }), 500);
  }));
  socket.on('host:salas', soHost((d, cb) => cb({ ok: true, salas: listaDeSalas() })));
  socket.on('host:criar', soHost((d, cb) => {
    let codigo = limparCodigo(d.codigo);
    if (codigo) {
      if (codigo.length < 4) return cb({ erro: 'Use de 4 a 8 letras ou números no código.' });
      if (salas.has(codigo)) return cb({ erro: 'Já existe uma sala com esse código.' });
    } else codigo = codigoNovo();
    if (salas.size >= LIMITE_SALAS) return cb({ erro: 'Há salas demais abertas. Feche alguma antes de criar outra.' });
    const sala = J.novaSala(QUIZ, codigo);
    J.registrar(sala, 'Sala criada');
    salas.set(codigo, sala);
    cb({ ok: true, codigo });
    entrarComoHost(socket, sala);
  }));
  socket.on('host:abrir', soHost((d, cb) => {
    const sala = buscar(d.codigo);
    if (!sala) return cb({ erro: 'Sala não encontrada no servidor.', motivo: 'sala' });
    cb({ ok: true, codigo: sala.codigo });
    entrarComoHost(socket, sala);
  }));
  // Se o servidor reiniciou, a central do host devolve a cópia e o jogo continua de onde parou.
  socket.on('host:restaurar', soHost((d, cb) => {
    const r = J.salaDeCopia(d.copia);
    if (r.erro) return cb({ erro: r.erro });
    if (salas.has(r.sala.codigo)) return cb({ erro: 'Esta sala já está aberta no servidor.', motivo: 'existe' });
    if (salas.size >= LIMITE_SALAS) return cb({ erro: 'Há salas demais abertas. Feche alguma antes de recuperar outra.' });
    J.registrar(r.sala, r.sala.pausadaEm ? 'Sala recuperada da cópia de segurança: o jogo voltou pausado' : 'Sala recuperada da cópia de segurança');
    salas.set(r.sala.codigo, r.sala);
    cb({ ok: true, codigo: r.sala.codigo, pausada: !!r.sala.pausadaEm });
    entrarComoHost(socket, r.sala);
    enviarPainel(r.sala);
  }));
  socket.on('host:acao', soHost((d, cb) => {
    const sala = buscar(d.codigo);
    if (!sala) return cb({ erro: 'Sala não encontrada no servidor.', motivo: 'sala' });
    if (d.acao === 'fecharSala') { removerSala(sala); return cb({ ok: true, fechada: true }); }
    if (!Object.hasOwn(ACOES, d.acao)) return cb({ erro: 'Ação desconhecida.' });
    const erro = ACOES[d.acao](sala, d.valor);
    if (erro) return cb({ erro });
    cb({ ok: true });
    if (d.acao !== 'encerrar') difundir(sala);   // "encerrar" já avisa todas as telas
  }));
  socket.on('host:exportar', soHost((d, cb) => {
    const sala = buscar(d.codigo);
    if (!sala) return cb({ erro: 'Sala não encontrada no servidor.', motivo: 'sala' });
    if (!['respostas', 'ranking', 'perguntas'].includes(d.tipo)) return cb({ erro: 'Planilha desconhecida.' });
    J.registrar(sala, `Planilha de ${d.tipo} baixada`);
    cb({ ok: true, ...J.csv(sala, d.tipo) });
  }));

  socket.on('disconnect', () => desligar(socket));
});

/* ------------------------------------------------------------------ páginas */
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  next();
});
const pagina = (nome) => (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(__dirname, 'public', nome)); };
app.get('/', (req, res) => res.redirect('/play'));
app.get('/play', pagina('play.html'));
app.get('/scoreboard', pagina('scoreboard.html'));
app.get('/host', pagina('host.html'));
app.get('/saude', (req, res) => res.json({ ok: true, salas: salas.size, senhaDoHost: HOST_ATIVO }));
app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));
app.use(express.static(path.join(__dirname, 'public'), {
  index: false,
  setHeaders(res, arquivo) {
    // Imagens e fontes ficam guardadas no navegador; páginas e scripts são sempre conferidos, para pegar atualizações.
    res.setHeader('Cache-Control', /\.(webp|png|woff2)$/.test(arquivo) ? 'public, max-age=604800' : 'no-cache');
  },
}));
app.use((req, res) => res.status(404).type('text/plain; charset=utf-8').send('Página não encontrada. Para jogar, abra /play.'));

/* ------------------------------------------------------------------ limpeza e encerramento */
setInterval(() => {
  for (const s of [...salas.values()]) if (Date.now() - s.criada > J.VALIDADE_MS) removerSala(s);
}, 10 * 60 * 1000).unref();
process.on('uncaughtException', (e) => console.error('Erro inesperado:', e));
process.on('unhandledRejection', (e) => console.error('Erro inesperado:', e));
process.on('SIGTERM', () => {
  // O servidor vai desligar: manda a última cópia de cada sala para a central do host.
  for (const s of salas.values()) io.to('host:' + s.codigo).emit('copia', J.copiaDe(s));
  setTimeout(() => process.exit(0), 400);
});

servidor.listen(PORTA, () => {
  console.log(`CRM Challenge no ar na porta ${PORTA}`);
  if (!HOST_ATIVO) console.log('ATENÇÃO: a senha do host não foi configurada. Crie a variável HOST_PASSWORD (6 caracteres ou mais) para liberar a central do host.');
});
