# Como fazer uma skin para o ClaudePet

Uma skin é uma pasta com três arquivos. Para instalar, copie a pasta para `%APPDATA%\ClaudePet\skins\<nome>` e escolha o personagem no menu da bandeja (ou no botão direito do mascote).

```
%APPDATA%\ClaudePet\skins\meu-bicho\
  skin.json    # o manifesto (abaixo)
  sheet.json   # exportado do Aseprite
  sheet.png    # exportado do Aseprite
```

- O nome da pasta segue `^[a-z0-9][a-z0-9_-]{0,39}$`. Pastas que começam com `_` são reservadas (como `_comum`) e não aparecem como personagem.
- Se existir uma skin com o mesmo nome no instalador e em `%APPDATA%`, vale a do usuário.
- Limites: 1 MB por JSON e 8 MB para o PNG. Links simbólicos e junções são recusados.
- A skin `claude` (em `skins/claude`) é gerada por `npm run gen:sprite` (`tools/gen-sprite.mjs`) e serve de exemplo.

## skin.json

```json
{
  "nome": "Meu bicho",
  "quadro": [48, 48],
  "escala": 3,
  "fps": 8,
  "cabeca": [24, 26],
  "mao": [38, 33],
  "tags": { "ocioso": "idle", "trabalhando": "work", "alerta": "alert", "dormindo": "sleep", "feliz": "happy" }
}
```

- `quadro`: largura e altura de um quadro do corpo, em pixels.
- `escala` (opcional): tamanho sugerido; o que vale é o escolhido na bandeja (2×, 3× ou 4×).
- `fps`: velocidade dos quadros que não têm `duration` no `sheet.json`.
- `cabeca`: o topo da cabeça, no centro, onde ficam a lâmpada, o "Zzz", a antena etc.
- `mao`: a mão que segura o notebook (terminal e editor), a lupa e os papéis.
- Os dois pontos são `[x, y]` em pixels do quadro, a partir do canto superior esquerdo, e precisam estar dentro do quadro.
- `tags`: animação lógica → nome da tag no Aseprite.

## Cores

O menu **Cor** troca três tons exatos da arte pelos da cor escolhida: `#D97757` (corpo), `#B5573A` (sombra) e `#E4A089` (ajudantes). Se quiser que a sua skin acompanhe o menu, use os dois primeiros no corpo; com outras cores, ela fica sempre como você desenhou (só os ajudantes e os detalhes laranja dos objetos mudam).

## Exportar do Aseprite

`File > Export Sprite Sheet`, aba Layout: *Sheet Type* qualquer; aba Output: marque **JSON Data** com formato **Array**, **Meta: Tags** (e **Meta: Slices**, se fizer o da cabeça, abaixo) e salve como `sheet.json`; o PNG deve se chamar `sheet.png` (o nome em `meta.image` é ignorado). Cada animação é uma tag, e a `duration` de cada quadro (em ms) vale. Quadros parados com duração longa (500 a 1500 ms) gastam menos CPU. Tags com 4 a 8 quadros ficam bem.

Na aba Sprite/Borders, deixe **desmarcados** *Trim Sprite*, *Trim Cels*, *Border Padding*, *Spacing* e *Inner Padding*: o mascote usa o retângulo `frame` de cada quadro como está, e com o corte automático os quadros ficariam desalinhados.

**A cabeça em cada quadro (opcional):** crie um *slice* chamado `cabeca`, de 1×1, no meio do topo da cabeça, e ajuste-o nos quadros em que ela se mexe. O gorro de Natal, o chapéu de festa e a touca o acompanham. Sem ele, os enfeites ficam parados no ponto `cabeca` do skin.json (10 px mais baixo quando ele dorme).

Limites para o app aceitar a skin: quadro de até 256×256, imagem de até 4096×4096, `duration` de pelo menos 16 ms e `fps` de 1 a 60.

## Animações

Obrigatórias: `ocioso`, `trabalhando`, `alerta`, `dormindo`, `feliz`.

As outras são opcionais. Quando faltam, o mascote usa a mais próxima:

| Animação | Quando | Se faltar, usa |
|---|---|---|
| pensando, martelando, escrevendo, investigando, internet, ajudantes, organizando | prompt, Bash (**martelando é o Bash**), Edit/Write (escrevendo), Read/Grep (investigando), web, subagentes, compactação | trabalhando |
| acender | quando o Claude passa a precisar de você, antes de `alerta` | alerta |
| tropeco, erro, susto | três falhas de ferramenta seguidas, falha do Claude, interrupção | alerta |
| sorrir | fim de uma resposta curta (`feliz`, com confete, fica para as de 1 minuto ou mais) | feliz |
| acenar, tchau | início e fim da sessão | feliz |
| espreguicar, olhar_esquerda, olhar_direita | acordar; cursor perto, de um lado | ocioso |
| pendurado | enquanto o usuário arrasta o mascote | susto |
| pulo | clique no corpo | feliz |
| carinho | cursor indo e voltando em cima dele | sorrir |
| carinho_dormindo | o mesmo, com ele dormindo | dormindo |
| cafe, lendo, plantinha, fones, borboleta | de vez em quando, parado (café só de manhã) | ocioso |
| aniversario, meia_noite | no aniversário escolhido no menu; na virada do ano | ocioso |
| desconectado | sem ligação com o Claude Code (na skin `claude`, corpo cinza e murcho) | ocioso |

## Objetos (`skins/_comum`)

Terminal (martelando, o Bash), editor (escrevendo, trabalhando, pensando e ajudantes), lupa, antena, papéis, lâmpada, "Zzz", confete, fumaça, nuvem, exclamação, tomada, coração, caneca e livro são desenhados uma vez em `skins/_comum` e valem para todas as skins. O desenho do **corpo não deve conter esses objetos**: a lâmpada aparece sobre a `cabeca`; lupa, papéis e caneca, na `mao`; o notebook do terminal e do editor e o livro são posicionados pela `mao`, mas ficam à frente do corpo.

A caneca acompanha os 6 quadros de `cafe` da skin `claude`. As cenas (`carinho_dormindo`, `plantinha`, `fones`, `borboleta`, `aniversario` e `meia_noite`) têm um objeto do tamanho do quadro do corpo, que anda junto com ele quadro a quadro: ele só aparece se a sua skin tiver a animação, e então ela deve ter os mesmos quadros e durações da `claude`.

- `_comum/sheet.png` + `sheet.json` (Aseprite): uma tag por objeto, 1 a 6 quadros (as dos ajudantes, até 9) de no máximo 24×24 (cada objeto pode ter o seu tamanho). Os das cenas são maiores.
- `_comum/objetos.json`: `{ "<animação lógica>": [ { "tag": "terminal", "ponto": "mao", "deslocamento": [dx, dy] } ] }`, com `ponto` igual a `"cabeca"` ou `"mao"`.
- `"abertura": "<tag>"` (opcional): quadros, do mesmo tamanho do objeto, que tocam quando ele entra em cena e, ao contrário, quando sai. É como o notebook abre e fecha; objetos com a mesma abertura trocam entre si sem fechar.
- Convenção: a âncora do objeto é o **centro da base do quadro do objeto** (`x = largura / 2`, `y = altura`). Ela fica em `ponto + deslocamento`, em pixels da skin antes da escala, relativos ao canto superior esquerdo do quadro do corpo. Mantenha os objetos dentro do quadro do corpo.

### Enfeites

Gorro de Natal (1º a 25 de dezembro), chapéu de festa (31 de dezembro e 1º de janeiro) e touca (dormindo, das 22 h às 6 h) são as tags `gorro`, `chapeu` e `touca` de `_comum/sheet.png`, com um quadro cada, fora do `objetos.json`. Ficam entre o corpo e os objetos, e saem quando já há algo na cabeça (lâmpada, antena, nuvem, exclamação, tomada, fones e borboleta).

### Ajudantes

Cada agente que o Claude chama vira um pet pequeno ao lado do mascote, igual em todas as skins. A arte dele também fica em `_comum/sheet.png` (24×24, com os pés 2 px acima da base) e não entra no `objetos.json`: `ajudante_indo_esquerda`, `ajudante_indo_direita`, `ajudante_acenando`, `ajudante_abrindo` (o notebook), `ajudante_escrevendo`, `ajudante_comando`, `ajudante_procurando`, `ajudante_pensando` e `ajudantes_extras` (9 quadros, de "+1" a "+9"). Sem essas tags, os ajudantes não aparecem.

### Bandeirinha de tarefa pronta

Também é igual em todas as skins e fica em `_comum/sheet.png`, fora do `objetos.json`: `bandeira` (parada) e `bandeira_subindo` (toca uma vez, antes dela), com quadros do mesmo tamanho. Ela é desenhada atrás do corpo, encostada no canto inferior esquerdo do quadro dele: deixe livres os 9 px da esquerda, do meio para baixo.

## Testar

1. Depois de copiar a pasta, **feche o ClaudePet (bandeja > Sair) e abra de novo**: a lista de personagens do menu é montada quando o app abre.
2. Escolha o personagem em bandeja > **Personagem**. Se algo estiver errado na skin, o mascote volta para o Claude e o balão diz o motivo (ex.: falta a tag de `ocioso`). Rodando em desenvolvimento (`npm run tauri dev`), o detalhe completo aparece no console.
3. Menu da bandeja > **Ver todas as animações**: toca cada animação por cerca de 2 s (as cenas, até o fim) e mostra os enfeites, com o nome no balão (clique no mascote para parar). Confira os objetos nos pontos `cabeca` e `mao`, o 2×, o 3× e o 4×.
