# ClaudePet 0.1.7: tokens da tarefa, mouse, carinho e vida própria
Tipo: nova funcionalidade      Tamanho: M      Cartão: não
Commit inicial: `8fc5191`

## Situação atual
O balão de tarefa pronta diz só quanto tempo levou. Para saber o que o Claude está fazendo é preciso esperar o próximo balão. O mascote não reage ao cursor em cima dele, e parado só respira e olha para o cursor.

## Comportamento esperado
Pedido do dono: "Pode adicionar os itens 2, 4, 8 e 9". Os itens 2 e 4 seguem as opções marcadas na prévia; 8 e 9 são desenhados no estilo do mascote.

1. **Gasto da tarefa (item 2).** O balão de tarefa pronta (o do fim e o do clique na bandeirinha) ganha a linha pequena "Usou 85 mil tokens".
   - Conta só os tokens novos (entrada nova + cache gravado + saída), do pedido do usuário ao fim da tarefa, com os ajudantes. A releitura da conversa não entra: ela inflaria o número.
   - Outras tarefas prontas continuam ditas: "Usou 85 mil tokens. E mais 1 tarefa pronta".
   - Sem conseguir contar, o balão fica como hoje.
2. **Detalhes ao passar o mouse (item 4).** Com o cursor parado em cima do mascote, o balão mostra o projeto, o que ele faz e há quanto tempo, e o tamanho da conversa ("Conversa: 250 mil tokens"). Some quando o cursor sai.
   - Vale com o balão desligado (é um pedido do usuário); no "Não perturbe", não.
   - Um pedido do Claude (lâmpada) ou um erro que chegue toma o lugar dos detalhes. Clicar, arrastar ou fazer carinho os fecha até o cursor sair.
3. **Carinho (item 8).** Passar o cursor de um lado para o outro em cima dele, sem apertar o botão: ele fecha os olhos e solta um coração, uma vez. Não vale dormindo, com a lâmpada, com erro, desconectado, sendo arrastado nem no catálogo.
4. **Vida própria, bem rara (item 9).** Parado há 1 minuto, uma cena curta (20 s): café, na primeira da manhã (5 h às 11 h), ou um livro. No máximo uma a cada 30 min; qualquer evento ou clique a encerra; nenhuma no "Não perturbe". Dormindo entre 22 h e 6 h, usa uma touca (parada na cabeça, só acompanha a respiração).

## Fora do escopo
Aviso de conversa cheia, menu de acessórios (gorro, óculos) e os itens 3, 5, 6 e 7: o dono não pediu.

## Privacidade e segurança
- O Rust lê o arquivo da conversa que o próprio Claude Code grava (`transcript_path` do hook). Só números saem dele: nem texto, nem o caminho, vão para o frontend ou para o log.
- O caminho vem de fora (qualquer programa local pode falar com o servidor): só é aceito um `.jsonl` dentro da pasta `projects` do Claude Code, conferido no texto antes de tocar no disco (um caminho de rede não pode ser aberto) e de novo depois de resolver os links.
- A leitura é de trás para frente, para no começo da tarefa e tem limite de bytes. Roda fora da thread do servidor e da principal.

## Critérios de aceite
- [x] CA-1 O balão do fim de uma tarefa longa e o do clique na bandeirinha dizem os tokens novos da tarefa (com os ajudantes, sem contar duas vezes a mesma resposta); sem contagem, ficam como antes.
- [x] CA-2 A chegada da contagem não reinicia a animação, não corta uma intro e não reabre um balão que outro já substituiu.
- [x] CA-3 Números em português: "menos de mil", "85 mil", "1 milhão", "1,2 milhão de", "5,3 milhões de"; o balão continua em até 4 linhas.
- [x] CA-4 Só um `.jsonl` dentro de `projects` é lido: caminhos relativos, com `..`, de rede, de outra pasta, de outra extensão ou por link que sai da pasta são recusados. Nenhum caminho nem conteúdo vai para o frontend ou o log.
- [x] CA-5 A leitura para no começo da tarefa, respeita o limite de bytes e aguenta linhas quebradas, enormes e um arquivo que ainda está sendo escrito.
- [x] CA-6 O cursor parado em cima do mascote mostra os detalhes; ao sair, somem; passar por cima sem parar não mostra nada.
- [x] CA-7 Os detalhes acompanham o que muda (atividade e tempo); lâmpada e erro tomam o lugar deles; clique, arrasto e carinho os fecham até o cursor sair; "Não perturbe" os cala; o balão da lâmpada nunca é apagado por eles.
- [x] CA-8 O vai e vem do cursor em cima dele toca o carinho uma vez, com pausa antes do próximo; passar reto, tremer pouco ou arrastar não tocam; não vale nos estados excluídos.
- [x] CA-9 Café, livro e touca seguem os horários e a raridade acima, e qualquer evento, clique ou arrasto encerra a cena.
- [x] CA-10 Catálogo com 29 animações, todas com nome, arte dentro do quadro e substituta para skins que não as têm.
- [x] CA-11 Verificação completa passa (tipos, vitest, skin, fmt, clippy, cargo test), teste no app de verdade com capturas e instalador 0.1.7 gerado.

## Tarefas
- T-1 Rust: `usage.rs` (caminho validado, leitura de trás para frente, soma), `server.rs` guarda o caminho, comandos `task_tokens` e `conversation_tokens`.
- T-2 Tarefa com começo e tokens: `stateMachine.ts`, `readyTasks.ts`, `messages.ts`, `controller.ts`, `backend.ts`, `contracts.ts`.
- T-3 Mouse parado e carinho: `interaction.ts`, `pointerBinding.ts`, `controller.ts`, `stateMachine.ts` (`detail`).
- T-4 Vida própria: `idleLife.ts`, `presentation.ts`, `controller.ts`.
- T-5 Arte: `tools/gen-sprite.mjs` (carinho, café, livro, touca), `skin.ts`, `catalog.ts`, teste da skin.
- T-6 Documentação, versão 0.1.7, verificação, auditoria, teste no app e instalador.

## Resultado
- Auditoria independente: aprovada (nenhum achado crítico ou alto). Os 7 achados médios e baixos foram corrigidos, com testes.
- Verificação: tipos, 793 testes do frontend, 60 da skin, 232 do Rust, fmt e clippy.
- Teste no app de verdade, numa porta e em pastas próprias: a conta de tokens bateu com uma conta independente em Python numa conversa de 38 MB com 46 ajudantes (até 4 s no build de teste, fora da tela).
- Os movimentos do cursor entraram pelo mesmo evento que o Rust envia; o gesto com a mão, no app instalado, é do dono.
