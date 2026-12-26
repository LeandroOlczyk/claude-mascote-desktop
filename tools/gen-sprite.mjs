// Gera a arte do ClaudePet por código: skins/claude/{sheet.png,sheet.json,skin.json},
// skins/_comum/{sheet.png,sheet.json,objetos.json} e tools/icon.png.
// Node puro, sem dependências. A saída é sempre a mesma (determinística).
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PASTA_SKIN = join(RAIZ, 'skins', 'claude');
const PASTA_COMUM = join(RAIZ, 'skins', '_comum');
const CAMINHO_ICONE = join(RAIZ, 'tools', 'icon.png');

const TAMANHO = 48;
const TAMANHO_ICONE = 1024;

// ---------- Paleta (fixa e curta) ----------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
// CORPO, SOMBRA e CORPO_CLARO (os ajudantes) são trocados pela cor escolhida no menu (src/palette.ts):
// mudar aqui exige mudar lá.
const CORPO = hex('#D97757');
const SOMBRA = hex('#B5573A');
const CORPO_CLARO = hex('#E4A089');
const CONTORNO = hex('#3A1F14');
const OLHO = hex('#140D0B');
const BRANCO = hex('#FFFFFF');
const AMARELO = hex('#F7D154');
const CINZA = hex('#9AA0A6');
const CINZA_CLARO = hex('#D2D6DA');
const MARROM = hex('#8B5A2B');
const VERMELHO = hex('#E5484D');
const AZUL_NOITE = hex('#4A62A8');
const VERDE = hex('#5B9A4A');
const ROSA = hex('#F2A6B3');
const AGUA = hex('#7FB7E6');
// Sem ligação com o Claude Code, o corpo perde a cor (e por isso não segue a do menu).
const CORPO_DESLIGADO = hex('#A7ABB0');
const TELA_APAGADA = hex('#2B3036');

// ---------- Canvas RGBA ----------
// O corpo (CHAO, ALTURA_CORPO) é o único que se inclina; nos objetos `inclinacao` fica em 0.
const CHAO = 45;
const ALTURA_CORPO = 19;

function criarCanvas(w, h) {
  return { w, h, dados: new Uint8Array(w * h * 4), dx: 0, dy: 0, inclinacao: 0 };
}

function gravarPixel(c, x, y, cor) {
  if (x < 0 || y < 0 || x >= c.w || y >= c.h) return;
  c.dados.set([...cor, 255], (y * c.w + x) * 4);
}

const opaco = (c, x, y) => x >= 0 && y >= 0 && x < c.w && y < c.h && c.dados[(y * c.w + x) * 4 + 3] > 0;

// Todo desenho é deslocado por (dx, dy) e inclinado: a linha y anda `inclinacao` px no topo do corpo e 0 no chão.
function pixel(c, x, y, cor) {
  const inclina = Math.round((c.inclinacao * (CHAO - y)) / ALTURA_CORPO);
  gravarPixel(c, x + c.dx + inclina, y + c.dy, cor);
}

const corEm = (cor, x, y) => (typeof cor === 'function' ? cor(x, y) : cor);

function retangulo(c, x0, y0, x1, y1, cor) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) pixel(c, x, y, corEm(cor, x, y));
}

function circulo(c, cx, cy, raio, cor) {
  for (let y = cy - raio; y <= cy + raio; y++) {
    for (let x = cx - raio; x <= cx + raio; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= raio * raio + raio) pixel(c, x, y, cor);
    }
  }
}

function pontos(c, lista, cor, [ox, oy] = [0, 0]) {
  for (const [x, y] of lista) pixel(c, x + ox, y + oy, cor);
}

const VIZINHOS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// Contorno escuro de 1 px em volta de tudo o que já foi desenhado.
function contornar(c) {
  const bordas = [];
  for (let y = 0; y < c.h; y++) {
    for (let x = 0; x < c.w; x++) {
      if (!opaco(c, x, y) && VIZINHOS.some(([a, b]) => opaco(c, x + a, y + b))) bordas.push([x, y]);
    }
  }
  for (const [x, y] of bordas) gravarPixel(c, x, y, CONTORNO);
}

function trocarCor(c, de, para) {
  for (let i = 0; i < c.dados.length; i += 4) {
    if (c.dados[i + 3] > 0 && de.every((canal, k) => c.dados[i + k] === canal)) c.dados.set(para, i);
  }
}

// ---------- Corpo do personagem ----------
// Bloco laranja chapado, sem contorno, como o mascote que aparece ao criar um projeto no Claude Code:
// retângulo mais largo que alto (22×15 px), olhos pretos no alto, um bracinho de cada lado e quatro perninhas.
// Não tem boca: as expressões só mudam os olhos e a pose.
const CORPO_X0 = 13;
const CORPO_X1 = 34;
const CORPO_TOPO = 26;
const CORPO_BASE = 40;
const COMPRIMENTO_PERNA = 5;
const PERNAS_X = [CORPO_X0, CORPO_X0 + 6, CORPO_X1 - 7, CORPO_X1 - 1];
const OLHOS_X = [CORPO_X0 + 3, CORPO_X1 - 4];
const ESPELHO = CORPO_X0 + CORPO_X1; // x' = ESPELHO - x troca esquerda e direita

// [comprimento, deslocamento horizontal] de cada uma das quatro pernas.
const perna = (comprimento, deslocamento = 0) => [comprimento, deslocamento];
const POSES_PERNAS = {
  parado: [perna(5), perna(5), perna(5), perna(5)],
  passoA: [perna(3, 1), perna(5), perna(3, 1), perna(5)],
  passoB: [perna(5), perna(3, 1), perna(5), perna(3, 1)],
  abertas: [perna(5, -1), perna(5, -1), perna(5, 1), perna(5, 1)],
  curtas: [perna(3), perna(3), perna(3), perna(3)],
  encolhidas: [perna(1), perna(1), perna(1), perna(1)],
  pendurado1: [perna(7, -1), perna(6, -1), perna(7, -1), perna(6, -1)],
  pendurado2: [perna(6, 1), perna(7, 1), perna(6, 1), perna(7, 1)],
};

// Formas do braço direito: retângulos [x0, y0, x1, y1] relativos ao ombro (borda direita do corpo, 5 px abaixo do topo).
// O esquerdo é o espelho.
const BRACOS = {
  baixo: [[0, 0, 3, 4]],
  deitado: [[0, 0, 3, 2]],
  frente: [[0, 2, 3, 6]],
  meio: [[0, 0, 3, 4], [2, -3, 3, 0]],
  cima: [[0, -7, 2, 4]],
  cimaFora: [[0, 0, 3, 4], [2, -7, 4, 0]],
  coca1: [[0, -7, 2, 4], [-3, -7, 2, -5]],
  coca2: [[0, -7, 2, 4], [-4, -7, 2, -5]],
};

function desenharPernas(c, pose) {
  PERNAS_X.forEach((x, i) => {
    const [comprimento, deslocamento] = POSES_PERNAS[pose][i];
    retangulo(c, x + deslocamento, CORPO_BASE + 1, x + deslocamento + 1, CORPO_BASE + comprimento, CORPO);
  });
}

// Um braço é o nome da forma ou [nome, dx, dy] para deslocá-lo.
function desenharBraco(c, lado, braco, topo) {
  const [nome, dx = 0, dy = 0] = Array.isArray(braco) ? braco : [braco];
  for (const [x0, y0, x1, y1] of BRACOS[nome]) {
    const [xa, xb] = [CORPO_X1 + 1 + x0 + dx, CORPO_X1 + 1 + x1 + dx];
    const [de, ate] = lado === 'D' ? [xa, xb] : [ESPELHO - xb, ESPELHO - xa];
    retangulo(c, de, topo + 5 + y0 + dy, ate, topo + 5 + y1 + dy, CORPO);
  }
}

const desenharTronco = (c, topo) => retangulo(c, CORPO_X0, topo, CORPO_X1, CORPO_BASE, CORPO);

// Cada estilo desenha com o canto superior esquerdo do olho aberto (2×3 px) em (x, y).
const ESTILOS_OLHOS = {
  aberto: (c, x, y) => retangulo(c, x, y, x + 1, y + 2, OLHO),
  arregalado: (c, x, y) => retangulo(c, x, y - 1, x + 1, y + 2, OLHO),
  piscando: (c, x, y) => retangulo(c, x, y + 2, x + 1, y + 2, OLHO),
  semicerrado: (c, x, y) => retangulo(c, x, y + 1, x + 1, y + 2, OLHO),
  fechado: (c, x, y) => retangulo(c, x - 1, y + 2, x + 2, y + 2, OLHO),
  feliz: (c, x, y) => pontos(c, [[-1, 2], [0, 1], [1, 1], [2, 2]], OLHO, [x, y]),
  x: (c, x, y) => pontos(c, [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]], OLHO, [x, y]),
};

const POSE_PADRAO = {
  dx: 0, // desloca o personagem todo (pulos, tremida)
  dy: 0,
  achatar: 0, // encurta (>0) ou estica (<0) o corpo pelo topo
  inclinacao: 0, // px que o topo anda para a direita (negativo: para a esquerda)
  olhos: 'aberto',
  olhar: [0, 0], // desloca os olhos
  bracoE: 'baixo',
  bracoD: 'baixo',
  pernas: 'parado',
};

// O mesmo corpo serve a todas as animações: cada quadro é só uma pose.
function desenharBichinho(c, pose) {
  const p = { ...POSE_PADRAO, ...pose };
  const topo = CORPO_TOPO + p.achatar;
  c.dx = p.dx;
  c.dy = p.dy;
  c.inclinacao = p.inclinacao;
  desenharPernas(c, p.pernas);
  desenharBraco(c, 'E', p.bracoE, topo);
  desenharBraco(c, 'D', p.bracoD, topo);
  desenharTronco(c, topo);
  for (const x of OLHOS_X) ESTILOS_OLHOS[p.olhos](c, x + p.olhar[0], topo + 2 + p.olhar[1]);
}

// ---------- Animações do corpo (cada quadro: duração em ms e pose) ----------
// Trabalho é discreto: quadros de 450 ms, corpo parado, só os braços e as pálpebras se mexem.
// Quando o Claude precisa do dono (alerta), o corpo fica parado: quem chama é a lâmpada, acesa e sem piscar,
// para não atrapalhar a leitura do pedido. Só erro e susto têm quadros curtos e movimento grande.
const corpo = (duracao, pose = {}) => ({ duracao, cabeca: topoDaCabeca(pose), desenhar: (c) => desenharBichinho(c, pose) });

// O meio do topo do corpo na pose: é onde o gorro e o chapéu se apoiam.
function topoDaCabeca(pose) {
  const { dx, dy, achatar, inclinacao } = { ...POSE_PADRAO, ...pose };
  const topo = CORPO_TOPO + achatar;
  return [24 + dx + Math.round((inclinacao * (CHAO - topo)) / ALTURA_CORPO), topo + dy];
}

// O mesmo quadro com o corpo cinza.
const desligado = ({ desenhar, ...quadro }) => ({
  ...quadro,
  desenhar: (c) => {
    desenhar(c);
    trocarCor(c, CORPO, CORPO_DESLIGADO);
  },
});

const BRACOS_NO_AR = { bracoE: 'cimaFora', bracoD: 'cimaFora' };
const BRACOS_DOBRADOS = { bracoE: 'meio', bracoD: 'meio' };
const ESPANTO = { olhos: 'arregalado' };
const SEGURANDO = { bracoE: 'frente', bracoD: 'frente' };
const DORMINDO = { dy: 4, olhos: 'fechado', pernas: 'encolhidas', bracoE: 'deitado', bracoD: 'deitado' };

function olhar(direcao) {
  const base = { olhar: [3 * direcao, 0], inclinacao: direcao };
  return [
    corpo(700, base),
    corpo(500, { ...base, achatar: 1 }),
    corpo(110, { ...base, achatar: 1, olhos: 'piscando' }),
    corpo(500, { ...base, achatar: 1 }),
  ];
}

// Digitar: os braços descem 1 px, um de cada vez, e o olho pisca no fim do ciclo.
function digitando(pose, braco = ['baixo', 0, 1]) {
  return [
    corpo(450, { ...pose, bracoE: braco }),
    corpo(450, { ...pose, bracoD: braco }),
    corpo(450, { ...pose, bracoE: braco }),
    corpo(450, { ...pose, bracoD: braco }),
    corpo(450, { ...pose, bracoE: braco }),
    corpo(110, { ...pose, olhos: 'piscando', bracoD: braco }),
  ];
}

// Pulo em cinco quadros (agacha, sobe, topo, desce, aterrissa); cada animação dá o rosto, a altura e os braços.
function pulo(rosto, altura, bracosNoAr, duracao = 100) {
  const subindo = { ...rosto, ...bracosNoAr, dy: -Math.round(altura / 2), pernas: 'abertas' };
  const agachado = { ...rosto, ...BRACOS_DOBRADOS, achatar: 2 };
  return [
    corpo(duracao + 10, agachado),
    corpo(duracao, subindo),
    corpo(duracao, { ...rosto, ...bracosNoAr, dy: -altura, pernas: 'curtas' }),
    corpo(duracao, subindo),
    corpo(duracao + 10, agachado),
  ];
}

const ANIMACOES_CORPO = [
  {
    tag: 'idle',
    quadros: [
      corpo(1400),
      corpo(600, { achatar: 1 }),
      corpo(110, { achatar: 1, olhos: 'piscando' }),
      corpo(600, { achatar: 1 }),
      corpo(110, { olhos: 'piscando' }),
    ],
  },
  { tag: 'look_left', quadros: olhar(-1) },
  { tag: 'look_right', quadros: olhar(1) },
  {
    tag: 'wave',
    quadros: [
      corpo(100, { bracoD: 'meio', dy: -1 }),
      corpo(130, { bracoD: 'cima' }),
      corpo(130, { bracoD: 'cimaFora' }),
      corpo(130, { bracoD: 'cima' }),
      corpo(130, { bracoD: 'cimaFora' }),
      corpo(160, { bracoD: 'meio' }),
    ],
  },
  // Pensando: mesmo notebook, digitando mais devagar e olhando para cima de vez em quando.
  {
    tag: 'think',
    quadros: [
      corpo(700, { olhar: [0, 1], bracoE: ['baixo', 0, 1] }),
      corpo(700, { olhar: [0, 1], bracoD: ['baixo', 0, 1] }),
      corpo(900, { olhar: [1, -1] }),
      corpo(110, { olhar: [1, -1], olhos: 'piscando' }),
      corpo(900, { olhar: [1, -1] }),
    ],
  },
  { tag: 'work', quadros: digitando({ olhar: [0, 1] }) },
  { tag: 'work_bash', quadros: digitando({}, ['frente', 0, 0]) },
  { tag: 'work_write', quadros: digitando({}) },
  {
    tag: 'work_search',
    quadros: [
      corpo(450, { olhar: [2, 1], inclinacao: 1 }),
      corpo(450, { olhar: [0, 1], inclinacao: 1, pernas: 'passoA' }),
      corpo(450, { olhar: [-2, 1], inclinacao: 1 }),
      corpo(450, { olhar: [0, 1], inclinacao: 1, pernas: 'passoB' }),
    ],
  },
  {
    tag: 'work_web',
    quadros: [
      corpo(450, { olhar: [0, -1], bracoD: 'meio' }),
      corpo(450, { olhar: [0, -1], bracoD: ['meio', 0, -1] }),
      corpo(450, { olhar: [0, -1], bracoD: 'meio' }),
      corpo(110, { olhos: 'piscando', bracoD: 'meio' }),
    ],
  },
  { tag: 'helpers', quadros: digitando({ olhar: [0, 1] }) },
  {
    tag: 'compact',
    quadros: [
      corpo(400, { olhar: [0, 1], bracoE: 'meio' }),
      corpo(300, { olhar: [0, 1], bracoE: 'baixo', achatar: 1 }),
      corpo(300, { olhar: [0, 1], bracoE: 'frente', achatar: 1 }),
      corpo(300, { olhar: [0, 1], bracoE: 'baixo' }),
      corpo(400, { olhar: [0, 1], bracoE: 'meio' }),
      corpo(110, { olhos: 'piscando', bracoE: 'meio' }),
    ],
  },
  // Acender: olha para cima enquanto a lâmpada se acende, uma vez só.
  {
    tag: 'alert_on',
    quadros: [250, 180, 180, 500].map((duracao) => corpo(duracao, { olhar: [0, -1] })),
  },
  {
    tag: 'alert',
    quadros: [corpo(2600), corpo(110, { olhos: 'piscando' }), corpo(3400), corpo(110, { olhos: 'piscando' })],
  },
  // Sorrir: o fim de uma resposta curta. Só os olhos sorriem, sem pulo nem confete.
  {
    tag: 'smile',
    quadros: [
      corpo(800, { olhos: 'feliz' }),
      corpo(300, { olhos: 'feliz', achatar: 1 }),
      corpo(800, { olhos: 'feliz' }),
      corpo(300, { olhos: 'feliz', achatar: 1 }),
    ],
  },
  {
    tag: 'happy',
    quadros: [
      ...pulo({ olhos: 'feliz' }, 4, BRACOS_DOBRADOS, 140),
      corpo(900, { olhos: 'feliz', ...BRACOS_DOBRADOS }),
      corpo(900, { olhos: 'feliz', achatar: 1 }),
    ],
  },
  {
    tag: 'stumble',
    quadros: [
      corpo(180, { pernas: 'passoA' }),
      corpo(150, { ...ESPANTO, inclinacao: 2, pernas: 'passoA', ...BRACOS_DOBRADOS }),
      corpo(170, { ...ESPANTO, inclinacao: 4, dx: 1, achatar: 1, pernas: 'passoA', bracoE: 'cima', bracoD: 'cima' }),
      corpo(120, { olhos: 'x', inclinacao: 3, achatar: 4 }),
      corpo(250, { olhos: 'semicerrado', achatar: 2, bracoE: 'meio' }),
      corpo(400, { olhar: [-1, 0], inclinacao: -1 }),
    ],
  },
  {
    tag: 'error',
    quadros: [
      corpo(80, { olhos: 'x', achatar: 1, dx: 2 }),
      corpo(80, { olhos: 'x', achatar: 1, dx: -2 }),
      corpo(80, { olhos: 'x', achatar: 1, dx: 2 }),
      corpo(80, { olhos: 'x', achatar: 1, dx: -2 }),
      corpo(500, { olhos: 'x', achatar: 1 }),
      corpo(600, { olhos: 'x', achatar: 2 }),
    ],
  },
  {
    tag: 'startle',
    quadros: [
      corpo(70, ESPANTO),
      corpo(100, { ...ESPANTO, ...BRACOS_NO_AR, dy: -5, inclinacao: -3, pernas: 'abertas' }),
      corpo(100, { ...ESPANTO, ...BRACOS_NO_AR, dy: -7, inclinacao: -3, pernas: 'curtas' }),
      corpo(100, { ...ESPANTO, ...BRACOS_NO_AR, dy: -3, inclinacao: -2 }),
      corpo(120, { ...ESPANTO, ...BRACOS_DOBRADOS, achatar: 2, inclinacao: -2 }),
      corpo(200, { ...ESPANTO, ...BRACOS_DOBRADOS, achatar: 1, inclinacao: -1 }),
      corpo(500, ESPANTO),
    ],
  },
  {
    tag: 'sleep',
    quadros: [7, 6, 5, 6].map((achatar, i) => corpo(i % 2 === 0 ? 1000 : 800, { ...DORMINDO, achatar })),
  },
  {
    tag: 'stretch',
    quadros: [
      corpo(150, { ...DORMINDO, achatar: 7 }),
      corpo(150, { achatar: 4, dy: 2, olhos: 'semicerrado', pernas: 'curtas' }),
      corpo(200, { achatar: -2, olhos: 'fechado', bracoE: 'cima', bracoD: 'cima' }),
      corpo(500, { achatar: -3, olhos: 'fechado', bracoE: 'cima', bracoD: 'cima' }),
      corpo(200, { achatar: -1, olhos: 'semicerrado', ...BRACOS_NO_AR }),
      corpo(300, { achatar: 1 }),
    ],
  },
  {
    tag: 'bye',
    quadros: [
      corpo(120, { olhos: 'feliz', bracoD: 'meio' }),
      corpo(150, { olhos: 'feliz', bracoD: 'cima' }),
      corpo(150, { olhos: 'feliz', bracoD: 'cimaFora' }),
      corpo(150, { olhos: 'feliz', bracoD: 'cima' }),
      corpo(150, { olhos: 'feliz', bracoD: 'cimaFora' }),
      corpo(350, { olhos: 'fechado', achatar: 2, inclinacao: 2 }),
    ],
  },
  {
    tag: 'dangle',
    quadros: [
      corpo(170, { ...ESPANTO, bracoE: 'cima', bracoD: 'cima', dy: -3, pernas: 'pendurado1', inclinacao: 1 }),
      corpo(170, { ...ESPANTO, bracoE: 'cima', bracoD: 'cima', dy: -3, pernas: 'pendurado1' }),
      corpo(170, { ...ESPANTO, bracoE: 'cima', bracoD: 'cima', dy: -3, pernas: 'pendurado2', inclinacao: -1 }),
      corpo(170, { ...ESPANTO, bracoE: 'cima', bracoD: 'cima', dy: -3, pernas: 'pendurado2' }),
    ],
  },
  {
    tag: 'jump',
    quadros: [...pulo({}, 7, { bracoE: 'cima', bracoD: 'cima' }), corpo(150)],
  },
  // Carinho: olhos fechados de contente, acompanhando a mão devagar, enquanto o coração sobe.
  {
    tag: 'pet',
    quadros: [0, 1, 0, -1, 0, 0].map((inclinacao, i) => corpo(i === 5 ? 250 : 320, { olhos: 'feliz', achatar: i < 4 ? 1 : 0, inclinacao })),
  },
  // Café: segura a caneca, toma um gole de olhos fechados e fica contente. Tudo devagar.
  {
    tag: 'coffee',
    quadros: [
      corpo(1100, { bracoD: 'frente' }),
      corpo(1100, { bracoD: 'frente' }),
      corpo(350, { olhos: 'semicerrado' }),
      corpo(1100, { olhos: 'fechado' }),
      corpo(1100, { olhos: 'feliz', bracoD: 'frente' }),
      corpo(1100, { bracoD: 'frente' }),
    ],
  },
  // Lendo: uma página, a outra, e vira.
  {
    tag: 'read',
    quadros: [
      corpo(2200, { ...SEGURANDO, olhar: [-1, 1] }),
      corpo(2200, { ...SEGURANDO, olhar: [1, 1] }),
      corpo(110, { ...SEGURANDO, olhos: 'piscando' }),
      corpo(200, { ...SEGURANDO, olhar: [1, 1], bracoD: 'baixo' }),
      corpo(200, { ...SEGURANDO, olhar: [0, 1], bracoD: 'baixo' }),
    ],
  },
  // Desconectado: parado e murcho, para se notar de relance sem chamar a atenção.
  {
    tag: 'offline',
    quadros: [
      corpo(3000, { achatar: 2, olhos: 'semicerrado' }),
      corpo(150, { achatar: 2, olhos: 'piscando' }),
      corpo(3800, { achatar: 2, olhos: 'semicerrado' }),
      corpo(150, { achatar: 2, olhos: 'piscando' }),
    ].map(desligado),
  },
];

// ---------- Objetos compartilhados (skins/_comum) ----------
// Cada objeto tem o próprio tamanho de quadro (até 24×24). A âncora do quadro é o centro da sua base.
const objeto = (tag, largura, altura, duracoes, desenhar) => ({
  tag,
  largura,
  altura,
  quadros: duracoes.map((duracao, passo) => ({ duracao, desenhar: (c) => desenhar(c, passo) })),
});

// Linha reta, com 2 px de largura, entre dois pontos.
function linha(c, [x0, y0], [x1, y1], cor) {
  const passos = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= passos; i++) {
    const t = passos === 0 ? 0 : i / passos;
    const [x, y] = [Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t)];
    retangulo(c, x, y, x + 1, y, cor);
  }
}

// Lâmpada 16×18: `raios` é o comprimento dos raios de luz (null: apagada).
// Os raios ficam fora do contorno para continuarem finos.
const BULBO = [[6, 9], [5, 10], [4, 11], [4, 11], [4, 11], [4, 11], [5, 10], [6, 9]];
const DIRECOES_RAIOS = [[0, -1], [-0.7, -0.7], [0.7, -0.7], [-1, 0], [1, 0]];
const RAIOS_ACENDENDO = [null, 0, 2, 3];
const RAIOS_ACESA = 3;

function desenharLampada(c, raios) {
  const acesa = raios !== null;
  BULBO.forEach(([x0, x1], i) => retangulo(c, x0, 6 + i, x1, 6 + i, acesa ? AMARELO : CINZA));
  pontos(c, [[5, 8], [5, 9], [6, 7]], BRANCO);
  retangulo(c, 6, 14, 9, 14, CINZA);
  retangulo(c, 5, 15, 10, 15, CINZA);
  retangulo(c, 6, 16, 9, 16, MARROM);
  retangulo(c, 7, 17, 8, 17, CINZA);
  contornar(c);
  for (const [dx, dy] of DIRECOES_RAIOS) {
    for (let r = 6; r < 6 + (raios ?? 0); r++) pixel(c, Math.round(7.5 + dx * r), Math.round(9.5 + dy * r), AMARELO);
  }
}

// Zzz 20×20: duas letras de idades diferentes, que sobem, crescem e somem.
function desenharZs(c, passo) {
  for (const deslocamento of [0, 2]) {
    const idade = (passo + deslocamento) % 4;
    const tamanho = [4, 5, 6, 7][idade];
    const [x, y] = [2 + idade * 3, 14 - idade * 4];
    retangulo(c, x, y, x + tamanho - 1, y, BRANCO);
    retangulo(c, x, y + tamanho - 1, x + tamanho - 1, y + tamanho - 1, BRANCO);
    for (let i = 1; i < tamanho - 1; i++) pixel(c, x + tamanho - 1 - i, y + i, BRANCO);
  }
  contornar(c);
}

// Confete 24×24: peças que caem 6 px por quadro e dão a volta (ciclo perfeito em 4 quadros).
const CONFETES = [[2, 2, AMARELO], [7, 9, CORPO], [11, 15, BRANCO], [15, 4, SOMBRA], [19, 11, AMARELO], [22, 19, CORPO], [4, 17, CINZA], [13, 21, AMARELO], [20, 1, BRANCO]];

function desenharConfete(c, passo) {
  for (const [x, y, cor] of CONFETES) {
    const caiu = (y + passo * 6) % 24;
    if (passo % 2 === 0) retangulo(c, x, caiu, x + 1, caiu + 1, cor);
    else retangulo(c, x, caiu, x + 2, caiu, cor);
  }
}

// Fumaça (poeira) 24×16: nenhuma nos primeiros quadros, depois cresce e se desfaz.
const NUVENS_FUMACA = [
  [],
  [[10, 12, 2], [14, 12, 2]],
  [[7, 11, 3], [12, 9, 3], [17, 11, 3]],
  [[5, 11, 3], [10, 8, 4], [15, 8, 4], [19, 11, 3]],
  [[4, 8, 2], [20, 8, 2], [12, 4, 2]],
];

function desenharFumaca(c, passo) {
  for (const [x, y, r] of NUVENS_FUMACA[passo]) circulo(c, x, y, r, CINZA);
  if (passo >= 2) pontos(c, [[9, 8], [10, 8]], BRANCO);
  contornar(c);
}

// Nuvem de tempestade 24×18, ora com raio, ora com chuva (a chuva fica fora do contorno).
function desenharNuvem(c, passo) {
  const deslocamento = [[0, 0], [1, 0], [0, 0], [-1, 0]][passo];
  for (const [x, y, r] of [[7, 7, 3], [12, 5, 4], [17, 7, 3]]) circulo(c, x + deslocamento[0], y, r, CINZA);
  retangulo(c, 5 + deslocamento[0], 8, 19 + deslocamento[0], 10, CINZA);
  pontos(c, [[10, 3], [11, 3], [6, 5]], BRANCO, deslocamento);
  const raio = [[12, 11], [13, 11], [11, 12], [12, 12], [12, 13], [13, 13], [11, 14], [12, 14], [11, 15]];
  if (passo % 2 === 1) pontos(c, raio, AMARELO, deslocamento);
  contornar(c);
  if (passo % 2 === 1) return;
  for (const gota of [8, 12, 16]) {
    const y = 12 + passo * 2 + (gota % 3);
    retangulo(c, gota + deslocamento[0], y, gota + deslocamento[0], y + 1, CINZA);
  }
}

// Notebook 24×13 de frente, com a tela virada para quem olha; `desenharTela` preenche a tela de 16×7 em (4, 2).
// `altura` é quanto da tampa já subiu: TAMPA_ABERTA é o notebook aberto; menos que isso, abrindo.
const TELA = { x: 4, y: 2, w: 16, h: 7 };
const TAMPA_ABERTA = TELA.h + 2;

function desenharNotebook(c, corDaTela, desenharTela, altura = TAMPA_ABERTA) {
  const topo = 10 - altura;
  retangulo(c, 3, topo, 20, 9, CINZA);
  if (altura > 2) retangulo(c, TELA.x, topo + 1, TELA.x + TELA.w - 1, TELA.y + TELA.h - 1, corDaTela);
  retangulo(c, 1, 10, 22, 11, BRANCO);
  retangulo(c, 1, 11, 22, 11, CINZA);
  desenharTela(c);
  contornar(c);
}

// Abertura: a tampa sobe com a tela ainda apagada. Ao fechar, o app toca os mesmos quadros ao contrário.
const TAMPA_ABRINDO = [1, 5, TAMPA_ABERTA];
const desenharNotebookAbrindo = (c, passo) => desenharNotebook(c, TELA_APAGADA, () => {}, TAMPA_ABRINDO[passo]);

const linhaDaTela = (i) => TELA.y + 1 + i * 2;

// Terminal: ">" laranja e texto cinza; as linhas vão surgindo e o cursor pisca.
const LINHAS_TERMINAL = [[5, 4], [3, 7], [6, 4]];
const QUANTIDADE_TERMINAL = [1, 1, 2, 2, 3, 3];

function desenharTerminal(c, passo) {
  desenharNotebook(c, OLHO, (tela) => {
    const quantidade = QUANTIDADE_TERMINAL[passo];
    LINHAS_TERMINAL.slice(0, quantidade).forEach(([recuo, tamanho], i) => {
      const y = linhaDaTela(i);
      retangulo(tela, TELA.x + 1, y, TELA.x + 2, y, CORPO);
      retangulo(tela, TELA.x + 2 + recuo, y, TELA.x + 1 + recuo + tamanho, y, CINZA);
    });
    const ultima = LINHAS_TERMINAL[quantidade - 1];
    if (passo % 2 === 0) retangulo(tela, TELA.x + 3 + ultima[0] + ultima[1], linhaDaTela(quantidade - 1), TELA.x + 4 + ultima[0] + ultima[1], linhaDaTela(quantidade - 1), BRANCO);
  });
}

// Editor: tela clara com linhas de código coloridas, recuadas, e um cursor que pisca no fim da última.
const LINHAS_EDITOR = [[0, 6, CORPO], [2, 8, CINZA], [2, 5, AMARELO]];
const QUANTIDADE_EDITOR = [1, 2, 2, 3, 3, 3];

function desenharEditor(c, passo) {
  desenharNotebook(c, BRANCO, (tela) => {
    const quantidade = QUANTIDADE_EDITOR[passo];
    LINHAS_EDITOR.slice(0, quantidade).forEach(([recuo, tamanho, cor], i) => {
      retangulo(tela, TELA.x + 1 + recuo, linhaDaTela(i), TELA.x + recuo + tamanho, linhaDaTela(i), cor);
    });
    const [recuo, tamanho] = LINHAS_EDITOR[quantidade - 1];
    if (passo % 2 === 0) pixel(tela, TELA.x + 2 + recuo + tamanho, linhaDaTela(quantidade - 1), OLHO);
  });
}

// Lupa 20×20: o cabo sai da base e a lente varre devagar de um lado a outro.
function desenharLupa(c, passo) {
  const x = 11 + [0, 2, 0, -2][passo];
  linha(c, [9, 19], [x - 1, 12], MARROM);
  circulo(c, x, 8, 5, CINZA);
  circulo(c, x, 8, 3, BRANCO);
  pontos(c, [[x - 2, 6], [x - 1, 5]], CINZA);
  contornar(c);
}

// Antena 16×20: o sinal sai da ponta em arcos que vão crescendo, devagar.
function desenharAntena(c, passo) {
  retangulo(c, 7, 12, 8, 19, CINZA);
  retangulo(c, 6, 9, 9, 12, AMARELO);
  pixel(c, 6, 9, BRANCO);
  for (const raio of [4, 6, 8].slice(0, passo)) {
    for (let y = 0; y <= 11; y++) {
      for (let x = 0; x < c.w; x++) {
        const [dx, dy] = [x - 7.5, y - 10.5];
        const distancia = Math.hypot(dx, dy);
        if (Math.abs(distancia - raio) < 0.6 && -dy / distancia > 0.5) pixel(c, x, y, BRANCO);
      }
    }
  }
  contornar(c);
}

// Papéis 20×16: uma folha pousa na pilha (cada folha tem o próprio contorno).
function desenharFolha(c, x, y) {
  retangulo(c, x - 1, y - 1, x + 10, y + 4, CONTORNO);
  retangulo(c, x, y, x + 9, y + 3, BRANCO);
  retangulo(c, x + 2, y + 2, x + 7, y + 2, CINZA);
}

function desenharPapeis(c, passo) {
  desenharFolha(c, 4, 11);
  desenharFolha(c, 5, 8);
  desenharFolha(c, [6, 5, 5, 4][passo], [0, 3, 5, 5][passo]);
}

// Exclamação 12×16: treme.
function desenharExclamacao(c, passo) {
  const x = [0, -1, 1, 0][passo];
  retangulo(c, 4 + x, 1, 7 + x, 6, AMARELO);
  retangulo(c, 5 + x, 7, 6 + x, 9, AMARELO);
  retangulo(c, 4 + x, 12, 7 + x, 13, AMARELO);
  contornar(c);
}

// Tomada 15×19 fora da parede: o fio sai da cabeça e termina no plugue, com os dois pinos soltos no ar.
const FIO = [[7, 18], [6, 17], [5, 16], [5, 15], [6, 14], [7, 13]];

function desenharTomada(c) {
  for (const x of [4, 10]) retangulo(c, x, 1, x, 4, CINZA_CLARO);
  retangulo(c, 2, 5, 12, 9, BRANCO);
  retangulo(c, 2, 10, 12, 10, CINZA);
  retangulo(c, 5, 11, 9, 11, CINZA);
  contornar(c);
  for (const [x, y] of FIO) retangulo(c, x, y, x + 1, y, CONTORNO);
}

// Coração 16×24: sai da cabeça, cresce enquanto sobe e some num brilho.
const CORACOES = [
  ['## ##', '#####', ' ### ', '  #  '],
  [' ## ## ', '#######', '#######', ' ##### ', '  ###  ', '   #   '],
  [' ##   ## ', '#### ####', '#########', '#########', ' ####### ', '  #####  ', '   ###   ', '    #    '],
];
const SUBIDA_CORACAO = [[0, 19, 0], [1, 14, 1], [2, 9, 0], [2, 6, -1], [2, 4, 0]]; // [tamanho, topo, desvio]

function desenharCoracao(c, passo) {
  const subida = SUBIDA_CORACAO[passo];
  if (subida === undefined) {
    pontos(c, [[3, 3], [12, 3], [8, 1], [4, 9], [11, 9]], VERMELHO);
    return;
  }
  const [tamanho, topo, desvio] = subida;
  const linhas = CORACOES[tamanho];
  const esquerda = 8 - (linhas[0].length >> 1) + desvio;
  linhas.forEach((texto, y) => [...texto].forEach((marca, x) => marca === '#' && pixel(c, esquerda + x, topo + y, VERMELHO)));
  if (tamanho > 0) pontos(c, [[1, 1], [2, 1]], BRANCO, [esquerda, topo]);
  contornar(c);
}

// Caneca 20×20: na mão, soltando vapor, ou na boca.
const CANECA_NA_MAO = [8, 9];
const CANECA_NA_BOCA = [3, 13];
const GOLE = [2, 3];
const VAPOR = [
  [[2, -6], [2, -5], [3, -4], [3, -3], [5, -5], [5, -4]],
  [[3, -6], [3, -5], [2, -4], [2, -3], [5, -4], [5, -3]],
];

function desenharCaneca(c, passo) {
  const naBoca = GOLE.includes(passo);
  const [x, y] = naBoca ? CANECA_NA_BOCA : CANECA_NA_MAO;
  retangulo(c, x, y, x + 6, y + 5, BRANCO);
  retangulo(c, x + 1, y, x + 5, y, MARROM);
  retangulo(c, x, y + 5, x + 6, y + 5, CINZA_CLARO);
  pontos(c, [[7, 1], [8, 1], [8, 2], [8, 3], [7, 3]], BRANCO, [x, y]);
  contornar(c);
  if (!naBoca) pontos(c, VAPOR[passo % 2], CINZA_CLARO, [x, y]);
}

// Livro 24×13 aberto, no lugar do notebook. Nos dois últimos quadros a página vira da direita para a esquerda.
const LINHAS_LIVRO = [[4, 5], [4, 6], [4, 4]];
const PAGINA_VIRANDO = { 3: [13, 17], 4: [6, 10] };

function desenharLivro(c, passo) {
  retangulo(c, 1, 3, 22, 11, MARROM);
  for (const x of [2, 12]) {
    retangulo(c, x, 2, x + 9, 10, BRANCO);
    LINHAS_LIVRO.forEach(([recuo, tamanho], i) => retangulo(c, x + recuo - 2, 4 + i * 2, x + recuo - 3 + tamanho, 4 + i * 2, CINZA));
  }
  retangulo(c, 11, 3, 12, 10, CINZA_CLARO);
  const virando = PAGINA_VIRANDO[passo];
  if (virando !== undefined) retangulo(c, virando[0], 1, virando[1], 9, CINZA_CLARO);
  contornar(c);
}

// Enfeites da cabeça (src/costume.ts): um quadro só, porque é o app que os leva junto com a cabeça.
// Touca de dormir e gorro de Natal 20×15: caídos para o lado, com pompom.
const TOUCA = [[4, 8], [3, 11], [3, 13], [4, 14], [6, 15], [7, 16], [8, 17]]; // [x inicial, x final] de cada linha, do topo à barra

function desenharTouca(c, cor) {
  TOUCA.forEach(([x0, x1], i) => retangulo(c, x0, 1 + i, x1, 1 + i, cor));
  retangulo(c, 2, 3, 3, 5, cor);
  retangulo(c, 1, 6, 3, 8, BRANCO);
  retangulo(c, 7, 8, 18, 10, BRANCO);
  retangulo(c, 7, 10, 18, 10, CINZA_CLARO);
  contornar(c);
}

// Chapéu de festa 15×15: cone listrado, com pompom.
const CONE = [[7, 7], [6, 8], [6, 8], [5, 9], [5, 9], [4, 10], [4, 10], [3, 11], [3, 11], [2, 12]];
const LISTRAS = [AMARELO, AMARELO, AZUL_NOITE, AZUL_NOITE];

function desenharChapeu(c) {
  CONE.forEach(([x0, x1], i) => retangulo(c, x0, 4 + i, x1, 4 + i, (x) => LISTRAS[(x + i) % LISTRAS.length]));
  retangulo(c, 6, 1, 8, 3, VERMELHO);
  contornar(c);
}

const OBJETOS = [
  objeto('lampada', 16, 18, [1000], (c) => desenharLampada(c, RAIOS_ACESA)),
  objeto('lampada_acendendo', 16, 18, [250, 180, 180, 500], (c, passo) => desenharLampada(c, RAIOS_ACENDENDO[passo])),
  objeto('zzz', 20, 20, [500, 500, 500, 500], desenharZs),
  objeto('confete', 24, 24, [150, 150, 150, 150], desenharConfete),
  objeto('fumaca', 24, 16, [500, 120, 150, 180, 300], desenharFumaca),
  objeto('nuvem', 24, 18, [200, 200, 200, 200], desenharNuvem),
  objeto('terminal', 24, 13, [450, 450, 450, 450, 450, 450], desenharTerminal),
  objeto('editor', 24, 13, [450, 450, 450, 450, 450, 450], desenharEditor),
  objeto('notebook_abrindo', 24, 13, [120, 120, 120], desenharNotebookAbrindo),
  objeto('lupa', 20, 20, [450, 450, 450, 450], desenharLupa),
  objeto('antena', 16, 20, [450, 450, 450, 450], desenharAntena),
  objeto('papeis', 20, 16, [400, 400, 400, 700], desenharPapeis),
  objeto('exclamacao', 12, 16, [120, 120, 120, 120], desenharExclamacao),
  objeto('tomada', 15, 19, [1000], desenharTomada),
  objeto('coracao', 16, 24, [320, 320, 320, 320, 320, 250], desenharCoracao),
  objeto('caneca', 20, 20, [1100, 1100, 350, 1100, 1100, 1100], desenharCaneca),
  objeto('livro', 24, 13, [2200, 2200, 110, 200, 200], desenharLivro),
];

const ENFEITES = [
  objeto('touca', 20, 15, [1000], (c) => desenharTouca(c, AZUL_NOITE)),
  objeto('gorro', 20, 15, [1000], (c) => desenharTouca(c, VERMELHO)),
  objeto('chapeu', 15, 15, [1000], desenharChapeu),
];

// ---------- Cenas ----------
// O corpo vai para skins/claude e o resto, quadro a quadro, para um objeto do tamanho do quadro do corpo em skins/_comum.
// As que têm começo e fim (todas, menos a dos fones) acabam num quadro longo: o app sai delas antes que recomecem (SCENE_MS em src/idleLife.ts).

// Uma peça desenhada à parte, para o contorno dela não grudar no das outras. `segue`: acompanha a cabeça.
const peca = (desenhar, { segue = false, contorno = true } = {}) => (c, pose) => {
  const camada = criarCanvas(TAMANHO, TAMANHO);
  if (segue) {
    const [x, y] = topoDaCabeca(pose);
    [camada.dx, camada.dy] = [x - 24, y - CORPO_TOPO];
  }
  desenhar(camada);
  camada.dx = camada.dy = 0;
  if (contorno) contornar(camada);
  for (let y = 0; y < camada.h; y++) {
    for (let x = 0; x < camada.w; x++) {
      const i = (y * camada.w + x) * 4;
      if (opaco(camada, x, y)) gravarPixel(c, x, y, camada.dados.subarray(i, i + 3));
    }
  }
};

// Cada quadro é [duração, pose, ...peças].
const cena = (tagDoCorpo, tagDoObjeto, quadros) => ({
  corpo: { tag: tagDoCorpo, quadros: quadros.map(([duracao, pose]) => corpo(duracao, pose)) },
  objeto: {
    tag: tagDoObjeto,
    largura: TAMANHO,
    altura: TAMANHO,
    quadros: quadros.map(([duracao, pose, ...pecas]) => ({ duracao, desenhar: (c) => pecas.forEach((p) => p(c, pose)) })),
  },
});

const FELIZ = { olhos: 'feliz' };

// Carinho dormindo: só os olhos sorriem, e o coração é menor e sobe menos.
const coracaozinho = (tamanho, topo, desvio) =>
  peca((c) => {
    const linhas = CORACOES[tamanho];
    const esquerda = 24 - (linhas[0].length >> 1) + desvio;
    linhas.forEach((texto, y) => [...texto].forEach((marca, x) => marca === '#' && pixel(c, esquerda + x, topo + y, VERMELHO)));
  });
const CARINHO_DORMINDO = [
  ...[[7, 0, 31, 0], [7, 0, 28, 1], [6, 1, 24, 0], [6, 1, 21, -1], [5, 1, 19, 0]].map(([achatar, ...coracao], i) =>
    [i === 4 ? 700 : 420, { ...DORMINDO, ...FELIZ, achatar }, coracaozinho(...coracao)]),
  [700, { ...DORMINDO, ...FELIZ, achatar: 6 }],
];

// Plantinha: ele dá um passo para o lado, rega, e ela floresce. `fase`: broto, botão ou flor.
const vaso = (fase) =>
  peca((c) => {
    if (fase === 0) {
      retangulo(c, 43, 38, 43, 39, VERDE);
      pontos(c, [[42, 37], [44, 37]], VERDE);
    } else {
      retangulo(c, 43, 35, 43, 39, VERDE);
      pontos(c, [[42, 37], [41, 36], [44, 36], [45, 35]], VERDE);
    }
    if (fase === 1) pixel(c, 43, 34, ROSA);
    if (fase === 2) {
      retangulo(c, 42, 32, 44, 34, ROSA);
      pixel(c, 43, 33, AMARELO);
    }
    retangulo(c, 40, 40, 46, 41, CORPO);
    retangulo(c, 41, 42, 45, 45, SOMBRA);
  });
const regadorEmPe = peca((c) => {
  for (const r of [[36, 25, 41, 30], [42, 28, 42, 29], [43, 27, 43, 28], [44, 25, 44, 27]]) retangulo(c, ...r, AZUL_NOITE);
  pontos(c, [[37, 23], [38, 22], [39, 22], [40, 23], [36, 24], [41, 24]], AZUL_NOITE);
  retangulo(c, 37, 26, 37, 28, AGUA);
});
const regadorVirado = peca((c) => {
  const chapa = [[37, 23, 40, 23], [36, 24, 41, 24], [36, 25, 42, 26], [37, 27, 42, 27], [39, 28, 43, 28], [43, 29, 44, 29], [44, 30, 45, 30]];
  for (const r of chapa) retangulo(c, ...r, AZUL_NOITE);
  retangulo(c, 38, 25, 39, 25, AGUA);
});
const gotas = (passo) =>
  peca((c) => pontos(c, [[44, 0], [46, 2], [45, 4]].map(([x, y]) => [x, 32 + ((y + passo * 2) % 6)]), AGUA), { contorno: false });
const REGANDO = { dx: -4, bracoD: 'meio', olhar: [2, 0] };
const PLANTINHA = [
  [1200, REGANDO, vaso(0), regadorEmPe],
  ...[0, 1, 2, 0, 1, 2, 0, 1].map((passo, i) => [260, REGANDO, vaso(i > 5 ? 1 : 0), regadorVirado, gotas(passo)]),
  [900, REGANDO, vaso(1), regadorEmPe],
  [500, { dx: -4, olhar: [2, 1] }, vaso(1)],
  [700, { dx: -4, olhar: [2, 1] }, vaso(2)],
  [1800, { dx: -4, ...FELIZ }, vaso(2)],
  [3000, { dx: -4, ...FELIZ, achatar: 1 }, vaso(2)],
];

// Fones: ele balança devagar, e sobe uma nota por vez.
const fones = peca(
  (c) => {
    retangulo(c, 15, 22, 32, 23, AZUL_NOITE);
    for (const x of [13, 32]) retangulo(c, x, 23, x + 2, 24, AZUL_NOITE);
    for (const x of [12, 34]) retangulo(c, x, 25, x + 1, 26, AZUL_NOITE);
    for (const x of [10, 34]) retangulo(c, x, 27, x + 3, 31, VERMELHO);
  },
  { segue: true },
);
const NOTA = ['..#..', '..##.', '..#.#', '###..', '###..'];
const nota = (x, y) =>
  peca((c) => NOTA.forEach((texto, j) => [...texto].forEach((marca, i) => marca === '#' && pixel(c, x + i, y + j, BRANCO))));
const FONES = [
  [0, 0], [1, 1, 39, 18], [0, 0, 40, 14], [-1, 1, 39, 10], [0, 0, 40, 6], [1, 1],
  [0, 0, 4, 18], [-1, 1, 3, 14], [0, 0, 4, 10], [1, 1, 3, 6], [0, 0], [-1, 1],
].map(([inclinacao, achatar, ...lugar]) => [480, { ...FELIZ, inclinacao, achatar }, fones, ...(lugar.length > 0 ? [nota(...lugar)] : [])]);

// Borboleta: chega, pousa na cabeça, descansa e vai embora.
const ASAS_ABERTAS = [
  [-3, -2], [-2, -2], [2, -2], [3, -2], [-3, -1], [-2, -1], [-1, -1], [1, -1], [2, -1], [3, -1], [-2, 0], [-1, 0], [1, 0], [2, 0], [-2, 1], [2, 1],
];
const ASAS_FECHADAS = [[-1, -2], [-1, -1], [1, -2], [1, -1], [-1, 0], [1, 0]];
const borboleta = (x, y, aberta) =>
  peca((c) => {
    pontos(c, aberta ? ASAS_ABERTAS : ASAS_FECHADAS, AMARELO, [x, y]);
    pontos(c, [[0, -1], [0, 0], [0, 1]], MARROM, [x, y]);
  });
const voo = (caminho) => caminho.map(([x, y, ...olhar], i) => [200, { olhar }, borboleta(x, y, i % 2 === 0)]);
const pousada = (duracao, pose, aberta) => [duracao, pose, borboleta(24, 23, aberta)];
const BORBOLETA = [
  [900, {}],
  ...voo([[43, 5, 2, -1], [41, 7, 2, -1], [39, 6, 2, -1], [36, 9, 2, -1], [34, 8, 1, -1], [31, 12, 1, -1], [28, 14, 1, -1], [26, 18, 0, -1], [24, 21, 0, -1]]),
  ...[true, false, true, false].map((aberta) => pousada(aberta ? 900 : 260, { olhar: [0, -1] }, aberta)),
  ...[true, false, true].map((aberta) => pousada(aberta ? 1100 : 260, FELIZ, aberta)),
  ...voo([[22, 19, 0, -1], [19, 16, -1, -1], [16, 13, -1, -1], [13, 14, -2, -1], [10, 10, -2, -1], [7, 7, -2, -1], [5, 5, -2, -1]]),
  [900, { olhar: [-2, -1] }],
  [1500, {}],
];

// Aniversário: o bolo, no lugar do notebook. `vela`: 0 e 1 acesa, 2 fumaça, 3 apagada.
const bolo = (vela) => (c, pose) => {
  peca((t) => {
    retangulo(t, 14, 44, 33, 44, CINZA_CLARO);
    retangulo(t, 16, 38, 31, 43, ROSA);
    retangulo(t, 16, 41, 31, 41, BRANCO);
    retangulo(t, 16, 36, 31, 37, BRANCO);
    pontos(t, [[17, 38], [18, 38], [21, 38], [25, 38], [26, 38], [30, 38]], BRANCO);
    retangulo(t, 23, 33, 24, 35, AGUA);
  })(c, pose);
  if (vela < 2) {
    retangulo(c, 23, 30 + vela, 24, 32, AMARELO);
    pixel(c, 23 + vela, 29 + vela, AMARELO);
  }
  if (vela === 2) pontos(c, [[24, 31], [23, 30], [24, 29]], CINZA_CLARO);
};
const ANIVERSARIO = [
  ...[0, 1, 0, 1, 0].map((vela) => [500, { ...SEGURANDO, olhar: [0, 1] }, bolo(vela)]),
  [700, { ...SEGURANDO, olhos: 'fechado' }, bolo(1)],
  [260, { ...SEGURANDO, olhos: 'semicerrado', achatar: 1 }, bolo(0)],
  [600, { ...SEGURANDO, olhos: 'fechado', achatar: 1 }, bolo(2)],
  [2200, { ...SEGURANDO, ...FELIZ }, bolo(3)],
  [3000, { ...SEGURANDO, ...FELIZ, achatar: 1 }, bolo(3)],
];

// Virada do ano: fogos que se abrem devagar, um de cada lado, e somem.
const PONTAS = [[1, 0], [0.7, 0.7], [0, 1], [-0.7, 0.7], [-1, 0], [-0.7, -0.7], [0, -1], [0.7, -0.7]];
const fogo = (cx, cy, raio, cor) =>
  peca(
    (c) => {
      if (raio === 0) pixel(c, cx, cy, cor);
      for (const r of raio > 3 ? [raio] : [raio - 1, raio].filter((n) => n > 0)) {
        for (const [x, y] of PONTAS) pixel(c, Math.round(cx + x * r), Math.round(cy + y * r), r === raio ? cor : BRANCO);
      }
    },
    { contorno: false },
  );
const ESPIANDO = { ...FELIZ, achatar: 1 };
const ESTOURO = [0, 1, 2, 3, 4, 5];
const VIRADA = [
  [300, FELIZ],
  ...ESTOURO.map((r) => [230, FELIZ, fogo(8, 12, r, AMARELO)]),
  ...ESTOURO.map((r) => [230, ESPIANDO, fogo(40, 9, r, VERMELHO), ...(r > 2 ? [fogo(6, 19, r - 3, AGUA)] : [])]),
  ...ESTOURO.slice(3).map((r) => [230, FELIZ, fogo(6, 19, r, AGUA)]),
  [1800, FELIZ],
  [3000, ESPIANDO],
];

const CENAS = [
  cena('sleep_pet', 'coracao_pequeno', CARINHO_DORMINDO),
  cena('water', 'plantinha', PLANTINHA),
  cena('music', 'fones', FONES),
  cena('butterfly', 'borboleta', BORBOLETA),
  cena('birthday', 'bolo', ANIVERSARIO),
  cena('new_year', 'fogos', VIRADA),
];

// ---------- Ajudantes (skins/_comum) ----------
// Um pet pequeno para cada agente que o Claude chama: 24×24, com o mesmo tamanho de pixel do corpo, num tom mais claro.
// Cada tag é o que ele está fazendo; quem o leva até o lugar é o app (src/helperCrew.ts). Movimentos lentos e de 1 px.
const TAMANHO_AJUDANTE = 24;
const caixa = (c, x, y, w, h, cor) => retangulo(c, x, y, x + w - 1, y + h - 1, cor);

const OLHOS_AJUDANTE = {
  aberto: (c, x, y) => caixa(c, x, y, 1, 2, OLHO),
  piscando: (c, x, y) => pixel(c, x, y + 1, OLHO),
  feliz: (c, x, y) => pontos(c, [[-1, 1], [0, 0], [1, 1]], OLHO, [x, y]),
};

const POSE_AJUDANTE = {
  dx: 0,
  pernas: [3, 3, 3, 3],
  olhos: 'aberto',
  olhar: [0, 0],
  bracoE: 0, // quanto o braço desce
  bracoD: 0,
  aceno: null, // altura da mão erguida (null: braço em repouso)
};

function desenharAjudante(c, pose, desenharObjeto = () => {}) {
  const p = { ...POSE_AJUDANTE, ...pose };
  c.dx = p.dx;
  [6, 9, 13, 16].forEach((x, i) => caixa(c, x, 19, 1, p.pernas[i], CORPO_CLARO));
  caixa(c, 6, 11, 11, 8, CORPO_CLARO);
  caixa(c, 4, 14 + p.bracoE, 2, 2, CORPO_CLARO);
  if (p.aceno === null) caixa(c, 17, 14 + p.bracoD, 2, 2, CORPO_CLARO);
  else caixa(c, 17, 11 - p.aceno, 2, 4 + p.aceno, CORPO_CLARO);
  for (const x of [8, 14]) OLHOS_AJUDANTE[p.olhos](c, x + p.olhar[0], 12 + p.olhar[1]);
  desenharObjeto(c);
}

// Notebook 13 de largura: os olhos e os braços ficam à mostra. `altura` da tampa: 4 é aberto.
function notebookPequeno(tela, linhas = [], altura = 4) {
  return (c) => {
    const topo = 19 - altura;
    caixa(c, 6, topo - 1, 11, altura + 1, CONTORNO);
    caixa(c, 5, 18, 13, 4, CONTORNO);
    caixa(c, 7, topo, 9, altura, CINZA);
    if (altura > 1) caixa(c, 8, topo + 1, 7, altura - 1, tela);
    caixa(c, 6, 19, 11, 1, BRANCO);
    caixa(c, 6, 20, 11, 1, CINZA);
    linhas.forEach(([recuo, tamanho, cor], i) => caixa(c, 8 + recuo, topo + 1 + i * 2, tamanho, 1, cor));
  };
}

// Lente de 5×5 com contorno e cabo na mão direita.
function lupaPequena(dx) {
  const x = 17 + dx;
  const disco = (c, x0, y0, n, cor) => {
    caixa(c, x0 + 1, y0, n - 2, n, cor);
    caixa(c, x0, y0 + 1, n, n - 2, cor);
  };
  return (c) => {
    caixa(c, x - 1, 13, 3, 5, CONTORNO);
    disco(c, x, 6, 7, CONTORNO);
    disco(c, x + 1, 7, 5, CINZA);
    caixa(c, x + 2, 8, 3, 3, BRANCO);
    pixel(c, x + 2, 8, CINZA);
    caixa(c, x, 14, 1, 3, MARROM);
    caixa(c, x + 1, 12, 1, 2, MARROM);
  };
}

const ajudante = (duracao, pose = {}, objetoNaMao = undefined) => ({ duracao, desenhar: (c) => desenharAjudante(c, pose, objetoNaMao) });

// O último quadro termina com uma piscada.
function piscandoNoFim(quadros, duracao, montar) {
  const passos = Array.from({ length: quadros }, (_, i) => i);
  const ultimo = quadros - 1;
  return [...passos.map((i) => montar(i, i === ultimo ? duracao - 130 : duracao, 'aberto')), montar(ultimo, 130, 'piscando')];
}

// Digitar: um braço de cada vez, e as duas linhas vão crescendo.
function ajudanteNoNotebook(tela, primeira, segunda) {
  return piscandoNoFim(8, 450, (i, duracao, olhos) => {
    const largura = 1 + (i % 4);
    const linhas = i < 4 ? [primeira(largura)] : [primeira(4), segunda(largura)];
    return ajudante(duracao, { olhos, bracoE: i % 2, bracoD: 1 - (i % 2) }, notebookPequeno(tela, linhas));
  });
}

const andando = (direcao) => [[2, 3, 2, 3], [3, 2, 3, 2]].map((pernas) => ajudante(170, { pernas, olhar: [direcao, 0] }));

// Balõezinhos de pensamento que surgem um a um sobre a cabeça.
const pensamento = (quantidade) => (c) => {
  for (let i = 0; i < quantidade; i++) {
    caixa(c, 7 + i * 4, 6, 3, 3, CONTORNO);
    pixel(c, 8 + i * 4, 7, BRANCO);
  }
};

// Os ajudantes que não couberam: "+1" a "+9", 13×9.
const ALGARISMOS = {
  '+': ['000', '010', '111', '010', '000'],
  1: ['010', '110', '010', '010', '111'],
  2: ['111', '001', '111', '100', '111'],
  3: ['111', '001', '111', '001', '111'],
  4: ['101', '101', '111', '001', '001'],
  5: ['111', '100', '111', '001', '111'],
  6: ['111', '100', '111', '101', '111'],
  7: ['111', '001', '001', '001', '001'],
  8: ['111', '101', '111', '101', '111'],
  9: ['111', '101', '111', '001', '111'],
};

function desenharExtras(c, passo) {
  caixa(c, 1, 1, 11, 7, BRANCO);
  caixa(c, 0, 2, 13, 5, BRANCO);
  [['+', 2], [passo + 1, 7]].forEach(([sinal, x]) => {
    ALGARISMOS[sinal].forEach((linhaDoSinal, y) => {
      [...linhaDoSinal].forEach((aceso, i) => aceso === '1' && pixel(c, x + i, 2 + y, CONTORNO));
    });
  });
}

const AJUDANTES = [
  { tag: 'ajudante_indo_esquerda', quadros: andando(-1) },
  { tag: 'ajudante_indo_direita', quadros: andando(1) },
  { tag: 'ajudante_acenando', quadros: [2, 0].map((aceno) => ajudante(220, { olhos: 'feliz', aceno })) },
  { tag: 'ajudante_abrindo', quadros: [1, 2].map((altura) => ajudante(120, {}, notebookPequeno(TELA_APAGADA, [], altura))) },
  { tag: 'ajudante_escrevendo', quadros: ajudanteNoNotebook(BRANCO, (n) => [0, Math.min(n + 2, 5), CORPO], (n) => [1, n + 1, CINZA]) },
  { tag: 'ajudante_comando', quadros: ajudanteNoNotebook(OLHO, (n) => [1, n, CORPO], (n) => [1, n, CINZA]) },
  {
    tag: 'ajudante_procurando',
    // Um pixel para a esquerda, para a lente caber no quadro quando ela vai para a direita.
    quadros: piscandoNoFim(4, 900, (i, duracao, olhos) => {
      const dx = [0, 1, 0, -1][i];
      return ajudante(duracao, { dx: -1, olhos, olhar: [dx < 0 ? 0 : 1, 0] }, lupaPequena(dx));
    }),
  },
  { tag: 'ajudante_pensando', quadros: piscandoNoFim(4, 700, (i, duracao, olhos) => ajudante(duracao, { olhos, olhar: [0, -1] }, pensamento(i))) },
]
  .map((animacao) => ({ ...animacao, largura: TAMANHO_AJUDANTE, altura: TAMANHO_AJUDANTE }))
  .concat(objeto('ajudantes_extras', 13, 9, Array(9).fill(1000), desenharExtras));

// ---------- Bandeirinha de tarefa pronta (skins/_comum) ----------
// De chegada, quadriculada: sobe uma vez, em passos, e fica parada ao lado do corpo (src/layout.ts).
// O quadro acaba na mesma linha do quadro do corpo, com o mastro fincado no chão dele.
const LARGURA_BANDEIRA = 9;
const ALTURA_BANDEIRA = 27;
const CHAO_BANDEIRA = 24;

function desenharBandeira(c, mastro) {
  const topo = CHAO_BANDEIRA - mastro;
  retangulo(c, 7, topo, 7, CHAO_BANDEIRA - 1, MARROM);
  retangulo(c, 1, topo, 6, topo + 5, (x, y) => ((((x - 1) >> 1) + ((y - topo) >> 1)) % 2 === 0 ? BRANCO : CONTORNO));
  contornar(c);
}

const bandeira = (tag, mastros, duracao) =>
  objeto(tag, LARGURA_BANDEIRA, ALTURA_BANDEIRA, mastros.map(() => duracao), (c, passo) => desenharBandeira(c, mastros[passo]));
const BANDEIRA = [bandeira('bandeira', [23], 1000), bandeira('bandeira_subindo', [9, 16], 140)];

// ---------- Onde cada objeto aparece ----------
// O deslocamento leva a âncora (centro da base do quadro) para `ponto + deslocamento`.
// O notebook fica em frente ao corpo, no chão, centrado: cobre a barriga e as pernas, nunca os olhos.
// `abertura` é a tag que o app toca antes de o objeto aparecer e, ao contrário, quando ele sai de cena.
const notebook = (tag) => ({ tag, ponto: 'mao', deslocamento: [-14, 13], abertura: 'notebook_abrindo' });
// O objeto de uma cena cobre o quadro do corpo inteiro.
const quadroInteiro = (tag) => ({ tag, ponto: 'cabeca', deslocamento: [0, TAMANHO - CORPO_TOPO] });
const OBJETOS_POR_ANIMACAO = {
  trabalhando: [notebook('editor')],
  pensando: [notebook('editor')],
  ajudantes: [notebook('editor')],
  martelando: [notebook('terminal')],
  escrevendo: [notebook('editor')],
  investigando: [{ tag: 'lupa', ponto: 'mao', deslocamento: [0, 0] }],
  internet: [{ tag: 'antena', ponto: 'cabeca', deslocamento: [0, 0] }],
  organizando: [{ tag: 'papeis', ponto: 'mao', deslocamento: [3, 3] }],
  acender: [{ tag: 'lampada_acendendo', ponto: 'cabeca', deslocamento: [0, -2] }],
  alerta: [{ tag: 'lampada', ponto: 'cabeca', deslocamento: [0, -2] }],
  dormindo: [{ tag: 'zzz', ponto: 'cabeca', deslocamento: [9, 10] }],
  carinho: [{ tag: 'coracao', ponto: 'cabeca', deslocamento: [0, -2] }],
  cafe: [{ tag: 'caneca', ponto: 'mao', deslocamento: [0, 6] }],
  lendo: [{ tag: 'livro', ponto: 'mao', deslocamento: [-14, 13] }],
  feliz: [{ tag: 'confete', ponto: 'cabeca', deslocamento: [0, 6] }],
  tropeco: [{ tag: 'fumaca', ponto: 'cabeca', deslocamento: [0, 20] }],
  erro: [{ tag: 'nuvem', ponto: 'cabeca', deslocamento: [0, -3] }],
  susto: [{ tag: 'exclamacao', ponto: 'cabeca', deslocamento: [0, -6] }],
  desconectado: [{ tag: 'tomada', ponto: 'cabeca', deslocamento: [0, 2] }],
  carinho_dormindo: [quadroInteiro('coracao_pequeno')],
  plantinha: [quadroInteiro('plantinha')],
  fones: [quadroInteiro('fones')],
  borboleta: [quadroInteiro('borboleta')],
  aniversario: [quadroInteiro('bolo')],
  meia_noite: [quadroInteiro('fogos')],
};

// Garante que nenhum pixel de objeto sai do quadro do corpo (o frontend não desenha fora dele).
function verificarObjetosNoQuadro(objetosJson, skin, objetosRenderizados) {
  const porTag = new Map(objetosRenderizados.map((o) => [o.tag, o]));
  for (const [animacao, lista] of Object.entries(objetosJson)) {
    for (const { tag, ponto, deslocamento } of lista) {
      const { largura, altura, celulas } = porTag.get(tag);
      const x0 = Math.floor(skin[ponto][0] + deslocamento[0] - largura / 2);
      const y0 = Math.round(skin[ponto][1] + deslocamento[1] - altura);
      celulas.forEach(({ celula }, quadro) => {
        for (let y = 0; y < altura; y++) {
          for (let x = 0; x < largura; x++) {
            const [mx, my] = [x0 + x, y0 + y];
            if (opaco(celula, x, y) && (mx < 0 || my < 0 || mx >= TAMANHO || my >= TAMANHO)) {
              throw new Error(`Objeto fora do quadro: ${animacao} > ${tag}, quadro ${quadro}, pixel (${mx}, ${my}).`);
            }
          }
        }
      });
    }
  }
}

// ---------- Montagem da folha ----------
// Cada tag começa uma linha e usa o tamanho de quadro da sua animação.
const LARGURA_FOLHA = 8 * TAMANHO;

function renderizar(animacoes) {
  return animacoes.map(({ largura = TAMANHO, altura = TAMANHO, tag, quadros }) => ({
    tag,
    largura,
    altura,
    celulas: quadros.map(({ duracao, cabeca, desenhar }) => {
      const celula = criarCanvas(largura, altura);
      desenhar(celula);
      return { duracao, cabeca, celula };
    }),
  }));
}

// Onde cada quadro de uma tag fica na folha, a partir da linha `topo`: os iguais dividem o mesmo lugar.
function distribuir({ largura, altura, celulas }, topo) {
  const colunas = Math.floor(LARGURA_FOLHA / largura);
  const lugares = new Map();
  const posicoes = celulas.map(({ celula }) => {
    const pixels = Buffer.from(celula.dados).toString('latin1');
    const n = lugares.size;
    if (!lugares.has(pixels)) lugares.set(pixels, [(n % colunas) * largura, topo + Math.floor(n / colunas) * altura]);
    return lugares.get(pixels);
  });
  return { posicoes, base: topo + Math.ceil(lugares.size / colunas) * altura };
}

// A cabeça em cada quadro, como um slice do Aseprite: uma chave vale até a próxima.
function sliceDaCabeca(cabecas) {
  const keys = cabecas.flatMap(([x, y], frame) =>
    frame > 0 && cabecas[frame - 1].join() === [x, y].join() ? [] : [{ frame, bounds: { x, y, w: 1, h: 1 } }]);
  return { name: 'cabeca', color: '#0000ffff', keys };
}

function montarFolha(renderizadas) {
  const frames = [];
  const frameTags = [];
  const copias = [];

  let base = 0;
  for (const animacao of renderizadas) {
    const { tag, largura: w, altura: h, celulas } = animacao;
    const distribuicao = distribuir(animacao, base);
    frameTags.push({ name: tag, from: frames.length, to: frames.length + celulas.length - 1, direction: 'forward' });
    celulas.forEach(({ duracao, celula }, i) => {
      const [x, y] = distribuicao.posicoes[i];
      copias.push([celula, x, y]);
      frames.push({
        filename: `${tag}_${i}`,
        frame: { x, y, w, h },
        rotated: false,
        trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w, h },
        sourceSize: { w, h },
        duration: duracao,
      });
    });
    base = distribuicao.base;
  }
  const folha = criarCanvas(LARGURA_FOLHA, base);
  for (const [celula, x, y] of copias) copiar(celula, folha, x, y);

  const cabecas = renderizadas.flatMap(({ celulas }) => celulas.map(({ cabeca }) => cabeca));
  const meta = {
    app: 'ClaudePet gen-sprite',
    version: '2.0',
    image: 'sheet.png',
    format: 'RGBA8888',
    size: { w: folha.w, h: folha.h },
    scale: '1',
    frameTags,
    ...(cabecas.includes(undefined) ? {} : { slices: [sliceDaCabeca(cabecas)] }),
  };
  return { folha, json: { frames, meta } };
}

function copiar(origem, destino, x0, y0) {
  for (let y = 0; y < origem.h; y++) {
    const inicio = y * origem.w * 4;
    destino.dados.set(origem.dados.subarray(inicio, inicio + origem.w * 4), ((y0 + y) * destino.w + x0) * 4);
  }
}

// ---------- Ícone ----------
// Recorta o personagem num quadrado com margem e amplia por vizinho mais próximo, em escala inteira.
function recortarQuadrado(origem, margem) {
  const caixa = { x0: origem.w, y0: origem.h, x1: -1, y1: -1 };
  for (let y = 0; y < origem.h; y++) {
    for (let x = 0; x < origem.w; x++) {
      if (!opaco(origem, x, y)) continue;
      Object.assign(caixa, { x0: Math.min(caixa.x0, x), y0: Math.min(caixa.y0, y), x1: Math.max(caixa.x1, x), y1: Math.max(caixa.y1, y) });
    }
  }
  const [largura, altura] = [caixa.x1 - caixa.x0 + 1, caixa.y1 - caixa.y0 + 1];
  const lado = Math.max(largura, altura) + margem * 2;
  const destino = criarCanvas(lado, lado);
  const [sobraX, sobraY] = [Math.floor((lado - largura) / 2), Math.floor((lado - altura) / 2)];
  for (let y = 0; y < altura; y++) {
    for (let x = 0; x < largura; x++) {
      const i = ((caixa.y0 + y) * origem.w + caixa.x0 + x) * 4;
      destino.dados.set(origem.dados.subarray(i, i + 4), ((sobraY + y) * lado + sobraX + x) * 4);
    }
  }
  return destino;
}

function ampliarCentralizado(origem, lado) {
  const escala = Math.floor(lado / origem.w);
  const margem = Math.floor((lado - origem.w * escala) / 2);
  const destino = criarCanvas(lado, lado);
  for (let y = 0; y < destino.h; y++) {
    for (let x = 0; x < destino.w; x++) {
      const ox = Math.floor((x - margem) / escala);
      const oy = Math.floor((y - margem) / escala);
      if (ox < 0 || oy < 0 || ox >= origem.w || oy >= origem.h) continue;
      const i = (oy * origem.w + ox) * 4;
      destino.dados.set(origem.dados.subarray(i, i + 4), (y * lado + x) * 4);
    }
  }
  return destino;
}

// ---------- PNG escrito à mão ----------
const TABELA_CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = TABELA_CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function bloco(tipo, dados) {
  const corpoDoBloco = Buffer.concat([Buffer.from(tipo, 'ascii'), dados]);
  const tamanho = Buffer.alloc(4);
  tamanho.writeUInt32BE(dados.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpoDoBloco));
  return Buffer.concat([tamanho, corpoDoBloco, crc]);
}

function codificarPng({ w, h, dados }) {
  const cabecalho = Buffer.alloc(13);
  cabecalho.writeUInt32BE(w, 0);
  cabecalho.writeUInt32BE(h, 4);
  cabecalho.set([8, 6, 0, 0, 0], 8); // 8 bits, RGBA, sem entrelaçamento
  const bytesPorLinha = w * 4;
  const bruto = Buffer.alloc(h * (bytesPorLinha + 1)); // cada linha começa com o filtro 0
  for (let y = 0; y < h; y++) {
    bruto.set(dados.subarray(y * bytesPorLinha, (y + 1) * bytesPorLinha), y * (bytesPorLinha + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloco('IHDR', cabecalho),
    bloco('IDAT', deflateSync(bruto, { level: 9 })),
    bloco('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- Saída ----------
const SKIN = {
  nome: 'Claude',
  quadro: [TAMANHO, TAMANHO],
  escala: 3,
  fps: 8, // só vale para quadros sem `duration`; todos os nossos têm
  cabeca: [24, 26], // topo do corpo, no centro
  mao: [38, 33], // ponta do braço direito em repouso
  tags: {
    ocioso: 'idle',
    olhar_esquerda: 'look_left',
    olhar_direita: 'look_right',
    acenar: 'wave',
    pensando: 'think',
    trabalhando: 'work',
    martelando: 'work_bash',
    escrevendo: 'work_write',
    investigando: 'work_search',
    internet: 'work_web',
    ajudantes: 'helpers',
    organizando: 'compact',
    acender: 'alert_on',
    alerta: 'alert',
    sorrir: 'smile',
    feliz: 'happy',
    tropeco: 'stumble',
    erro: 'error',
    susto: 'startle',
    dormindo: 'sleep',
    espreguicar: 'stretch',
    cafe: 'coffee',
    lendo: 'read',
    tchau: 'bye',
    pendurado: 'dangle',
    pulo: 'jump',
    carinho: 'pet',
    desconectado: 'offline',
    carinho_dormindo: 'sleep_pet',
    plantinha: 'water',
    fones: 'music',
    borboleta: 'butterfly',
    aniversario: 'birthday',
    meia_noite: 'new_year',
  },
};

function gravar(caminho, conteudo) {
  mkdirSync(dirname(caminho), { recursive: true });
  writeFileSync(caminho, conteudo);
  console.log(`Gerado: ${caminho}`);
}

const json = (objeto) => JSON.stringify(objeto, null, 2) + '\n';

const corpoRenderizado = renderizar([...ANIMACOES_CORPO, ...CENAS.map((c) => c.corpo)]);
const objetosRenderizados = renderizar([...OBJETOS, ...CENAS.map((c) => c.objeto)]);
const objetosJson = OBJETOS_POR_ANIMACAO;
verificarObjetosNoQuadro(objetosJson, SKIN, objetosRenderizados);

const folhaCorpo = montarFolha(corpoRenderizado);
gravar(join(PASTA_SKIN, 'sheet.png'), codificarPng(folhaCorpo.folha));
gravar(join(PASTA_SKIN, 'sheet.json'), json(folhaCorpo.json));
gravar(join(PASTA_SKIN, 'skin.json'), json(SKIN));

const folhaObjetos = montarFolha([...objetosRenderizados, ...renderizar([...ENFEITES, ...AJUDANTES, ...BANDEIRA])]);
gravar(join(PASTA_COMUM, 'sheet.png'), codificarPng(folhaObjetos.folha));
gravar(join(PASTA_COMUM, 'sheet.json'), json(folhaObjetos.json));
gravar(join(PASTA_COMUM, 'objetos.json'), json(objetosJson));

// Com 1 px de margem o quadrado tem 32 px de lado: nos ícones de 32, 64 e 256 px cada pixel da arte cai inteiro.
// `npm run gen:sprite` gera em seguida os ícones do Windows (src-tauri/icons) a partir desta imagem.
const primeiroQuadroOcioso = corpoRenderizado[0].celulas[0].celula;
gravar(CAMINHO_ICONE, codificarPng(ampliarCentralizado(recortarQuadrado(primeiroQuadroOcioso, 1), TAMANHO_ICONE)));
