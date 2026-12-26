# Visual "desconectado" + textos do balão mais simples
Tipo: melhoria      Tamanho: M      Cartão: não      Commit inicial: 15f4eea
## Situação atual (o que acontece / o que falta)
- Sem a ligação com o Claude Code, o pet parece só parado ou dormindo: não dá para saber que ele está surdo.
- O balão mostra comandos, nomes internos ("Usando mcp__...", "aprovação para usar AskUserQuestion") e erros em inglês.
## Comportamento esperado
- Desconectado: corpo cinza, parado, com uma tomada solta sobre a cabeça. Um balão diz o que fazer, some em 10 s e volta com um clique.
  Vale quando o servidor local não subiu ou quando o settings.json não tem os hooks na porta do app. Estar sem eventos não conta:
  não há como distinguir de um Claude parado.
- Balão com frases simples; o único detalhe é o nome do arquivo ou da pasta do projeto.
## Critérios de aceite
- [x] CA-1 Servidor fora do ar ou hooks ausentes (ou em outra porta) → `desconectado`; o motivo aparece uma vez e a cada clique.
- [x] CA-2 A ligação volta sozinha em até ~10 s depois de os hooks voltarem, e na hora com "Reinstalar hooks" (a frase dele continua visível).
- [x] CA-3 Um evento do Claude prova que há ligação: o pet volta ao normal enquanto aquela sessão mandar eventos.
- [x] CA-4 settings.json ilegível ou inválido não muda o que está na tela e vai para o log uma vez só, sem o conteúdo. O arquivo só é lido.
- [x] CA-5 Desconectado não dorme, não pula, não olha o cursor e não muda ao ser arrastado.
- [x] CA-6 Nenhum balão mostra comando, padrão de busca, endereço, nome interno de ferramenta ou texto de erro do Claude Code.
- [x] CA-7 Pergunta do Claude (AskUserQuestion) → "Tenho uma pergunta para você", e o lembrete que chega depois não troca a frase.
- [x] CA-8 "Ver todas as animações" mostra nomes simples e inclui o desconectado.
- [x] CA-9 Verificação completa passa (tipos, testes, fmt, clippy).
## Tarefas
- T-1 `connection.rs` + leitura dos hooks + comando/evento; T-2 estado `desconectado` na máquina, controller e arte;
  T-3 `messages.ts` e rótulos do catálogo; T-4 documentação, versão 0.1.4 e instalador. (Orquestrador; auditoria: Plan, opus, high.)
## Resultado
- Testes: 541 no Vitest, 51 na arte, 208 em Rust (3 ignorados), tipos, fmt e clippy.
- No app de debug, com um settings.json de teste: cinza com o aviso → evento o deixa azul → fim da sessão volta ao cinza → hooks de volta,
  cor de novo em 9 s com um aceno. Porta ocupada: cinza, "Feche o ClaudePet e abra de novo". O lembrete não trocou "Tenho uma pergunta para você".
- Repetido depois das correções. Nessa vez alguém clicou em "Reinstalar hooks" no pet de teste: ele gravou só no settings.json de teste, e o
  "Pronto! Reabra o Claude Code..." ficou no balão depois da volta da cor (CA-2). O settings.json real não mudou (hooks na 47823).
## Auditoria (Plan, opus, high): aprovada
- Corrigidos: "Reinstalar hooks" sem servidor dizia "Pronto!"; resposta da partida podia vencer um aviso mais novo; uma leitura no meio de uma
  gravação derrubava a ligação (agora são duas seguidas); reinstalar não gravava a porta no config.json; frase de `oauth_org_not_allowed`;
  descrição das capabilities; número de testes ignorados no CONTEXTO.
- Aceito: se o fim de um pedido se perder, o lembrete `idle_prompt` mantém a frase antiga (exige perder dois eventos; o CA-7 pede que não troque).
