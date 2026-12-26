# Aviso discreto: lâmpada sem piscar, pet parado e clique que encerra
Tipo: melhoria      Tamanho: M      Cartão: não      Commit inicial: 433d7c4
## Situação atual (o que acontece / o que falta)
- Quando o Claude espera o dono, a lâmpada pisca rápido e o pet pula sem parar: distrai da leitura das opções.
- O clique no pet traz a janela que espera, mas não encerra a agitação.
## Comportamento esperado
A lâmpada se acende uma vez e fica acesa, com o pet parado. Um clique no pet apaga a lâmpada (e continua trazendo a janela).
## Critérios de aceite
- [x] CA-1 A lâmpada não pisca (um quadro só) e o corpo não pula nem agita os braços em `alerta`.
- [x] CA-2 A lâmpada se acende uma vez por espera (`acender`): eventos repetidos com ela acesa não repetem a intro.
- [x] CA-3 Um clique apaga a lâmpada e esconde o balão; o duplo clique não vira pulo; a janela que espera ainda é trazida.
- [x] CA-4 Depois do clique, a Notification do mesmo pedido não a reacende; um pedido novo reacende; a resposta volta a mostrar o trabalho.
- [x] CA-5 Com duas sessões esperando, o clique apaga só a da frente.
- [x] CA-6 Se a janela não é achada, o aviso some sozinho.
- [x] CA-7 Verificação completa passa (tipos, testes, fmt, clippy).
## Tarefas
- T-1 `stateMachine.ts` (`acknowledge`) e `controller.ts`; T-2 arte em `gen-sprite.mjs`; T-3 documentação — feitas pelo orquestrador.
## Resultado
- Teste ao vivo (app de debug, 35 capturas em ~8 s): a lâmpada acendeu uma vez e a imagem ficou idêntica, exceto pela piscada dos olhos.
  O clique com o mouse foi confirmado pelo dono na 0.1.3 instalada.
- Auditoria aprovada; os 4 achados médios e o do SubagentStop foram corrigidos, com testes.
## Pendências
- Aceito (raro): clique → fim de outra ferramenta em paralelo → lembrete atrasado do mesmo pedido reacende a lâmpada.
- Skins de terceiros sem `acender` e com `alerta` de mais de 4 quadros mostram a lâmpada reacendendo uma vez na entrada.
