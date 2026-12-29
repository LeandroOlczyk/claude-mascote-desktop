# ClaudePet 0.1.11: frases do pet
Tipo: nova funcionalidade      Tamanho: M      Cartão: não
Ponto de partida: a 0.1.10, ainda sem commit (árvore `551364ce7218f0fc7f4e5a7dd25dc2fb54f42674`; `git diff 551364ce`)

## Situação atual
Pedido do dono: "Vamos dar mais personalidade para o Pet. Faça o pet soltar pequenas frases de incentivo as vezes. [...] E quando uma atividade for muito complexa, solte frases como [...]. Mas para não ficar enjoativo, as frases precisam ser ditas raramente." O pet só fala do trabalho do Claude. As 43 frases (7 do dono e 36 sugeridas) e a frequência foram aprovadas na conversa.

## Comportamento esperado
1. **Incentivo** (21 frases): no máximo uma a cada 3 horas, só com ele parado e acordado (há 45 s, para caber antes do sono de quem escolheu 1 minuto).
2. **Tarefa complexa** (22 frases): só na tarefa que passou de 15 minutos ou que tem 3 ajudantes ou mais ao mesmo tempo; uma por tarefa e duas por dia, com 1 hora ou mais entre elas. O tempo é o mesmo da bandeirinha: conta a espera por uma aprovação.
3. Uma frase só volta depois que todas as outras do grupo já apareceram, mesmo reiniciando o PC.
4. A frase não toma o lugar de um aviso (lâmpada, erro, desconectado, resposta a um clique, detalhes do mouse) e dá lugar a eles. Não aparece no "Não perturbe" nem com o balão desligado, e não vai para o leitor de tela.
5. A da tarefa complexa fica 7 s: os balões de trabalho, que mudam a cada ferramenta, esperam por ela. A de incentivo dá lugar ao trabalho que começa.

## Fora do escopo
Animação nova, opção no menu. Com o pet oculto ou atrás de uma tela cheia, uma frase pode sair sem ninguém ver, como já acontece com as manias.

## Como fica por dentro
- `quips.ts` (pura): as frases e as regras de quando soltar uma. Relógios, sorteio e memória injetados.
- `quipStore.ts`: a memória (frases ditas e quando) no `localStorage` do WebView.
- `stateMachine.ts`: `hardTasks()`, as tarefas em andamento que já se mostraram complexas.
- `controller.ts`: a cada segundo, diz às regras o que ele está fazendo e se o balão está livre.

## Critérios de aceite
- [x] CA-1 As 43 frases estão no pet como foram aprovadas, cada uma no seu grupo, e cabem inteiras no balão nos três tamanhos.
- [x] CA-2 Incentivo: no máximo uma a cada 3 h, só parado e acordado; vale também depois de reabrir o app.
- [x] CA-3 Tarefa complexa: mais de 15 min ou 3 ajudantes ou mais; uma por tarefa, duas por dia.
- [x] CA-4 Nenhuma frase se repete antes de todas as outras do grupo, mesmo depois de reabrir o app.
- [x] CA-5 Não cobre lâmpada, erro, desconectado, resposta a clique, aviso do app nem os detalhes do mouse; todos eles a substituem.
- [x] CA-6 Muda no "Não perturbe" e com o balão desligado, sem gastar a vez.
- [x] CA-7 Memória ilegível ou bloqueada não quebra o pet: ele segue, e o erro vai para o console.
- [x] CA-8 Verificação completa passa, teste no app de verdade com capturas e instalador 0.1.11 gerado.

## Tarefas
- T-1 `quips.ts`, `quipStore.ts`, `hardTasks()`, com testes.
- T-2 `controller.ts`, `presentation.ts`, `main.ts`, com testes.
- T-3 Documentação, versão 0.1.11, verificação, teste no app, auditoria e instalador.
