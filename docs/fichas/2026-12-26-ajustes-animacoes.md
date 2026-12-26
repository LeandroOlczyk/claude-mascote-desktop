# Ajustes: animação que some, notebook no lugar das engrenagens, sem "quase dormindo"
Tipo: bug + melhoria      Tamanho: M      Cartão: não      Commit inicial: d07e430
## Situação atual (o que acontece / o que falta)
- Dormindo, o mascote não acorda quando o dono manda um prompt (relato do mesmo dia; mesma causa: a janela aberta não recebia eventos).
- Com o Claude trabalhando, o mascote às vezes fica parado ou dormindo.
- O dono não gostou das engrenagens (trabalhando, pensando, ajudantes) nem da animação "sonolento".
## Como reproduzir (bugs)
Abrir o ClaudePet duas vezes: o segundo não consegue a porta 47823 e fica na tela sem receber eventos.
Evidência em 26/12: o log mostra "escutando" às 13:27:35 e "Porta 47823 em uso" às 13:30:18; o processo aberto era o das 13:30:18
e ninguém escutava na porta (`curl` sem resposta).
Outras causas possíveis, achadas lendo a máquina de estados (não foram a deste caso): trabalho sem eventos virava ocioso no tempo de dormir
(1 a 30 min); SessionStart no meio do trabalho interrompia; PostToolUse não reativava uma sessão parada.
## Comportamento esperado
Um só ClaudePet aberto; animação de trabalho enquanto o Claude pensa ou roda ferramentas; notebook em vez de engrenagens; ocioso → dormindo direto.
## Critérios de aceite
- [x] CA-1 Abrir o app de novo não deixa um segundo aberto; se o primeiro estava oculto, ele volta a aparecer.
- [x] CA-2 Pensando/trabalhando sem eventos dura 15 min, seja qual for o "Minutos até dormir".
- [x] CA-3 SessionStart atrasado (até 3 s) ou de compactação automática não interrompe o trabalho; PostToolUse em sessão parada ou desconhecida mostra "pensando".
- [x] CA-4 Evento de encerramento atrasado (PostToolUse, PostToolUseFailure, PermissionDenied, SubagentStop; até 3 s após Stop, Interrupt ou SessionEnd) não deixa o mascote trabalhando.
- [x] CA-5 Trabalhando, pensando e ajudantes usam o notebook; nenhuma engrenagem no código ou na arte.
- [x] CA-6 "sonolento" não existe mais; ocioso vai direto para dormindo, e o "Tchau!" ainda aparece no fim da sessão.
- [x] CA-7 Dormindo, um prompt acorda o mascote: espreguiça e passa a pensar.
- [x] CA-8 Verificação completa passa (tipos, testes, fmt, clippy).
## Tarefas
- T-1 a T-3: feitas pelo orquestrador (`stateMachine.ts`, `single_instance.rs`, `gen-sprite.mjs`).
## Resultado
- Teste ao vivo (app de debug, porta 47999, 26/12): dormiu em 1 min; um UserPromptSubmit o acordou com "Lendo seu pedido..." e o notebook;
  a segunda abertura fechou sozinha e a primeira continuou. Reexibir o mascote oculto e o caso "aberto como administrador" só por leitura.
- Auditoria: reprovada no 1º ciclo (eventos atrasados e compactação prendiam "trabalhando"), aprovada no 2º. Achados tratados.
## Pendências
- Aceito: um PreToolUse que chegue depois do Interrupt deixa "trabalhando" até o próximo evento ou 15 min (raro).
