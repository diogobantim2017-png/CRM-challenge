'use strict';
// Confere as regras do jogo com casos exatos: pontuação, sequência, final 2x, desempate, nomes e cópia de segurança.
// Uso: node teste/regras.js
const assert = require('assert');
const J = require('../jogo');

const op = ['a', 'b', 'c', 'd'];
const quiz = {
  titulo: 'Teste', subtitulo: '',
  perguntas: [
    { nivel: 'Fácil', tempo: 20, texto: 'p1', opcoes: op, correta: 'A' },
    { nivel: 'Fácil', tempo: 20, texto: 'p2', opcoes: op, correta: 'B' },
    { nivel: 'Média', tempo: 20, texto: 'p3', opcoes: op, correta: 2 },
    { nivel: 'Média', tempo: 20, texto: 'p4', opcoes: op, correta: 'd' },
    { nivel: 'Final', tempo: 20, multiplicador: 2, final: true, texto: 'p5', opcoes: op, correta: 'A' },
  ],
  reservas: [{ nivel: 'Fácil', tempo: 15, texto: 'r1', opcoes: op, correta: 'A' }],
};
const GABARITO = [0, 1, 2, 3, 0];
let casos = 0;
const caso = (nome, fn) => { fn(); casos += 1; console.log('  ok  ' + nome); };

// Monta uma sala já com respostas: respostas[jogador] = lista de [opção, ms] por rodada (null = não respondeu).
function sala(respostas, { fase = 'resultado', anuladas = [] } = {}) {
  const s = J.novaSala(quiz, 'TESTE');
  const nomes = Object.keys(respostas);
  nomes.forEach((n, i) => { s.jogadores['tok-' + n + '-000000'] = { token: 'tok-' + n + '-000000', nome: n, mascote: 'astro', entrou: 1000 + i, conectado: true, sid: 'x' }; });
  const rodadas = Math.max(...nomes.map((n) => respostas[n].length));
  s.rodada = rodadas - 1; s.fase = fase; s.anuladas = anuladas;
  for (let r = 0; r < rodadas; r++) {
    s.respostas[r] = {};
    for (const n of nomes) { const a = respostas[n][r]; if (a) s.respostas[r]['tok-' + n + '-000000'] = { opcao: a[0], ms: a[1] }; }
  }
  return s;
}
const de = (p, nome) => p.ranking.find((e) => e.nome === nome);

console.log('Pontuação');
caso('exemplo do guia: 20 s, acerto em 4 s vale 1.400 e em 16 s vale 1.100', () => {
  const p = J.calcular(sala({ Rapida: [[0, 4000]], Lenta: [[0, 16000]], Errou: [[1, 1000]], Calada: [null] }));
  assert.strictEqual(de(p, 'Rapida').pontos, 1400);
  assert.strictEqual(de(p, 'Lenta').pontos, 1100);
  assert.strictEqual(de(p, 'Errou').pontos, 0);
  assert.strictEqual(de(p, 'Calada').pontos, 0);
  assert.deepStrictEqual(p.ranking.map((e) => e.nome), ['Rapida', 'Lenta', 'Errou', 'Calada']);
});
caso('bônus de velocidade vai de 500 (na hora) a 0 (no último instante)', () => {
  const p = J.calcular(sala({ Zero: [[0, 0]], Fim: [[0, 20000]], Meio: [[0, 10000]] }));
  assert.strictEqual(de(p, 'Zero').pontos, 1500);
  assert.strictEqual(de(p, 'Fim').pontos, 1000);
  assert.strictEqual(de(p, 'Meio').pontos, 1250);
});
caso('sequência: +150 a partir do terceiro acerto seguido, e um erro zera a sequência', () => {
  const lento = 20000;   // sem bônus de velocidade, para isolar a sequência
  const p = J.calcular(sala({ Seq: [[0, lento], [1, lento], [2, lento], [3, lento]], Quebra: [[0, lento], [1, lento], [0, lento], [3, lento]] }));
  assert.deepStrictEqual(de(p, 'Seq').hist.map((h) => h.bonusSeq), [0, 0, 150, 150]);
  assert.strictEqual(de(p, 'Seq').pontos, 4300);
  assert.deepStrictEqual(de(p, 'Quebra').hist.map((h) => h.bonusSeq), [0, 0, 0, 0]);
  assert.strictEqual(de(p, 'Quebra').pontos, 3000);
  assert.strictEqual(de(p, 'Quebra').seq, 1);
});
caso('pergunta final vale o dobro (acerto e velocidade), e a sequência soma por fora', () => {
  const p = J.calcular(sala({ Tudo: [[0, 20000], [1, 20000], [2, 20000], [3, 20000], [0, 10000]], SoFinal: [null, null, null, null, [0, 0]] }));
  assert.strictEqual(de(p, 'Tudo').hist[4].pontos, (1000 + 250) * 2 + 150);
  assert.strictEqual(de(p, 'SoFinal').pontos, 3000);
});
caso('pergunta anulada não dá pontos e não mexe na sequência', () => {
  const lento = 20000;
  const p = J.calcular(sala({ A: [[0, lento], [1, lento], [2, lento], [3, lento]] }, { anuladas: [false, true, false, false] }));
  assert.deepStrictEqual(de(p, 'A').hist.map((h) => h.pontos), [1000, 0, 1000, 1150]);
  assert.strictEqual(de(p, 'A').acertos, 3);
});
caso('durante uma pergunta aberta, as respostas dela ainda não contam', () => {
  const p = J.calcular(sala({ A: [[0, 0], [1, 0]] }, { fase: 'pergunta' }));
  assert.strictEqual(de(p, 'A').pontos, 1500);
});

console.log('Desempate');
caso('1º critério: mais acertos', () => {
  const p = J.calcular(sala({ UmAcerto: [null, null, null, null, [0, 20000]], DoisAcertos: [[0, 20000], [1, 20000], null, null, null] }));
  assert.strictEqual(de(p, 'UmAcerto').pontos, de(p, 'DoisAcertos').pontos);
  assert.deepStrictEqual(p.ranking.map((e) => e.nome), ['DoisAcertos', 'UmAcerto']);
});
caso('2º critério: menor tempo somado nas respostas certas', () => {
  const p = J.calcular(sala({ Depois: [[0, 4010]], Antes: [[0, 4000]] }));
  assert.strictEqual(de(p, 'Depois').pontos, de(p, 'Antes').pontos);
  assert.deepStrictEqual(p.ranking.map((e) => e.nome), ['Antes', 'Depois']);
});
caso('3º critério: resposta mais rápida na pergunta final', () => {
  // mesmos pontos, mesmos acertos e mesmo tempo somado; muda só o tempo na final
  const p = J.calcular(sala({ FinalLenta: [[0, 4000], null, null, null, [0, 4010]], FinalRapida: [[0, 4010], null, null, null, [0, 4000]] }));
  assert.strictEqual(de(p, 'FinalLenta').pontos, de(p, 'FinalRapida').pontos);
  assert.strictEqual(de(p, 'FinalLenta').tempoCertas, de(p, 'FinalRapida').tempoCertas);
  assert.deepStrictEqual(p.ranking.map((e) => e.nome), ['FinalRapida', 'FinalLenta']);
});

console.log('Nomes');
caso('aceita acentos, apóstrofo, hífen e nomes no limite de 20 caracteres', () => {
  const s = J.novaSala(quiz, 'TESTE');
  for (const n of ['José Álvaro', "D'Ávila", 'Ana-Lu', 'Çağla', 'Jogador 007', 'A'.repeat(20), 'Curitiba', 'Deputado', 'Ana Pinto']) assert.ok(J.validarNome(s, n).nome, n);
  assert.strictEqual(J.validarNome(s, '  Ana   Maria  ').nome, 'Ana Maria');
});
caso('bloqueia vazio, curto, longo, símbolos, termos inadequados e duplicados', () => {
  const s = J.novaSala(quiz, 'TESTE');
  s.jogadores.t1 = { token: 't1', nome: 'José', mascote: 'astro', entrou: 1 };
  for (const n of ['', '   ', 'A', 'A'.repeat(21), '<b>oi</b>', '-traço', '=1+1', 'que merda', 'FDP', 'Caralho!', 'jose', 'JOSÉ', ' José ', null, undefined, 42 === 42 ? '@nome' : '']) assert.ok(J.validarNome(s, n).erro, String(n));
});

console.log('Perguntas e cópia de segurança');
caso('perguntas: aceita letra ou número na resposta certa e recusa formatos errados', () => {
  assert.deepStrictEqual(J.perguntasValidas(quiz.perguntas).map((q) => q.correta), GABARITO);
  for (const ruim of [[{ tempo: 20, texto: 'x', opcoes: op, correta: 'E' }], [{ tempo: 20, texto: 'x', opcoes: ['a', 'b', 'c'], correta: 'A' }], [{ tempo: 2, texto: 'x', opcoes: op, correta: 'A' }], [{ tempo: 20, texto: '', opcoes: op, correta: 'A' }], 'texto', [null]]) assert.strictEqual(J.perguntasValidas(ruim), null);
});
caso('cópia de segurança: ida e volta preserva pontos, respostas, anulações e registro', () => {
  const s = sala({ A: [[0, 4000], [1, 5000]], B: [[1, 3000], null] }, { anuladas: [false, true] });
  J.registrar(s, 'Pergunta 1 iniciada');
  const r = J.salaDeCopia(JSON.parse(JSON.stringify(J.copiaDe(s))));
  assert.ok(r.sala, r.erro);
  assert.deepStrictEqual(J.calcular(r.sala).ranking.map((e) => [e.nome, e.pontos, e.acertos]), J.calcular(s).ranking.map((e) => [e.nome, e.pontos, e.acertos]));
  assert.deepStrictEqual(r.sala.anuladas, [false, true]);
  assert.strictEqual(r.sala.registro.length, 1);
  assert.ok(Object.values(r.sala.jogadores).every((j) => j.conectado === false && j.sid === null));
});
caso('cópia tirada no meio de uma pergunta volta pausada, com o tempo que restava', () => {
  const s = sala({ A: [[0, 4000], [1, 2000]] }, { fase: 'pergunta' });
  s.inicio = Date.now() - 5000; s.fim = s.inicio + 20000;
  const copia = JSON.parse(JSON.stringify(J.copiaDe(s)));
  const r = J.salaDeCopia(copia);
  assert.strictEqual(r.sala.fase, 'pergunta');
  assert.strictEqual(r.sala.pausadaEm, copia.salvaEm);
  assert.ok(Math.abs((r.sala.fim - r.sala.pausadaEm) - 15000) < 50);
  assert.deepStrictEqual(r.sala.respostas[1], s.respostas[1]);
});
caso('cópia inválida, adulterada ou vencida é recusada sem derrubar nada', () => {
  const boa = () => JSON.parse(JSON.stringify(J.copiaDe(sala({ A: [[0, 4000]] }))));
  for (const mexer of [(c) => { c.v = 2; }, (c) => { c.codigo = 'ab'; }, (c) => { c.fase = 'outra'; }, (c) => { c.rodada = 99; }, (c) => { c.fase = 'lobby'; }, (c) => { c.fila = []; }, (c) => { c.jogadores = []; }, (c) => { c.criada = Date.now() - 25 * 3600e3; }, (c) => { Object.values(c.jogadores)[0].nome = '<script>'; }, (c) => { Object.values(c.jogadores)[0].token = 'x'; }]) {
    const c = boa(); mexer(c);
    assert.ok(J.salaDeCopia(c).erro);
  }
  for (const lixo of [null, 7, 'x', [], {}]) assert.ok(J.salaDeCopia(lixo).erro);
  const c = boa();
  c.respostas[0].intruso = { opcao: 0, ms: 1 }; Object.values(c.jogadores)[0].mascote = 'dragao';
  const r = J.salaDeCopia(c);
  assert.strictEqual(Object.keys(r.sala.respostas[0]).length, 1);
  assert.strictEqual(Object.values(r.sala.jogadores)[0].mascote, 'astro');
});

console.log('O que cada tela recebe');
caso('durante a pergunta, jogador e placar não recebem gabarito nem distribuição; o host vê o gabarito, sem distribuição', () => {
  const s = sala({ A: [[0, 4000], [1, 2000]], B: [[0, 4000], null] }, { fase: 'pergunta' });
  s.inicio = Date.now(); s.fim = s.inicio + 20000;
  const p = J.calcular(s);
  for (const v of [J.visaoPlacar(s, p, quiz), J.visaoJogador(s, p, Object.values(s.jogadores)[0], quiz)]) {
    const texto = JSON.stringify(v);
    for (const proibido of ['"correta"', '"explicacao"', '"distribuicao"', 'tok-']) assert.ok(!texto.includes(proibido), proibido);
  }
  const host = J.visaoHost(s, p, quiz);
  assert.strictEqual(host.pergunta.correta, 1);
  assert.strictEqual(host.resultado, undefined);
  assert.strictEqual(host.respondidas, 1);
});
caso('distância até o próximo colocado e vantagem do líder', () => {
  const s = sala({ Lider: [[0, 0]], Vice: [[0, 10000]], Lanterna: [[1, 0]] });
  const p = J.calcular(s);
  const v = (n) => J.visaoJogador(s, p, s.jogadores['tok-' + n + '-000000'], quiz).voce;
  assert.strictEqual(v('Lider').vantagem, 250);
  assert.strictEqual(v('Lider').acima, null);
  assert.deepStrictEqual(v('Vice').acima, { posicao: 1, diferenca: 250 });
  assert.deepStrictEqual(v('Lanterna').acima, { posicao: 2, diferenca: 1250 });
});
caso('ranking ao vivo do placar: top 5 com a posição anterior, os pontos da rodada e quem saiu do top 5', () => {
  const rodada1 = { A: [0, 0], B: [0, 2000], C: [0, 4000], D: [0, 6000], E: [0, 8000], F: [1, 0], G: null };
  const rodada2 = { A: [0, 0], B: [0, 0], C: [1, 0], D: [0, 0], E: [0, 0], F: [1, 0], G: [1, 2000] };
  const montar = (terceira, fase) => sala(Object.fromEntries(Object.keys(rodada1).map((n) => [n, [rodada1[n], rodada2[n], ...(terceira ? [terceira[n] || null] : [])]])), { fase });
  const s = montar(null, 'resultado');
  const v = J.visaoPlacar(s, J.calcular(s), quiz).vivo;
  assert.strictEqual(v.depois, 2);
  assert.deepStrictEqual(v.linhas.map((l) => [l.nome, l.posicao, l.antes, l.ganhou, l.pontos]), [['C', 1, 3, 1500, 2900], ['A', 2, 1, 0, 1500], ['F', 3, 6, 1500, 1500], ['B', 4, 2, 0, 1450], ['G', 5, 7, 1450, 1450]]);
  assert.deepStrictEqual(v.saindo.map((l) => [l.nome, l.posicao, l.antes]), [['D', 6, 4], ['E', 7, 5]]);
  // durante a pergunta 3: as respostas dela não mexem no ranking, e o placar sabe quem do top 5 já respondeu
  const q = montar({ C: [2, 1000], F: [0, 500], D: [2, 300] }, 'pergunta');
  const vq = J.visaoPlacar(q, J.calcular(q), quiz);
  assert.deepStrictEqual(vq.vivo.linhas.map((l) => [l.nome, l.pontos, l.respondeu]), [['C', 2900, true], ['A', 1500, false], ['F', 1500, true], ['B', 1450, false], ['G', 1450, false]]);
  assert.deepStrictEqual(vq.vivo.saindo, []);
  assert.ok(!JSON.stringify(vq).includes('tok-') && !JSON.stringify(v).includes('tok-'));
  // primeiro resultado: ainda não existe posição anterior; durante a primeira pergunta, o ranking ainda está vazio
  const s1 = sala({ A: [[0, 0]], B: [[1, 0]] });
  assert.ok(J.visaoPlacar(s1, J.calcular(s1), quiz).vivo.linhas.every((l) => l.antes === null));
  const q1 = sala({ A: [[0, 0]], B: [null] }, { fase: 'pergunta' });
  assert.deepStrictEqual(J.visaoPlacar(q1, J.calcular(q1), quiz).vivo, { depois: 0, linhas: [], saindo: [] });
  // o top 5 em tela cheia continua aparecendo só quando é a hora dele
  assert.strictEqual(J.visaoPlacar(s, J.calcular(s), quiz).ranking, undefined);
  // cada jogador recebe no resultado o mesmo ranking ao vivo do placar (calculado uma vez só), e nada durante a pergunta
  const ps = J.calcular(s);
  const vj = J.visaoJogador(s, ps, s.jogadores['tok-A-000000'], quiz);
  assert.strictEqual(vj.vivo, J.visaoPlacar(s, ps, quiz).vivo);
  assert.ok(!JSON.stringify(vj).includes('tok-'));
  assert.strictEqual(J.visaoJogador(q, J.calcular(q), q.jogadores['tok-A-000000'], quiz).vivo, undefined);
});
caso('depois da última pergunta, ninguém vê o ranking atualizado antes de o host revelar', () => {
  const cinco = (o) => [[0, 1000], [1, 1000], [2, 1000], [3, 1000], o];
  const s = sala({ A: cinco([0, 1000]), B: cinco([1, 1000]), C: cinco(null) });   // resultado da pergunta 5 de 5
  assert.ok(J.finalPendente(s));
  const p = J.calcular(s);
  const placar = J.visaoPlacar(s, p, quiz);
  assert.strictEqual(placar.vivo, undefined);
  assert.strictEqual(placar.ranking, undefined);
  assert.ok(placar.ultima && placar.resultado && placar.resultado.correta === 0);
  const jogador = J.visaoJogador(s, p, s.jogadores['tok-A-000000'], quiz);
  assert.strictEqual(jogador.vivo, undefined);
  assert.strictEqual(jogador.voce.posicao, null);
  assert.strictEqual(jogador.voce.acima, null);
  assert.strictEqual(jogador.voce.vantagem, null);
  assert.strictEqual(jogador.voce.pontos, de(p, 'A').pontos);
  assert.ok(jogador.voce.rodada.correta);
  // o host continua vendo o ranking completo na central privada
  assert.deepStrictEqual(J.visaoHost(s, p, quiz).jogadores.map((x) => x.nome), p.ranking.map((x) => x.nome));
  // numa pergunta que não é a última, tudo segue como antes
  const antes = sala({ A: [[0, 1000]], B: [[1, 1000]] });
  assert.ok(!J.finalPendente(antes) && J.visaoPlacar(antes, J.calcular(antes), quiz).vivo);
});
caso('ranking final: top 5 com os prêmios em todas as telas', () => {
  const premiado = { ...quiz, premios: [500, 400, 300, 200, 200] };
  const nomes = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const s = sala(Object.fromEntries(nomes.map((n, i) => [n, [[0, 1000 + i * 1000]]])), { fase: 'podio' });
  const p = J.calcular(s);
  const placar = J.visaoPlacar(s, p, premiado);
  assert.deepStrictEqual(placar.ranking.map((x) => [x.nome, x.posicao]), [['A', 1], ['B', 2], ['C', 3], ['D', 4], ['E', 5]]);
  assert.deepStrictEqual(placar.premios, [500, 400, 300, 200, 200]);
  assert.strictEqual(placar.podio, undefined);
  const g = J.visaoJogador(s, p, s.jogadores['tok-G-000000'], premiado);
  assert.strictEqual(g.voce.posicao, 7);
  assert.strictEqual(g.ranking.length, 5);
  assert.deepStrictEqual(J.premiosValidos(['500', -1, 'x', 200]), [500, 200]);
  assert.deepStrictEqual(J.premiosValidos(undefined), []);
  assert.deepStrictEqual(J.visaoPlacar(s, p, quiz).premios, []);
});
caso('planilhas: uma linha por resposta, e nomes nunca viram fórmula no Excel', () => {
  const s = sala({ Ana: [[0, 4000], [1, 5000]], Bia: [[1, 3000], null] });
  s.jogadores['tok-Ana-000000'].nome = '-Ana';
  const respostas = J.csv(s, 'respostas').csv.split('\r\n');
  assert.strictEqual(respostas.length, 1 + 2 * 2);
  assert.ok(respostas.some((l) => l.includes('"\'-Ana"')));
  assert.strictEqual(J.csv(s, 'ranking').csv.split('\r\n').length, 3);
  const porPergunta = J.csv(s, 'perguntas').csv.split('\r\n');
  assert.strictEqual(porPergunta.length, 3);
  assert.ok(porPergunta[1].includes('"50%"'));
});

console.log('Avanço automático');
caso('a sala nasce no automático; top 5 depois das perguntas 4, 8 e 11 (e 4, 8 e 12 com uma reserva)', () => {
  assert.strictEqual(J.novaSala(quiz, 'TESTE').automatico, true);
  const rodadas = (n) => Array.from({ length: n }, (_, r) => r).filter((r) => J.rodadaDeRanking(r, n));
  assert.deepStrictEqual(rodadas(12), [3, 7, 10]);
  assert.deepStrictEqual(rodadas(13), [3, 7, 11]);
  assert.deepStrictEqual(rodadas(5), [3]);
});
caso('o que vem depois do resultado: top 5, próxima pergunta ou ranking final', () => {
  const s = sala({ A: [[0, 1000], [1, 1000], [2, 1000], [3, 1000]] });   // 4 de 5 perguntas jogadas
  assert.strictEqual(J.proximoPasso(s), 'ranking');
  s.top5Feito = 3;
  assert.strictEqual(J.proximoPasso(s), 'pergunta');
  s.top5Feito = -1; s.rankingVisivel = true;
  assert.strictEqual(J.proximoPasso(s), 'pergunta');
  s.rodada = 4;
  assert.strictEqual(J.proximoPasso(s), 'podio');
  s.fase = 'pergunta';
  assert.strictEqual(J.proximoPasso(s), null);
});
caso('cópia tirada no resultado da última pergunta volta sem pausa, esperando a revelação', () => {
  const s = sala({ A: [[0, 1000], [1, 1000], [2, 1000], [3, 1000], [0, 1000]] });
  const r = J.salaDeCopia(JSON.parse(JSON.stringify(J.copiaDe(s))));
  assert.ok(r.sala && r.sala.fase === 'resultado' && !r.sala.pausadaEm && J.finalPendente(r.sala));
});
caso('cópia no meio da contagem do resultado volta pausada, com o tempo que faltava', () => {
  const s = sala({ A: [[0, 1000]] });
  s.proximaEm = Date.now() + 6000;
  const c = J.copiaDe(s);
  c.salvaEm = s.proximaEm - 6000;
  const r = J.salaDeCopia(JSON.parse(JSON.stringify(c)));
  assert.ok(r.sala && r.sala.automatico && r.sala.pausadaEm);
  assert.ok(Math.abs(r.sala.restante - 6000) < 50);
  c.automatico = false;
  const manual = J.salaDeCopia(JSON.parse(JSON.stringify(c)));
  assert.strictEqual(manual.sala.pausadaEm, null);
  assert.strictEqual(manual.sala.automatico, false);
  const visao = J.visaoPlacar(s, J.calcular(s), quiz);
  assert.strictEqual(visao.proximoPasso, 'pergunta');
  assert.strictEqual(visao.proximaEm, s.proximaEm);
});

console.log(`\nRegras: ${casos} casos conferidos, tudo certo.`);
