# CRM Challenge 2026

Gincana ao vivo do evento de fim de ano da Capgemini: 9 perguntas sobre CRM, IA e a CRM Release 2026, com ranking ao vivo e prêmios para os cinco primeiros colocados.
Os participantes jogam no navegador do PC, o placar aparece na tela compartilhada do Teams e o host comanda tudo por uma central privada.

- Não tem limite de participantes. O jogo foi testado com 150 jogadores ao mesmo tempo.
- Todo mundo vê o mesmo jogo no mesmo instante: a partida fica num lugar só, o servidor, e não em cada computador.
- O site inteiro tem menos de 1 MB e roda em qualquer navegador atualizado, sem instalar nada.
- Não precisa de banco de dados. A central do host guarda uma cópia da sala e devolve tudo se o servidor reiniciar.

## As três telas

| Endereço | Quem usa | Para quê |
| --- | --- | --- |
| `/play` | Participantes | Entrar com nome e mascote e responder às perguntas |
| `/scoreboard` | Todos, pela tela compartilhada | Código da sala, perguntas, porcentagens, ranking ao vivo e o ranking final com os cinco premiados |
| `/host` | Só o host, em outra janela | Criar a sala, começar o jogo, pausar se precisar, anular, revelar o ranking final e baixar as planilhas |

## Como colocar no ar (uma vez só)

1. **GitHub:** crie um repositório privado chamado `salesforce-challenge`. Na página dele, clique em **uploading an existing file**, arraste todos os arquivos desta pasta e clique em **Commit changes**.
2. **Render:** clique em **New** e depois em **Web Service**. Escolha o repositório `salesforce-challenge`.
3. Preencha assim:
   - **Language:** Node
   - **Region:** Virginia ou Ohio, as mais perto do Brasil
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** Free
4. **Senha do host:** em **Environment Variables**, adicione o nome `HOST_PASSWORD` e, no valor, a senha que você quiser, com 6 caracteres ou mais.
5. Clique no botão de criar o serviço e espere aparecer **Live**, o que leva de 3 a 5 minutos.
6. **Teste:** abra o endereço do site com `/host` no final, entre com a senha e crie uma sala. Numa janela anônima, abra o endereço com `/play` e entre na sala.

O Render dá 750 horas gratuitas por mês, somando todos os serviços gratuitos da conta. Antes do evento, confira em **Billing** se ainda sobram horas.

## No dia do evento

1. **Dez minutos antes,** abra `/host`, entre com a senha e crie a sala com o código que está no slide (por exemplo, `SFC26`). Isso também acorda o site: no plano gratuito, ele dorme depois de 15 minutos sem acesso e leva cerca de 1 minuto para acordar.
2. Clique em **Abrir o placar em outra janela** e deixe essa janela em tela cheia.
3. **Na hora da gincana,** cole no chat do Teams o link direto da sala, que fica na central com o botão **Copiar**. No Teams, compartilhe só a janela do placar.
4. Quando todos estiverem na sala, clique em **Começar o jogo**. Daí em diante o jogo anda sozinho: cada pergunta abre, o tempo corre, a resposta certa fica 6 segundos na tela e a próxima pergunta começa. O top 5 em tela cheia aparece depois das perguntas 4 e 8. Se precisar, use **Pausar** e **Retomar**, ou **Avançar agora** para não esperar a contagem.
5. **Depois da última pergunta,** o jogo para: o placar mostra a resposta certa e guarda o ranking. Quando quiser, clique em **Revelar o ranking final**. O placar mostra o top 5 com os prêmios, do 5º para o 1º, e cada jogador vê a própria posição.
6. **Depois,** baixe as planilhas (Respostas, Ranking e Acertos por pergunta) e feche a sala.

**Ranking ao vivo:** assim que a primeira pergunta termina, a lateral do placar passa a mostrar os 5 primeiros, cada um com o seu mascote. Quando uma pergunta termina, eles trocam de lugar na tela, os pontos sobem e aparece quanto cada um ganhou e quem subiu ou desceu. Durante a pergunta, o mascote de quem responde aparece ao lado da contagem, e quem está no top 5 ganha um ✓ ao responder. O ranking nunca mostra quem acertou antes de a pergunta acabar. Cada jogador também vê esse ranking na própria tela, depois de cada pergunta, com a sua linha destacada. Quem está fora do top 5 aparece logo abaixo da lista, com a sua posição. Assim dá para acompanhar sem olhar a tela compartilhada.

**Prêmios:** os cinco primeiros colocados são premiados. Os valores ficam no arquivo `perguntas.json`, no campo `premios` (hoje: R$ 500, R$ 400, R$ 300, R$ 200 e R$ 200). Eles aparecem no lobby, no placar e na tela de cada jogador, junto com o aviso "Os cinco primeiros colocados serão premiados".

Prefere passar as perguntas à mão? Na central, clique em **Desligar e passar as perguntas à mão**. Aí cada pergunta só começa quando você clicar.

Enquanto houver gente conectada, o site não dorme.

## Pontuação

- Acerto: 1.000 pontos.
- Velocidade: até 500 pontos a mais, caindo até zero no fim do tempo.
- Sequência: 150 pontos a mais por acerto, a partir do terceiro acerto seguido.
- Pergunta final: vale o dobro.
- Erro ou falta de resposta: zero, sem perder pontos.
- Desempate: mais acertos, depois o menor tempo somado nas respostas certas, depois a resposta mais rápida na pergunta final.

## Se algo der errado

| Situação | O que acontece |
| --- | --- |
| Um participante caiu ou recarregou a página | Volta sozinho, com o mesmo nome e os mesmos pontos |
| O servidor reiniciou | As telas mostram "Reconectando". A central do host recupera a sala e o jogo volta pausado, no ponto em que estava: é só clicar em **Retomar** |
| Uma pergunta deu problema | Clique em **Anular esta pergunta**. Se quiser, inclua uma pergunta reserva |
| Alguém entrou com um nome inadequado | O site já bloqueia os termos mais comuns. O host remove a pessoa pelo botão ✕ |

## Trocar as perguntas

As perguntas ficam no arquivo `perguntas.json`. No GitHub, abra o arquivo, clique no lápis, faça a troca e clique em **Commit changes**. O Render publica sozinho em cerca de 2 minutos. Não mexa nas perguntas no dia do evento.

Cada pergunta precisa de um texto, quatro opções, a letra da resposta certa (de A a D) e o tempo em segundos.

## Privacidade e marca

O jogo guarda só o nome de jogador e as respostas, para montar o placar e as planilhas. A sala é apagada quando o host a fecha ou, no máximo, 24 horas depois de criada.

Os mascotes são da Salesforce. Use o site só no evento interno.

## Para quem for mexer no código

- `server.js`: o servidor e os comandos do host.
- `jogo.js`: as regras, a pontuação, o que cada tela recebe e a cópia de segurança.
- `public/`: as três telas.
- `teste/regras.js` confere a pontuação e as regras com casos exatos: `node teste/regras.js`.
- `teste/carga.js` joga duas partidas completas com jogadores simulados, uma com o host passando as perguntas e outra no avanço automático, incluindo três reinicializações do servidor e a revelação do ranking final: `npm run teste` (150 jogadores) ou `node teste/carga.js 300`.
