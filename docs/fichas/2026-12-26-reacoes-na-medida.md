# Reações na medida: confete só em tarefa longa, tropeço só com falhas seguidas
Tipo: melhoria      Tamanho: P      Cartão: não      Commit inicial: 433d7c4 (mesma versão 0.1.2 do aviso discreto)
## Situação atual (o que acontece / o que falta)
- Toda resposta termina em pulo e confete, até a mais curta; toda falha de ferramenta faz tropeçar, embora falhar uma vez seja rotina.
## Comportamento esperado
Só o que é raro chama atenção: respostas curtas terminam em sorriso; uma ou duas falhas não mudam nada.
## Critérios de aceite
- [x] CA-1 Turno de 1 min ou mais, do último pedido ao fim, termina em `feliz`; abaixo disso, em `sorrir` (sem pulo nem confete).
- [x] CA-2 O tempo entre turnos (inclusive com a lâmpada de espera acesa) não conta; pedir permissão no meio não reinicia a conta.
- [x] CA-3 O tropeço e o "Ops" só aparecem a cada 3 falhas seguidas; um acerto, o fim do turno ou um pedido novo zera a conta.
- [x] CA-4 As outras falhas não mudam a animação nem o balão.
- [x] CA-5 Verificação completa passa.
## Resultado
- Auditoria: reprovada no 1º ciclo (contagens herdadas de um turno sem fim registrado; a 1ª falha trocava a animação), aprovada no 2º.
## Pendências
- Aceito (raro): um turno aberto por tarefa em segundo plano, depois de outro sem fim registrado, herda o início antigo e pode terminar em confete.
