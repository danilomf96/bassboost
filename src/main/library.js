'use strict';

const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const { Readable } = require('node:stream');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { atomicWrite } = require('./sistema/system-audio');
const { cleanLoop } = require('../shared/bpm');
const { cleanAnalysis } = require('../shared/analysis');

// Formats Chromium decodes out of the box. WMA/AC3 are not supported by Electron; neither is H.265/HEVC video (many phones record it).
// A .mov plays only when it holds H.264, so it is served as MP4 and a failure is reported by the player.
const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'];
const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'webm', 'mov'];
const EXTENSIONS = [...AUDIO_EXTENSIONS, ...VIDEO_EXTENSIONS];
// The analysis (and the loop) decode the whole file into memory: above these sizes the file is played but never analysed.
const MAX_ANALYSIS_BYTES = Object.freeze({ audio: 200 * 1024 * 1024, video: 80 * 1024 * 1024 });
const MAX_TRACKS = 500;

const extensionOf = file => path.extname(file).slice(1).toLowerCase();
const titleOf = file => path.basename(file, path.extname(file));
const kindOf = file => VIDEO_EXTENSIONS.includes(extensionOf(file)) ? 'video' : 'audio';

class MusicLibrary {
  constructor(directory, { maxAnalysisBytes = MAX_ANALYSIS_BYTES } = {}) {
    this.maxAnalysisBytes = maxAnalysisBytes;
    this.file = path.join(directory, 'playlist.json');
    this.tracks = [];
    this.queue = Promise.resolve();
  }
  async load() {
    try {
      const data = await fs.readFile(this.file, 'utf8');
      if (data.length > 1 << 20) throw new Error('playlist.json excede o limite.');
      const raw = JSON.parse(data);
      const seen = new Set();
      this.tracks = [];
      for (const item of Array.isArray(raw?.tracks) ? raw.tracks : []) {
        if (!item || typeof item.path !== 'string' || !path.isAbsolute(item.path) || !EXTENSIONS.includes(extensionOf(item.path))) continue;
        const key = item.path.toLowerCase();
        if (seen.has(key) || this.tracks.length >= MAX_TRACKS) continue;
        seen.add(key);
        const track = { id: typeof item.id === 'string' && /^[0-9a-f-]{36}$/.test(item.id) ? item.id : randomUUID(), path: item.path };
        const loop = cleanLoop(item.loop);
        if (loop) track.loop = loop;
        const analysis = cleanAnalysis(item.analysis); // from an older version: dropped and analysed again
        if (analysis) track.analysis = analysis;
        this.tracks.push(track);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') this.loadError = 'Não foi possível ler a playlist; a lista começou vazia.';
      this.tracks = [];
    }
  }
  save() {
    const payload = JSON.stringify({ version: 1, tracks: this.tracks }, null, 2) + '\n';
    this.queue = this.queue.then(async () => { await fs.mkdir(path.dirname(this.file), { recursive: true }); await atomicWrite(this.file, payload); }).catch(() => {});
    return this.queue;
  }
  // The renderer never sees file paths, only ids, names and whether the file is still there.
  async list() {
    return Promise.all(this.tracks.map(async track => {
      let missing = false, size = 0;
      try { const stat = await fs.stat(track.path); missing = !stat.isFile(); size = stat.size; } catch { missing = true; }
      const kind = kindOf(track.path);
      return { id: track.id, name: titleOf(track.path), ext: extensionOf(track.path), kind, size, analyzable: size <= this.maxAnalysisBytes[kind], missing, loop: track.loop ? { ...track.loop } : null, analysis: track.analysis || null };
    }));
  }
  async add(paths) {
    const known = new Set(this.tracks.map(track => track.path.toLowerCase()));
    const added = [], skipped = [];
    for (const file of paths) {
      if (typeof file !== 'string' || !path.isAbsolute(file) || !EXTENSIONS.includes(extensionOf(file))) { skipped.push(String(file)); continue; }
      if (known.has(file.toLowerCase())) continue;
      if (this.tracks.length >= MAX_TRACKS) throw new Error(`A playlist aceita até ${MAX_TRACKS} músicas.`);
      try { if (!(await fs.stat(file)).isFile()) throw new Error(); } catch { skipped.push(file); continue; }
      known.add(file.toLowerCase());
      const track = { id: randomUUID(), path: file };
      this.tracks.push(track);
      added.push(track.id);
    }
    if (added.length) await this.save();
    return { added: added.length, skipped: skipped.length };
  }
  async remove(id) {
    const before = this.tracks.length;
    this.tracks = this.tracks.filter(track => track.id !== id);
    if (this.tracks.length !== before) await this.save();
  }
  // Loop points of one track (BPM, start, length in beats); null removes the loop.
  async setLoop(id, loop) {
    const track = this.tracks.find(item => item.id === id);
    if (!track) throw new Error('Música não encontrada na playlist.');
    if (loop !== null && kindOf(track.path) === 'video') throw new Error('O loop só vale para músicas, não para vídeos.');
    if (loop === null) delete track.loop;
    else {
      const cleaned = cleanLoop(loop);
      if (!cleaned) throw new Error('Loop inválido.');
      track.loop = cleaned;
    }
    await this.save();
  }
  // Analysis of one track (sound bounds, LUFS, BPM, key), kept next to its loop; malformed results are refused.
  async setAnalysis(id, analysis) {
    const track = this.tracks.find(item => item.id === id);
    if (!track) throw new Error('Música não encontrada na playlist.');
    const cleaned = cleanAnalysis(analysis);
    if (!cleaned) throw new Error('Análise inválida.');
    track.analysis = cleaned;
    await this.save();
  }
  async clear() { this.tracks = []; await this.save(); }
  resolve(id) { return this.tracks.find(track => track.id === id)?.path || null; }
}

const MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

// Serves a track with HTTP range support: without 206 answers Chromium cannot seek and would buffer the whole song.
async function serveTrack(file, rangeHeader) {
  const { size } = await fs.stat(file);
  const headers = { 'Content-Type': MIME[extensionOf(file)] || 'application/octet-stream', 'Accept-Ranges': 'bytes' };
  let start = 0, end = size - 1, status = 200;
  const range = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader || '');
  if (range && (range[1] || range[2])) {
    if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(Number(range[2]), size - 1); }
    else start = Math.max(0, size - Number(range[2]));
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(size ? end - start + 1 : 0);
  if (!size) return new Response(null, { status, headers });
  return new Response(Readable.toWeb(createReadStream(file, { start, end })), { status, headers });
}

module.exports = { MusicLibrary, EXTENSIONS, AUDIO_EXTENSIONS, VIDEO_EXTENSIONS, MAX_ANALYSIS_BYTES, MAX_TRACKS, serveTrack };
