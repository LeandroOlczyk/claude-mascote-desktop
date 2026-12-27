# Instalar o ClaudePet

O ClaudePet é um mascote em pixel art que fica na tela e reage ao que o Claude Code está fazendo: pensa, trabalha, termina, dorme.

## Antes de começar

- Windows 10 ou 11, 64 bits.
- Internet na primeira instalação. Se o Windows não tiver o WebView2, o instalador baixa sozinho.
- Claude Code instalado. Se você instalar o Claude Code depois, abra o ClaudePet, clique com o botão direito no mascote e escolha **Reinstalar hooks do Claude Code**.

Não precisa ser administrador.

## Baixar

1. Entre no repositório do ClaudePet no GitHub. Ele é privado: você precisa estar logado na conta que tem acesso.
2. Clique no botão **Baixar para Windows**, no começo da página.

Para baixar uma versão específica, clique em **Releases** (lado direito da página), escolha a versão, abra **Assets** e clique em `ClaudePet-instalador.exe` (até a 0.1.8, o nome traz a versão: `ClaudePet_<versão>_x64-setup.exe`).

## Instalar

1. Dê dois cliques no arquivo baixado.
2. Se aparecer **"O Windows protegeu o computador"**: clique em **Mais informações** e depois em **Executar assim mesmo**. O aviso aparece porque o instalador não é assinado. É normal.
3. Siga as telas até o fim.
4. Na última tela, deixe marcado para abrir o ClaudePet e clique em **Concluir**. Se quiser, marque também **Criar atalho na área de trabalho**.

O instalador faz tudo isto sozinho:

- Copia o app para a sua pasta de programas.
- Cria o atalho **ClaudePet** no menu Iniciar.
- Liga o mascote ao Claude Code, no arquivo `~/.claude/settings.json` (pasta `.claude` do seu usuário). Antes de mexer, ele guarda uma cópia de segurança. As 5 cópias mais recentes ficam guardadas.
- Oferece abrir o mascote.

Na primeira vez que abrir, o ClaudePet pergunta se você quer que ele abra junto com o Windows. Você pode mudar isso depois no menu.

Se não conseguir ligar ao Claude Code, o instalador avisa e termina mesmo assim. Depois, abra o ClaudePet e use **Reinstalar hooks do Claude Code** no menu.

## Usar

- **Um clique** no mascote: ele dá um pulinho e repete a última mensagem. Com a lâmpada acesa (o Claude esperando você), o clique apaga a lâmpada e traz para a frente a janela do Claude que está esperando. Ela só volta a acender com um pedido novo.
- **O nome em cima da frase**: é o projeto (a pasta) da conversa que está chamando. "E mais 1 conversa esperando" quer dizer que há outra: cada clique traz a janela de uma.
- **Bandeirinha quadriculada**: uma tarefa de 5 minutos ou mais acabou, e o balão diz quanto levou e quantos tokens gastou. Ela fica ali até você clicar (o clique traz a janela) ou fazer um pedido novo naquela conversa.
- **Dois cliques** com ele dormindo: ele acorda.
- **Cinza, com uma tomada solta**: ele está desligado do Claude Code. Um clique mostra o que fazer.
- **Pets pequenos ao lado dele**: são os ajudantes que o Claude chamou, um para cada agente. Eles trabalham ali e vão embora quando terminam. Um "+2" quer dizer que há mais dois que não couberam.
- **Andamento da tarefa**: quando o Claude divide o trabalho numa lista de passos, uma barra embaixo dos pés dele mostra quanto falta. Ela conta passos, não tempo: o último pode demorar mais que os outros. Se o Claude acrescentar passos, a barra se ajusta. Sem lista (pedidos rápidos, por exemplo), nada aparece. Com mais de uma conversa, vale a do seu pedido mais recente.
- **Parar o mouse em cima dele**: o balão conta o que ele está fazendo, há quanto tempo, em que passo está e o tamanho da conversa. Some quando o mouse sai.
- **Carinho**: passe o mouse de um lado para o outro em cima dele, sem apertar o botão. Ele fecha os olhos e solta um coração. Dormindo, ele sorri sem acordar.
- **Manias**: às vezes, quando está parado, ele toma um café (de manhã), lê um livro, rega a plantinha, ouve música (sem som) ou recebe a visita de uma borboleta. À noite, dorme de touca.
- **Datas especiais**: gorro de Natal de 1º a 25 de dezembro; chapéu de festa em 31 de dezembro e 1º de janeiro, com fogos à meia-noite; e bolo no seu aniversário, se você disser a data no menu.
- **Arrastar**: segure o mascote e solte onde quiser. Perto de um canto da tela, ele gruda.
- **Botão direito** no mascote (ou no ícone dele, perto do relógio): abre o menu.

Para contar os tokens, o ClaudePet lê os números de uso no arquivo em que o próprio Claude Code grava a conversa, no seu computador. O texto da conversa não é guardado, mostrado nem enviado a lugar nenhum. A conta da tarefa é só do que foi novo: ela não inclui o que o Claude releu da conversa.

Itens do menu:

- **Personagem**: troca o mascote.
- **Cor**: muda a cor do mascote (terracota, azul, verde, lilás ou rosa). Boa para diferenciar dois computadores.
- **Tamanho**: aumenta ou diminui.
- **Canto**: escolhe o canto da tela.
- **Minutos até dormir**: quanto tempo parado até ele dormir.
- **Andamento da tarefa**: como mostrar quanto falta: **Blocos** (um por passo: cheio é feito, claro é o atual, cinza é o que falta), **Contagem (2/3)**, **Porcentagem (33%)** ou **Não mostrar**. Ao escolher, ele mostra um exemplo (ou a própria tarefa, se houver uma em andamento).
- **Meu aniversário**: escolha o mês e o dia para ganhar um bolo na data. Ela fica só no seu computador; **Nenhum** apaga.
- **Balão de fala**: liga ou desliga os balões.
- **Não perturbe**: o mascote fica quieto.
- **Iniciar com o Windows**: marcado, o ClaudePet abre sozinho quando você liga o computador.
- **Ver todas as animações**: mostra o que ele sabe fazer e os enfeites, em qualquer época do ano. Leva quase dois minutos; um clique nele para.
- **Reinstalar hooks do Claude Code**: liga o mascote ao Claude Code de novo.
- **Ocultar mascote** / **Mostrar mascote**: esconde ou mostra.
- **Sair**: fecha o ClaudePet.

## Atualizar

1. Baixe o instalador da versão nova (veja **Baixar**).
2. Execute por cima da versão antiga. Não precisa desinstalar antes.
3. Se aparecer a tela **Já instalado**, deixe a opção que já vem marcada e clique em **Próximo**. A janela de desinstalação da versão antiga pode aparecer por um instante: é normal.

Suas configurações, seus personagens, os hooks e a escolha do **Iniciar com o Windows** continuam como estavam.

## Reinstalar depois de formatar o computador

1. Instale o Claude Code.
2. Baixe e instale o ClaudePet (veja **Baixar** e **Instalar**).

Suas configurações antigas ficam em `%APPDATA%\ClaudePet`. Se você tiver copiado essa pasta antes de formatar, coloque-a de volta no mesmo lugar.

## Desinstalar

1. Abra **Configurações**, depois **Aplicativos**, depois **Aplicativos instalados**.
2. Procure **ClaudePet** e clique em **Desinstalar**.

O desinstalador fecha o mascote, tira só as entradas dele do Claude Code e desliga o **Iniciar com o Windows**.

Ele **mantém** a pasta `%APPDATA%\ClaudePet` (suas configurações e personagens), mesmo que você marque **Remover dados do programa** (essa caixa só apaga dados internos do app). Para apagar também:

1. Aperte as teclas **Windows + R**.
2. Digite `%APPDATA%` e aperte **Enter**.
3. Apague a pasta **ClaudePet**.

## Problemas comuns

**O mascote ficou cinza, com uma tomada solta em cima.**
Ele está desligado do Claude Code. Clique nele: o balão diz o que fazer.

- Se o balão falar em **Reinstalar hooks do Claude Code**: clique com o botão direito no mascote, escolha esse item e abra uma nova conversa no Claude Code. Ele volta à cor normal sozinho.
- Se o balão pedir para fechar e abrir o ClaudePet: outro programa pode estar usando a porta dele. Feche pelo menu (**Sair**) e abra de novo. Se continuar, reinicie o computador.

**O mascote está com a cor normal, mas não reage ao Claude Code.**
Clique com o botão direito no mascote e escolha **Reinstalar hooks do Claude Code**. Depois abra uma nova conversa no Claude Code.

**Desliguei o ClaudePet nos aplicativos de inicialização do Windows, mas o menu continua com "Iniciar com o Windows" marcado.**
O Windows guarda essa escolha num lugar separado, que o ClaudePet não lê. Para ligar ou desligar, prefira o item **Iniciar com o Windows** do menu do mascote.

**Quero ver o que deu errado.**
Abra o arquivo `%APPDATA%\ClaudePet\claudepet.log` (cole esse caminho na barra de endereços do Explorador de Arquivos). Mostre o conteúdo a quem cuida do projeto.

## Para o dono: publicar uma versão nova

1. Escolha o número novo, por exemplo `0.2.0`.
2. Troque a versão nestes 3 arquivos, sempre para o mesmo número:
   - `src-tauri/tauri.conf.json` (campo `version`): é esta que vale para o instalador.
   - `src-tauri/Cargo.toml` (campo `version`).
   - `package.json` (campo `version`).
3. Faça o commit e envie para o GitHub.
4. Crie a tag com `v` na frente e envie:
   ```
   git tag v0.2.0
   git push origin v0.2.0
   ```
5. No GitHub, abra a aba **Actions** e acompanhe o fluxo **Instalador**. Leva alguns minutos. Se a tag não for igual à versão do `tauri.conf.json`, ele para e diz o que trocar.
6. Quando ficar verde, abra **Releases**. A versão aparece como **rascunho**, com o instalador anexado.
7. Confira, clique em **Edit** e depois em **Publish release**. O botão **Baixar para Windows** do README passa a entregar esta versão; enquanto ela é rascunho, ele entrega a anterior.

Para só testar o instalador sem publicar: em **Actions**, escolha **Instalador**, clique em **Run workflow** e baixe o arquivo em **Artifacts**, no fim da execução.
