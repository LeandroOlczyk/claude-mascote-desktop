# Notebook que abre e fecha + cor do corpo no menu
Tipo: melhoria      Tamanho: M      Cartão: não      Commit inicial: 433d7c4 (mais as mudanças da 0.1.2, ainda sem commit)
## Situação atual (o que acontece / o que falta)
- O notebook surge e some de repente quando o trabalho começa e termina.
- O pet tem uma cor só: nos dois PCs do dono ele é igual.
## Comportamento esperado
Aprovado pelo dono na prévia ("Notebook e cores"; a sombra ficou de fora):
- O notebook abre em 3 quadros de 120 ms, com a tela apagada, e só depois mostra o texto; ao terminar, fecha do mesmo jeito.
- Menu **Cor**: Terracota (original), Azul, Verde, Lilás e Rosa. Vale na hora e fica salva.
## Critérios de aceite
- [x] CA-1 Entrar numa animação com notebook, vindo de uma sem, mostra os 3 quadros de abertura e depois o notebook aberto.
- [x] CA-2 Sair de uma animação com notebook para uma sem mostra os mesmos quadros ao contrário e o notebook some.
- [x] CA-3 Trocar entre animações com notebook (editor ↔ terminal) não abre nem fecha.
- [x] CA-4 Mudar de ideia no meio (voltar a trabalhar enquanto fecha) continua de onde estava; nunca sobra timer nem notebook na tela.
- [x] CA-5 Com movimento reduzido, ao arrastar, e ao trocar tamanho, cor ou personagem, a troca é direta, sem transição.
- [x] CA-6 O menu Cor tem as 5 opções com a marca na atual; a escolha vale na hora e sobrevive a reabrir o app.
- [x] CA-7 A cor muda o corpo, os ajudantes e os detalhes laranja dos objetos (linha do notebook, confete); o resto não muda. Terracota é a arte original.
- [x] CA-8 config.json sem `cor` ou com valor inválido usa terracota, sem perder as outras preferências.
- [x] CA-9 Verificação completa passa (tipos, testes, fmt, clippy).
## Telas e partes afetadas
`tools/gen-sprite.mjs`, `skins/_comum`, `src/` (propTransition, sprite, overlays, skin, palette, contracts, settingsApplier, main),
`src-tauri/src/` (color, config, tray), documentação, versão 0.1.3.
## Tarefas
- T-1 Notebook: arte da abertura, campo `abertura` em objetos.json e transição no sprite, com testes.
- T-2 Cor: enum e chave `cor` no Rust, submenu, validação e troca dos tons no frontend, com testes.
- T-3 Documentação, versão e instalador. (T-1 a T-3: orquestrador; auditoria: Plan, opus, high.)
## Resultado
- Teste ao vivo (app de debug, `cor: azul`): o notebook abriu e fechou em etapas, com o corpo, o ">" do terminal e o sorriso em azul.
  Depois, o dono instalou a 0.1.3 e aprovou: notebook, cor pelo menu, lâmpada calma, clique que a apaga e ícone novo.
- Auditoria aprovada, sem achado crítico, alto ou médio. Corrigidos: movimento reduzido ligado no meio da transição, teste que compara
  as cores do Rust com as do frontend, testes próprios do `propTransition.ts`.
- Ícone do app (pedido do dono depois da 0.1.3 pronta): os arquivos de `src-tauri/icons` ainda eram do pet antigo, porque `tauri icon`
  era um passo à parte. Agora `npm run gen:sprite` gera os dois, e o instalador avisa o Windows para renovar o cache de ícones.
## Pendências
- Aceito: clicar no pet durante o trabalho toca o pulo, que não tem notebook; ele fecha e reabre.
- O ícone da bandeja e o do app continuam em terracota.
