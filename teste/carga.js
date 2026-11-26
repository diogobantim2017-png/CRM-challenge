'use strict';
// Ensaio completo do CRM Challenge com jogadores simulados.
// Sobe o servidor, coloca N jogadores na sala e joga todas as perguntas conferindo: entrada e nomes,
// pontuação, pausa, anulação, pergunta reserva, reconexão, top 5, planilhas e a recuperação da sala
// depois de o servidor reiniciar (entre perguntas e no meio de uma pergunta).
// Primeiro com o host passando as perguntas à mão; depois uma partida inteira no avanço automático,
// em que o host só começa o jogo (com pausa, "avançar agora" e uma reinicialização do servidor no meio).
// Uso: node teste/carga.js [quantidade de jogadores]      (padrão: 150)
const { spawn, execSync } = require('child_process');
const path = require('path');
const http = require('http');
const { io } = require('socket.io-client');

const N = Math.max(30, Number(process.argv[2] || 150));
const PORTA = 3100, URL = `http://localhost:${PORTA}`, SENHA = 'senha-do-ensaio';
const RESULTADO_MS = 2000, TOP5_MS = 1500;
const NQ = require('../perguntas.json').perguntas.length;   // perguntas da fila principal, sem as reservas
const deRanking = (r, n) => r < n - 1 && ((r + 1) % 4 === 0 || r === n - 2);
const MASCOTES = ['astro', 'einstein', 'codey', 'appy', 'cloudy', 'max', 'ruth', 'zig', 'brandy', 'koa', 'flo'];
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const pedir = (s, ev, dados) => new Promise((res, rej) => s.timeout(8000).emit(ev, dados, (falha, r) => (falha ? rej(new Error('sem resposta: ' + ev)) : res(r))));
const baixar = (caminho) => new Promise((res, rej) => http.get(URL + caminho, (r) => { let t = ''; r.on('data', (d) => (t += d)); r.on('end', () => res({ status: r.statusCode, texto: t, cabecalhos: r.headers })); }).on('error', rej));
let semente = 20261210;
const sorteio = () => { semente = (semente + 0x6D2B79F5) | 0; let t = Math.imul(semente ^ (semente >>> 15), 1 | semente); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

let falhas = 0, conferidos = 0;
const conferir = (ok, msg) => { conferidos += 1; if (!ok) { falhas += 1; console.log('    FALHOU: ' + msg); } };
const etapa = (nome) => console.log('- ' + nome);
async function esperar(cond, msg, limite = 10000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > limite) { conferir(false, 'não aconteceu a tempo: ' + msg); return false; } await dormir(15); }
  return true;
}

/* ---------- servidor */
let servidor = null, errosDoServidor = '';
async function ligarServidor() {
  // No ensaio, as telas de resultado e de top 5 do avanço automático ficam bem mais curtas que no evento.
  servidor = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: PORTA, HOST_PASSWORD: SENHA, RESULTADO_MS: String(RESULTADO_MS), TOP5_MS: String(TOP5_MS) }, stdio: ['ignore', 'ignore', 'pipe'] });
  servidor.stderr.on('data', (d) => { errosDoServidor += d; });
  for (let i = 0; i < 100; i++) { try { if ((await baixar('/saude')).status === 200) return; } catch (e) { await dormir(80); } }
  throw new Error('o servidor não subiu');
}
const derrubarServidor = () => new Promise((res) => { servidor.once('exit', res); servidor.kill('SIGKILL'); });
process.on('exit', () => { if (servidor) servidor.kill('SIGKILL'); });

/* ---------- jogador simulado: faz o mesmo que a página /play */
class Jogador {
  constructor(nome, i, transporte) {
    this.nome = nome; this.i = i; this.token = null; this.codigo = null; this.estado = null; this.recebido = 0;
    this.pontos = 0; this.seq = 0; this.removido = false; this.encerrada = false;
    this.ligar(io(URL, { transports: [transporte], reconnectionDelay: 150, reconnectionDelayMax: 500 }));
  }
  ligar(socket) {
    this.s = socket;
    socket.on('estado', (e) => { if (this.s === socket) { this.estado = e; this.recebido = Date.now(); } });
    socket.on('removido', () => { this.removido = true; this.token = null; });
    socket.on('encerrada', () => { this.encerrada = true; this.token = null; });
    socket.on('substituido', () => { this.substituido = true; });
    socket.on('connect', () => { if (this.token && this.s === socket) this.voltar(); });
  }
  async entrar(codigo) {
    this.codigo = codigo;
    const r = await pedir(this.s, 'jogador:entrar', { codigo, nome: this.nome, mascote: MASCOTES[this.i % MASCOTES.length] });
    if (r.ok) this.token = r.token;
    return r;
  }
  voltar() {
    this.s.emit('jogador:entrar', { codigo: this.codigo, token: this.token }, (r) => {
      if (!r.ok && r.motivo === 'sala' && this.token) setTimeout(() => { if (this.s.connected) this.voltar(); }, 300);
    });
  }
  responder(opcao) { return pedir(this.s, 'jogador:responder', { opcao, rodada: this.estado.rodada }); }
}

(async () => {
  const t0 = Date.now();
  await ligarServidor();

  etapa('Páginas e proteção');
  for (const p of ['/play', '/scoreboard', '/host', '/estilo.css', '/comum.js', '/img/mascotes/astro.webp', '/socket.io/socket.io.min.js']) conferir((await baixar(p)).status === 200, 'abrir ' + p);
  const pagina = await baixar('/play');
  conferir(/script-src|default-src 'self'/.test(pagina.cabecalhos['content-security-policy'] || ''), 'política de segurança de conteúdo');
  conferir(pagina.cabecalhos['x-robots-tag'] === 'noindex, nofollow', 'página fora dos buscadores');
  for (const p of ['/perguntas.json', '/server.js', '/jogo.js', '/package.json', '/../perguntas.json', '/img/../../perguntas.json']) conferir((await baixar(p)).status >= 400, 'gabarito e código não podem ser baixados: ' + p);

  etapa('Central do host: senha e sala');
  const host = io(URL, { transports: ['websocket'], reconnectionDelay: 150, reconnectionDelayMax: 500 });
  let painel = null, copia = null;
  host.on('estado', (e) => { painel = e; });
  host.on('copia', (c) => { copia = c; });
  conferir((await pedir(host, 'host:criar', {})).erro, 'criar sala sem senha deveria ser recusado');
  conferir((await pedir(host, 'host:acao', { codigo: 'X', acao: 'iniciar' })).erro, 'comando sem senha deveria ser recusado');
  conferir((await pedir(host, 'host:exportar', { codigo: 'X', tipo: 'ranking' })).erro, 'planilha sem senha deveria ser recusada');
  conferir((await pedir(host, 'host:entrar', { senha: 'errada' })).erro === 'Senha incorreta.', 'senha errada');
  conferir((await pedir(host, 'host:entrar', { chave: 'chave-inventada' })).motivo === 'senha', 'chave inventada');
  const login = await pedir(host, 'host:entrar', { senha: SENHA });
  conferir(login.ok && /^[0-9a-f]{64}$/.test(login.chave), 'senha certa');
  const acao = (a, valor) => pedir(host, 'host:acao', { codigo, acao: a, valor });
  const reserva1 = await pedir(host, 'host:criar', { codigo: 'reserva-1' });
  conferir(reserva1.codigo === 'RESERVA1', 'sala com código escolhido pelo host');
  conferir((await pedir(host, 'host:criar', { codigo: 'RESERVA1' })).erro, 'código repetido deveria ser recusado');
  conferir((await pedir(host, 'host:criar', { codigo: 'ab' })).erro, 'código curto deveria ser recusado');
  conferir((await pedir(host, 'host:acao', { codigo: 'RESERVA1', acao: 'fecharSala' })).fechada, 'fechar a sala reserva');
  const { codigo } = await pedir(host, 'host:criar', {});
  await esperar(() => painel && painel.codigo === codigo && copia && copia.codigo === codigo, 'painel e cópia da sala nova');
  console.log('    sala ' + codigo);
  conferir(painel.automatico === true && copia.automatico === true, 'a sala nasce com o avanço automático ligado');
  conferir((await acao('automatico', false)).ok, 'desligar o avanço automático para o ensaio com o host passando as perguntas');
  await esperar(() => painel.automatico === false, 'avanço automático desligado');

  etapa('Entrada: código, nomes e sala fechada');
  const sonda = io(URL, { transports: ['websocket'] });
  conferir((await pedir(sonda, 'sala:existe', { codigo: 'XXXXX' })).erro, 'código inexistente');
  conferir((await pedir(sonda, 'sala:existe', { codigo: codigo.toLowerCase().split('').join(' ') })).ok, 'código em minúsculas e com espaços');
  for (const [nome, motivo] of [['', 'vazio'], ['A', 'curto'], ['N'.repeat(21), 'longo'], ['<b>x</b>', 'símbolos'], ['Que merda', 'termo inadequado']]) conferir((await pedir(sonda, 'jogador:entrar', { codigo, nome })).motivo === 'nome', 'nome ' + motivo);
  conferir((await pedir(sonda, 'jogador:entrar', { codigo, token: 'token-que-nao-existe' })).motivo === 'sessao', 'token desconhecido');
  conferir((await pedir(sonda, 'jogador:responder', { opcao: 0, rodada: 0 })).erro, 'responder sem estar na sala');
  await acao('entradas', false);
  conferir((await pedir(sonda, 'jogador:entrar', { codigo, nome: 'Atrasada' })).motivo === 'fechada', 'sala com entradas fechadas');
  await acao('entradas', true);

  etapa(`Lobby: ${N} jogadores entram`);
  const jogadores = Array.from({ length: N }, (_, i) => new Jogador(`Jogador ${String(i + 1).padStart(3, '0')}`, i, i % 30 === 7 ? 'polling' : 'websocket'));
  const tEntrada = Date.now();
  for (let i = 0; i < N; i += 30) await Promise.all(jogadores.slice(i, i + 30).map((j) => j.entrar(codigo)));
  conferir(jogadores.every((j) => j.token), 'todos entraram');
  conferir((await pedir(sonda, 'jogador:entrar', { codigo, nome: 'jogador 001' })).motivo === 'nome', 'nome duplicado (sem diferenciar maiúsculas)');
  sonda.close();
  const placar = io(URL, { transports: ['websocket'], reconnectionDelay: 150, reconnectionDelayMax: 500 });
  let publico = null, publicos = [];
  placar.on('estado', (e) => { publico = e; publicos.push(JSON.stringify(e)); });
  let contagens = 0, contagensErradas = 0;
  placar.on('contagem', (c) => { contagens += 1; if (typeof c.nome !== 'string' || typeof c.mascote !== 'string' || 'token' in c || 'opcao' in c) contagensErradas += 1; });
  const entrarNoPlacar = () => placar.emit('placar:entrar', { codigo }, (r) => { if (!r.ok) setTimeout(() => { if (placar.connected) entrarNoPlacar(); }, 300); });
  placar.on('connect', entrarNoPlacar);
  await esperar(() => publico && publico.total === N && painel.total === N && painel.conectados === N, 'placar e host com todos no lobby');
  console.log(`    ${N} entradas em ${Date.now() - tEntrada} ms`);
  conferir(!publicos.some((t) => /"token"|"correta"/.test(t)), 'placar não recebe token nem gabarito');
  // trocar nome no lobby
  conferir((await pedir(jogadores[0].s, 'jogador:sair', null)).ok, 'sair no lobby para trocar o nome');
  jogadores[0].nome = 'Ana Trocou'; jogadores[0].token = null;
  conferir((await jogadores[0].entrar(codigo)).ok, 'entrar de novo com outro nome');
  await esperar(() => painel.total === N, 'total depois da troca de nome');

  /* ---------- rodadas */
  let atrasoMaximo = 0, anuladaDefinitiva = -1;
  const emJogo = () => jogadores.filter((j) => j.token);
  const todosEm = (fase, rodada) => emJogo().every((j) => j.estado && j.estado.fase === fase && j.estado.rodada === rodada);
  async function abrirPergunta(r) {
    const antes = Date.now();
    conferir((await acao('iniciar', r)).ok, `iniciar pergunta ${r + 1}`);
    conferir((await acao('iniciar', r)).erro, 'clique repetido em iniciar não avança de novo');
    await esperar(() => todosEm('pergunta', r) && painel.fase === 'pergunta' && painel.rodada === r && publico.fase === 'pergunta' && publico.rodada === r, `pergunta ${r + 1} em todas as máquinas`);
    atrasoMaximo = Math.max(atrasoMaximo, ...emJogo().map((j) => j.recebido - antes));
    for (const j of emJogo()) conferir(!/"correta"|"explicacao"|"distribuicao"/.test(JSON.stringify(j.estado)), 'jogador não recebe gabarito durante a pergunta');
    conferir(!/"correta"|"explicacao"|"distribuicao"/.test(JSON.stringify(publico)), 'placar não recebe gabarito durante a pergunta');
    conferir(painel.pergunta.correta >= 0 && painel.resultado === undefined, 'host vê o gabarito, sem a distribuição, durante a pergunta');
    conferirVivo(r, true);
    return painel.pergunta;
  }
  // Ranking ao vivo do placar: os 5 primeiros iguais aos do servidor, com a posição anterior,
  // os pontos da rodada (no resultado) e quem do top 5 já respondeu (na pergunta).
  function conferirVivo(r, naPergunta) {
    const v = publico.vivo, topo = painel.jogadores.slice(0, 5), ultima = naPergunta ? r - 1 : r;
    conferir(v && v.depois === ultima + 1, `ranking ao vivo do placar conta até a pergunta ${ultima + 1}`);
    if (!v) return;
    if (ultima < 0) { conferir(v.linhas.length === 0, 'ranking ao vivo vazio durante a primeira pergunta'); return; }
    conferir(v.linhas.length === Math.min(5, painel.jogadores.length) && v.linhas.every((l, i) => l.nome === topo[i].nome && l.pontos === topo[i].pontos && l.posicao === i + 1), `ranking ao vivo igual ao do servidor (pergunta ${r + 1})`);
    conferir(v.linhas.every((l) => (ultima === 0 ? l.antes === null : Number.isInteger(l.antes) && l.antes >= 1)), 'posição anterior no ranking ao vivo');
    if (naPergunta) {
      conferir(v.linhas.every((l) => l.respondeu === !!topo.find((x) => x.nome === l.nome).respondeu) && v.saindo.length === 0, 'quem do top 5 já respondeu');
      conferir(emJogo().every((j) => j.estado.vivo === undefined), 'durante a pergunta, a tela do jogador não recebe o ranking ao vivo');
    } else {
      conferir(emJogo().every((j) => JSON.stringify(j.estado.vivo) === JSON.stringify(v)), 'no resultado, cada jogador recebe o mesmo ranking ao vivo do placar');
      for (const l of v.linhas) { const j = emJogo().find((x) => x.nome === l.nome); if (j && j.estado.voce.rodada) conferir(l.ganhou === j.estado.voce.rodada.pontos, `pontos da rodada de ${l.nome} no ranking ao vivo`); }
      conferir(v.saindo.every((l) => l.posicao > 5 && l.antes <= 5), 'quem acabou de sair do top 5');
    }
  }
  // Cada jogador decide a resposta e o momento; devolve o que cada um mandou.
  async function responderTodos(q, { quem = emJogo(), semResposta = true, ate = 1500 } = {}) {
    const espera = q.inicio - Date.now();
    if (espera > 0) await dormir(espera + 30);
    return Promise.all(quem.map(async (j) => {
      if (semResposta && sorteio() < 0.06) return [j, null, null];
      const demora = Math.floor(sorteio() * ate);
      await dormir(demora);
      const opcao = sorteio() < 0.35 + 0.6 * (j.i / N) ? q.correta : (q.correta + 1 + Math.floor(sorteio() * 3)) % 4;
      const enviado = Date.now();
      const r = await j.responder(opcao);
      conferir(r.ok && r.opcao === opcao, `resposta de ${j.nome}: ${r.erro || ''}`);
      return [j, opcao, enviado];
    }));
  }
  function conferirRodada(q, enviados, r) {
    const tempo = q.tempo * 1000;
    for (const [j, opcao, enviado] of enviados) {
      const h = j.estado.voce.rodada;
      const acertou = opcao === q.correta;
      conferir(h.opcao === opcao && h.correta === acertou, `acerto de ${j.nome} na pergunta ${r + 1}`);
      j.seq = acertou ? j.seq + 1 : 0;
      if (acertou) {
        const previsto = Math.max(0, enviado - q.inicio);
        conferir(h.ms >= previsto - 5 && h.ms - previsto < 500, `tempo medido no servidor (${h.ms} ms contra ${previsto} ms enviados)`);
        conferir(h.base === 1000 && h.velocidade === Math.round(500 * Math.max(0, 1 - h.ms / tempo)), 'acerto vale 1.000 mais o bônus linear de velocidade');
        conferir(h.bonusSeq === (j.seq >= 3 ? 150 : 0), `bônus de sequência de ${j.nome} (sequência ${j.seq})`);
        conferir(h.pontos === (h.base + h.velocidade) * q.multiplicador + h.bonusSeq, 'soma da rodada');
      } else conferir(h.pontos === 0, 'erro ou falta de resposta vale zero');
      j.pontos += h.pontos;
      conferir(j.estado.voce.pontos === j.pontos, `total de ${j.nome}: ${j.estado.voce.pontos} contra ${j.pontos}`);
    }
    const ordem = painel.jogadores;
    conferir(ordem.every((x, i) => i === 0 || ordem[i - 1].pontos > x.pontos || (ordem[i - 1].pontos === x.pontos && ordem[i - 1].acertos >= x.acertos)), 'ranking em ordem');
    conferir(publico.resultado.distribuicao.reduce((s, n) => s + n, 0) === enviados.filter((e) => e[1] != null).length, 'distribuição das respostas no placar');
    if (painel.ultima) {
      // Última pergunta: o ranking fica guardado até o host revelar. Só a central do host vê a ordem.
      conferir(publico.vivo === undefined && !publico.ranking, 'na última pergunta, o placar não mostra o ranking atualizado');
      conferir(emJogo().every((j) => j.estado.vivo === undefined && j.estado.voce.posicao === null && j.estado.voce.acima === null), 'na última pergunta, ninguém vê a própria posição antes da revelação');
      return;
    }
    const lider = emJogo().find((j) => j.estado.voce.posicao === 1), vice = emJogo().find((j) => j.estado.voce.posicao === 2);
    if (lider && vice) conferir(vice.estado.voce.acima.diferenca === lider.pontos - vice.pontos && lider.estado.voce.vantagem === lider.pontos - vice.pontos, 'distância até o próximo colocado');
    conferirVivo(r, false);
  }
  const emResultado = (r) => esperar(() => todosEm('resultado', r) && painel.fase === 'resultado' && publico.fase === 'resultado' && publico.rodada === r, `resultado ${r + 1} em todas as máquinas`, 40000);

  etapa('Pergunta 1: resposta antes da hora, pausa, retomada e fim pelo cronômetro');
  let q = await abrirPergunta(0);
  conferir((await jogadores[1].responder(q.correta)).erro === 'Aguarde a pergunta aparecer.', 'resposta durante o “Prepare-se” é recusada');
  await dormir(q.inicio - Date.now() + 400);
  const antesDaPausa = q.fim;
  conferir((await acao('pausar')).ok && (await acao('pausar')).erro, 'pausar (e não pausar duas vezes)');
  await esperar(() => emJogo().every((j) => j.estado.pausada) && publico.pausada, 'pausa em todas as máquinas');
  conferir((await jogadores[1].responder(q.correta)).erro === 'O jogo está pausado. Aguarde o host.', 'resposta durante a pausa é recusada');
  await dormir(1500);
  conferir((await acao('retomar')).ok && (await acao('retomar')).erro, 'retomar (e não retomar duas vezes)');
  await esperar(() => emJogo().every((j) => !j.estado.pausada), 'retomada em todas as máquinas');
  q = painel.pergunta;
  conferir(q.fim - antesDaPausa >= 1500 && q.fim - antesDaPausa < 2600, `o tempo parado não conta (fim andou ${q.fim - antesDaPausa} ms)`);
  // todos respondem, menos um: a pergunta só fecha quando o cronômetro acabar
  let enviados = await responderTodos(q, { quem: emJogo().filter((j) => j !== jogadores[5]), semResposta: false, ate: 1200 });
  enviados.push([jogadores[5], null, null]);
  const original = enviados.find((e) => e[0] === jogadores[2])[1];
  const repetida = await jogadores[2].responder((original + 1) % 4);
  conferir(repetida.ok && repetida.opcao === original, 'a primeira resposta é a que vale, mesmo se a pessoa mandar outra');
  await emResultado(0);
  conferir(Math.abs(Date.now() - q.fim) < 1500, 'a pergunta fechou sozinha quando o tempo acabou');
  conferir((await jogadores[3].responder(0)).erro === 'Esta pergunta já foi encerrada.', 'resposta depois do fim é recusada');
  conferirRodada(q, enviados, 0);
  conferir(painel.registro.some((x) => /encerrada pelo tempo/.test(x.texto)) && painel.registro.some((x) => /pausada/.test(x.texto)), 'registro das ações do host');

  etapa('Pergunta 2: todos respondem e a pergunta fecha sem esperar o cronômetro');
  q = await abrirPergunta(1);
  enviados = await responderTodos(q, { semResposta: false, ate: 900 });
  await emResultado(1);
  conferir(q.fim - Date.now() > 5000, 'fechou antes do fim do tempo');
  conferirRodada(q, enviados, 1);

  const total = () => painel.perguntas;
  for (let r = 2; r < total(); r++) {
    etapa(`Pergunta ${r + 1} de ${total()}`);
    q = await abrirPergunta(r);
    if (r === 8) {
      // O servidor cai no meio da pergunta: metade já tinha respondido.
      const metade = emJogo().filter((_, i) => i % 2 === 0), resto = emJogo().filter((_, i) => i % 2 === 1);
      const primeiros = await responderTodos(q, { quem: metade, semResposta: false, ate: 600 });
      await dormir(2400);   // a cópia de segurança sai a cada 2 segundos
      conferir(copia.fase === 'pergunta' && Object.keys(copia.respostas[r]).length === metade.length, 'cópia de segurança com as respostas já enviadas');
      const guardada = copia;
      await derrubarServidor();
      await dormir(300);
      await ligarServidor();
      await esperar(() => host.connected, 'host reconectou');
      conferir((await pedir(host, 'host:entrar', { chave: login.chave })).ok, 'a sessão do host continua valendo depois da reinicialização');
      conferir((await pedir(host, 'host:abrir', { codigo })).motivo === 'sala', 'a sala sumiu do servidor');
      const volta = await pedir(host, 'host:restaurar', { copia: guardada });
      conferir(volta.ok && volta.pausada, 'sala recuperada no meio da pergunta, pausada');
      await esperar(() => emJogo().every((j) => j.estado && j.estado.pausada && j.s.connected) && painel.conectados === emJogo().length && publico.pausada, 'todos voltaram para a sala recuperada', 20000);
      conferir(metade.every((j) => j.estado.voce.respondeu != null) && resto.every((j) => j.estado.voce.respondeu == null), 'quem já tinha respondido continua com a resposta guardada');
      conferir(emJogo().every((j) => j.estado.voce.pontos === j.pontos), 'pontos preservados no meio da pergunta');
      conferir((await acao('retomar')).ok, 'retomar depois da recuperação');
      await esperar(() => emJogo().every((j) => !j.estado.pausada), 'retomada depois da recuperação');
      const q2 = painel.pergunta;
      conferir(q2.fim - Date.now() > (q.tempo - 6) * 1000, `o tempo que restava foi mantido (${Math.round((q2.fim - Date.now()) / 1000)} s)`);
      // o tempo de quem respondeu antes da queda foi medido no relógio antigo: desloca o envio para comparar
      const deslocamento = q2.inicio - q.inicio;
      const segundos = await responderTodos(q2, { quem: resto, ate: 800 });
      enviados = [...primeiros.map(([j, o, t]) => [j, o, t + deslocamento]), ...segundos];
      q = q2;
    } else {
      enviados = await responderTodos(q);
    }
    const fechou = await acao('encerrar');
    conferir(fechou.ok || fechou.erro === 'Não há pergunta aberta.', 'encerrar pelo host');
    await emResultado(r);
    conferirRodada(q, enviados, r);
    if (r === 3) conferir((await acao('podio')).erro, 'o ranking final não pode ser revelado antes da última pergunta');

    if (r === 2) {
      etapa('  dez pessoas caem e voltam');
      const caem = jogadores.slice(10, 20);
      caem.forEach((j) => j.s.disconnect());
      await esperar(() => painel.conectados === emJogo().length - 10, 'host vê quem caiu');
      caem.forEach((j) => { j.estado = null; j.s.connect(); });
      await esperar(() => caem.every((j) => j.estado) && painel.conectados === emJogo().length, 'voltaram');
      conferir(caem.every((j) => j.estado.voce.pontos === j.pontos && j.estado.fase === 'resultado' && j.estado.rodada === 2), 'nome, pontos e rodada recuperados');
      // a mesma pessoa abre o jogo em outra aba
      const antiga = jogadores[20].s;
      const aba = io(URL, { transports: ['websocket'], reconnectionDelay: 150, reconnectionDelayMax: 500 });
      conferir((await pedir(aba, 'jogador:entrar', { codigo, token: jogadores[20].token })).ok, 'segunda aba com o mesmo jogador');
      await esperar(() => jogadores[20].substituido, 'aba antiga é avisada');
      conferir((await pedir(antiga, 'jogador:responder', { opcao: 0, rodada: 2 })).erro, 'a aba antiga não joga mais');
      jogadores[20].ligar(aba);
      antiga.disconnect();
      await dormir(400);
      conferir(painel.conectados === emJogo().length, 'a pessoa continua contando uma vez só');
    }
    if (r === 4) {
      etapa('  anulação, pergunta reserva e remoção de jogador');
      const antes = emJogo().map((j) => j.estado.voce.pontos), daRodada = emJogo().map((j) => j.estado.voce.rodada.pontos);
      conferir((await acao('anular', true)).ok, 'anular');
      await esperar(() => emJogo().every((j) => j.estado.resultado.anulada) && publico.resultado.anulada, 'anulação em todas as máquinas');
      conferir(emJogo().every((j, i) => j.estado.voce.pontos === antes[i] - daRodada[i]), 'a anulação tira exatamente os pontos da rodada');
      conferir(emJogo().every((j) => j.estado.voce.rodada.pontos === 0 && j.estado.voce.rodada.anulada), 'pergunta anulada vale zero para todos');
      conferir((await acao('anular', false)).ok, 'desfazer a anulação');
      await esperar(() => emJogo().every((j) => !j.estado.resultado.anulada), 'anulação desfeita');
      conferir(emJogo().every((j, i) => j.estado.voce.pontos === antes[i]), 'os pontos voltam ao desfazer');
      const reservas = painel.reservas;
      conferir((await acao('reserva', reservas)).ok && (await acao('reserva', reservas)).erro, 'incluir uma pergunta reserva (sem incluir duas no clique repetido)');
      await esperar(() => painel.perguntas === NQ + 1 && painel.reservas === reservas - 1, `fila com ${NQ + 1} perguntas`);
      const sai = jogadores[N - 1];
      conferir((await acao('remover', sai.token)).ok, 'remover jogador');
      await esperar(() => sai.removido && painel.total === emJogo().length, 'jogador removido e avisado');
      conferir((await acao('remover', '__proto__')).erro, 'remoção com token inválido');
    }
    if (r === 5) {
      etapa('  top 5 no placar e entrada no meio do jogo');
      conferir(!publico.ranking, 'top 5 só aparece quando o host libera');
      await acao('ranking', true);
      await esperar(() => publico.ranking && publico.ranking.length === 5 && emJogo().every((j) => j.estado.ranking), 'top 5 no placar e nas telas');
      conferir(publico.ranking.every((x, i) => x.nome === painel.jogadores[i].nome && x.pontos === painel.jogadores[i].pontos), 'top 5 igual ao do servidor');
      conferir(!/"token"/.test(JSON.stringify(publico)), 'placar sem tokens');
      await acao('ranking', false);
      await esperar(() => !publico.ranking, 'top 5 retirado');
      const tardio = new Jogador('Chegou Depois', 3, 'websocket');
      conferir((await tardio.entrar(codigo)).ok, 'entrada no meio do jogo');
      jogadores.push(tardio);
      await esperar(() => tardio.estado && painel.total === emJogo().length, 'quem chegou depois está na sala');
    }
    if (r === 6) {
      etapa('  o servidor reinicia entre duas perguntas');
      await esperar(() => copia.fase === 'resultado' && copia.rodada === 6 && Object.keys(copia.jogadores).length === emJogo().length, 'cópia de segurança em dia');
      const guardada = copia, antes = painel.jogadores.map((x) => [x.nome, x.pontos]);
      await derrubarServidor();
      await dormir(300);
      await ligarServidor();
      await esperar(() => host.connected, 'host reconectou');
      await pedir(host, 'host:entrar', { chave: login.chave });
      conferir((await pedir(host, 'host:restaurar', { copia: guardada })).ok, 'sala recuperada');
      conferir((await pedir(host, 'host:restaurar', { copia: guardada })).motivo === 'existe', 'recuperar duas vezes não duplica a sala');
      await esperar(() => emJogo().every((j) => j.s.connected && j.estado && j.estado.fase === 'resultado') && painel.conectados === emJogo().length && publico.fase === 'resultado', 'todos voltaram sozinhos', 20000);
      conferir(JSON.stringify(painel.jogadores.map((x) => [x.nome, x.pontos])) === JSON.stringify(antes), 'ranking idêntico depois da reinicialização');
      conferir(emJogo().every((j) => j.estado.voce.pontos === j.pontos), 'pontos de cada jogador preservados');
      conferir(painel.registro.some((x) => /recuperada/.test(x.texto)), 'recuperação anotada no registro');
    }
  }

  etapa('Ranking final e planilhas');
  conferir(painel.ultima && painel.pergunta.multiplicador === 2, 'a última pergunta foi a final, valendo o dobro');
  conferir((await acao('iniciar', total())).erro, 'não há pergunta depois da última');
  conferir((await acao('ranking', true)).erro, 'depois da última pergunta, o top 5 só sai pela revelação do ranking final');
  conferir((await acao('podio')).ok, 'revelar o ranking final');
  await esperar(() => publico.fase === 'podio' && emJogo().every((j) => j.estado.fase === 'podio'), 'ranking final em todas as máquinas');
  const ordenado = [...emJogo()].sort((a, b) => b.pontos - a.pontos);
  conferir(publico.ranking.length === 5 && publico.ranking[0].pontos === ordenado[0].pontos && publico.ranking[4].pontos === ordenado[4].pontos, 'ranking final com os cinco maiores placares');
  const PREMIOS = JSON.stringify([500, 400, 300, 200, 200]);
  conferir(JSON.stringify(publico.premios) === PREMIOS && emJogo().every((j) => JSON.stringify(j.estado.premios) === PREMIOS && j.estado.ranking.length === 5), 'prêmios do top 5 no placar e em todas as telas');
  conferir(emJogo().every((j) => Number.isInteger(j.estado.voce.posicao) && j.estado.voce.posicao >= 1), 'na revelação, cada jogador recebe a sua posição final');
  conferir(publico.podio === undefined, 'o placar não usa mais o pódio de três');
  conferir(emJogo().every((j) => j.estado.voce.validas === NQ + 1), `acertos contados sobre ${NQ + 1} perguntas válidas`);
  const planilha = async (tipo) => (await pedir(host, 'host:exportar', { codigo, tipo })).csv.split('\r\n');
  const ranking = await planilha('ranking'), respostas = await planilha('respostas'), porPergunta = await planilha('perguntas');
  conferir(ranking.length === emJogo().length + 1 && ranking[1].includes(`"${publico.ranking[0].nome}"`), 'planilha do ranking');
  conferir(respostas.length === emJogo().length * (NQ + 1) + 1, 'planilha de respostas: uma linha por jogador e pergunta');
  conferir(porPergunta.length === NQ + 2, 'planilha de acertos por pergunta');

  etapa('Reinício do jogo');
  conferir((await acao('reiniciar')).ok, 'reiniciar o jogo na mesma sala');
  await esperar(() => emJogo().every((j) => j.estado.fase === 'lobby' && j.estado.voce.pontos === 0) && painel.perguntas === NQ, 'todos de volta ao lobby, com zero ponto');
  for (const j of emJogo()) { j.pontos = 0; j.seq = 0; }

  /* ---------- avanço automático */
  etapa('Avanço automático: o host só começa, o jogo segue sozinho e o host revela o ranking final');
  conferir((await acao('automatico', true)).ok, 'ligar o avanço automático');
  await esperar(() => painel.automatico && publico.automatico && emJogo().every((j) => j.estado.automatico), 'avanço automático ligado em todas as telas');
  conferir((await acao('iniciar', 0)).ok, 'o host começa o jogo');
  const nAuto = painel.perguntas;
  const comandosDoHost = [];
  for (let r = 0; r < nAuto; r++) {
    await esperar(() => todosEm('pergunta', r) && publico.fase === 'pergunta' && publico.rodada === r && painel.rodada === r, `pergunta ${r + 1} começou sozinha`, 20000);
    conferirVivo(r, true);
    const qa = painel.pergunta;
    const env = await responderTodos(qa, { semResposta: r % 3 === 0, ate: 400 });
    // Na primeira, quem não respondeu deixa a pergunta correr até o fim do tempo; nas outras, o host encerra para o ensaio andar.
    if (r > 0 && env.some((e) => e[1] == null)) { conferir((await acao('encerrar')).ok, 'encerrar quando alguém não responde'); comandosDoHost.push('encerrar'); }
    await emResultado(r);
    if (r === 0) conferir(Math.abs(Date.now() - qa.fim) < 1500, 'no automático, a pergunta fecha sozinha quando o tempo acaba');
    const inicioDoResultado = Date.now();
    conferirRodada(qa, env, r);
    const esperado = r === nAuto - 1 ? 'podio' : deRanking(r, nAuto) ? 'ranking' : 'pergunta';
    conferir(publico.proximoPasso === esperado && emJogo().every((j) => j.estado.proximoPasso === esperado), `depois da pergunta ${r + 1} vem: ${esperado} (veio ${publico.proximoPasso})`);
    if (r === nAuto - 1) conferir(!publico.proximaEm && !painel.proximaEm, 'depois da última pergunta não há contagem: o jogo espera o host');
    else conferir(publico.proximaEm > Date.now() && Math.abs(publico.proximaEm - painel.proximaEm) < 5 && publico.proximaEm - Date.now() <= RESULTADO_MS, 'contagem para a próxima etapa igual no placar e no host');

    if (r === 5) {
      etapa('  pausa na tela de resultado');
      conferir((await acao('pausar')).ok, 'pausar a contagem do resultado'); comandosDoHost.push('pausar');
      await esperar(() => publico.pausada && !publico.proximaEm && emJogo().every((j) => j.estado.pausada), 'pausa em todas as telas');
      await dormir(RESULTADO_MS + 800);
      conferir(publico.fase === 'resultado' && publico.rodada === 5, 'pausado, o jogo não avança');
      conferir((await acao('retomar')).ok, 'retomar a contagem'); comandosDoHost.push('retomar');
      await esperar(() => !publico.pausada && publico.proximaEm > Date.now(), 'contagem retomada');
    }
    if (r === 6) {
      etapa('  o servidor reinicia no meio da contagem do resultado');
      conferir(copia.fase === 'resultado' && copia.rodada === 6 && copia.automatico && copia.proximaEm > 0, 'cópia de segurança com a contagem em andamento');
      const guardada = copia;
      await derrubarServidor();
      await dormir(300);
      await ligarServidor();
      await esperar(() => host.connected, 'host reconectou');
      await pedir(host, 'host:entrar', { chave: login.chave });
      const volta = await pedir(host, 'host:restaurar', { copia: guardada }); comandosDoHost.push('restaurar');
      conferir(volta.ok && volta.pausada, 'sala recuperada com a contagem pausada');
      await esperar(() => emJogo().every((j) => j.s.connected && j.estado && j.estado.fase === 'resultado' && j.estado.pausada) && painel.conectados === emJogo().length && publico.pausada, 'todos voltaram e o jogo espera o host', 20000);
      await dormir(1500);
      conferir(publico.fase === 'resultado' && publico.rodada === 6, 'recuperado e pausado, o jogo não avança sozinho');
      conferir((await acao('retomar')).ok, 'retomar depois da recuperação'); comandosDoHost.push('retomar');
    }
    // "Avançar agora" na penúltima pergunta (ou na 9ª, em jogos maiores), depois da pausa e da reinicialização.
    if (r === Math.min(8, nAuto - 2)) {
      etapa('  avançar agora, sem esperar a contagem');
      conferir((await acao('pular')).ok, 'avançar agora'); comandosDoHost.push('pular');
      if (esperado === 'ranking') {
        // quando o top 5 cai justo depois desta: ele entra na hora e a pergunta seguinte vem depois dele
        await esperar(() => publico.ranking && publico.ranking.length === 5 && publico.proximoPasso === 'pergunta', 'o top 5 entrou na hora', 1000);
        conferir(Date.now() - inicioDoResultado < RESULTADO_MS, 'avançou antes do fim da contagem');
        await esperar(() => todosEm('pergunta', r + 1), `a pergunta ${r + 2} começou depois do top 5`, TOP5_MS + 3000);
      } else {
        await esperar(() => todosEm('pergunta', r + 1), `a pergunta ${r + 2} começou na hora`, 1000);
        conferir(Date.now() - inicioDoResultado < RESULTADO_MS, 'avançou antes do fim da contagem');
      }
      continue;
    }
    if (esperado === 'ranking') {
      await esperar(() => publico.ranking && publico.ranking.length === 5 && emJogo().every((j) => j.estado.ranking) && publico.proximoPasso === 'pergunta' && publico.proximaEm > Date.now(), `top 5 apareceu sozinho depois da pergunta ${r + 1}`, RESULTADO_MS + 3000);
      conferir(publico.proximaEm - Date.now() <= TOP5_MS, 'contagem do top 5');
    }
  }
  etapa('  depois da última pergunta, o jogo espera o host revelar o ranking final');
  await dormir(RESULTADO_MS + 1500);
  conferir(publico.fase === 'resultado' && painel.fase === 'resultado' && emJogo().every((j) => j.estado.fase === 'resultado'), 'o ranking final não aparece sozinho');
  conferir(publico.vivo === undefined && emJogo().every((j) => j.estado.vivo === undefined && j.estado.voce.posicao === null), 'até a revelação, ninguém vê o ranking atualizado');
  conferir((await acao('podio')).ok, 'o host revela o ranking final'); comandosDoHost.push('podio');
  await esperar(() => publico.fase === 'podio' && emJogo().every((j) => j.estado.fase === 'podio') && painel.fase === 'podio', 'ranking final em todas as telas');
  const ordemAuto = [...emJogo()].sort((a, b) => b.pontos - a.pontos);
  conferir(publico.ranking.length === 5 && publico.ranking[0].pontos === ordemAuto[0].pontos && publico.ranking[4].pontos === ordemAuto[4].pontos, 'ranking final do jogo automático com os cinco maiores placares');
  conferir(!comandosDoHost.some((c) => c === 'iniciar' || c === 'ranking') && comandosDoHost.filter((c) => c === 'podio').length === 1, `o host não precisou iniciar perguntas nem mostrar o top 5, só revelar o ranking final (comandos: ${comandosDoHost.join(', ') || 'nenhum'})`);
  conferir(painel.registro.some((x) => /Top 5 mostrado no placar depois da pergunta 4/.test(x.texto)) && painel.registro.some((x) => /Ranking final revelado/.test(x.texto)), 'registro das etapas automáticas');

  conferir(contagens > 0 && contagensErradas === 0, `o placar recebe o nome e o mascote de quem respondeu, nunca a resposta (${contagens} avisos)`);

  etapa('Fechamento da sala');
  conferir((await acao('fecharSala')).fechada, 'fechar a sala');
  await esperar(() => emJogo().length === 0 || jogadores.every((j) => j.encerrada || j.removido), 'todos avisados do fechamento');
  conferir((await pedir(host, 'host:abrir', { codigo })).motivo === 'sala', 'a sala fechada não existe mais');

  /* ---------- resumo */
  let memoria = '';
  try { memoria = Math.round(Number(execSync(`ps -o rss= -p ${servidor.pid}`).toString().trim()) / 1024) + ' MB'; } catch (e) { memoria = 'não medida'; }
  console.log(`\njogadores: ${jogadores.length} | conferências: ${conferidos} | duração: ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  console.log(`maior demora para uma pergunta chegar a todas as máquinas: ${atrasoMaximo} ms`);
  console.log(`memória do servidor no fim: ${memoria}`);
  if (errosDoServidor.trim()) { falhas += 1; console.log('erros no servidor:\n' + errosDoServidor); }
  console.log(falhas ? `RESULTADO: ${falhas} falha(s)` : 'RESULTADO: tudo certo');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('O ensaio parou:', e); process.exit(1); });
