'use strict';
// Regras do CRM Challenge: nomes, pontuação, ranking, prêmios do top 5, o que cada tela pode ver,
// a cópia de segurança da sala e as planilhas de resultado.

const MASCOTES = ['astro', 'einstein', 'codey', 'appy', 'cloudy', 'max', 'ruth', 'zig', 'brandy', 'koa', 'flo'];
const PONTOS_BASE = 1000;        // acerto
const BONUS_VELOCIDADE = 500;    // máximo, cai de forma linear até zero no fim do tempo
const BONUS_SEQUENCIA = 150;     // por acerto, a partir do terceiro acerto seguido
const SEQUENCIA_MINIMA = 3;
const VALIDADE_MS = 24 * 60 * 60 * 1000;
const FASES = ['lobby', 'pergunta', 'resultado', 'podio'];
const LETRAS = 'ABCD';

/* ------------------------------------------------------------------ nomes */
const BLOQUEADOS = ['merda', 'porra', 'caralho', 'puta', 'puto', 'foda', 'fodase', 'bosta', 'cu', 'cuzao', 'otario', 'otaria', 'idiota', 'babaca', 'imbecil', 'fdp', 'pqp', 'vsf', 'vtnc', 'buceta', 'boceta', 'piroca', 'viado', 'arrombado', 'arrombada', 'vagabundo', 'vagabunda', 'escroto', 'escrota', 'corno', 'shit', 'fuck', 'bitch', 'asshole', 'dick', 'pussy', 'nazi', 'hitler'];
const TRECHOS = ['caralh', 'arrombad', 'vagabund', 'buceta', 'boceta', 'fuck', 'filhodaputa', 'filhadaputa'];
const normalizar = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

function validarNome(sala, bruto) {
  const nome = String(bruto ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const tamanho = [...nome].length;
  if (!tamanho) return { erro: 'Digite um nome ou apelido.' };
  if (tamanho < 2) return { erro: 'Digite um nome com pelo menos 2 letras.' };
  if (tamanho > 20) return { erro: 'Use um nome com até 20 caracteres.' };
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._'-]*$/u.test(nome)) return { erro: 'Use só letras, números e espaços, começando por uma letra ou número.' };
  const n = normalizar(nome);
  const palavras = n.split(/[^a-z0-9]+/).filter(Boolean);
  const junto = n.replace(/[^a-z]/g, '');
  if (palavras.some((p) => BLOQUEADOS.includes(p)) || TRECHOS.some((t) => junto.includes(t))) return { erro: 'Esse nome não pode ser usado. Escolha outro.' };
  if (Object.values(sala.jogadores).some((j) => normalizar(j.nome) === n)) return { erro: 'Já tem alguém com esse nome na sala. Escolha outro.' };
  return { nome };
}

/* ------------------------------------------------------------------ perguntas e salas */
// Confere e copia uma lista de perguntas. Aceita a resposta certa como letra ("A" a "D") ou como número (0 a 3).
function perguntasValidas(lista) {
  if (!Array.isArray(lista) || lista.length > 60) return null;
  const saida = [];
  for (const q of lista) {
    if (!q || typeof q !== 'object') return null;
    const correta = typeof q.correta === 'string' ? LETRAS.indexOf(q.correta.trim().toUpperCase()) : q.correta;
    const tempo = Number(q.tempo);
    const multiplicador = q.multiplicador == null ? 1 : Number(q.multiplicador);
    if (typeof q.texto !== 'string' || !q.texto.trim() || q.texto.length > 400) return null;
    if (!Array.isArray(q.opcoes) || q.opcoes.length !== 4 || q.opcoes.some((o) => typeof o !== 'string' || !o.trim() || o.length > 200)) return null;
    if (![0, 1, 2, 3].includes(correta)) return null;
    if (!(tempo >= 5 && tempo <= 180) || !(multiplicador >= 1 && multiplicador <= 5)) return null;
    saida.push({
      nivel: String(q.nivel || 'Pergunta').slice(0, 30), tempo, multiplicador, final: !!q.final,
      texto: q.texto.trim(), opcoes: q.opcoes.map((o) => o.trim()), correta,
      explicacao: String(q.explicacao || '').slice(0, 400),
    });
  }
  return saida;
}

// Prêmios do ranking final (perguntas.json, campo "premios"): quantos primeiros colocados ganham prêmio.
// Sem valores nas telas. Aceita um número (5) ou, como antes, uma lista (conta só quantos itens válidos tem).
// Devolve as posições premiadas: 5 -> [1, 2, 3, 4, 5].
function premiosValidos(premios) {
  const n = Array.isArray(premios)
    ? premios.slice(0, 10).map(Number).filter((v) => Number.isFinite(v) && v >= 0).length
    : (Number.isInteger(Number(premios)) && premios !== null && premios !== '' ? Math.max(0, Math.min(10, Number(premios))) : 0);
  return Array.from({ length: n }, (_, i) => i + 1);
}

function novaSala(quiz, codigo) {
  return {
    codigo, criada: Date.now(), aberta: true,
    fase: 'lobby', rodada: -1, inicio: 0, fim: 0, pausadaEm: null, rankingVisivel: false,
    // Avanço automático: depois que o host começa, o jogo segue sozinho até a última pergunta.
    // O ranking final só aparece quando o host clica em "Revelar o ranking final".
    automatico: true, proximaEm: 0, restante: 0, top5Feito: -1,
    fila: perguntasValidas(quiz.perguntas), reservas: perguntasValidas(quiz.reservas || []),
    respostas: [], anuladas: [], jogadores: {}, registro: [],
  };
}

// No avanço automático, o top 5 aparece a cada 4 perguntas e antes da pergunta final
// (com 12 perguntas: depois da 4, da 8 e da 11).
const rodadaDeRanking = (rodada, total) => rodada >= 0 && rodada < total - 1 && ((rodada + 1) % 4 === 0 || rodada === total - 2);
// O que vem depois da tela de resultado: o top 5, a próxima pergunta ou o ranking final ("podio").
function proximoPasso(sala) {
  if (sala.fase !== 'resultado') return null;
  if (sala.rodada >= sala.fila.length - 1) return 'podio';
  if (!sala.rankingVisivel && sala.top5Feito !== sala.rodada && rodadaDeRanking(sala.rodada, sala.fila.length)) return 'ranking';
  return 'pergunta';
}

function registrar(sala, texto) {
  sala.registro.push({ t: Date.now(), texto: String(texto).slice(0, 200) });
  if (sala.registro.length > 200) sala.registro.splice(0, sala.registro.length - 200);
}

/* ------------------------------------------------------------------ pontuação */
// A pontuação é sempre refeita a partir das respostas guardadas: uma fonte só, igual para todas as telas.
// "ate" é a última pergunta que entra na conta (por padrão, a última já encerrada).
const ultimaEncerrada = (sala) => (sala.fase === 'pergunta' ? sala.rodada - 1 : sala.rodada);
function calcular(sala, ate) {
  const tabela = {};
  for (const j of Object.values(sala.jogadores)) {
    tabela[j.token] = { token: j.token, nome: j.nome, mascote: j.mascote, entrou: j.entrou, pontos: 0, acertos: 0, seq: 0, tempoCertas: 0, tempoFinal: null, hist: [] };
  }
  const fechadas = ate ?? ultimaEncerrada(sala);
  for (let r = 0; r <= fechadas; r++) {
    const q = sala.fila[r];
    const resp = sala.respostas[r] || {};
    const anulada = !!sala.anuladas[r];
    for (const e of Object.values(tabela)) {
      const a = resp[e.token];
      const h = { opcao: a ? a.opcao : null, ms: a ? a.ms : null, correta: false, base: 0, velocidade: 0, bonusSeq: 0, multiplicador: q.multiplicador, pontos: 0, anulada };
      if (!anulada) {
        if (a && a.opcao === q.correta) {
          e.seq += 1; e.acertos += 1; e.tempoCertas += a.ms;
          h.correta = true;
          h.base = PONTOS_BASE;
          h.velocidade = Math.round(BONUS_VELOCIDADE * Math.max(0, 1 - a.ms / (q.tempo * 1000)));
          h.bonusSeq = e.seq >= SEQUENCIA_MINIMA ? BONUS_SEQUENCIA : 0;
          h.pontos = Math.round((h.base + h.velocidade) * q.multiplicador) + h.bonusSeq;
          e.pontos += h.pontos;
          if (q.final) e.tempoFinal = a.ms;
        } else {
          e.seq = 0;
        }
      }
      e.hist[r] = h;
    }
  }
  // Desempate: mais acertos, menor tempo somado nas respostas certas, resposta mais rápida na pergunta final.
  const ranking = Object.values(tabela).sort((a, b) =>
    b.pontos - a.pontos || b.acertos - a.acertos || a.tempoCertas - b.tempoCertas ||
    (a.tempoFinal ?? Infinity) - (b.tempoFinal ?? Infinity) || a.entrou - b.entrou || a.nome.localeCompare(b.nome, 'pt'));
  ranking.forEach((e, i) => { e.posicao = i + 1; });
  return { tabela, ranking };
}

/* ------------------------------------------------------------------ o que cada tela recebe */
const linha = (e) => ({ nome: e.nome, mascote: e.mascote, pontos: e.pontos, acertos: e.acertos, posicao: e.posicao });
const conectados = (sala) => Object.values(sala.jogadores).filter((j) => j.conectado).length;
const respondidas = (sala) => Object.keys(sala.respostas[sala.rodada] || {}).length;
const validas = (sala) => sala.fila.slice(0, sala.rodada + 1).filter((_, i) => !sala.anuladas[i]).length;
// Resultado da última pergunta, antes de o host revelar o ranking final: ninguém vê o ranking atualizado,
// para a revelação ser surpresa. O host vê tudo na central privada.
const finalPendente = (sala) => sala.fase === 'resultado' && sala.rodada === sala.fila.length - 1;

function base(sala, quiz) {
  return {
    codigo: sala.codigo, fase: sala.fase, aberta: sala.aberta, agora: Date.now(),
    titulo: quiz.titulo, subtitulo: quiz.subtitulo, premios: premiosValidos(quiz.premios),
    total: Object.keys(sala.jogadores).length, conectados: conectados(sala),
    rodada: sala.rodada, perguntas: sala.fila.length, rankingVisivel: sala.rankingVisivel,
    pausada: !!sala.pausadaEm, ultima: sala.rodada === sala.fila.length - 1,
    automatico: !!sala.automatico,
    proximaEm: sala.fase === 'resultado' ? sala.proximaEm || 0 : 0,
    proximoPasso: proximoPasso(sala),
  };
}
// A pergunta como jogadores e placar recebem: nunca leva o gabarito.
function perguntaPublica(sala) {
  const q = sala.fila[sala.rodada];
  if (!q) return null;
  return { numero: sala.rodada + 1, total: sala.fila.length, nivel: q.nivel, tempo: q.tempo, multiplicador: q.multiplicador, texto: q.texto, opcoes: q.opcoes, inicio: sala.inicio, fim: sala.fim, pausadaEm: sala.pausadaEm };
}
function resumoRodada(sala) {
  const q = sala.fila[sala.rodada];
  const resp = sala.respostas[sala.rodada] || {};
  const distribuicao = [0, 0, 0, 0];
  for (const a of Object.values(resp)) distribuicao[a.opcao] += 1;
  return { correta: q.correta, explicacao: q.explicacao, distribuicao, respostas: Object.keys(resp).length, anulada: !!sala.anuladas[sala.rodada] };
}

// Ranking ao vivo do placar: os 5 primeiros com o mascote, a posição que tinham antes da última pergunta
// encerrada e quanto ganharam nela. Durante uma pergunta, conta só as perguntas já encerradas (não entrega
// quem acertou) e marca quem do top 5 já respondeu. No resultado, também manda quem acabou de sair do top 5,
// para a tela mostrar essa pessoa descendo.
const TOP_VIVO = 5;
// O mesmo resultado vai para o placar e para todos os jogadores: fica guardado em "p" e é calculado uma vez só.
function rankingVivo(sala, p) {
  if (p.vivo) return p.vivo;
  const ultima = ultimaEncerrada(sala);
  if (ultima < 0) return (p.vivo = { depois: 0, linhas: [], saindo: [] });
  const antes = ultima >= 1 ? calcular(sala, ultima - 1).tabela : null;
  const atual = sala.respostas[sala.rodada] || {};
  const naPergunta = sala.fase === 'pergunta';
  const linhaVivo = (e) => {
    const l = { nome: e.nome, mascote: e.mascote, pontos: e.pontos, posicao: e.posicao, antes: antes && antes[e.token] ? antes[e.token].posicao : null, ganhou: e.hist[ultima] ? e.hist[ultima].pontos : 0 };
    if (naPergunta) l.respondeu = !!atual[e.token];
    return l;
  };
  return (p.vivo = {
    depois: ultima + 1,
    linhas: p.ranking.slice(0, TOP_VIVO).map(linhaVivo),
    saindo: naPergunta || !antes ? [] : p.ranking.slice(TOP_VIVO).filter((e) => antes[e.token] && antes[e.token].posicao <= TOP_VIVO).map(linhaVivo),
  });
}

function visaoPlacar(sala, p, quiz) {
  const v = base(sala, quiz);
  if (sala.fase === 'lobby') v.jogadores = Object.values(sala.jogadores).slice(-80).map((j) => ({ nome: j.nome, mascote: j.mascote }));
  if (sala.fase === 'pergunta') { v.pergunta = perguntaPublica(sala); v.respondidas = respondidas(sala); v.vivo = rankingVivo(sala, p); }
  if (sala.fase === 'resultado') {
    v.pergunta = perguntaPublica(sala); v.resultado = resumoRodada(sala);
    if (!finalPendente(sala)) v.vivo = rankingVivo(sala, p);
    if (sala.rankingVisivel) v.ranking = p.ranking.slice(0, 5).map(linha);
  }
  if (sala.fase === 'podio') v.ranking = p.ranking.slice(0, 5).map(linha);   // ranking final: o top 5 premiado
  return v;
}

function visaoJogador(sala, p, j, quiz) {
  const v = base(sala, quiz);
  const e = p.tabela[j.token];
  const acima = p.ranking[e.posicao - 2], abaixo = p.ranking[e.posicao];
  v.voce = {
    nome: j.nome, mascote: j.mascote, pontos: e.pontos, acertos: e.acertos, posicao: e.posicao, sequencia: e.seq, respondeu: null,
    // distância até o próximo colocado (ou a vantagem de quem está na frente)
    acima: acima ? { posicao: acima.posicao, diferenca: acima.pontos - e.pontos } : null,
    vantagem: !acima && abaixo ? e.pontos - abaixo.pontos : null,
  };
  if (sala.fase === 'pergunta') {
    v.pergunta = perguntaPublica(sala);
    const a = (sala.respostas[sala.rodada] || {})[j.token];
    v.voce.respondeu = a ? a.opcao : null;
  }
  if (sala.fase === 'resultado') {
    const r = resumoRodada(sala);
    v.pergunta = perguntaPublica(sala);
    v.resultado = { correta: r.correta, explicacao: r.explicacao, anulada: r.anulada };
    v.voce.rodada = e.hist[sala.rodada];
    if (finalPendente(sala)) {
      // Antes da revelação, a pessoa vê os próprios pontos, mas não a posição final.
      v.voce.posicao = null; v.voce.acima = null; v.voce.vantagem = null;
    } else {
      v.vivo = rankingVivo(sala, p);   // cada jogador acompanha o ranking ao vivo na própria tela
    }
    if (sala.rankingVisivel) v.ranking = p.ranking.slice(0, 5).map(linha);
  }
  if (sala.fase === 'podio') {
    v.ranking = p.ranking.slice(0, 5).map(linha);
    v.voce.validas = validas(sala);
  }
  return v;
}

function visaoHost(sala, p, quiz) {
  const v = base(sala, quiz);
  const atual = sala.respostas[sala.rodada] || {};
  const completa = (q) => (q ? { nivel: q.nivel, tempo: q.tempo, multiplicador: q.multiplicador, texto: q.texto, opcoes: q.opcoes, correta: q.correta, explicacao: q.explicacao } : null);
  v.jogadores = p.ranking.map((e) => ({ ...linha(e), token: e.token, conectado: !!sala.jogadores[e.token].conectado, respondeu: !!atual[e.token] }));
  if (sala.rodada >= 0) {
    const q = sala.fila[sala.rodada];
    v.pergunta = { ...perguntaPublica(sala), correta: q.correta, explicacao: q.explicacao };
    // A distribuição das respostas só aparece depois que a pergunta é encerrada, também para o host.
    if (sala.fase !== 'pergunta') v.resultado = resumoRodada(sala);
  }
  v.proxima = completa(sala.fila[sala.rodada + 1]);
  v.reservas = sala.reservas.length;
  v.respondidas = respondidas(sala);
  v.registro = sala.registro.slice(-40);
  return v;
}

/* ------------------------------------------------------------------ cópia de segurança */
// A central do host guarda esta cópia no navegador e devolve ao servidor se ele reiniciar.
function copiaDe(sala) {
  const jogadores = {};
  for (const j of Object.values(sala.jogadores)) jogadores[j.token] = { token: j.token, nome: j.nome, mascote: j.mascote, entrou: j.entrou };
  return {
    v: 1, salvaEm: Date.now(), codigo: sala.codigo, criada: sala.criada, aberta: sala.aberta,
    fase: sala.fase, rodada: sala.rodada, inicio: sala.inicio, fim: sala.fim, pausadaEm: sala.pausadaEm, rankingVisivel: sala.rankingVisivel,
    automatico: !!sala.automatico, proximaEm: sala.proximaEm || 0, restante: sala.restante || 0, top5Feito: sala.top5Feito,
    fila: sala.fila, reservas: sala.reservas, respostas: sala.respostas, anuladas: sala.anuladas, jogadores, registro: sala.registro,
  };
}

function salaDeCopia(c) {
  const erro = (m) => ({ erro: m });
  const invalida = erro('A cópia de segurança desta sala não é válida.');
  if (!c || typeof c !== 'object' || c.v !== 1) return invalida;
  if (typeof c.codigo !== 'string' || !/^[A-Z0-9]{4,8}$/.test(c.codigo)) return invalida;
  if (!Number.isFinite(c.criada) || Date.now() - c.criada > VALIDADE_MS) return erro('Esta sala passou de 24 horas e expirou. Crie uma sala nova.');
  const fila = perguntasValidas(c.fila), reservas = perguntasValidas(c.reservas || []);
  if (!fila || !fila.length || !reservas || !FASES.includes(c.fase)) return invalida;
  if (!Number.isInteger(c.rodada) || c.rodada < -1 || c.rodada >= fila.length || (c.fase === 'lobby') !== (c.rodada === -1)) return invalida;
  if (!c.jogadores || typeof c.jogadores !== 'object' || Array.isArray(c.jogadores)) return invalida;

  const jogadores = {};
  for (const j of Object.values(c.jogadores).slice(0, 5000)) {
    if (!j || typeof j.token !== 'string' || !/^[\w-]{10,64}$/.test(j.token) || typeof j.nome !== 'string') return invalida;
    const nome = j.nome.replace(/\s+/g, ' ').trim();
    if (!nome || [...nome].length > 20 || !/^[\p{L}\p{N}][\p{L}\p{N} ._'-]*$/u.test(nome)) return invalida;
    jogadores[j.token] = { token: j.token, nome, mascote: MASCOTES.includes(j.mascote) ? j.mascote : 'astro', entrou: Number(j.entrou) || c.criada, conectado: false, sid: null };
  }
  const respostas = [];
  for (let r = 0; r <= c.rodada; r++) {
    const origem = (Array.isArray(c.respostas) && c.respostas[r]) || {};
    const limpa = {};
    for (const [token, a] of Object.entries(origem)) {
      if (!jogadores[token] || !a || ![0, 1, 2, 3].includes(a.opcao) || !Number.isFinite(a.ms) || a.ms < 0) continue;
      limpa[token] = { opcao: a.opcao, ms: Math.min(a.ms, fila[r].tempo * 1000) };
    }
    respostas[r] = limpa;
  }
  const sala = {
    codigo: c.codigo, criada: c.criada, aberta: c.aberta !== false,
    fase: c.fase, rodada: c.rodada, inicio: Number(c.inicio) || 0, fim: Number(c.fim) || 0,
    pausadaEm: Number.isFinite(c.pausadaEm) && c.pausadaEm > 0 ? c.pausadaEm : null, rankingVisivel: !!c.rankingVisivel,
    automatico: c.automatico !== false, proximaEm: 0, restante: 0,
    top5Feito: Number.isInteger(c.top5Feito) ? c.top5Feito : -1,
    fila, reservas, respostas,
    anuladas: Array.from({ length: c.rodada + 1 }, (_, r) => !!(Array.isArray(c.anuladas) && c.anuladas[r])),
    jogadores,
    registro: (Array.isArray(c.registro) ? c.registro : []).filter((x) => x && Number.isFinite(x.t) && typeof x.texto === 'string').slice(-200).map((x) => ({ t: x.t, texto: x.texto.slice(0, 200) })),
  };
  if (sala.fase === 'pergunta') {
    // Uma pergunta que estava no ar volta pausada, com o tempo que restava na hora da cópia.
    if (!(sala.fim > sala.inicio)) return invalida;
    if (!sala.pausadaEm) sala.pausadaEm = Number.isFinite(c.salvaEm) ? Math.min(c.salvaEm, sala.fim) : sala.fim;
  } else if (sala.fase === 'resultado' && sala.automatico && sala.rodada < fila.length - 1) {
    // No avanço automático, a contagem para a próxima etapa também volta pausada: o host retoma quando todos voltarem.
    // (Depois da última pergunta não há contagem: o ranking final espera o host.)
    const proxima = Number(c.proximaEm), salva = Number(c.salvaEm);
    const falta = proxima > 0 && Number.isFinite(salva) ? proxima - salva : Number(c.restante) || 0;
    sala.pausadaEm = Date.now();
    sala.restante = Math.min(60000, Math.max(3000, falta || 10000));
  } else {
    sala.pausadaEm = null;
  }
  return { sala };
}

/* ------------------------------------------------------------------ planilhas (CSV) */
function csv(sala, tipo) {
  const p = calcular(sala);
  const seg = (ms) => (ms == null ? '' : (ms / 1000).toFixed(2).replace('.', ','));
  // Aspas em tudo e um apóstrofo antes de =, +, - e @, para o Excel nunca ler um nome como fórmula.
  const cel = (v) => { const s = String(v ?? ''); return '"' + (/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"'; };
  const linhas = [];
  const jogadas = sala.fila.slice(0, sala.fase === 'pergunta' ? sala.rodada : sala.rodada + 1);
  if (tipo === 'ranking') {
    linhas.push(['posicao', 'jogador', 'mascote', 'pontos', 'acertos', 'tempo_total_respostas_certas_s']);
    for (const e of p.ranking) linhas.push([e.posicao, e.nome, e.mascote, e.pontos, e.acertos, seg(e.tempoCertas)]);
  } else if (tipo === 'perguntas') {
    linhas.push(['pergunta', 'nivel', 'enunciado', 'resposta_certa', 'respostas', 'acertos', 'percentual_acerto', 'A', 'B', 'C', 'D', 'anulada']);
    jogadas.forEach((q, r) => {
      const dist = [0, 0, 0, 0];
      for (const a of Object.values(sala.respostas[r] || {})) dist[a.opcao] += 1;
      const total = dist.reduce((s, n) => s + n, 0);
      linhas.push([r + 1, q.nivel, q.texto, `${LETRAS[q.correta]}) ${q.opcoes[q.correta]}`, total, dist[q.correta], total ? Math.round((dist[q.correta] / total) * 100) + '%' : '', ...dist, sala.anuladas[r] ? 'sim' : 'não']);
    });
  } else {
    linhas.push(['posicao', 'jogador', 'pergunta', 'enunciado', 'alternativa', 'acertou', 'tempo_s', 'pontos', 'anulada']);
    for (const e of p.ranking) {
      e.hist.forEach((h, r) => {
        const q = sala.fila[r];
        linhas.push([e.posicao, e.nome, r + 1, q.texto, h.opcao == null ? 'sem resposta' : `${LETRAS[h.opcao]}) ${q.opcoes[h.opcao]}`, h.correta ? 'sim' : 'não', seg(h.ms), h.pontos, h.anulada ? 'sim' : 'não']);
      });
    }
  }
  return { nome: `crm-challenge-${sala.codigo}-${tipo}.csv`, csv: '﻿' + linhas.map((l) => l.map(cel).join(';')).join('\r\n') };
}

module.exports = {
  MASCOTES, VALIDADE_MS, PONTOS_BASE, BONUS_VELOCIDADE, BONUS_SEQUENCIA, SEQUENCIA_MINIMA,
  normalizar, validarNome, perguntasValidas, premiosValidos, novaSala, rodadaDeRanking, proximoPasso, finalPendente, registrar, calcular, rankingVivo, TOP_VIVO,
  conectados, respondidas, visaoPlacar, visaoJogador, visaoHost, copiaDe, salaDeCopia, csv,
};
