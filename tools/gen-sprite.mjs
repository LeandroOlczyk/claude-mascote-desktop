// Gera a arte provisória do ClaudePet: skins/claude/{sheet.png,sheet.json,skin.json} e tools/icon.png.
// Node puro, sem dependências. A saída é sempre a mesma (determinística).
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PASTA_SKIN = join(RAIZ, 'skins', 'claude');
const CAMINHO_ICONE = join(RAIZ, 'tools', 'icon.png');

const TAMANHO = 48;
const COLUNAS = 8;
const TAMANHO_ICONE = 1024;

// ---------- Paleta ----------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const CORPO = hex('#D97757');
const SOMBRA = hex('#B5573A');
const TINTA = hex('#2B1D16');
const BRANCO = hex('#FFFFFF');
const LAMPADA = hex('#F7D154');
const CINZA = hex('#9AA0A6');

// ---------- Canvas RGBA ----------
function criarCanvas(w, h) {
  return { w, h, dados: new Uint8Array(w * h * 4), dx: 0, dy: 0 };
}

// Todo desenho é deslocado por (dx, dy): é assim que o quadro "pula" ou "treme".
function deslocar(c, dx, dy) {
  c.dx = dx;
  c.dy = dy;
}

function pixel(c, x, y, cor) {
  const px = x + c.dx;
  const py = y + c.dy;
  if (px < 0 || py < 0 || px >= c.w || py >= c.h) return;
  c.dados.set([...cor, 255], (py * c.w + px) * 4);
}

const corEm = (cor, x, y) => (typeof cor === 'function' ? cor(x, y) : cor);

function retangulo(c, x0, y0, x1, y1, cor) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) pixel(c, x, y, corEm(cor, x, y));
}

function retanguloArredondado(c, x0, y0, x1, y1, cor, raio = 3) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const ex = Math.max(x0 + raio - x, x - (x1 - raio), 0);
      const ey = Math.max(y0 + raio - y, y - (y1 - raio), 0);
      if (ex * ex + ey * ey <= raio * raio + 1) pixel(c, x, y, corEm(cor, x, y));
    }
  }
}

function circulo(c, cx, cy, raio, cor) {
  for (let y = cy - raio; y <= cy + raio; y++) {
    for (let x = cx - raio; x <= cx + raio; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= raio * raio + raio) pixel(c, x, y, cor);
    }
  }
}

function pontos(c, lista, cor) {
  for (const [x, y] of lista) pixel(c, x, y, cor);
}

// ---------- Peças do personagem ----------
const CORPO_PE = { x0: 14, x1: 33, base: 37 };
const OLHOS_X = [19, 27];

function desenharPerna(c, x) {
  retangulo(c, x, 38, x + 3, 41, TINTA);
  retangulo(c, x + 1, 38, x + 2, 40, SOMBRA);
}

function desenharBraco(c, x, y) {
  retangulo(c, x, y, x + 2, y + 4, TINTA);
  retangulo(c, x + 1, y + 1, x + 1, y + 3, CORPO);
}

function desenharCorpo(c, { x0, y0, x1, y1 }) {
  retangulo(c, x0 + 2, y0 - 2, x0 + 5, y0, TINTA); // orelhas
  retangulo(c, x1 - 5, y0 - 2, x1 - 2, y0, TINTA);
  retangulo(c, x0 + 3, y0 - 1, x0 + 4, y0 - 1, CORPO);
  retangulo(c, x1 - 4, y0 - 1, x1 - 3, y0 - 1, CORPO);
  retanguloArredondado(c, x0, y0, x1, y1, TINTA);
  retanguloArredondado(c, x0 + 1, y0 + 1, x1 - 1, y1 - 1, (_x, y) => (y >= y1 - 3 ? SOMBRA : CORPO), 2);
}

const ESTILOS_OLHOS = {
  aberto(c, x, y) {
    retangulo(c, x, y, x + 1, y + 2, TINTA);
    pixel(c, x, y, BRANCO);
  },
  piscando: (c, x, y) => retangulo(c, x, y + 2, x + 1, y + 2, TINTA),
  semicerrado: (c, x, y) => retangulo(c, x, y + 1, x + 1, y + 2, TINTA),
  x: (c, x, y) => pontos(c, [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]].map(([a, b]) => [x + a, y + b]), TINTA),
  feliz: (c, x, y) => pontos(c, [[0, 2], [1, 1], [2, 2], [1, 0]].map(([a, b]) => [x + a, y + b]), TINTA),
};

function desenharOlhos(c, estilo, y) {
  for (const x of OLHOS_X) ESTILOS_OLHOS[estilo](c, x, y);
}

const ESTILOS_BOCA = {
  sorriso: (c, y) => pontos(c, [[22, y], [25, y], [23, y + 1], [24, y + 1]], TINTA),
  reta: (c, y) => retangulo(c, 23, y + 1, 24, y + 1, TINTA),
  triste: (c, y) => pontos(c, [[23, y], [24, y], [22, y + 1], [25, y + 1]], TINTA),
  o: (c, y) => retangulo(c, 23, y, 24, y + 1, TINTA),
  aberta(c, y) {
    retangulo(c, 22, y, 25, y + 1, TINTA);
    retangulo(c, 23, y + 1, 24, y + 1, SOMBRA);
  },
  bocejo(c, y) {
    retangulo(c, 22, y, 25, y + 3, TINTA);
    retangulo(c, 23, y + 2, 24, y + 3, SOMBRA);
  },
};

// Bichinho em pé. `achatar` encurta o corpo (respirar, agachar); os braços são 'baixo', 'meio' ou 'cima'.
function desenharBichinho(c, { achatar = 0, olhos = 'aberto', boca = 'sorriso', bracoE = 'baixo', bracoD = 'baixo' } = {}) {
  const topo = 22 + achatar;
  const alturaBraco = { baixo: topo + 6, meio: topo + 3, cima: topo };
  desenharPerna(c, 17);
  desenharPerna(c, 27);
  desenharBraco(c, 11, alturaBraco[bracoE]);
  desenharBraco(c, 34, alturaBraco[bracoD]);
  desenharCorpo(c, { x0: CORPO_PE.x0, y0: topo, x1: CORPO_PE.x1, y1: CORPO_PE.base });
  desenharOlhos(c, olhos, topo + 5);
  ESTILOS_BOCA[boca](c, topo + 9);
}

// Bichinho deitado, dormindo.
function desenharDeitado(c, respiracao) {
  desenharCorpo(c, { x0: 8, y0: 30 + respiracao, x1: 39, y1: 40 });
  for (const x of [14, 30]) retangulo(c, x, 34 + respiracao, x + 2, 34 + respiracao, TINTA);
  pontos(c, [[22, 36 + respiracao], [23, 36 + respiracao]], TINTA);
}

// ---------- Enfeites ----------
function desenharLampada(c, acesa) {
  circulo(c, 24, 11, 4, TINTA);
  circulo(c, 24, 11, 3, acesa ? LAMPADA : CINZA);
  if (acesa) pixel(c, 23, 10, BRANCO);
  retangulo(c, 22, 16, 26, 17, TINTA);
  retangulo(c, 23, 16, 25, 16, CINZA);
  if (!acesa) return;
  const raios = [[24, 3], [24, 4], [16, 6], [17, 7], [32, 6], [31, 7], [14, 12], [15, 12], [34, 12], [33, 12]];
  pontos(c, raios, LAMPADA);
}

function desenharPontinhos(c, quantidade) {
  for (let i = 0; i < quantidade; i++) {
    retangulo(c, 17 + i * 6, 14, 20 + i * 6, 17, TINTA);
    retangulo(c, 18 + i * 6, 15, 19 + i * 6, 16, BRANCO);
  }
}

function desenharNuvem(c, dx) {
  const bolhas = [[19 + dx, 12, 3], [24 + dx, 10, 4], [29 + dx, 12, 3]];
  for (const [x, y, r] of bolhas) circulo(c, x, y, r + 1, TINTA);
  for (const [x, y, r] of bolhas) circulo(c, x, y, r, CINZA);
  pontos(c, [[22 + dx, 8], [23 + dx, 8]], BRANCO);
}

function desenharMartelo(c, x, topo, faisca) {
  retangulo(c, x, topo + 3, x, topo + 12, TINTA);
  retangulo(c, x - 2, topo, x + 2, topo + 3, TINTA);
  retangulo(c, x - 1, topo + 1, x + 1, topo + 2, CINZA);
  if (faisca) pontos(c, [[x + 4, topo + 4], [x + 5, topo + 2], [x + 5, topo + 6]], LAMPADA);
}

function tracarZ(c, x, y, tamanho, cor) {
  const ultimo = tamanho - 1;
  retangulo(c, x, y, x + ultimo, y, cor);
  retangulo(c, x, y + ultimo, x + ultimo, y + ultimo, cor);
  for (let i = 1; i < ultimo; i++) pixel(c, x + ultimo - i, y + i, cor);
}

// Contorno escuro de 1 px: o "Z" aparece tanto em fundo claro quanto em fundo escuro.
function desenharZ(c, x, y, tamanho, cor) {
  for (const dx of [-1, 0, 1]) {
    for (const dy of [-1, 0, 1]) {
      if (dx !== 0 || dy !== 0) tracarZ(c, x + dx, y + dy, tamanho, TINTA);
    }
  }
  tracarZ(c, x, y, tamanho, cor);
}

function desenharZs(c, passo) {
  for (const deslocamento of [0, 2]) {
    const idade = (passo + deslocamento) % 4;
    desenharZ(c, 27 + idade * 3, 26 - idade * 5, idade < 2 ? 3 : 5, idade < 2 ? CINZA : BRANCO);
  }
}

const CONFETES = [[8, 12, LAMPADA], [38, 10, BRANCO], [14, 6, CINZA], [34, 4, SOMBRA], [42, 16, LAMPADA], [4, 20, BRANCO]];

function desenharConfete(c, passo) {
  if (passo === 0) return;
  for (const [x, y, cor] of CONFETES) {
    const caiu = y + passo * 3;
    retangulo(c, x, caiu, x + 1, caiu + 1, cor);
    pixel(c, x + 1, caiu + 2, TINTA);
  }
}

// ---------- Animações (uma função de desenho por quadro) ----------
const quadro = (duracao, desenhar) => ({ duracao, desenhar });

const ANIMACOES = [
  {
    tag: 'idle',
    direcao: 'pingpong',
    quadros: [
      quadro(200, (c) => desenharBichinho(c)),
      quadro(200, (c) => desenharBichinho(c, { achatar: 1 })),
      quadro(200, (c) => desenharBichinho(c, { achatar: 1 })),
      quadro(150, (c) => desenharBichinho(c, { olhos: 'piscando' })),
    ],
  },
  {
    tag: 'work',
    direcao: 'forward',
    quadros: [
      quadro(140, (c) => {
        desenharBichinho(c, { bracoD: 'cima', boca: 'reta' });
        desenharMartelo(c, 38, 14);
      }),
      quadro(100, (c) => {
        desenharBichinho(c, { bracoD: 'meio', boca: 'reta' });
        desenharMartelo(c, 38, 19);
      }),
      quadro(140, (c) => {
        desenharBichinho(c, { bracoD: 'baixo', boca: 'reta', achatar: 1 });
        desenharMartelo(c, 38, 26, true);
      }),
      quadro(100, (c) => {
        desenharBichinho(c, { bracoD: 'meio', boca: 'reta' });
        desenharMartelo(c, 38, 19);
      }),
    ],
  },
  {
    tag: 'think',
    direcao: 'forward',
    quadros: [1, 2, 3, 3].map((n, i) =>
      quadro(i === 3 ? 200 : 160, (c) => {
        desenharBichinho(c, { boca: 'reta', bracoD: 'meio' });
        desenharPontinhos(c, n);
      }),
    ),
  },
  {
    tag: 'alert',
    direcao: 'forward',
    quadros: [
      { pulo: 0, acesa: true },
      { pulo: -3, acesa: true },
      { pulo: -1, acesa: false },
      { pulo: 0, acesa: true },
    ].map(({ pulo, acesa }) =>
      quadro(120, (c) => {
        deslocar(c, 0, pulo);
        desenharBichinho(c, { boca: 'o', bracoE: 'meio', bracoD: 'meio' });
        desenharLampada(c, acesa);
      }),
    ),
  },
  {
    tag: 'happy',
    direcao: 'forward',
    quadros: [
      { pulo: 0, achatar: 1, duracao: 120 },
      { pulo: -3, achatar: 0, duracao: 100 },
      { pulo: -6, achatar: 0, duracao: 100 },
      { pulo: -4, achatar: 0, duracao: 100 },
      { pulo: 0, achatar: 1, duracao: 120 },
      { pulo: 0, achatar: 0, duracao: 160 },
    ].map(({ pulo, achatar, duracao }, passo) =>
      quadro(duracao, (c) => {
        desenharConfete(c, passo);
        deslocar(c, 0, pulo);
        desenharBichinho(c, { olhos: 'feliz', boca: 'aberta', bracoE: 'cima', bracoD: 'cima', achatar });
      }),
    ),
  },
  {
    tag: 'error',
    direcao: 'forward',
    quadros: [0, -1, 1, 0].map((tremida, i) =>
      quadro(150, (c) => {
        deslocar(c, tremida, 0);
        desenharBichinho(c, { olhos: 'x', boca: 'triste' });
        desenharNuvem(c, i % 2 === 0 ? 0 : 1);
      }),
    ),
  },
  {
    tag: 'drowsy',
    direcao: 'forward',
    quadros: [
      { olhos: 'semicerrado', boca: 'reta' },
      { olhos: 'semicerrado', boca: 'bocejo' },
      { olhos: 'piscando', boca: 'bocejo' },
      { olhos: 'semicerrado', boca: 'reta' },
    ].map((pose) => quadro(200, (c) => desenharBichinho(c, { ...pose, achatar: 1 }))),
  },
  {
    tag: 'sleep',
    direcao: 'forward',
    quadros: [0, 1, 2, 3].map((passo) =>
      quadro(200, (c) => {
        desenharDeitado(c, passo === 1 || passo === 2 ? 1 : 0);
        desenharZs(c, passo);
      }),
    ),
  },
];

// ---------- Montagem da folha ----------
function montarFolha() {
  const total = ANIMACOES.reduce((soma, a) => soma + a.quadros.length, 0);
  const linhas = Math.ceil(total / COLUNAS);
  const folha = criarCanvas(COLUNAS * TAMANHO, linhas * TAMANHO);
  const frames = [];
  const frameTags = [];

  let indice = 0;
  for (const animacao of ANIMACOES) {
    frameTags.push({ name: animacao.tag, from: indice, to: indice + animacao.quadros.length - 1, direction: animacao.direcao });
    animacao.quadros.forEach(({ duracao, desenhar }, i) => {
      const x = (indice % COLUNAS) * TAMANHO;
      const y = Math.floor(indice / COLUNAS) * TAMANHO;
      const celula = criarCanvas(TAMANHO, TAMANHO);
      desenhar(celula);
      copiar(celula, folha, x, y);
      frames.push({
        filename: `${animacao.tag}_${i}`,
        frame: { x, y, w: TAMANHO, h: TAMANHO },
        rotated: false,
        trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w: TAMANHO, h: TAMANHO },
        sourceSize: { w: TAMANHO, h: TAMANHO },
        duration: duracao,
      });
      indice++;
    });
  }

  const meta = {
    app: 'ClaudePet gen-sprite',
    version: '1.0',
    image: 'sheet.png',
    format: 'RGBA8888',
    size: { w: folha.w, h: folha.h },
    scale: '1',
    frameTags,
  };
  return { folha, json: { frames, meta }, primeiroQuadro: primeiroQuadroDe('idle') };
}

function primeiroQuadroDe(tag) {
  const animacao = ANIMACOES.find((a) => a.tag === tag);
  const celula = criarCanvas(TAMANHO, TAMANHO);
  animacao.quadros[0].desenhar(celula);
  return celula;
}

function copiar(origem, destino, x0, y0) {
  for (let y = 0; y < origem.h; y++) {
    const inicio = y * origem.w * 4;
    destino.dados.set(origem.dados.subarray(inicio, inicio + origem.w * 4), ((y0 + y) * destino.w + x0) * 4);
  }
}

// Ampliação por vizinho mais próximo, em escala inteira e centralizada.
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
  const corpo = Buffer.concat([Buffer.from(tipo, 'ascii'), dados]);
  const tamanho = Buffer.alloc(4);
  tamanho.writeUInt32BE(dados.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpo));
  return Buffer.concat([tamanho, corpo, crc]);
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
  nome: 'Claude (provisório)',
  quadro: [TAMANHO, TAMANHO],
  escala: 3,
  fps: 8,
  cabeca: [24, 20],
  mao: [35, 32],
  tags: {
    ocioso: 'idle',
    trabalhando: 'work',
    pensando: 'think',
    alerta: 'alert',
    feliz: 'happy',
    erro: 'error',
    sonolento: 'drowsy',
    dormindo: 'sleep',
  },
};

function gravar(caminho, conteudo) {
  mkdirSync(dirname(caminho), { recursive: true });
  writeFileSync(caminho, conteudo);
  console.log(`Gerado: ${caminho}`);
}

const json = (objeto) => JSON.stringify(objeto, null, 2) + '\n';

const { folha, json: sheetJson, primeiroQuadro } = montarFolha();
gravar(join(PASTA_SKIN, 'sheet.png'), codificarPng(folha));
gravar(join(PASTA_SKIN, 'sheet.json'), json(sheetJson));
gravar(join(PASTA_SKIN, 'skin.json'), json(SKIN));
gravar(CAMINHO_ICONE, codificarPng(ampliarCentralizado(primeiroQuadro, TAMANHO_ICONE)));
