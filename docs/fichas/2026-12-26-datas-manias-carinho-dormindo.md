# ClaudePet 0.1.8: datas especiais, manias e carinho dormindo
Tipo: nova funcionalidade      Tamanho: M      Cartão: não
Commit inicial: `a9015c7`

## Situação atual
Parado, o mascote só toma café ou lê um livro. Dormindo, não reage ao carinho. Nada muda no Natal, na virada do ano nem no aniversário do dono.

## Comportamento esperado
Pedido do dono: "Pode colocar todas", sobre a prévia das divertidas (itens 4, 5 e 6). A arte é a da prévia.

1. **Datas especiais (item 4).**
   - De 1º a 25 de dezembro ele usa o gorro de Natal; em 31/12 e 1º/1, o chapéu de festa. O enfeite acompanha a cabeça e não tem movimento próprio.
   - Vale parado, trabalhando e dormindo. Com outra coisa na cabeça (lâmpada, antena, nuvem, susto, tomada, fones, borboleta), ele fica sem o enfeite e essa animação continua como é hoje. Dormindo, o enfeite toma o lugar da touca.
   - À meia-noite do dia 1º, fogos e "Feliz 2027!" (o ano que começa), uma vez só. Vale também se ele estiver dormindo. Se estiver trabalhando, espera ele parar, até 1 h.
   - No aniversário do dono, na primeira vez que ele estiver parado há meio minuto (cabe antes do sono de quem escolheu "1 minuto até dormir"): bolo, chapéu de festa, sopro da vela e "Feliz aniversário!". Uma vez no dia (reabrir o app no mesmo dia pode repetir).
   - A data é escolhida em "Meu aniversário", no menu, e fica só no config.json. O título do item mostra a data escolhida, e um balão confirma a escolha. Quem nasceu em 29/2 comemora em 28/2 nos anos comuns.
2. **Carinho dormindo (item 5).** O mesmo vai e vem do cursor: ele sorri sem acordar e solta um coração menor; o "Zzz" para enquanto isso.
3. **Manias (item 6).** Regar a plantinha, ouvir música de fones (sem som) e a visita de uma borboleta entram no rodízio do livro. As regras do rodízio não mudam: parado há 1 min, uma a cada 30 min, qualquer evento, clique ou arrasto encerra, nenhuma no "Não perturbe". Adormecer no meio de uma cena não a corta: ela acaba e aí ele dorme.
4. **"Ver todas as animações"** mostra também o gorro, o chapéu e a touca (o Natal deste ano já passou), e deixa as cenas com começo e fim tocarem até o fim.

## Fora do escopo
Menu de acessórios, sons, e outras datas. "Espreguiçar ao acordar" já existe.

## Como fica por dentro
- `costume.ts`: a fantasia (gorro, chapéu ou touca) é uma camada sobre o corpo. A animação `dormindo_noite` deixa de existir: vira `dormindo` com a touca.
- A posição da cabeça em cada quadro vem de um *slice* "cabeca" do Aseprite no sheet.json (`meta.slices`). Skin sem ele: o enfeite fica parado no ponto `cabeca`.
- As cenas longas têm um objeto do tamanho do quadro do corpo, em sincronia com ele. Skin sem a animação não mostra o objeto.

## Critérios de aceite
- [x] CA-1 Gorro de 1º a 25/12, chapéu em 31/12 e 1º/1, touca das 22 h às 6 h fora dessas datas e só dormindo; a troca acontece sozinha com o app aberto.
- [x] CA-2 Com lâmpada, antena, nuvem, exclamação, tomada, fones ou borboleta não há enfeite, e o que aparece é igual à 0.1.7.
- [x] CA-3 Em todas as animações em que aparece, o enfeite acompanha a cabeça em cada quadro e fica dentro do quadro do corpo; o tamanho da janela não muda.
- [x] CA-4 Fogos e "Feliz <ano>!" uma vez só (reabrir o app nessa hora pode repetir), na primeira hora do dia 1º/1, parado ou dormindo; nunca trabalhando, com lâmpada ou no "Não perturbe".
- [x] CA-5 Aniversário: uma vez no dia, depois de meio minuto parado, com qualquer "Minutos até dormir", mesmo com uma cena recente; 29/2 vale em 28/2 nos anos comuns; sem data escolhida, nada acontece.
- [x] CA-6 "Meu aniversário" no menu: 12 meses com os dias certos e "Nenhum"; a escolha vale na hora, é gravada sem perder outras chaves, aparece no título do item e é confirmada no balão. Valor inválido no arquivo vale como nenhum. A data não vai para o log.
- [x] CA-7 Os balões das duas cenas respeitam "Balão de fala" e "Não perturbe" e não cobrem um erro do app.
- [x] CA-8 Carinho dormindo: sorri, solta o coração menor, não acorda e volta a dormir com o mesmo enfeite ou touca.
- [x] CA-9 As manias se revezam sem repetir a anterior; o café continua a primeira da manhã; as cenas com começo e fim não recomeçam nem são cortadas no meio.
- [x] CA-10 Catálogo com 34 animações e 3 enfeites, todos com nome; substituta para skins que não as têm.
- [x] CA-11 Verificação completa passa (tipos, vitest, skin, fmt, clippy, cargo test), teste no app de verdade com capturas e instalador 0.1.8 gerado.

## Tarefas
- T-1 Arte: `tools/gen-sprite.mjs` (cenas, enfeites, slice da cabeça, folha sem quadros repetidos), `tools/skin-claude.test.mjs`.
- T-2 Enfeites: `costume.ts`, `calendar.ts`, `skin.ts` (slice), `sprite.ts`, `layout.ts`, `presentation.ts`.
- T-3 Aniversário no menu: `birthday.rs`, `config.rs`, `tray.rs`, `contracts.ts`, `settingsApplier.ts`.
- T-4 Manias, aniversário, meia-noite e carinho dormindo: `idleLife.ts`, `controller.ts`, `messages.ts`, `catalog.ts`, `stateMachine.ts`.
- T-5 Documentação, versão 0.1.8, verificação, auditoria, teste no app e instalador.

## Resultado
- Auditoria independente: reprovada na primeira rodada pelo CA-9 (o sono cortava uma mania ou o bolo no meio) e aprovada depois da correção. Os outros achados, médios e baixos, também foram corrigidos, com testes: o balão da festa e os avisos do app não somem quando ele adormece, e o pedido da lâmpada volta depois de um aviso.
- Verificação: tipos, 872 testes do frontend, 72 da skin, 237 do Rust, fmt e clippy.
- Teste no app de verdade, numa porta e em pastas próprias, com o relógio adiantado: menu do aniversário, bolo, gorro, lâmpada, carinho dormindo, touca, virada do ano e catálogo inteiro. Ele achou um defeito que os testes não pegavam, corrigido depois da auditoria: ao escolher a data de hoje, o "Anotado!" cobria os parabéns (o aviso agora sai antes da mudança).
