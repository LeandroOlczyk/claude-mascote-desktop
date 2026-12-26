# Quem chama e tarefa pronta (0.1.6)
Tipo: nova funcionalidade      Tamanho: M      Cartão: não
Situação: prévia aprovada pelo dono, com o mínimo de 5 minutos.
## Situação atual (o que acontece / o que falta)
- O balão do pedido não diz de que projeto ele é. Com várias conversas abertas, o usuário precisa procurar a janela.
- Com duas conversas esperando, só a mais recente aparece, e nada diz que há outra.
- O fim de uma tarefa longa é um confete de 3 s: quem saiu da frente do PC não fica sabendo.
- `project` é a última pasta do `cwd` de cada evento, e o `cwd` muda quando o Claude entra numa subpasta (visto nesta conversa: `src-tauri`, `src`, `x64`).
## Comportamento esperado
- **Nome do projeto:** o balão de um pedido diz de que projeto ele é. Vale a pasta em que a conversa começou, não a subpasta do momento.
- **Quantas esperam:** com mais de uma conversa esperando, o balão diz "E mais 1 conversa esperando" (ou 2, 3...). O clique resolve uma por vez.
- **Tarefa pronta:** um turno longo que termina deixa uma bandeirinha ao lado do pet, parada, e o balão diz quanto levou. Ela fica, mesmo com o pet
  dormindo ou trabalhando em outra conversa, até o clique (que traz a janela) ou um pedido novo naquela conversa.
## Telas e partes afetadas
Balão, canvas do pet, máquina de estados, catálogo, simulador, `docs/INSTALAR.md`.
## Critérios de aceite
- [x] CA-1 O balão da lâmpada mostra o projeto da conversa que pede; sem projeto conhecido, só a frase. Nome comprido não quebra o balão.
- [x] CA-2 O nome é o da pasta em que a conversa começou, mesmo que o Claude entre em outra pasta; o clique procura a janela por ele.
- [x] CA-3 Com N conversas esperando (N > 1), o balão diz quantas são além da mostrada; pedidos de ajudantes contam como a conversa deles; as já vistas não contam.
- [x] CA-4 Turno com o tempo mínimo ou mais finca a bandeirinha e diz a duração ("12 min", "1 h 05 min"); abaixo dele, nada muda.
- [x] CA-5 A bandeirinha fica até o clique ou até a conversa voltar a trabalhar, receber um pedido ou acabar; sobrevive ao sono e ao limite de 30 min da sessão.
- [x] CA-6 Com lâmpada e bandeirinha, o clique cuida primeiro da lâmpada. Com várias prontas, uma por clique.
- [x] CA-7 Com a bandeirinha à mostra, ou já vista, o lembrete "Estou esperando sua resposta" da mesma conversa não acende a lâmpada.
- [x] CA-8 Sem piscar nem pular: a bandeirinha sobe uma vez e fica parada. "Não perturbe" e balão desligado: ela aparece, sem balão.
- [x] CA-9 "Ver todas as animações", o simulador e o `INSTALAR.md` incluem as novidades.
- [x] CA-10 Verificação completa passa (tipos, testes, fmt, clippy) e o app de debug mostra o ciclo com eventos simulados.
## Tarefas
- T-1 prévia e aprovação do dono; T-2 nome fixo por conversa e contagem na máquina de estados; T-3 bandeirinha (máquina, arte, sprite);
  T-4 balão com nome e contagem; T-5 controller, catálogo e simulador; T-6 documentação, versão 0.1.6 e instalador.
## Resultado
- Verificação: tipos, 685 testes do app, 52 da arte e 212 do Rust, fmt e clippy sem avisos.
- App de debug com eventos simulados (mínimo reduzido a 15 s só no pacote de teste): nome, nome comprido, contagem, um clique por conversa, confete,
  bandeirinha subindo, parada, com outra conversa trabalhando e com a lâmpada, e o clique nela. As duas últimas correções da auditoria (aviso do app e
  demonstração interrompida) entraram depois e foram conferidas pelos testes automáticos.
- Sem prova ao vivo: o aviso "Abra a janela pela barra de tarefas" (no teste o mascote sempre achou uma janela) e os 5 minutos reais.
## Auditoria (independente, 2 rodadas): aprovada
- Corrigidos: a conta do tempo se perdia depois de 30 min sem eventos; a falha ao achar a janela mostrava o projeto errado e cortava o texto; a resposta
  ao clique podia cobrir um pedido novo ou sumir cedo; emoji no nome da pasta; `replyUntil` preso no aviso do app e na demonstração.
## Limites conhecidos
- Se o aviso de fim de um agente (`SubagentStop`) chegar depois do fim da resposta, ou não chegar, a tarefa conta como inacabada e não deixa a bandeirinha.
- A espera por uma aprovação no meio da tarefa entra na duração.
- O nome só é o da pasta inicial se o Claude Code mandar o `transcript_path` no formato atual; sem isso, vale a pasta do primeiro evento da conversa.
