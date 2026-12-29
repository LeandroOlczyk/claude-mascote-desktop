# ClaudePet 0.1.10: balão perto do pet
Tipo: melhoria      Tamanho: M      Cartão: não
Commit inicial: `e346409`

## Situação atual
Pedido do dono, com uma captura: "Preciso de um ajuste no balão de fala, ele parece muito distante do pet, e da a impressão de estar desconectado do campo de imagem."

O balão fica a 10 px do topo da área de desenho, que reserva espaço em cima da cabeça para a lâmpada, a antena e os chapéus. Quase sempre não há nada ali: a cabeça começa na linha 26 das 48, e sobra um vão de 78 px no tamanho 3×. O rabinho aponta para a direita da cabeça e, nos balões curtos ("Opa!"), bate no canto arredondado.

## Comportamento esperado
1. O balão encosta no que está desenhado: na cabeça, quando não há nada em cima dela; na lâmpada, no chapéu ou no "Zzz", quando há. Nunca cobre nada.
2. O rabinho aponta para o meio do corpo, e o balão curto fica centrado sobre ele. O comprido encosta na borda da janela, como hoje.
3. O balão não sobe e desce com os quadros de uma animação. Se a animação muda com ele aberto (um pulo, a lâmpada), ele desliza até o lugar novo; com movimento reduzido, vai direto. Com os detalhes do mouse abertos, ele só se afasta, para não ir e voltar a cada ferramenta enquanto é lido; o balão seguinte volta a encostar.
4. Nos cantos de cima, com o balão embaixo, vale o mesmo: sem o andamento da tarefa na tela, ele sobe até os pés.

## Fora do escopo
Tamanho da janela, texto e tempo dos balões.

## Como fica por dentro
- `hitmask.ts`: cada máscara diz também de que linha a que linha o quadro tem desenho (`rows`). Agora há máscara de todos os objetos.
- `bubbleSpot.ts` (pura): junta as linhas de tudo que está em cena e diz quanto o balão pode entrar no canvas.
- `sprite.ts`: junta o que está em cena (todos os quadros da animação, o enfeite, os objetos, a bandeirinha, os ajudantes e o andamento) e avisa quando o lugar muda.
- `bubble.ts` passa o lugar ao CSS em variáveis; `style.css` posiciona.

## Critérios de aceite
- [x] CA-1 Sem nada em cima da cabeça, a ponta do rabinho fica a menos de 10 px dela no tamanho 3×.
- [x] CA-2 O balão não cobre nada do que está desenhado, em nenhuma das animações, com ou sem enfeite, bandeirinha, ajudantes e o "+N".
- [x] CA-3 O rabinho aponta para o meio do corpo nos três tamanhos e nos quatro cantos; o balão, curto ou comprido, fica inteiro dentro da janela.
- [x] CA-4 Numa mesma animação o balão não se mexe; mudando de animação, desliza (com os detalhes do mouse, só para longe); com movimento reduzido, não desliza.
- [x] CA-5 Nos cantos de cima, o balão encosta nos pés ou no andamento da tarefa, sem o cobrir.
- [x] CA-6 Se o WebView não deixar ler os pixels, o balão fica à altura da 0.1.9, fora da área de desenho.
- [x] CA-7 Verificação completa passa, teste no app de verdade com capturas e instalador 0.1.10 gerado.

## Tarefas
- T-1 `hitmask.ts`, `bubbleSpot.ts`, `sprite.ts`, com testes.
- T-2 `bubble.ts`, `main.ts`, `style.css`.
- T-3 Documentação, versão 0.1.10, verificação, teste no app, auditoria e instalador.
