(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BassBoostMix = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // EQ de cada deck: três bandas, de -24 a +6 dB, com "kill" (corte total da banda).
  const EQ_MIN_DB = -24, EQ_MAX_DB = 6, KILL_DB = -60;
  const EQ_BANDS = Object.freeze([
    Object.freeze({ id: 'low', label: 'Grave', type: 'lowshelf', frequency: 100, q: 0.707 }),
    Object.freeze({ id: 'mid', label: 'Médio', type: 'peaking', frequency: 1000, q: 0.9 }),
    Object.freeze({ id: 'high', label: 'Agudo', type: 'highshelf', frequency: 8000, q: 0.707 })
  ]);

  // Ganho automático: leva cada música ao mesmo LUFS integrado (o medido na análise). O ganho tem limite, para uma música
  // muito baixa ou muito alta não virar um estouro ou um sussurro, e sem LUFS medido o ganho é 0.
  const TRIM_LIMIT_DB = 6;
  const LUFS_TARGETS = Object.freeze([-16, -14, -12, -10]);
  const DEFAULT_LUFS_TARGET = -14;

  const dbToGain = db => Math.pow(10, db / 20);
  const clampEqDb = db => Number.isFinite(db) ? Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, db)) : 0;
  // O ganho de uma banda: o valor escolhido, ou o corte total quando o kill está ligado.
  const eqBandDb = (db, kill = false) => kill ? KILL_DB : clampEqDb(db);

  function trimDb(lufs, target = DEFAULT_LUFS_TARGET, limit = TRIM_LIMIT_DB) {
    if (!Number.isFinite(lufs) || !Number.isFinite(target)) return 0;
    const trim = Math.round(Math.max(-limit, Math.min(limit, target - lufs)) * 10) / 10;
    return trim + 0; // sem -0
  }

  // Crossfader de topo plano, como numa mesa de DJ: no centro os dois lados valem 100% (um deck sozinho soa como sem crossfader)
  // e, indo para um lado, o outro desce em cosseno/seno. Com duas músicas juntas o centro soma mais que cada uma (cerca de +3 dB
  // se não tiverem nada em comum); quem mixa compensa com o volume. 0 = só o deck A, 1 = só o deck B. Posição inválida vale o centro.
  const snap = value => value < 1e-9 ? 0 : value;
  function crossfaderGains(position) {
    const x = Number.isFinite(position) ? Math.max(0, Math.min(1, position)) : 0.5;
    return {
      a: x <= 0.5 ? 1 : snap(Math.cos((x - 0.5) * Math.PI)),
      b: x >= 0.5 ? 1 : snap(Math.sin(x * Math.PI))
    };
  }

  return Object.freeze({ EQ_MIN_DB, EQ_MAX_DB, KILL_DB, EQ_BANDS, TRIM_LIMIT_DB, LUFS_TARGETS, DEFAULT_LUFS_TARGET, dbToGain, clampEqDb, eqBandDb, trimDb, crossfaderGains });
});
