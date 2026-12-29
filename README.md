<div align="center">

<img src="docs/img/capa.png" width="600" alt="O ClaudePet lendo, digitando no notebook, com uma lâmpada acesa, comemorando e dormindo de touca">

# ClaudePet

**Um bichinho em pixel art que fica no canto da tela e mostra o que o Claude Code está fazendo.**

<a href="https://github.com/LeandroOlczyk/claude-mascote-desktop/releases/latest/download/ClaudePet-instalador.exe"><img src="docs/img/baixar.svg" height="64" alt="Baixar para Windows"></a>

Windows 10 ou 11, 64 bits · não precisa ser administrador

</div>

> **Repositório privado:** o botão só funciona no navegador em que você está logado no GitHub com uma conta que tem acesso a ele; sem isso, o GitHub mostra "Page not found".

## Como funciona

1. **O Claude Code avisa.** A cada passo (recebeu um pedido, abriu um arquivo, precisa de você, terminou), ele manda um aviso para o ClaudePet. Quem liga os dois é o instalador.
2. **O ClaudePet entende.** Ele recebe os avisos dentro do seu computador e decide o que mostrar. Um pedido que espera você vem sempre antes do resto.
3. **O bichinho reage.** A animação muda e, quando vale a pena, um balão conta em uma frase o que está acontecendo.

Ele foi feito para informar sem distrair: nada fica piscando, os balões do dia a dia somem sozinhos (o de um pedido fica até você responder) e o clique do mouse atravessa a janela, menos em cima dele.

## O que cada reação quer dizer

| | O que está acontecendo |
|:---:|---|
| <img src="docs/img/trabalhando.png" width="96" alt="Com um notebook"> | **Notebook claro:** o Claude está pensando ou editando arquivos. |
| <img src="docs/img/terminal.png" width="96" alt="Com um notebook de tela preta"> | **Notebook de tela preta:** está rodando um comando. |
| <img src="docs/img/procurando.png" width="96" alt="Com uma lupa"> | **Lupa:** está lendo ou procurando nos arquivos. |
| <img src="docs/img/internet.png" width="96" alt="Com uma antena na cabeça"> | **Antena:** está pesquisando na internet. |
| <img src="docs/img/lampada.png" width="96" alt="Com uma lâmpada acesa"> | **Lâmpada acesa:** o Claude precisa de você. O balão diz em qual projeto; um clique apaga a lâmpada e traz a janela certa. |
| <img src="docs/img/pronto.png" width="96" alt="Comemorando com confete"> | **Confete:** terminou uma tarefa de 1 minuto ou mais. Nas curtas, ele só sorri. |
| <img src="docs/img/erro.png" width="96" alt="Tonto, com uma nuvem de tempestade"> | **Nuvem:** algo deu errado no Claude. |
| <img src="docs/img/dormindo.png" width="96" alt="Dormindo"> | **Dormindo:** está parado há alguns minutos, ou a última conversa foi encerrada. Um pedido novo o acorda. |
| <img src="docs/img/desligado.png" width="96" alt="Cinza, com uma tomada solta"> | **Cinza, com a tomada solta:** ele está desligado do Claude Code. Um clique diz o que fazer. |

<img src="docs/img/ajudantes.png" width="240" alt="Três bichinhos pequenos trabalhando ao lado do ClaudePet">

**Bichinhos pequenos** são os ajudantes que o Claude chama, um para cada agente. Eles trabalham ao lado dele e vão embora quando terminam. Cabem três; um "+2" quer dizer que há mais dois.

<img src="docs/img/andamento.png" width="432" alt="O andamento da tarefa embaixo do ClaudePet, em blocos, em contagem e em porcentagem">

**O andamento da tarefa** aparece embaixo dos pés dele quando o Claude divide o trabalho em passos. Você escolhe no menu: blocos, contagem ("2/3"), porcentagem ou não mostrar.

Em tarefas de 5 minutos ou mais, uma **bandeirinha quadriculada** fica ao lado dele até você ver o resultado. O balão diz quanto tempo levou e quantos tokens gastou.

## O que você pode fazer

| Faça isto | O que acontece |
|---|---|
| Um clique | Ele repete a última mensagem ou traz a janela que está esperando você. |
| Dois cliques, com ele dormindo | Ele acorda. |
| Parar o mouse em cima dele | O balão mostra o que ele está fazendo, há quanto tempo, em que passo está e o tamanho da conversa. |
| Passar o mouse de um lado para o outro | É um carinho: ele solta um coração, até dormindo. |
| Segurar e arrastar | Muda de lugar. Perto de um canto da tela, ele gruda. |
| Botão direito | Abre o menu: cor, tamanho, canto, andamento da tarefa, "Não perturbe", seu aniversário e outros. |

<img src="docs/img/cores.png" width="480" alt="O ClaudePet nas cinco cores: terracota, azul, verde, lilás e rosa">

<img src="docs/img/carinho.png" width="192" alt="Ganhando carinho acordado e dormindo, com um coração">

## Vida própria

Quando está parado, de vez em quando ele toma um café, lê, rega a plantinha, ouve música ou recebe a visita de uma borboleta.

Bem de vez em quando, ele também solta uma frase: um incentivo ("Gosto de trabalhar com você.") ou, no meio de uma tarefa complicada, uma reclamação ("Isso não estava na descrição da vaga..."). São no máximo um incentivo a cada 3 horas e duas reclamações por dia.

<img src="docs/img/manias.png" width="480" alt="Tomando café, lendo, regando a plantinha, ouvindo música e com uma borboleta na cabeça">

Nas datas especiais, ele se arruma: gorro no Natal, chapéu e fogos na virada do ano e um bolo no seu aniversário.

<img src="docs/img/datas.png" width="384" alt="De gorro de Natal, de chapéu de festa, com fogos e com um bolo de aniversário">

## Instalar

Antes, tenha o Claude Code instalado neste computador.

1. Clique em **Baixar para Windows**, no começo desta página, e abra o arquivo.
2. Se aparecer **"O Windows protegeu o computador"**, clique em **Mais informações** e em **Executar assim mesmo**. O aviso aparece porque o instalador não é assinado.
3. Siga as telas até o fim e abra uma conversa nova no Claude Code.

O instalador já faz a ligação com o Claude Code. Para atualizar, é só instalar a versão nova por cima.

O guia completo, com todos os itens do menu, como desinstalar e problemas comuns, está em [docs/INSTALAR.md](docs/INSTALAR.md).

## Privacidade

- Os avisos do Claude Code chegam por um endereço que só existe dentro do seu computador (`127.0.0.1`). O ClaudePet não envia nada para a internet.
- Para contar os tokens, ele aproveita só os números de uso do arquivo da conversa. O texto não é guardado nem mostrado.
- Para receber os avisos, o instalador acrescenta as entradas dele em `~/.claude/settings.json`, depois de guardar uma cópia de segurança. O desinstalador tira só essas entradas.
- Suas configurações e um registro de erros ficam em `%APPDATA%\ClaudePet`.

## Para quem vai mexer no código

Feito com [Tauri 2](https://tauri.app) (Rust) e TypeScript. Para compilar, é preciso ter Node, Rust e as ferramentas de C++ da Microsoft; quem só usa o app não precisa de nada disso.

```powershell
npm install
npm run tauri dev     # abre em modo de desenvolvimento
npm test              # testes do front-end e da arte
npm run tauri build   # gera o instalador
```

| Onde | O que tem |
|---|---|
| [src/](src) | A tela: estados, animações e balão |
| [src-tauri/](src-tauri) | A parte do Windows: avisos, janela, menu e instalador |
| [skins/](skins) | A arte, e [como criar outro personagem](skins/LEIAME.md) |
| [docs/CONTEXTO.md](docs/CONTEXTO.md) | As decisões e as regras do projeto |
| [docs/INSTALAR.md](docs/INSTALAR.md#para-o-dono-publicar-uma-versão-nova) | Como publicar uma versão nova |

---

Projeto pessoal, sem vínculo com a Anthropic.
