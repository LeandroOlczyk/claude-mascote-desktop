# ClaudePet 0.1.9: andamento da tarefa
Tipo: nova funcionalidade      Tamanho: M      Cartão: não
Commit inicial: `77e7a71`

## Situação atual
O Claude divide as tarefas maiores numa lista de passos, e os avisos dela já chegam ao pet, que os ignora. Quem olha para o pet sabe o que ele faz agora, mas não quanto falta.

## Comportamento esperado
Pedido do dono, sobre a simulação: "Pode criar os 3, mas deixe configurável no menu, para que o usuário possa selecionar qual visualização prefere, ou se prefere não ver." A arte é a da simulação.

1. **Embaixo dos pés**, enquanto uma tarefa com passos anda:
   - **Blocos** (padrão): um bloco por passo; cheio é feito, claro é o atual, cinza é o que falta. Com mais de 15 passos não cabe um bloco para cada: vira uma barra lisa.
   - **Contagem**: o passo atual e o total ("2/3").
   - **Porcentagem**: a barra e o número, contando os passos feitos.
   - **Não mostrar**: nada, nem no balão, e o pet volta para a altura de antes.
2. **No menu**, "Andamento da tarefa" com as quatro opções. A escolha vale na hora e fica gravada. Sem uma tarefa com passos no momento, ele mostra um exemplo por alguns segundos, com um balão dizendo o que é.
3. **No balão do mouse parado em cima**: "Passo 2 de 3", junto do tamanho da conversa.
4. **O número é honesto**:
   - Só aparece se o Claude fez uma lista, com dois passos ou mais, e só na tarefa em que ele mexeu nela. Um pedido novo esconde a lista antiga.
   - Passos acrescentados no meio mudam o total.
   - Esperando o usuário, fica parado onde estava.
   - No fim, se não ficou passo por começar, enche durante a comemoração e some. Se ficou, só some.
   - Com mais de uma conversa, mostra a do pedido mais recente, sem alternar entre elas. No balão, o passo só aparece quando ele fala dessa mesma conversa.
   - Os passos de um ajudante não contam.

## De onde vem o número
Do `PreToolUse` das ferramentas de lista: `mcp__ccd_turn__update_plan` (aplicativo do Claude), `TaskCreate`/`TaskUpdate` e `TodoWrite` (terminal). No terminal, segundo a documentação, os modelos novos vêm sem essas ferramentas (ligam com `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`); sem lista, o pet não mostra nada.

## Fora do escopo
Mostrar o texto dos passos, estimar o tempo que falta e ligar a lista no terminal.

## Como fica por dentro
- `steps.rs`: lê só os estados dos passos, e só dessas ferramentas. O texto dos passos não sai do Rust nem vai para o log.
- `taskSteps.ts` (pura): a lista de cada conversa e as regras acima. `stateMachine.ts` diz qual aparece (`progress()`).
- `progressBar.ts` (pura): o desenho das três versões, em pixels da skin. O `sprite.ts` pinta, na cor do corpo.
- `layout.ts` reserva 9 pixels da skin embaixo do corpo, menos em "Não mostrar". `progress_style.rs` e `config.rs`: a chave `andamento`.
- Mexer na lista não é uma atividade: não troca a animação do que o Claude está fazendo.

## Critérios de aceite
- [x] CA-1 As três versões iguais às da simulação, na cor escolhida para o corpo, centradas embaixo dos pés e sem corte de 2 a 99 passos, nos três tamanhos e nos quatro cantos.
- [x] CA-2 "Andamento da tarefa" no menu, com quatro opções e a marca na escolhida; vale na hora, é gravada sem perder outras chaves, e valor inválido no arquivo vale "blocos".
- [x] CA-3 "Não mostrar": nada embaixo nem no balão, e o tamanho da janela é o da 0.1.8.
- [x] CA-4 Escolher uma versão sem tarefa em andamento mostra o exemplo e o aviso, e os dois somem sozinhos; abrir o app não mostra exemplo.
- [x] CA-5 Os três formatos de lista são lidos (lista inteira, avanço, feitos/começar, criar, atualizar, apagar); entrada malformada ou de outra ferramenta não quebra o evento nem muda o andamento.
- [x] CA-6 Pedido novo esconde a lista antiga; mexer nela a traz de volta; interrupção, erro, fim da conversa e desconexão escondem.
- [x] CA-7 No fim, enche e some com a comemoração se não ficou passo por começar; se ficou, só some.
- [x] CA-8 Com duas conversas trabalhando, não alterna; passos de ajudante não contam.
- [x] CA-9 O balão do mouse diz "Passo 2 de 3" com o tamanho da conversa, sem cortar nem passar da altura do balão.
- [x] CA-10 Mexer na lista não troca a animação nem o balão do que o Claude faz.
- [x] CA-11 Verificação completa passa, teste no app de verdade com capturas e instalador 0.1.9 gerado.

## Tarefas
- T-1 Rust: `steps.rs`, `server.rs`, `progress_style.rs`, `config.rs`, `tray.rs`.
- T-2 Regras: `taskSteps.ts`, `stateMachine.ts`, `messages.ts`, `hoverDetail.ts`.
- T-3 Desenho: `progressBar.ts`, `palette.ts`, `layout.ts`, `sprite.ts`.
- T-4 Ligação: `contracts.ts`, `settingsApplier.ts`, `controller.ts`, `main.ts`.
- T-5 `send-event.ps1`, documentação, versão 0.1.9, verificação, auditoria, teste no app e instalador.

## Resultado
- Verificação: tsc, 960 testes de tela, 72 da arte, 244 de Rust, fmt e clippy, tudo ok.
- Teste no app de verdade (build de teste, porta e pastas próprias), com 28 capturas: as quatro opções do menu, o exemplo, a tarefa do começo ao fim, lâmpada, interrupção, lista do aplicativo e do terminal, três tamanhos, canto superior e o balão do mouse. Nenhum erro no console.
- O teste mostrou que o aviso do exemplo continuava na tela depois de "Não mostrar": corrigido.
- Auditoria independente: aprovada, com seis achados (dois médios, quatro baixos), todos corrigidos com teste: a barra sumia com um ajudante calado por muito tempo; um passo criado com todos os outros feitos apagava a lista; notícia atrasada da lista antiga contava na nova; o exemplo podia ficar sem o balão que o explica; posições sem limite no aviso; uma frase do INSTALAR.md. A conferência das correções achou mais um caso raro (fechar um passo da tarefa que acabou juntava as duas listas), também corrigido com teste.
- Instalada no PC do dono por cima da 0.1.8: configurações e hooks iguais aos de antes. Com ela, a lista de passos de uma conversa real do aplicativo do Claude apareceu no pet (2 feitos, 1 atual, 1 por fazer). Não testado com uma lista real do terminal.
