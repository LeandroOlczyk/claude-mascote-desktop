# Ajudantes que ficam na tela, um por agente
Tipo: melhoria      Tamanho: M      Cartão: não      Commit inicial: 1689985
## Situação atual (o que acontece / o que falta)
- Os três pets pequenos são parte da pose "Chamando ajudantes": somem quando o Claude faz qualquer outra coisa e são sempre três.
- As ferramentas de um agente mudam a pose do pet principal, e o evento de um agente em segundo plano apaga a lâmpada de um pedido que não é dele.
## Comportamento esperado (aprovado na prévia: andando, cor mais clara)
- Um pet pequeno por agente: sai de trás do principal, anda até o lugar, trabalha, e no fim sorri, acena e volta.
- Quatro atividades: escrevendo e rodando comando (notebook), procurando (lupa) e pensando. Três lugares; o resto vira "+N".
- Chamados juntos, saem em fila. O principal mostra só o que ele mesmo faz; a lâmpada acende para um pedido de qualquer um, e só quem pediu (ou o usuário) a apaga.
## Critérios de aceite
- [x] CA-1 `SubagentStart` com `agent_id` traz um ajudante, que fica até o `SubagentStop` dele, mesmo com o Claude parado.
- [x] CA-2 A atividade do ajudante segue as ferramentas dele, com pelo menos 3 s em cada uma; elas não mudam a pose do principal.
- [x] CA-3 Quarto agente em diante: "+N" sobre o último lugar; quando um lugar vaga, o próximo entra.
- [x] CA-4 Chegada e saída andando, com aceno na saída; os ajudantes na cor do menu, num tom mais claro.
- [x] CA-5 Lâmpada: evento de um ajudante não apaga um pedido do Claude nem o de outro ajudante; o do próprio ajudante apaga o dele.
- [x] CA-6 Interromper, encerrar a sessão ou perder a ligação leva os ajudantes embora; sem sinal por 10 min, ele também vai (e volta se der sinal).
- [x] CA-7 Agente que não avisou o começo (os internos do Claude Code) não vira ajudante, não acorda o pet nem o põe para trabalhar depois do fim do turno.
- [x] CA-8 Com ajudante trabalhando o pet não dorme. "Não perturbe" e movimento reduzido: aparecem e somem no lugar, sem andar.
- [x] CA-9 Sem ajudantes não sobra timer; "Ver todas as animações" mostra três ajudantes na etapa deles.
- [x] CA-10 Verificação completa passa (tipos, testes, fmt, clippy) e o app de debug mostra o ciclo com eventos simulados.
## Tarefas
- T-1 `agent_id` no servidor e no contrato; T-2 `helpers.ts` (quem está trabalhando) e máquina de estados; T-3 arte em `_comum` e tom claro na paleta;
  T-4 `helperCrew.ts` (lugares, andar, acenar) e Sprite; T-5 controller, catálogo e simulador; T-6 documentação, versão 0.1.5 e instalador.
  (Orquestrador; auditoria: Plan, opus, high.)
## Resultado
- Conferido no Claude Code instalado (2.1.358): `agent_id` só vem nos eventos de dentro de um agente.
- Testes: 622 no Vitest, 51 na arte, 209 em Rust (3 ignorados), tipos, fmt e clippy.
- No app de debug, com eventos simulados: chegada em fila, atividades, "+2" e a troca de lugar, lâmpada do Claude e de um ajudante com os outros
  trabalhando, Claude parado com ajudantes, interrupção e saída. Com a 0.1.5 instalada e três agentes de verdade, o usuário confirmou que funcionou.
## Auditoria (Plan, opus, high)
- 1ª rodada, reprovada pelo CA-5: se um evento em paralelo (ou atrasado) do ajudante apagava o pedido, o lembrete acendia uma lâmpada que ele não
  apagava mais. Corrigido na causa (`isAnswer`) e no efeito (lâmpada sem dono); 7 testes falhavam antes da correção (`stateMachine.lamp.test.ts`).
- Corrigidos também: aviso do Claude engolido por um pedido já visto; ajudante sumia após 10 min esperando aprovação; fantasma quando o fim chega
  antes do começo; limite de quadros no LEIAME; falta da arte dos ajudantes agora vai para o log.
- 2ª rodada: aprovada, com 20 mil sequências aleatórias sem lâmpada presa nem ajudante esquecido. Corrigidos dois achados baixos (começo atrasado
  mudava a pose do principal; aviso de arte repetido no log). Aceitos: quem teve o pedido visto e morre sem avisar fica até 30 min; a lâmpada sem
  dono pode ser apagada por outro ajudante com o pedido ainda aberto.
