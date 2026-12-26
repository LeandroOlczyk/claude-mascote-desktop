// Confere a arte gerada: skins/claude (catálogo de animações) e skins/_comum (objetos compartilhados).
// Autocontido: não importa nada de src/. Rodar com `node --test tools/skin-claude.test.mjs`.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKINS = join(dirname(fileURLToPath(import.meta.url)), '..', 'skins');

// Animação lógica → tag do Aseprite, como o catálogo da ficha da Fase 2.
const TAGS_ESPERADAS = {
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
};

// As cenas: [quadros, tag do objeto]. O objeto tem o tamanho do quadro do corpo e anda junto com ele, quadro a quadro.
const CENAS = {
  carinho_dormindo: [6, 'coracao_pequeno'],
  plantinha: [14, 'plantinha'],
  fones: [12, 'fones'],
  borboleta: [26, 'borboleta'],
  aniversario: [10, 'bolo'],
  meia_noite: [18, 'fogos'],
};
const OBJETOS_DAS_CENAS = Object.values(CENAS).map(([, objeto]) => objeto);

// O que vai na cabeça: quem põe e tira é o app (src/costume.ts).
const ENFEITES = ['touca', 'gorro', 'chapeu'];

// O que os ajudantes fazem, com a quantidade de quadros de cada tag.
const TAGS_AJUDANTES = {
  ajudante_indo_esquerda: 2,
  ajudante_indo_direita: 2,
  ajudante_acenando: 2,
  ajudante_abrindo: 2,
  ajudante_escrevendo: 9,
  ajudante_comando: 9,
  ajudante_procurando: 5,
  ajudante_pensando: 5,
  ajudantes_extras: 9, // "+1" a "+9"
};

// A bandeirinha de tarefa pronta: parada e subindo.
const TAGS_BANDEIRA = { bandeira: 1, bandeira_subindo: 2 };

const MAXIMO_OBJETO = 24;
const PONTOS_VALIDOS = ['cabeca', 'mao'];

const lerJson = (...partes) => JSON.parse(readFileSync(join(SKINS, ...partes), 'utf8'));

// Largura e altura vêm do IHDR (logo depois da assinatura de 8 bytes e do tamanho/tipo do bloco).
function tamanhoDoPng(...partes) {
  const bytes = readFileSync(join(SKINS, ...partes));
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'assinatura PNG');
  assert.equal(bytes.toString('ascii', 12, 16), 'IHDR');
  return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
}

const quadrosDaTag = (sheet, tag) => sheet.frames.slice(tag.from, tag.to + 1);
const tagPorNome = (sheet, nome) => sheet.meta.frameTags.find((t) => t.name === nome);

function assertDentro(frame, limite, descricao) {
  const { x, y, w, h } = frame.frame;
  assert.ok(x >= 0 && y >= 0 && x + w <= limite.w && y + h <= limite.h, `${descricao}: quadro fora de ${limite.w}×${limite.h}`);
}

describe('skins/claude', () => {
  const skin = lerJson('claude', 'skin.json');
  const sheet = lerJson('claude', 'sheet.json');
  const png = tamanhoDoPng('claude', 'sheet.png');
  const [largura, altura] = skin.quadro;

  test('cada animação lógica aponta para a tag dela', () => {
    assert.deepEqual(skin.tags, TAGS_ESPERADAS);
  });

  test('o tamanho da folha do sheet.json é o do PNG', () => {
    assert.deepEqual(sheet.meta.size, png);
  });

  for (const [logica, nome] of Object.entries(TAGS_ESPERADAS)) {
    test(`tag ${nome} (${logica}): quadros do tamanho do corpo, dentro da imagem`, () => {
      const tag = tagPorNome(sheet, nome);
      assert.ok(tag, `a tag ${nome} não existe no sheet.json`);
      const quadros = quadrosDaTag(sheet, tag);
      if (logica in CENAS) assert.equal(quadros.length, CENAS[logica][0]);
      else assert.ok(quadros.length >= 4 && quadros.length <= 8, `${quadros.length} quadros`);
      for (const quadro of quadros) {
        assert.deepEqual([quadro.frame.w, quadro.frame.h], [largura, altura]);
        assert.ok(Number.isInteger(quadro.duration) && quadro.duration > 0, 'duration em ms');
        assertDentro(quadro, sheet.meta.size, nome);
        assertDentro(quadro, png, nome);
      }
    });
  }

  test('o slice da cabeça vale desde o primeiro quadro, que é o ponto cabeca, e fica dentro do corpo', () => {
    const [slice, ...outros] = sheet.meta.slices;
    assert.equal(slice.name, 'cabeca');
    assert.equal(outros.length, 0);
    assert.equal(slice.keys[0].frame, 0);
    assert.deepEqual([slice.keys[0].bounds.x, slice.keys[0].bounds.y], skin.cabeca);
    for (const { frame, bounds } of slice.keys) {
      assert.ok(frame < sheet.frames.length);
      assert.ok(bounds.x >= 13 && bounds.x <= 34 && bounds.y >= 18 && bounds.y <= 37, `quadro ${frame}: ${bounds.x},${bounds.y}`);
    }
  });

  test('cabeca e mao ficam dentro do quadro', () => {
    for (const ponto of [skin.cabeca, skin.mao]) {
      assert.ok(ponto[0] >= 0 && ponto[0] < largura && ponto[1] >= 0 && ponto[1] < altura, `ponto ${ponto}`);
    }
  });
});

describe('skins/_comum', () => {
  const sheet = lerJson('_comum', 'sheet.json');
  const objetos = lerJson('_comum', 'objetos.json');
  const png = tamanhoDoPng('_comum', 'sheet.png');

  test('o tamanho da folha do sheet.json é o do PNG', () => {
    assert.deepEqual(sheet.meta.size, png);
  });

  test('objetos.json só cita animações lógicas do catálogo', () => {
    for (const logica of Object.keys(objetos)) assert.ok(logica in TAGS_ESPERADAS, `animação desconhecida: ${logica}`);
  });

  test('trabalho usa o notebook: editor em geral e terminal no Bash', () => {
    for (const anim of ['trabalhando', 'pensando', 'ajudantes']) assert.equal(objetos[anim][0].tag, 'editor');
    assert.equal(objetos.martelando[0].tag, 'terminal');
    assert.equal(objetos.escrevendo[0].tag, 'editor');
  });

  test('todo notebook abre com a mesma tag, de quadros do tamanho dele', () => {
    for (const { tag, abertura } of Object.values(objetos).flat()) {
      assert.equal(abertura, ['editor', 'terminal'].includes(tag) ? 'notebook_abrindo' : undefined, tag);
      if (abertura === undefined) continue;
      const [aberto, ...abrindo] = [tag, abertura].flatMap((nome) => quadrosDaTag(sheet, tagPorNome(sheet, nome)));
      for (const { frame } of abrindo) assert.deepEqual([frame.w, frame.h], [aberto.frame.w, aberto.frame.h]);
    }
  });

  test('a lâmpada do alerta fica acesa sem piscar (um quadro só)', () => {
    assert.equal(objetos.alerta[0].tag, 'lampada');
    assert.equal(quadrosDaTag(sheet, tagPorNome(sheet, 'lampada')).length, 1);
  });

  test('o objeto de cada cena acompanha o corpo: mesma quantidade, mesmas durações, quadro inteiro', () => {
    const corpo = lerJson('claude', 'sheet.json');
    for (const [logica, [, objeto]] of Object.entries(CENAS)) {
      assert.deepEqual(objetos[logica], [{ tag: objeto, ponto: 'cabeca', deslocamento: [0, 22] }], logica);
      const doCorpo = quadrosDaTag(corpo, tagPorNome(corpo, TAGS_ESPERADAS[logica]));
      const doObjeto = quadrosDaTag(sheet, tagPorNome(sheet, objeto));
      assert.deepEqual(doObjeto.map((q) => q.duration), doCorpo.map((q) => q.duration), logica);
      for (const quadro of doObjeto) {
        assert.deepEqual([quadro.frame.w, quadro.frame.h], [48, 48], logica);
        assertDentro(quadro, png, logica);
      }
    }
  });

  test('cada tag do resto do sheet.json tem de 1 a 6 quadros (9 nos ajudantes) de até 24×24 dentro da imagem', () => {
    for (const tag of sheet.meta.frameTags.filter(({ name }) => !(name in TAGS_BANDEIRA) && !OBJETOS_DAS_CENAS.includes(name))) {
      const quadros = quadrosDaTag(sheet, tag);
      if (tag.name in TAGS_AJUDANTES) assert.equal(quadros.length, TAGS_AJUDANTES[tag.name], tag.name);
      else assert.ok(quadros.length >= 1 && quadros.length <= 6, `${tag.name}: ${quadros.length} quadros`);
      for (const quadro of quadros) {
        assert.ok(quadro.frame.w <= MAXIMO_OBJETO && quadro.frame.h <= MAXIMO_OBJETO, `${tag.name}: quadro maior que 24×24`);
        assert.ok(Number.isInteger(quadro.duration) && quadro.duration > 0, `${tag.name}: duration em ms`);
        assertDentro(quadro, png, tag.name);
      }
    }
  });

  test('a bandeirinha fica parada (um quadro só), sobe em dois passos e não aumenta o quadro do corpo', () => {
    for (const [nome, quantidade] of Object.entries(TAGS_BANDEIRA)) {
      const quadros = quadrosDaTag(sheet, tagPorNome(sheet, nome));
      assert.equal(quadros.length, quantidade, nome);
      for (const quadro of quadros) {
        assert.deepEqual([quadro.frame.w, quadro.frame.h], [9, 27], nome);
        assertDentro(quadro, png, nome);
      }
    }
  });

  for (const [logica, lista] of Object.entries(objetos)) {
    test(`${logica}: tags existentes, ponto válido e deslocamento inteiro`, () => {
      assert.ok(Array.isArray(lista) && lista.length > 0);
      for (const { tag, ponto, deslocamento } of lista) {
        assert.ok(tagPorNome(sheet, tag), `a tag ${tag} não existe em _comum/sheet.json`);
        assert.ok(PONTOS_VALIDOS.includes(ponto), `ponto inválido: ${ponto}`);
        assert.ok(Array.isArray(deslocamento) && deslocamento.length === 2 && deslocamento.every(Number.isInteger));
      }
    });
  }

  test('os objetos existem e são usados, e o resto são os enfeites, os ajudantes e a bandeirinha (nada sobrando em _comum)', () => {
    const esperados = ['lampada', 'lampada_acendendo', 'zzz', 'confete', 'fumaca', 'nuvem', 'terminal', 'editor', 'notebook_abrindo', 'lupa', 'antena', 'papeis', 'exclamacao', 'tomada', 'coracao', 'caneca', 'livro', ...OBJETOS_DAS_CENAS];
    const nomes = sheet.meta.frameTags.map((t) => t.name);
    assert.deepEqual([...nomes].sort(), [...esperados, ...ENFEITES, ...Object.keys(TAGS_AJUDANTES), ...Object.keys(TAGS_BANDEIRA)].sort());
    const usados = new Set(Object.values(objetos).flatMap((lista) => lista.flatMap((o) => [o.tag, o.abertura ?? o.tag])));
    assert.deepEqual([...usados].sort(), [...esperados].sort());
  });
});
