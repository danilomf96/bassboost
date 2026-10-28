'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { MusicLibrary, MAX_TRACKS, MAX_ANALYSIS_BYTES, serveTrack } = require('../src/main/library');
const analysis = require('../src/shared/analysis');
const workRoot = path.join(__dirname, '.work');

async function folder(t) {
  await fs.mkdir(workRoot, { recursive: true });
  const dir = await fs.mkdtemp(path.join(workRoot, 'library-'));
  t.after(async () => {
    assert.ok(path.resolve(dir).startsWith(path.resolve(workRoot) + path.sep));
    await fs.rm(dir, { recursive: true, force: true });
  });
  return dir;
}
async function song(dir, name) { const file = path.join(dir, name); await fs.writeFile(file, 'x'); return file; }

test('adiciona só formatos suportados, sem duplicar, e persiste a playlist', async t => {
  const dir = await folder(t);
  const library = new MusicLibrary(dir);
  await library.load();
  const mp3 = await song(dir, 'Abertura.mp3'), wav = await song(dir, 'Intervalo.WAV'), wma = await song(dir, 'Velha.wma'), text = await song(dir, 'notas.txt');
  assert.deepEqual(await library.add([mp3, wav, wma, text, 'relativo.mp3', path.join(dir, 'nao-existe.mp3'), 42]), { added: 2, skipped: 5 });
  assert.deepEqual(await library.add([mp3.toUpperCase(), wav]), { added: 0, skipped: 0 }); // Windows paths ignore case
  const listed = await library.list();
  assert.deepEqual(listed.map(track => [track.name, track.ext, track.missing]), [['Abertura', 'mp3', false], ['Intervalo', 'wav', false]]);
  assert.equal(Object.hasOwn(listed[0], 'path'), false, 'o renderer não recebe caminhos');
  await library.queue;
  const reloaded = new MusicLibrary(dir);
  await reloaded.load();
  assert.deepEqual((await reloaded.list()).map(track => track.id), listed.map(track => track.id));
  assert.equal(reloaded.resolve(listed[1].id), wav);
  assert.equal(reloaded.resolve('inexistente'), null);
});

test('arquivo apagado aparece como ausente e remover/limpar atualizam o disco', async t => {
  const dir = await folder(t);
  const library = new MusicLibrary(dir);
  await library.load();
  const a = await song(dir, 'A.mp3'), b = await song(dir, 'B.flac');
  await library.add([a, b]);
  await fs.rm(a);
  assert.deepEqual((await library.list()).map(track => track.missing), [true, false]);
  const [first] = await library.list();
  await library.remove(first.id);
  assert.deepEqual((await library.list()).map(track => track.name), ['B']);
  await library.clear();
  await library.queue;
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'playlist.json'), 'utf8')).tracks, []);
});

test('playlist corrompida ou com entradas inválidas não derruba a abertura', async t => {
  const dir = await folder(t);
  await fs.writeFile(path.join(dir, 'playlist.json'), '{ quebrado');
  const broken = new MusicLibrary(dir);
  await broken.load();
  assert.deepEqual(broken.tracks, []);
  assert.match(broken.loadError, /playlist/);
  const good = path.join(dir, 'Boa.mp3');
  await fs.writeFile(path.join(dir, 'playlist.json'), JSON.stringify({ tracks: [{ path: good }, { path: 'relativo.mp3' }, { path: path.join(dir, 'x.exe') }, null, { path: good.toUpperCase() }, { id: 'não-é-uuid', path: path.join(dir, 'Outra.ogg') }] }));
  const library = new MusicLibrary(dir);
  await library.load();
  assert.deepEqual(library.tracks.map(track => path.basename(track.path)), ['Boa.mp3', 'Outra.ogg']);
  assert.ok(library.tracks.every(track => /^[0-9a-f-]{36}$/.test(track.id)));
});

test('análise fica salva ao lado do loop sem alterá-lo, e a de outra versão é descartada para ser refeita', async t => {
  const dir = await folder(t);
  const library = new MusicLibrary(dir);
  await library.load();
  await library.add([await song(dir, 'Heroes & Legends.mp3')]);
  const [track] = await library.list();
  const loop = { bpm: 61.5, start: 3.909, beats: 8, enabled: true, grid: 0.0063 };
  await library.setLoop(track.id, loop);
  const result = { v: analysis.VERSION, duration: 200, start: 0.5, end: 199, gaps: [], lufs: -11.2, bpm: 123, bpmConfidence: 0.8, grid: 0.1, key: { code: '8A', confidence: 0.7 }, keyStart: null, keyEnd: null };
  await library.setAnalysis(track.id, result);
  await library.queue;
  const saved = JSON.parse(await fs.readFile(path.join(dir, 'playlist.json'), 'utf8')).tracks[0];
  assert.deepEqual(saved.loop, loop, 'o loop continua igual');
  assert.deepEqual(saved.analysis, analysis.cleanAnalysis(result));
  const reloaded = new MusicLibrary(dir);
  await reloaded.load();
  assert.deepEqual((await reloaded.list())[0].analysis, analysis.cleanAnalysis(result));
  await assert.rejects(library.setAnalysis(track.id, { ...result, v: 99 }), /Análise inválida/);
  await assert.rejects(library.setAnalysis('outra', result), /não encontrada/);
  await fs.writeFile(path.join(dir, 'playlist.json'), JSON.stringify({ version: 1, tracks: [{ ...saved, analysis: { ...saved.analysis, v: 0 } }] }));
  const older = new MusicLibrary(dir);
  await older.load();
  const [again] = await older.list();
  assert.equal(again.analysis, null, 'análise de versão antiga é refeita');
  assert.deepEqual(again.loop, loop);
});

test('limite de músicas da playlist', async t => {
  const dir = await folder(t);
  const library = new MusicLibrary(dir);
  await library.load();
  library.tracks = Array.from({ length: MAX_TRACKS }, (_, i) => ({ id: String(i), path: path.join(dir, `${i}.mp3`) }));
  const extra = await song(dir, 'extra.mp3');
  await assert.rejects(library.add([extra]), /até 500/);
});

test('serveTrack responde 200, 206 e 416 como o Chromium espera para buscar na música', async t => {
  const dir = await folder(t);
  const file = path.join(dir, 'Teste.mp3');
  await fs.writeFile(file, Buffer.from('0123456789'));
  const whole = await serveTrack(file);
  assert.deepEqual([whole.status, whole.headers.get('accept-ranges'), whole.headers.get('content-type'), whole.headers.get('content-length')], [200, 'bytes', 'audio/mpeg', '10']);
  assert.equal(await whole.text(), '0123456789');
  const middle = await serveTrack(file, 'bytes=2-5');
  assert.deepEqual([middle.status, middle.headers.get('content-range'), middle.headers.get('content-length')], [206, 'bytes 2-5/10', '4']);
  assert.equal(await middle.text(), '2345');
  assert.equal(await (await serveTrack(file, 'bytes=7-')).text(), '789');
  assert.equal(await (await serveTrack(file, 'bytes=-3')).text(), '789');
  assert.equal(await (await serveTrack(file, 'bytes=4-999')).text(), '456789');
  assert.equal((await serveTrack(file, 'bytes=10-')).status, 416);
  assert.equal((await serveTrack(file, 'bytes=5-2')).status, 416);
  assert.equal((await serveTrack(file, 'lixo')).status, 200);
  await assert.rejects(serveTrack(path.join(dir, 'sumiu.mp3')), /ENOENT/);
});

test('loop por música: salva, valida, sobrevive à reabertura e pode ser removido', async t => {
  const dir = await folder(t);
  const library = new MusicLibrary(dir);
  await library.load();
  await library.add([await song(dir, 'Vinheta.mp3')]);
  const [track] = await library.list();
  assert.equal(track.loop, null);
  await library.setLoop(track.id, { bpm: 128, start: 4, beats: 16, enabled: true, grid: 0.25 });
  await assert.rejects(library.setLoop(track.id, { bpm: 128, start: 4, beats: 12, enabled: true }), /Loop inválido/);
  await assert.rejects(library.setLoop('outra', null), /não encontrada/);
  await library.queue;
  const reloaded = new MusicLibrary(dir);
  await reloaded.load();
  assert.deepEqual((await reloaded.list())[0].loop, { bpm: 128, start: 4, beats: 16, enabled: true, grid: 0.25 });
  await reloaded.setLoop(track.id, null);
  assert.equal((await reloaded.list())[0].loop, null);
});

test('vídeos entram na playlist com o tipo e o tamanho, e o loop só vale para músicas', async t => {
  const dir = await folder(t);
  const library = new MusicLibrary(dir);
  await library.load();
  const mp4 = await song(dir, 'Institucional.mp4'), webm = await song(dir, 'Teaser.webm'), mov = await song(dir, 'Abertura.MOV'), mp3 = await song(dir, 'Fundo.mp3');
  assert.deepEqual(await library.add([mp4, webm, mov, mp3]), { added: 4, skipped: 0 });
  const listed = await library.list();
  assert.deepEqual(listed.map(track => [track.name, track.ext, track.kind, track.size]), [['Institucional', 'mp4', 'video', 1], ['Teaser', 'webm', 'video', 1], ['Abertura', 'mov', 'video', 1], ['Fundo', 'mp3', 'audio', 1]]);
  await assert.rejects(() => library.setLoop(listed[0].id, { bpm: 120, start: 0, beats: 16, enabled: true }), /só vale para músicas/);
  await library.setLoop(listed[3].id, { bpm: 120, start: 0, beats: 16, enabled: true });
  assert.ok((await library.list())[3].loop, 'a música continua aceitando loop');
  await library.queue;
  const reloaded = new MusicLibrary(dir);
  await reloaded.load();
  assert.deepEqual((await reloaded.list()).map(track => track.kind), ['video', 'video', 'video', 'audio'], 'o tipo vem da extensão e sobrevive ao recarregar');
});

test('arquivo grande demais para decodificar na memória é tocado mas não analisado', async t => {
  const dir = await folder(t);
  const library = new MusicLibrary(dir, { maxAnalysisBytes: { audio: 10, video: 4 } });
  await library.load();
  const small = path.join(dir, 'curto.mp4'), big = path.join(dir, 'longo.mp4'), song3 = path.join(dir, 'musica.mp3');
  await fs.writeFile(small, 'abc'); await fs.writeFile(big, 'abcdefgh'); await fs.writeFile(song3, 'abcdefgh');
  await library.add([small, big, song3]);
  assert.deepEqual((await library.list()).map(track => [track.name, track.size, track.analyzable]), [['curto', 3, true], ['longo', 8, false], ['musica', 8, true]], 'o limite do vídeo é menor que o do áudio');
});

test('o tamanho padrão do limite de análise protege a memória: 200 MB de áudio e 80 MB de vídeo', () => {
  assert.equal(MAX_ANALYSIS_BYTES.audio, 200 * 1024 * 1024);
  assert.equal(MAX_ANALYSIS_BYTES.video, 80 * 1024 * 1024);
  assert.ok(Object.isFrozen(MAX_ANALYSIS_BYTES));
});

test('serveTrack serve vídeo com o tipo certo e aceita faixa de bytes', async t => {
  const dir = await folder(t);
  const file = path.join(dir, 'clipe.mp4');
  await fs.writeFile(file, '0123456789');
  const response = await serveTrack(file, 'bytes=2-5');
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-type'), 'video/mp4');
  assert.equal(response.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(await response.text(), '2345');
});
