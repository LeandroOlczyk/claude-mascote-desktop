# README com botão de download
Tipo: melhoria      Tamanho: P      Cartão: não

## Situação atual
O repositório não tem README. Para baixar o instalador é preciso achar a Release certa, e o nome do arquivo muda a cada versão.

## Comportamento esperado
Um README em português, para quem não programa, que explica o que o ClaudePet faz, com imagens dele, e um botão que baixa o instalador da última versão publicada.

## Critérios de aceite
- [x] CA-1 `README.md` explica o que é, como funciona, o que cada reação quer dizer, o que dá para fazer, como instalar, a privacidade e por onde começar no código; tudo confere com o app e com `docs/INSTALAR.md`.
- [x] CA-2 As imagens vêm da arte da skin `claude`, têm texto alternativo e ficam legíveis nos temas claro e escuro.
- [x] CA-3 O botão aponta para `releases/latest/download/ClaudePet-instalador.exe`, e o fluxo do GitHub anexa o instalador com esse nome. O README diz que é preciso estar logado (repositório privado).
- [x] CA-4 `docs/INSTALAR.md` e `docs/CONTEXTO.md` acompanham a mudança; todos os links do README para o repositório existem.

## Limites
- A Release sai em rascunho e o dono a publica: o botão só entrega versões publicadas.
- A 0.1.8 foi gerada antes do nome fixo: nela, o arquivo `ClaudePet-instalador.exe` é anexado à mão, uma vez.

## Resultado
- Auditoria independente: aprovada. O achado médio (a 0.1.8 precisa do anexo manual) está nos limites acima; os baixos foram corrigidos no README.
- Conferido numa prévia local nos temas claro e escuro. O fluxo do GitHub com o nome fixo só roda na próxima versão; o comando que troca o nome foi testado à parte.
