/*******************************************************************************
 * AGE 418 - Practical Assignment 1
 * Section 1.6  Vegetation Recovery, Crop Wilting and Moisture Stress Assessment   (CORRECTED VERSION)
 * Kondoa and Bahi Districts, Dodoma Region, Tanzania
 * Sentinel-2 optical indices + Sentinel-1 radar indicators + CHIRPS daily rainfall + ERA5-Land temperature
 *
 * This version has NO 10-day rainfall series. Rainfall events and dry periods are found from DAILY CHIRPS.
 * Everything runs inside Earth Engine (the analysis is done in the Code Editor, no Python needed).
 * It answers exactly the seven requirements of Section 1.6:
 *
 *   1. Estimate vegetation recovery time following rainfall events and dry periods ........ STEP 3 (section 1)
 *   2. Identify periods of vegetation greenness decline ................................. STEP 3 (section 2)
 *   3. Investigate possible crop wilting and vegetation moisture stress ................. STEP 3 (section 3)
 *   4. Examine relationships between rainfall events, temperature and recovery .......... STEP 3 (section 4)
 *   5. Identify spatial differences in vegetation recovery and decline .................. STEP 4 (maps, wards)
 *   6. Compare Sentinel-1 radar indicators with Sentinel-2 optical indices ............... STEP 3 (section 5)
 *   7. Assess whether recovery differs between Masika and Vuli seasons ................... STEP 1 (calendar test)
 *                                                                                           and STEP 3 (section 6)
 *
 * HOW TO RUN: set STEP = 1, press Run, study the Console and Map; then 2, 3, 4, 5.
 *
 *   STEP 1  Seasonal calendar test (CHIRPS monthly rainfall): is the rainfall unimodal (Msimu) or
 *           bimodal (Vuli + Masika)? This decides how requirement 7 is reported.
 *   STEP 2  Daily rainfall: dry periods and rainfall events of every season (inputs of 1 and 4)
 *   STEP 3  Satellite series (6-day composites) + the analysis of requirements 1, 2, 3, 4, 6 and 7
 *   STEP 4  Spatial differences (requirement 5): maps of recovery time, vegetation loss and
 *           greenness decline, and a ward table
 *   STEP 5  Exports -> Google Drive folder AGE418_1.6_recovery (tables and rasters)
 *
 * OUTPUT FOLDERS (local repository)
 *   T* tables  -> outputs/1.6_recovery/tables
 *   G* rasters -> outputs/1.6_recovery/gis
 *   F* figures -> outputs/1.6_recovery/figures  (charts: pop-out icon > Download PNG;
 *                                                maps: screenshot, Win + Shift + S)
 *
 * IMPORTANT FOR THE REPORT
 *   - Satellite indices are PROXIES of vegetation stress and recovery. They are NOT direct field
 *     measurements of crop wilting (the assignment asks you to say this clearly).
 *   - The satellite series are built from 6-day composites (the Sentinel-1 repeat cycle). A window
 *     with no usable scene is empty; values between windows are linearly interpolated to days.
 *   - Recovery results are based on few events: report counts, medians and the share recovered.
 *   - Masika/Vuli are NOT assumed: STEP 1 tests the calendar and STEP 3 (section 6) reports the
 *     comparison with honest labels.
 ******************************************************************************/

var STEP = 5;                                   // <-- change to 2, 3, 4, 5 and press Run

// <<<SETTINGS_START
// ============================ SETTINGS ======================================
var PROJECT = 'ultra-reflector-516009-c6';      // <-- your Earth Engine Cloud project ID
var NATIONAL_WARDS = 'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';
var DRIVE_FOLDER = 'AGE418_1.6_recovery';
var FIG = 'outputs/1.6_recovery/figures/';
var INCLUDE_KONDOA_TOWN_COUNCIL = true;         // keep the same value as in Sections 1.1-1.3

var SEASON_YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025];   // season Y = Nov(Y) to Apr(Y+1); Sentinel-2 L2A years
var SEASON_YEAR = 2023;      // season shown in the charts of STEPS 2 and 3
var MAP_SEASON = 2023;       // default season of the maps in STEP 4
var EXPORT_MAP_SEASONS = [2023];                  // seasons whose rasters are exported in STEP 5
var BASE_FIRST = 1991, BASE_LAST = 2020;        // climatological normal (STEP 1)
var CHIRPS_ID = 'UCSB-CHC/CHIRPS/V3/DAILY_RNL'; // same as Section 1.2 (v2 alternative: 'UCSB-CHG/CHIRPS/DAILY')

// Definitions (printed again in STEP 3; copy them into the methods section)
var SEASON_MONTHS = [11, 12, 1, 2, 3, 4];       // months in which dry spells and rain events are searched
var DRY_DAY_MM = 1;           // dry day: CHIRPS rainfall below this (mm)
var DRY_SPELL_DAYS = 7;       // dry spell: at least this many consecutive dry days
var EVENT_MM = 20;            // rainfall event: 3-day total at least this (mm) ...
var EVENT_PRIOR_MM = 5;       // ... after at most this much rain in the previous 5 days (mm)
var MIN_DROP = 0.03;          // NDVI loss needed for a dry spell to count as a vegetation-stress episode
var MAX_RECOVERY_DAYS = 60;   // not recovered within this many days after the dry spell = censored
var EVENT_WINDOW_DAYS = 30;   // days after a rainfall event in which the vegetation response is measured
var DECLINE_DROP = 0.03;      // greenness decline: NDVI falls by this much over two 6-day windows ...
var Z_STRESS = 1.0;           // ... or its z-score (against the same window of other seasons) is below -this
var LOW_RAIN_WINDOW_MM = 10;  // a 6-day window with less rain than this is "low rain"
var MIN_SEASONS_Z = 4;        // seasons needed to compute z-scores
var WIN_DAYS = 6;             // length of the satellite composite windows (days)
var N_WIN = 36;               // windows per season (36 x 6 days from 1 November)
// Season parts compared in requirement 7 (months)
var PART_EARLY = [11, 12, 1], PART_LATE = [2, 3, 4];     // early and late Msimu
var PART_VULI = [11, 12], PART_MASIKA = [3, 4];          // windows with Vuli-like and Masika-like TIMING only

// Sentinel-2 and Sentinel-1
var CS_THRESHOLD = 0.60;
var MAX_SCENE_CLOUD = 80;
var S2_BANDS = ['B4', 'B8', 'B11'];
var ORBIT_PASS = 'AUTO';      // 'AUTO' (pass with most scenes), 'ASCENDING' or 'DESCENDING'

// Statistics (kept light: Earth Engine noncommercial projects have a monthly compute quota)
var STATS_SCALE = 300;        // m, zonal statistics of the satellite data
var RASTER_SCALE = 200;       // m, exported rasters
// <<<SETTINGS_END

// ============================================================================
// PART A.  PLAIN JAVASCRIPT ANALYSIS FUNCTIONS (no Earth Engine calls; tested separately)
// ============================================================================
// <<<PURE_JS_START
var DAY = 86400000;
var VARS = ['NDVI', 'NDMI', 'MSI', 'RVI', 'VH_dB'];                       // optical (NDVI, NDMI, MSI) and radar (RVI, VH)
var GREENER = {NDVI: true, NDMI: true, MSI: false, RVI: true, VH_dB: true};   // MSI: lower = less stress
var MIN_DROP_VAR = {NDVI: MIN_DROP, NDMI: 0.02, MSI: 0.05, RVI: 0.02, VH_dB: 0.5};
var RESP_THR = {NDVI: 0.02, NDMI: 0.02, MSI: 0.05, RVI: 0.02, VH_dB: 0.5};

var isNum = function (v) { return typeof v === 'number' && isFinite(v); };
var parseDay = function (s) { var p = s.split('-'); return Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10)); };
var isoDay = function (ms) { return new Date(ms).toISOString().slice(0, 10); };
var monthOfMs = function (ms) { return new Date(ms).getUTCMonth() + 1; };
var cleanRow = function (r) {            // NaN/undefined -> null so that Earth Engine accepts the row
  var o = {};
  Object.keys(r).forEach(function (k) {
    var v = r[k];
    o[k] = (typeof v === 'number' && !isFinite(v)) || v === undefined ? null : v;
  });
  return o;
};

// ---- basic statistics -------------------------------------------------------
var finiteOnly = function (a) { return a.filter(isNum); };
var mean = function (a) { var b = finiteOnly(a); if (!b.length) { return NaN; } var s = 0; b.forEach(function (x) { s += x; }); return s / b.length; };
var sd = function (a) {
  var b = finiteOnly(a);
  if (b.length < 2) { return NaN; }
  var m = mean(b), s = 0;
  b.forEach(function (x) { s += (x - m) * (x - m); });
  return Math.sqrt(s / (b.length - 1));
};
var median = function (a) {
  var b = finiteOnly(a).sort(function (x, y) { return x - y; });
  if (!b.length) { return NaN; }
  var h = Math.floor(b.length / 2);
  return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2;
};
var sumRange = function (a, i0, i1) {
  var s = 0, n = 0;
  for (var i = Math.max(0, i0); i <= Math.min(a.length - 1, i1); i++) { if (isNum(a[i])) { s += a[i]; n++; } }
  return n ? s : NaN;
};
var meanRange = function (a, i0, i1) {
  var s = 0, n = 0;
  for (var i = Math.max(0, i0); i <= Math.min(a.length - 1, i1); i++) { if (isNum(a[i])) { s += a[i]; n++; } }
  return n ? s / n : NaN;
};
var rankArr = function (a) {              // average ranks (ties share the mean rank)
  var idx = a.map(function (v, i) { return [v, i]; }).sort(function (p, q) { return p[0] - q[0]; });
  var r = new Array(a.length);
  var i = 0;
  while (i < idx.length) {
    var j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) { j++; }
    var avg = (i + j) / 2 + 1;
    for (var k = i; k <= j; k++) { r[idx[k][1]] = avg; }
    i = j + 1;
  }
  return r;
};
var normCdf = function (z) {              // standard normal distribution function (Abramowitz-Stegun)
  var t = 1 / (1 + 0.2316419 * Math.abs(z));
  var d = 0.3989423 * Math.exp(-z * z / 2);
  var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
};
var pearson = function (x, y) {
  var xs = [], ys = [];
  for (var i = 0; i < x.length; i++) { if (isNum(x[i]) && isNum(y[i])) { xs.push(x[i]); ys.push(y[i]); } }
  var n = xs.length;
  if (n < 3) { return {r: NaN, n: n, p: NaN}; }
  var mx = mean(xs), my = mean(ys), sxy = 0, sxx = 0, syy = 0;
  for (var j = 0; j < n; j++) { sxy += (xs[j] - mx) * (ys[j] - my); sxx += (xs[j] - mx) * (xs[j] - mx); syy += (ys[j] - my) * (ys[j] - my); }
  if (sxx === 0 || syy === 0) { return {r: NaN, n: n, p: NaN}; }
  var r = sxy / Math.sqrt(sxx * syy);
  var z = n > 3 ? 0.5 * Math.log((1 + r) / (1 - r)) * Math.sqrt(n - 3) : NaN;     // Fisher z (approximate p)
  return {r: r, n: n, p: isNum(z) && Math.abs(r) < 1 ? 2 * (1 - normCdf(Math.abs(z))) : NaN};
};
var spearman = function (x, y) {
  var xs = [], ys = [];
  for (var i = 0; i < x.length; i++) { if (isNum(x[i]) && isNum(y[i])) { xs.push(x[i]); ys.push(y[i]); } }
  if (xs.length < 3) { return {r: NaN, n: xs.length, p: NaN}; }
  return pearson(rankArr(xs), rankArr(ys));
};
var mannWhitney = function (a, b) {       // two-sided, normal approximation with tie correction
  var x = finiteOnly(a), y = finiteOnly(b);
  var n1 = x.length, n2 = y.length;
  if (n1 < 3 || n2 < 3) { return {U: NaN, p: NaN, n1: n1, n2: n2}; }
  var all = x.concat(y), r = rankArr(all), r1 = 0;
  for (var i = 0; i < n1; i++) { r1 += r[i]; }
  var U1 = r1 - n1 * (n1 + 1) / 2, N = n1 + n2;
  var counts = {};
  all.forEach(function (v) { counts[v] = (counts[v] || 0) + 1; });
  var tie = 0;
  Object.keys(counts).forEach(function (k) { var t = counts[k]; tie += t * t * t - t; });
  var varU = n1 * n2 / 12 * ((N + 1) - tie / (N * (N - 1)));
  if (varU <= 0) { return {U: U1, p: NaN, n1: n1, n2: n2}; }
  var z = (U1 - n1 * n2 / 2) / Math.sqrt(varU);
  return {U: U1, p: 2 * (1 - normCdf(Math.abs(z))), n1: n1, n2: n2};
};

// ---- linear interpolation of window values to daily values -------------------------
var interpolate = function (times, values, dayTimes) {
  var pts = [];
  for (var i = 0; i < times.length; i++) { if (isNum(values[i])) { pts.push([times[i], values[i]]); } }
  var out = [], j = 0;
  for (var d = 0; d < dayTimes.length; d++) {
    var t = dayTimes[d];
    if (pts.length < 2 || t < pts[0][0] || t > pts[pts.length - 1][0]) { out.push(NaN); continue; }
    while (j < pts.length - 2 && pts[j + 1][0] < t) { j++; }
    var a = pts[j], b = pts[j + 1];
    out.push(a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]));
  }
  return out;
};

// ---- dry spells and rainfall events (daily arrays aligned with dayTimes) ---------------
var inSeasonDay = function (ms) { return SEASON_MONTHS.indexOf(monthOfMs(ms)) >= 0; };
var findDrySpells = function (dayTimes, rain) {
  var spells = [], start = -1, n = dayTimes.length;
  var close = function (endIdx) {
    var len = endIdx - start + 1;
    if (len >= DRY_SPELL_DAYS) {
      var next = endIdx + 1;
      spells.push({s0: start, s1: endIdx, len: len,
                   rainReturned: next < n && isNum(rain[next]) && rain[next] >= DRY_DAY_MM && inSeasonDay(dayTimes[next])});
    }
  };
  for (var i = 0; i < n; i++) {
    var dry = isNum(rain[i]) && rain[i] < DRY_DAY_MM && inSeasonDay(dayTimes[i]);
    if (dry && start < 0) { start = i; }
    if (!dry && start >= 0) { close(i - 1); start = -1; }
  }
  if (start >= 0) { close(n - 1); }
  return spells;
};
var findRainEvents = function (dayTimes, rain) {
  var events = [], last = -100;
  for (var i = 7; i < dayTimes.length; i++) {
    if (!(isNum(rain[i]) && isNum(rain[i - 1]) && isNum(rain[i - 2]))) { continue; }
    var s3 = rain[i] + rain[i - 1] + rain[i - 2];
    var prev5 = 0;
    for (var k = 3; k <= 7; k++) { prev5 += isNum(rain[i - k]) ? rain[i - k] : 0; }
    if (s3 >= EVENT_MM && prev5 <= EVENT_PRIOR_MM && inSeasonDay(dayTimes[i - 2])) {
      if (i - last > 5) { events.push({idx: i - 2, mm: s3}); }
      last = i;
    }
  }
  return events;
};

// ---- recovery after a dry spell, response after a rainfall event ----------------------
var recoveryAfterSpell = function (ser, s0, s1, greener) {
  var sign = greener ? 1 : -1, n = ser.length;
  var before = -Infinity, i;
  for (i = Math.max(0, s0 - 20); i <= s0; i++) { if (isNum(ser[i])) { before = Math.max(before, sign * ser[i]); } }
  if (before === -Infinity) { return null; }
  var trough = Infinity, troughIdx = -1;
  for (i = s0; i <= Math.min(n - 1, s1 + 10); i++) { if (isNum(ser[i]) && sign * ser[i] < trough) { trough = sign * ser[i]; troughIdx = i; } }
  if (troughIdx < 0) { return null; }
  var drop = before - trough;
  var halfLevel = trough + 0.5 * drop, fullLevel = before - 0.02 * Math.abs(before);
  var half = null, full = null;
  for (i = Math.max(troughIdx, s1 + 1); i <= Math.min(n - 1, s1 + MAX_RECOVERY_DAYS); i++) {
    if (!isNum(ser[i])) { continue; }
    var v = sign * ser[i];
    if (half === null && v >= halfLevel) { half = i - s1; }
    if (full === null && v >= fullLevel) { full = i - s1; }
  }
  return {before: sign * before, trough: sign * trough, drop: drop, half: half, full: full};
};
var responseAfterEvent = function (ser, e, greener, thr) {
  var sign = greener ? 1 : -1, base = ser[e];
  if (!isNum(base)) { return null; }
  var best = -Infinity, first = null;
  for (var i = e; i <= Math.min(ser.length - 1, e + EVENT_WINDOW_DAYS); i++) {
    if (!isNum(ser[i])) { continue; }
    var rise = sign * (ser[i] - base);
    best = Math.max(best, rise);
    if (first === null && rise >= thr) { first = i - e; }
  }
  return best === -Infinity ? null : {first: first, maxRise: best};
};
var partEL = function (m) { return PART_EARLY.indexOf(m) >= 0 ? 'early (Nov-Jan)' : (PART_LATE.indexOf(m) >= 0 ? 'late (Feb-Apr)' : 'other'); };
var partVM = function (m) { return PART_VULI.indexOf(m) >= 0 ? 'Vuli-like timing (Nov-Dec)' : (PART_MASIKA.indexOf(m) >= 0 ? 'Masika-like timing (Mar-Apr)' : 'other'); };

// ---- build the daily and window data of one district and one season ---------------------
var buildSeason = function (district, Y, daily, winRows) {
  var t0 = Date.UTC(Y, 10, 1), tEnd = Date.UTC(Y + 1, 5, 1);
  var dayTimes = [];
  for (var t = t0; t < tEnd; t += DAY) { dayTimes.push(t); }
  var n = dayTimes.length, rain = [], tmax = [], i, k;
  for (i = 0; i < n; i++) { rain.push(NaN); tmax.push(NaN); }
  var place = function (dates, vals, target) {
    for (var q = 0; q < dates.length; q++) {
      var idx = Math.round((parseDay(dates[q]) - t0) / DAY);
      if (idx >= 0 && idx < n && isNum(vals[q])) { target[idx] = vals[q]; }
    }
  };
  if (daily) { place(daily.rainDate, daily.rain, rain); place(daily.eraDate, daily.tmax, tmax); }
  var winT = [], vals = {};
  VARS.forEach(function (v) { vals[v] = []; });
  for (k = 0; k < N_WIN; k++) {
    var row = winRows[k] || {};
    winT.push(t0 + k * WIN_DAYS * DAY + WIN_DAYS * DAY / 2);
    VARS.forEach(function (v) { vals[v].push(isNum(row[v]) ? row[v] : NaN); });
  }
  var ser = {};
  VARS.forEach(function (v) { ser[v] = interpolate(winT, vals[v], dayTimes); });
  var wRain = [], wTmax = [];
  for (k = 0; k < N_WIN; k++) {
    var a = k * WIN_DAYS, b = Math.min(n - 1, a + WIN_DAYS - 1);
    wRain.push(a <= n - 1 ? sumRange(rain, a, b) : NaN);
    wTmax.push(a <= n - 1 ? meanRange(tmax, a, b) : NaN);
  }
  return {district: district, Y: Y, season: Y + '/' + String(Y + 1).slice(2), t0: t0, dayTimes: dayTimes,
          rain: rain, tmax: tmax, winT: winT, win: vals, ser: ser, wRain: wRain, wTmax: wTmax, z: {}};
};
var addZ = function (list) {             // z-scores of every window against the same window of the other seasons
  var keys = VARS.concat(['wTmax']);
  list.forEach(function (S) { S.z = {}; keys.forEach(function (v) { S.z[v] = []; }); });
  keys.forEach(function (v) {
    for (var k = 0; k < N_WIN; k++) {
      var vals = list.map(function (S) { return v === 'wTmax' ? S.wTmax[k] : S.win[v][k]; });
      var m = mean(vals), s = sd(vals), cnt = finiteOnly(vals).length;
      list.forEach(function (S, i) {
        var x = vals[i];
        S.z[v].push(isNum(x) && cnt >= MIN_SEASONS_Z && s > 0 ? (x - m) / s : NaN);
      });
    }
  });
};

// ---- requirement 1: recovery after dry periods and rainfall events --------------------------
var spellEpisodes = function (S) {
  var rows = [];
  findDrySpells(S.dayTimes, S.rain).forEach(function (sp) {
    var ndvi = recoveryAfterSpell(S.ser.NDVI, sp.s0, sp.s1, true);
    var m = monthOfMs(S.dayTimes[sp.s1]);
    var row = {district: S.district, season: S.season, spell_start: isoDay(S.dayTimes[sp.s0]),
               spell_end: isoDay(S.dayTimes[sp.s1]), spell_days: sp.len, rain_returned: sp.rainReturned,
               part_early_late: partEL(m), part_vuli_masika: partVM(m),
               rain_next20_mm: sumRange(S.rain, sp.s1 + 1, sp.s1 + 20),
               tmax_spell: meanRange(S.tmax, sp.s0, sp.s1), tmax_next20: meanRange(S.tmax, sp.s1 + 1, sp.s1 + 20),
               vegetation_loss: 'no'};
    if (ndvi && ndvi.drop >= MIN_DROP_VAR.NDVI) {
      row.vegetation_loss = 'yes';
      VARS.forEach(function (v) {
        var rec = v === 'NDVI' ? ndvi : recoveryAfterSpell(S.ser[v], sp.s0, sp.s1, GREENER[v]);
        if (rec && rec.drop >= MIN_DROP_VAR[v]) {
          row[v + '_drop'] = rec.drop;
          row[v + '_half_days'] = rec.half;
          row[v + '_full_days'] = rec.full;
          row[v + '_half_cens'] = rec.half === null ? MAX_RECOVERY_DAYS : rec.half;     // not recovered = 60 (censored)
        }
      });
      row.NDVI_before = ndvi.before;
      row.NDVI_trough = ndvi.trough;
    }
    rows.push(row);
  });
  return rows;
};
var eventResponses = function (S) {
  var rows = [];
  findRainEvents(S.dayTimes, S.rain).forEach(function (ev) {
    var m = monthOfMs(S.dayTimes[ev.idx]);
    var row = {district: S.district, season: S.season, event_date: isoDay(S.dayTimes[ev.idx]),
               event_3day_mm: ev.mm, part_early_late: partEL(m), part_vuli_masika: partVM(m),
               tmax_after10: meanRange(S.tmax, ev.idx, ev.idx + 10)};
    VARS.forEach(function (v) {
      var r = responseAfterEvent(S.ser[v], ev.idx, GREENER[v], RESP_THR[v]);
      if (r) {
        row[v + '_response_days'] = r.first;
        row[v + '_response_cens'] = r.first === null ? EVENT_WINDOW_DAYS : r.first;
        row[v + '_max_rise_30d'] = r.maxRise;
      }
    });
    rows.push(row);
  });
  return rows;
};

// ---- requirement 2: periods of greenness decline -------------------------------------------
var declinePeriods = function (S) {
  var rows = [], nd = S.win.NDVI, flags = [], k;
  for (k = 0; k < N_WIN; k++) {
    var d2 = k >= 2 && isNum(nd[k]) && isNum(nd[k - 2]) ? nd[k] - nd[k - 2] : NaN;
    var z = S.z.NDVI[k];
    flags.push((isNum(d2) && d2 <= -DECLINE_DROP) || (isNum(z) && z < -Z_STRESS));
  }
  var kPeak = -1, best = -Infinity;
  for (k = 0; k < N_WIN; k++) { if (isNum(nd[k]) && nd[k] > best) { best = nd[k]; kPeak = k; } }
  var spells = findDrySpells(S.dayTimes, S.rain);
  var run = -1;
  var close = function (k1) {
    var k0 = run, a = k0 * WIN_DAYS, b = Math.min(S.dayTimes.length - 1, (k1 + 1) * WIN_DAYS - 1);
    var startVal = k0 > 0 && isNum(nd[k0 - 1]) ? nd[k0 - 1] : nd[k0];
    var endVal = isNum(nd[k1]) ? nd[k1] : NaN;
    var inSpell = spells.some(function (sp) { return sp.s0 <= b && sp.s1 >= a; });
    var m = monthOfMs(S.dayTimes[Math.min(a, S.dayTimes.length - 1)]);
    var zs = [];
    for (var q = k0; q <= k1; q++) { zs.push(S.z.NDVI[q]); }
    rows.push({district: S.district, season: S.season, start: isoDay(S.dayTimes[Math.min(a, S.dayTimes.length - 1)]),
               end: isoDay(S.dayTimes[b]), windows: k1 - k0 + 1, NDVI_start: startVal, NDVI_end: endVal,
               NDVI_change: endVal - startVal, mean_NDVI_z: mean(zs), rain_mm: sumRange(S.rain, a, b),
               tmax_mean: meanRange(S.tmax, a, b), overlaps_dry_spell: inSpell ? 'yes' : 'no',
               type: (k0 > kPeak && m >= 4) ? 'after the peak, April onward (expected senescence)' : 'in-season decline',
               part_early_late: partEL(m)});
    run = -1;
  };
  for (k = 0; k < N_WIN; k++) {
    if (flags[k] && run < 0) { run = k; }
    if (!flags[k] && run >= 0) { close(k - 1); }
  }
  if (run >= 0) { close(N_WIN - 1); }
  return rows;
};

// ---- requirement 3: moisture stress and possible crop wilting (satellite proxies) ------------
var stressWindows = function (S) {
  var rows = [], nd = S.win.NDVI, spells = findDrySpells(S.dayTimes, S.rain);
  for (var k = 0; k < N_WIN; k++) {
    var nz = S.z.NDMI[k], mz = S.z.MSI[k], vz = S.z.NDVI[k], tz = S.z.wTmax[k];
    var a = k * WIN_DAYS, b = Math.min(S.dayTimes.length - 1, a + WIN_DAYS - 1);
    var d2 = k >= 2 && isNum(nd[k]) && isNum(nd[k - 2]) ? nd[k] - nd[k - 2] : NaN;
    var moisture = isNum(nz) && isNum(mz) && nz < -Z_STRESS && mz > Z_STRESS;
    var ndviFall = (isNum(d2) && d2 <= -DECLINE_DROP) || (isNum(vz) && vz < -Z_STRESS);
    var inSpell = spells.some(function (sp) { return sp.s0 <= b && sp.s1 >= a; });
    var lowRain = isNum(S.wRain[k]) && S.wRain[k] < LOW_RAIN_WINDOW_MM;
    var wilt = moisture && ndviFall && (inSpell || lowRain);
    if (moisture || wilt) {
      rows.push({district: S.district, season: S.season, window_start: isoDay(S.dayTimes[a]),
                 NDMI: S.win.NDMI[k], NDMI_z: nz, MSI: S.win.MSI[k], MSI_z: mz, NDVI: nd[k], NDVI_z: vz,
                 rain_mm_window: S.wRain[k], tmax_window: S.wTmax[k], tmax_z: tz,
                 heat_flag: isNum(tz) && tz > Z_STRESS ? 'yes' : 'no', in_dry_spell: inSpell ? 'yes' : 'no',
                 class: wilt ? 'possible wilting risk (proxy)' : 'moisture stress (proxy)',
                 part_early_late: partEL(monthOfMs(S.dayTimes[a]))});
    }
  }
  return rows;
};

// ---- requirement 4: relationships between rainfall, temperature and recovery ----------------
var relations = function (episodes, events) {
  var out = [];
  var rec = episodes.filter(function (e) { return e.vegetation_loss === 'yes' && e.rain_returned; });
  var add = function (set, label, xs, ys) {
    var s = spearman(xs, ys);
    out.push({data: set, relation: label, n: s.n, spearman_rho: s.r, p_approx: s.p});
  };
  var col = function (rows, f) { return rows.map(function (r) { return r[f]; }); };
  [['rain_next20_mm', 'rain in the 20 days after the dry spell (mm)'], ['tmax_spell', 'Tmax during the dry spell'],
   ['tmax_next20', 'Tmax in the 20 days after the dry spell'], ['spell_days', 'dry-spell length (days)'],
   ['NDVI_drop', 'NDVI loss during the spell']].forEach(function (p) {
    add('dry spells', 'NDVI half-recovery time vs ' + p[1], col(rec, p[0]), col(rec, 'NDVI_half_cens'));
  });
  var ev = events.filter(function (e) { return isNum(e.NDVI_response_cens); });
  [['event_3day_mm', 'rainfall of the event (mm)'], ['tmax_after10', 'Tmax in the 10 days after the event']].forEach(function (p) {
    add('rainfall events', 'NDVI response time vs ' + p[1], col(ev, p[0]), col(ev, 'NDVI_response_cens'));
    add('rainfall events', 'NDVI rise within 30 days vs ' + p[1], col(ev, p[0]), col(ev, 'NDVI_max_rise_30d'));
  });
  var tm = median(col(rec, 'tmax_spell'));
  var hot = rec.filter(function (e) { return e.tmax_spell > tm; }).map(function (e) { return e.NDVI_half_cens; });
  var cool = rec.filter(function (e) { return e.tmax_spell <= tm; }).map(function (e) { return e.NDVI_half_cens; });
  var mw = mannWhitney(hot, cool);
  out.push({data: 'dry spells', relation: 'hotter than median (' + (isNum(tm) ? tm.toFixed(1) : 'NA') + ' deg C) vs cooler spells: median NDVI half-recovery days ' +
            (isNum(median(hot)) ? median(hot).toFixed(1) : 'NA') + ' vs ' + (isNum(median(cool)) ? median(cool).toFixed(1) : 'NA'),
            n: hot.length + cool.length, spearman_rho: null, p_approx: mw.p});
  return out;
};

// ---- requirement 6: radar vs optical --------------------------------------------------------
var radarOptical = function (byDistrict, episodes, events) {
  var series = [], pairs = [];
  DISTRICT_NAMES.forEach(function (d) {
    var list = byDistrict[d] || [];
    [['RVI', 'NDVI'], ['VH_dB', 'NDVI'], ['RVI', 'NDMI'], ['VH_dB', 'NDMI']].forEach(function (p) {
      for (var lag = -2; lag <= 2; lag++) {        // lag > 0: the radar value of EARLIER windows (radar leads)
        var xs = [], ys = [];
        list.forEach(function (S) {
          for (var k = 0; k < N_WIN; k++) {
            var kr = k - lag;
            if (kr >= 0 && kr < N_WIN) { xs.push(S.z[p[0]][kr]); ys.push(S.z[p[1]][k]); }
          }
        });
        var c = pearson(xs, ys);
        series.push({district: d, radar: p[0], optical: p[1], radar_leads_by_windows: lag, radar_leads_by_days: lag * WIN_DAYS,
                     r: c.r, n: c.n});
      }
    });
  });
  var rec = episodes.filter(function (e) { return e.vegetation_loss === 'yes' && e.rain_returned; });
  ['RVI', 'VH_dB'].forEach(function (rv) {
    var xs = rec.map(function (e) { return e[rv + '_half_cens']; }), ys = rec.map(function (e) { return e.NDVI_half_cens; });
    var diffs = [];
    rec.forEach(function (e) { if (isNum(e[rv + '_half_cens'])) { diffs.push(e[rv + '_half_cens'] - e.NDVI_half_cens); } });
    var s = spearman(xs, ys);
    pairs.push({comparison: 'half-recovery time after dry spells: ' + rv + ' vs NDVI', n: s.n, spearman_rho: s.r,
                median_radar_minus_NDVI_days: median(diffs), p_approx: s.p});
    var evx = events.map(function (e) { return e[rv + '_response_cens']; }), evy = events.map(function (e) { return e.NDVI_response_cens; });
    var d2 = [];
    events.forEach(function (e) { if (isNum(e[rv + '_response_cens']) && isNum(e.NDVI_response_cens)) { d2.push(e[rv + '_response_cens'] - e.NDVI_response_cens); } });
    var s2 = spearman(evx, evy);
    pairs.push({comparison: 'response time after rainfall events: ' + rv + ' vs NDVI', n: s2.n, spearman_rho: s2.r,
                median_radar_minus_NDVI_days: median(d2), p_approx: s2.p});
  });
  return {series: series, pairs: pairs};
};

// ---- requirement 7: Masika / Vuli (and early / late) comparison -------------------------------
var comparePartsRows = function (episodes, events) {
  var out = [];
  var rec = episodes.filter(function (e) { return e.vegetation_loss === 'yes' && e.rain_returned; });
  var defs = [['part_early_late', 'early (Nov-Jan)', 'late (Feb-Apr)'],
              ['part_vuli_masika', 'Vuli-like timing (Nov-Dec)', 'Masika-like timing (Mar-Apr)']];
  var sets = [['all districts', null]].concat(DISTRICT_NAMES.map(function (d) { return [d, d]; }));
  defs.forEach(function (df) {
    sets.forEach(function (st) {
      var pick = function (rows, g) { return rows.filter(function (r) { return r[df[0]] === g && (st[1] === null || r.district === st[1]); }); };
      [['dry spells', rec, 'NDVI_half_cens', 'NDVI half-recovery time (days, not recovered = 60)'],
       ['dry spells', rec, 'NDVI_drop', 'NDVI loss during the spell'],
       ['dry spells', rec, 'spell_days', 'dry-spell length (days)'],
       ['rainfall events', events, 'NDVI_response_cens', 'NDVI response time (days, no response = 30)'],
       ['rainfall events', events, 'NDVI_max_rise_30d', 'NDVI rise within 30 days']].forEach(function (m) {
        var a = pick(m[1], df[1]).map(function (r) { return r[m[2]]; }), b = pick(m[1], df[2]).map(function (r) { return r[m[2]]; });
        var t = mannWhitney(a, b);
        out.push({comparison: df[1] + ' vs ' + df[2], districts: st[0], data: m[0], metric: m[3],
                  n_first: finiteOnly(a).length, median_first: median(a), n_second: finiteOnly(b).length, median_second: median(b),
                  mannwhitney_p_approx: t.p});
      });
    });
  });
  return out;
};

// ---- the full analysis of one run -----------------------------------------------------------
var analyse = function (byDistrict) {
  var res = {episodes: [], events: [], declines: [], stress: [], summary: []};
  DISTRICT_NAMES.forEach(function (d) {
    var list = byDistrict[d] || [];
    addZ(list);
    list.forEach(function (S) {
      var ep = spellEpisodes(S), ev = eventResponses(S), dc = declinePeriods(S), st = stressWindows(S);
      res.episodes = res.episodes.concat(ep);
      res.events = res.events.concat(ev);
      res.declines = res.declines.concat(dc);
      res.stress = res.stress.concat(st);
      var spells = findDrySpells(S.dayTimes, S.rain);
      var rec = ep.filter(function (e) { return e.vegetation_loss === 'yes' && e.rain_returned; });
      res.summary.push({district: d, season: S.season, season_rain_mm: sumRange(S.rain, 0, S.dayTimes.length - 1),
        tmax_mean: mean(S.tmax), dry_spells: spells.length,
        longest_dry_spell_days: spells.reduce(function (m, s) { return Math.max(m, s.len); }, 0),
        rain_events: ev.length, stress_episodes_with_NDVI_loss: rec.length,
        median_NDVI_half_recovery_days: median(rec.map(function (e) { return e.NDVI_half_cens; })),
        decline_periods: dc.length, moisture_stress_windows: st.length,
        possible_wilting_windows: st.filter(function (r) { return r['class'].indexOf('wilting') >= 0; }).length});
    });
  });
  res.relations = relations(res.episodes, res.events);
  res.radar = radarOptical(byDistrict, res.episodes, res.events);
  res.parts = comparePartsRows(res.episodes, res.events);
  return res;
};
// <<<PURE_JS_END

// ============================================================================
// PART B.  EARTH ENGINE: STUDY AREA, DATA AND LOADING
// ============================================================================
var DISTRICT_NAMES = ['Kondoa', 'Bahi'];
var COLOURS = {Kondoa: '1b9e77', Bahi: 'd95f02'};
var wards = ee.FeatureCollection(NATIONAL_WARDS)
  .filter(ee.Filter.eq('reg_name', 'Dodoma'))
  .filter(ee.Filter.inList('dist_name', DISTRICT_NAMES))
  .map(function (f) {
    return ee.Feature(f.geometry(), {DISTRICT: f.get('dist_name'), WARD: f.get('ward_name'),
                                     COUNCIL_SW: f.get('counc_name')});
  });
if (!INCLUDE_KONDOA_TOWN_COUNCIL) {
  wards = wards.filter(ee.Filter.stringContains('COUNCIL_SW', 'Mji').not());
}
var districts = ee.FeatureCollection(DISTRICT_NAMES.map(function (name) {
  return ee.Feature(wards.filter(ee.Filter.eq('DISTRICT', name)).geometry().dissolve(1), {DISTRICT: name});
}));
var studyArea = districts.geometry();
var bbox = studyArea.bounds(1);
var distGeom = {
  Kondoa: districts.filter(ee.Filter.eq('DISTRICT', 'Kondoa')).geometry(),
  Bahi: districts.filter(ee.Filter.eq('DISTRICT', 'Bahi')).geometry()
};
var wardInfo = wards.map(function (f) {
  return f.set({AREA_KM2: f.geometry().area(1).divide(1e6)});
});
var cropMask = ee.ImageCollection('ESA/WorldCover/v200').first().select('Map').eq(40);

// Map furniture: north arrow, legend panel
Map.add(ui.Panel([
  ui.Label('▲', {fontSize: '26px', margin: '0', padding: '0 0 0 2px'}),
  ui.Label('N', {fontSize: '16px', fontWeight: 'bold', margin: '-6px 0 0 6px'})
], null, {position: 'top-right', padding: '4px 10px'}));
var legendPanel = ui.Panel(null, null, {position: 'bottom-left', padding: '6px 10px'});
Map.add(legendPanel);
var showColourLegend = function (title, vis, unitLabel, source) {
  legendPanel.clear();
  legendPanel.add(ui.Label(title, {fontWeight: 'bold', fontSize: '13px', margin: '0 0 4px 0'}));
  var ramp = ee.Image.pixelLonLat().select('longitude')
    .multiply((vis.max - vis.min) / 100).add(vis.min)
    .visualize({min: vis.min, max: vis.max, palette: vis.palette});
  legendPanel.add(ui.Thumbnail({image: ramp, params: {bbox: '0,0,100,8', dimensions: '220x12'}, style: {margin: '0'}}));
  legendPanel.add(ui.Panel([
    ui.Label(String(vis.min), {margin: '0', fontSize: '11px', width: '110px'}),
    ui.Label(vis.max + ' ' + unitLabel, {margin: '0', fontSize: '11px', width: '110px', textAlign: 'right'})
  ], ui.Panel.Layout.flow('horizontal')));
  legendPanel.add(ui.Label(source, {fontSize: '10px', color: '555555', maxWidth: '260px'}));
};
var outlines = function () {
  Map.addLayer(ee.Image().byte().paint({featureCollection: wards, color: 1, width: 1}), {palette: 'ffffff'}, 'Ward boundaries');
  Map.addLayer(ee.Image().byte().paint({featureCollection: districts, color: 1, width: 3}), {palette: '000000'}, 'District boundaries');
};
var figCount = {};
var saveFig = function (step, name) {
  figCount[step] = (figCount[step] || 0) + 1;
  var n = figCount[step] < 10 ? '0' + figCount[step] : String(figCount[step]);
  print('→ Save the next figure as: ' + FIG + 'F1_6_S' + step + '_' + n + '_' + name + '.png');
};
var D = function (y, m, d) { return ee.Date.fromYMD(y, m, d || 1); };
var fallback = function (names) {
  return ee.Image.constant(names.map(function () { return 0; })).rename(names).updateMask(ee.Image.constant(0));
};
var showRows = function (title, rows, cols) {          // print client-side rows as a Console table
  if (!rows.length) { print(title + ' (no rows)'); return; }
  print(title, ee.FeatureCollection(rows.map(function (r) { return ee.Feature(null, cleanRow(r)); })).select(cols, null, false));
};

// ---- CHIRPS (daily rainfall) and ERA5-Land (temperature, deg C) ----
var chirps = ee.ImageCollection(CHIRPS_ID).select('precipitation');
var era = ee.ImageCollection('ECMWF/ERA5_LAND/DAILY_AGGR').select(['temperature_2m', 'temperature_2m_max'])
  .map(function (img) {
    return ee.Image(img.subtract(273.15).rename(['Tmean', 'Tmax']).copyProperties(img, ['system:time_start']));
  });

// ---- Sentinel-2 L2A (date filter first, then Cloud Score+) ----
var l2aAll = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(bbox);
var csPlus = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED');
var withCloudScore = function (col) {
  return col.filter(ee.Filter.lte('CLOUDY_PIXEL_PERCENTAGE', MAX_SCENE_CLOUD))
    .linkCollection(csPlus, ['cs_cdf'])
    .filter(ee.Filter.listContains('system:band_names', 'cs_cdf'));
};
var maskL2A = function (img) {
  var scl = img.select('SCL');
  var sclOk = scl.neq(0).and(scl.neq(1)).and(scl.neq(3)).and(scl.neq(8)).and(scl.neq(9)).and(scl.neq(10));
  var clear = img.select('cs_cdf').gte(CS_THRESHOLD).and(sclOk);
  return ee.Image(img.select(S2_BANDS).divide(10000).updateMask(clear).copyProperties(img, ['system:time_start']));
};
var OPT_BANDS = ['NDVI', 'NDMI', 'MSI'];
var fallbackOpt = fallback(OPT_BANDS);
var s2Period = function (start, end) {       // median NDVI, NDMI, MSI of a window (masked if no scene)
  var sub = withCloudScore(l2aAll.filterDate(start, end)).map(maskL2A);
  var med = sub.median();
  var b4 = med.select('B4'), b8 = med.select('B8'), b11 = med.select('B11');
  var img = ee.Image.cat([b8.subtract(b4).divide(b8.add(b4)).rename('NDVI'),
                          b8.subtract(b11).divide(b8.add(b11)).rename('NDMI'),
                          b11.divide(b8).clamp(0, 5).rename('MSI')]);
  return ee.Image(ee.Algorithms.If(sub.size().gt(0), img, fallbackOpt));
};

// ---- Sentinel-1 GRD IW (VV + VH), gamma0, one orbit pass ----
var s1All = ee.ImageCollection('COPERNICUS/S1_GRD').filterBounds(bbox)
  .filterDate(SEASON_YEARS[0] + '-10-01', (SEASON_YEARS[SEASON_YEARS.length - 1] + 2) + '-01-01')
  .filter(ee.Filter.eq('instrumentMode', 'IW')).filter(ee.Filter.eq('resolution_meters', 10))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VV'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'));
var passHist = ee.Dictionary(s1All.aggregate_histogram('orbitProperties_pass'));
var passCounts = ee.List(passHist.values());
var autoPass = ee.String(passHist.keys().get(passCounts.indexOf(passCounts.reduce(ee.Reducer.max()))));
var pass = ORBIT_PASS === 'AUTO' ? autoPass : ee.String(ORBIT_PASS);
var RADAR_BANDS = ['VH_dB', 'RVI'];
var s1Pre = function (img) {
  var db = img.select(['VV', 'VH']);
  var valid = db.select('VV').gt(-30).and(db.select('VH').gt(-35));
  var cosTheta = img.select('angle').multiply(Math.PI / 180).cos();
  return ee.Image(db.multiply(Math.LN10 / 10).exp().divide(cosTheta).updateMask(valid)
    .copyProperties(img, ['system:time_start']));
};
var s1Window = function (start, end) {       // mean VH (dB) and RVI of a window (masked if no scene)
  var sub = s1All.filterDate(start, end).filter(ee.Filter.eq('orbitProperties_pass', pass)).map(s1Pre);
  var lin = sub.mean();
  var vv = lin.select('VV'), vh = lin.select('VH');
  var ind = ee.Image.cat([vh.log10().multiply(10).rename('VH_dB'), vh.multiply(4).divide(vv.add(vh)).rename('RVI')]);
  return ee.Image(ee.Algorithms.If(sub.size().gt(0), ind, fallback(RADAR_BANDS)));
};

// ---- server-side data of one season ----
var seasonDaily = function (Y, geom) {        // daily rainfall and temperature of a district, Nov(Y) - May(Y+1)
  var start = D(Y, 11), end = D(Y + 1, 6);
  var rainFc = ee.FeatureCollection(chirps.filterDate(start, end).map(function (img) {
    return ee.Feature(null, {date: img.date().format('YYYY-MM-dd'),
      rain: img.reduceRegion({reducer: ee.Reducer.mean(), geometry: geom, scale: 5566}).get('precipitation')});
  }));
  var eraFc = ee.FeatureCollection(era.filterDate(start, end).map(function (img) {
    return ee.Feature(null, {date: img.date().format('YYYY-MM-dd'),
      tmax: img.reduceRegion({reducer: ee.Reducer.mean(), geometry: geom, scale: 11132}).get('Tmax')});
  }));
  return ee.Dictionary({rainDate: rainFc.aggregate_array('date'), rain: rainFc.aggregate_array('rain'),
                        eraDate: eraFc.aggregate_array('date'), tmax: eraFc.aggregate_array('tmax')});
};
var seasonDailyBoth = function (Y) {
  return ee.Dictionary({Kondoa: seasonDaily(Y, distGeom.Kondoa), Bahi: seasonDaily(Y, distGeom.Bahi)});
};
var seasonWindows = function (Y) {            // 36 six-day composites: optical + radar, cropland mean per district
  return ee.FeatureCollection(ee.List.sequence(0, N_WIN - 1).map(function (k) {
    var start = D(Y, 11).advance(ee.Number(k).multiply(WIN_DAYS), 'day');
    var end = start.advance(WIN_DAYS, 'day');
    var img = ee.Image.cat([s2Period(start, end), s1Window(start, end)]).updateMask(cropMask);
    return img.reduceRegions({collection: districts, reducer: ee.Reducer.mean(), scale: STATS_SCALE, tileScale: 16})
      .map(function (f) { return f.set({k: k, date: start.format('YYYY-MM-dd')}); });
  })).flatten();
};

// Loads the seasons one after the other (keeps each request small) and returns DATA by district
var loadAll = function (needSatellite, onDone) {
  var byDistrict = {};
  DISTRICT_NAMES.forEach(function (d) { byDistrict[d] = []; });
  var tasks = [];
  SEASON_YEARS.forEach(function (Y) { tasks.push({Y: Y}); });
  var i = 0;
  var next = function () {
    if (i >= tasks.length) { print('Data loaded: ' + SEASON_YEARS.length + ' seasons.'); onDone(byDistrict); return; }
    var Y = tasks[i++].Y;
    seasonDailyBoth(Y).evaluate(function (daily, err1) {
      if (err1 || !daily) { print('Could not load daily climate of season ' + Y + ': ' + err1); next(); return; }
      var finish = function (winByDistrict) {
        DISTRICT_NAMES.forEach(function (d) {
          byDistrict[d].push(buildSeason(d, Y, daily[d], winByDistrict ? winByDistrict[d] : []));
        });
        print('  loaded season ' + Y + '/' + String(Y + 1).slice(2));
        next();
      };
      if (!needSatellite) { finish(null); return; }
      seasonWindows(Y).evaluate(function (fc, err2) {
        if (err2 || !fc) { print('Could not load satellite windows of season ' + Y + ': ' + err2); finish(null); return; }
        var w = {Kondoa: [], Bahi: []};
        fc.features.forEach(function (f) {
          var p = f.properties;
          w[p.DISTRICT][p.k] = {NDVI: p.NDVI, NDMI: p.NDMI, MSI: p.MSI, RVI: p.RVI, VH_dB: p.VH_dB};
        });
        finish(w);
      });
    });
  };
  print('Loading data (one season at a time; this can take several minutes)...');
  next();
};

// ============================ STEP 1: SEASONAL CALENDAR TEST (requirement 7) ==
if (STEP === 1) {
  print('STEP 1 - Decide the seasons from the data BEFORE the analysis (do not force Masika and Vuli).');
  print('STEP 1 - CHIRPS dataset: ' + CHIRPS_ID + '; climatological normal ' + BASE_FIRST + '-' + BASE_LAST + '.');
  var climImgs = ee.ImageCollection.fromImages(ee.List.sequence(1, 12).map(function (m) {
    return chirps.filter(ee.Filter.calendarRange(BASE_FIRST, BASE_LAST, 'year'))
      .filter(ee.Filter.calendarRange(m, m, 'month')).sum()
      .divide(BASE_LAST - BASE_FIRST + 1).rename('rain_mm').set('month', m);
  }));
  var climFc = ee.FeatureCollection(climImgs.map(function (img) {
    var s = img.reduceRegions({collection: districts, reducer: ee.Reducer.mean(), scale: 5566});
    return ee.Feature(null, {month: img.get('month'),
      Kondoa: s.filter(ee.Filter.eq('DISTRICT', 'Kondoa')).first().get('mean'),
      Bahi: s.filter(ee.Filter.eq('DISTRICT', 'Bahi')).first().get('mean')});
  })).sort('month');
  saveFig(1, 'monthly_rainfall_climatology');
  print(ui.Chart.feature.byFeature(climFc, 'month', ['Kondoa', 'Bahi']).setChartType('ColumnChart')
    .setOptions({title: 'Mean monthly rainfall ' + BASE_FIRST + '-' + BASE_LAST + ' (CHIRPS)',
                 hAxis: {title: 'Month (1 = January)'}, vAxis: {title: 'Rainfall (mm)'},
                 colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));
  print('STEP 1 - Monthly climatology table:', climFc);
  climFc.evaluate(function (fc) {
    DISTRICT_NAMES.forEach(function (d) {
      var v = fc.features.map(function (f) { return f.properties[d]; });
      var total = v.reduce(function (a, b) { return a + b; }, 0);
      var share = function (months) { var s = 0; months.forEach(function (m) { s += v[m - 1]; }); return Math.round(100 * s / total); };
      var peaks = [];
      for (var m = 0; m < 12; m++) { if (v[m] > v[(m + 11) % 12] && v[m] >= v[(m + 1) % 12]) { peaks.push((m + 1) + ' (' + Math.round(v[m]) + ' mm)'); } }
      var vuliPeak = Math.max(v[9], v[10], v[11]), masikaPeak = Math.max(v[2], v[3], v[4]);
      var trough = Math.min(v[0], v[1]);
      var bimodal = trough <= 0.6 * Math.min(vuliPeak, masikaPeak);
      print('STEP 1 - ' + d + ': annual mean ' + Math.round(total) + ' mm; Nov-Apr share ' + share([11, 12, 1, 2, 3, 4]) +
            ' %; Oct-Dec share ' + share([10, 11, 12]) + ' %; Mar-May share ' + share([3, 4, 5]) +
            ' %; local maxima: ' + peaks.join(', ') + '; Jan-Feb minimum ' + Math.round(trough) + ' mm vs Oct-Dec peak ' +
            Math.round(vuliPeak) + ' mm and Mar-May peak ' + Math.round(masikaPeak) + ' mm -> ' +
            (bimodal ? 'a mid-season trough supports TWO seasons (Vuli and Masika)' : 'NO mid-season trough: one rainy season (unimodal, Msimu)'));
    });
    print('STEP 1 - HOW THIS IS USED (requirement 7): if both districts are unimodal, the Masika/Vuli framework is NOT ' +
          'supported. Section 6 of STEP 3 then compares early (Nov-Jan) with late (Feb-Apr) Msimu, and windows that only ' +
          'have Vuli-like (Nov-Dec) and Masika-like (Mar-Apr) TIMING. Report the rainfall evidence and use those honest labels. ' +
          'The rule used here (trough below 60 % of the lower peak) is a simple screening rule; state it.');
  });
}

// ============================ STEP 2: DAILY RAINFALL, DRY PERIODS, EVENTS ====
if (STEP === 2) {
  loadAll(false, function (byDistrict) {
    var spellRows = [], eventRows = [], sumRows = [];
    DISTRICT_NAMES.forEach(function (d) {
      byDistrict[d].forEach(function (S) {
        var sp = findDrySpells(S.dayTimes, S.rain), ev = findRainEvents(S.dayTimes, S.rain);
        sp.forEach(function (s) {
          var m = monthOfMs(S.dayTimes[s.s1]);
          spellRows.push({district: d, season: S.season, spell_start: isoDay(S.dayTimes[s.s0]), spell_end: isoDay(S.dayTimes[s.s1]),
            days: s.len, rain_returned: s.rainReturned, rain_next20_mm: sumRange(S.rain, s.s1 + 1, s.s1 + 20),
            tmax_spell: meanRange(S.tmax, s.s0, s.s1), part_early_late: partEL(m)});
        });
        ev.forEach(function (e) {
          eventRows.push({district: d, season: S.season, event_date: isoDay(S.dayTimes[e.idx]), event_3day_mm: e.mm,
            tmax_after10: meanRange(S.tmax, e.idx, e.idx + 10), part_early_late: partEL(monthOfMs(S.dayTimes[e.idx]))});
        });
        sumRows.push({district: d, season: S.season, rain_Nov_Apr_mm: sumRange(S.rain, 0, 180),
          rainy_days: S.rain.slice(0, 181).filter(function (r) { return isNum(r) && r >= DRY_DAY_MM; }).length,
          tmax_mean: meanRange(S.tmax, 0, 180), dry_spells: sp.length,
          longest_dry_spell_days: sp.reduce(function (m, s) { return Math.max(m, s.len); }, 0), rain_events: ev.length});
      });
    });
    print('STEP 2 - Definitions: dry day < ' + DRY_DAY_MM + ' mm; dry spell >= ' + DRY_SPELL_DAYS + ' consecutive dry days in ' +
          'Nov-Apr; rainfall event = 3-day total >= ' + EVENT_MM + ' mm after <= ' + EVENT_PRIOR_MM + ' mm in the previous 5 days.');
    showRows('STEP 2 - Season climate per district (CHIRPS daily, ERA5-Land Tmax in deg C):', sumRows,
      ['district', 'season', 'rain_Nov_Apr_mm', 'rainy_days', 'tmax_mean', 'dry_spells', 'longest_dry_spell_days', 'rain_events']);
    showRows('STEP 2 - DRY PERIODS (rain_returned = rain >= ' + DRY_DAY_MM + ' mm came back inside the season, so recovery can be measured):', spellRows,
      ['district', 'season', 'spell_start', 'spell_end', 'days', 'rain_returned', 'rain_next20_mm', 'tmax_spell', 'part_early_late']);
    showRows('STEP 2 - RAINFALL EVENTS:', eventRows, ['district', 'season', 'event_date', 'event_3day_mm', 'tmax_after10', 'part_early_late']);
    DISTRICT_NAMES.forEach(function (d) {
      var S = byDistrict[d].filter(function (x) { return x.Y === SEASON_YEAR; })[0];
      if (!S) { return; }
      var spans = findDrySpells(S.dayTimes, S.rain);
      var inSp = S.dayTimes.map(function () { return 0; });
      spans.forEach(function (s) { for (var i = s.s0; i <= s.s1; i++) { inSp[i] = 1; } });
      var rows = S.dayTimes.map(function (t, i) {
        return cleanRow({date: isoDay(t), rain_mm: S.rain[i], Tmax: S.tmax[i], dry_spell_day: inSp[i] ? 5 : 0});
      });
      saveFig(2, 'daily_rain_' + d.toLowerCase());
      print(ui.Chart.feature.byFeature(ee.FeatureCollection(rows.map(function (r) { return ee.Feature(null, r); })), 'date',
          ['rain_mm', 'dry_spell_day', 'Tmax']).setChartType('ComboChart')
        .setOptions({title: d + ': daily rainfall (bars), dry-spell days (orange bars, height 5) and Tmax (line), season ' + S.season,
                     seriesType: 'bars', series: {0: {targetAxisIndex: 0, color: '#6baed6'}, 1: {targetAxisIndex: 0, color: '#fd8d3c'},
                     2: {type: 'line', targetAxisIndex: 1, color: '#d7191c'}},
                     vAxes: {0: {title: 'Rainfall (mm/day)'}, 1: {title: 'Tmax (deg C)'}}, hAxis: {slantedText: true, slantedTextAngle: 60, showTextEvery: 14}}));
    });
  });
}

// ============================ STEP 3: REQUIREMENTS 1, 2, 3, 4, 6, 7 ===========
if (STEP === 3) {
  loadAll(true, function (byDistrict) {
    var res = analyse(byDistrict);
    print('STEP 3 - DEFINITIONS (copy into the methods): dry spell >= ' + DRY_SPELL_DAYS + ' days < ' + DRY_DAY_MM + ' mm; ' +
          'rainfall event 3-day >= ' + EVENT_MM + ' mm after <= ' + EVENT_PRIOR_MM + ' mm; stress episode = NDVI loss >= ' + MIN_DROP +
          ' during a dry spell; half recovery = NDVI regains half of its loss, full recovery = within 2 % of its level before; ' +
          'searched up to ' + MAX_RECOVERY_DAYS + ' days after the spell (not recovered = censored at ' + MAX_RECOVERY_DAYS + '); ' +
          'greenness decline = NDVI fall >= ' + DECLINE_DROP + ' over two ' + WIN_DAYS + '-day windows or z < -' + Z_STRESS + '; ' +
          'moisture stress = NDMI z < -' + Z_STRESS + ' with MSI z > +' + Z_STRESS + ' (z against the same window of the other seasons).');
    showRows('STEP 3 - Season summary:', res.summary, ['district', 'season', 'season_rain_mm', 'tmax_mean', 'dry_spells', 'longest_dry_spell_days',
      'rain_events', 'stress_episodes_with_NDVI_loss', 'median_NDVI_half_recovery_days', 'decline_periods', 'moisture_stress_windows', 'possible_wilting_windows']);

    // ---- 1. recovery time ----
    print('SECTION 1 - RECOVERY TIME after dry periods and rainfall events (requirement 1)');
    var recRows = res.episodes.filter(function (e) { return e.vegetation_loss === 'yes' && e.rain_returned; });
    print('Dry spells found: ' + res.episodes.length + '; with an NDVI loss >= ' + MIN_DROP + ' and rain returning: ' + recRows.length +
          '. Share fully recovered within ' + MAX_RECOVERY_DAYS + ' days: ' +
          (recRows.length ? Math.round(100 * recRows.filter(function (e) { return e.NDVI_full_days !== null && e.NDVI_full_days !== undefined; }).length / recRows.length) : 'NA') + ' %.');
    showRows('RECOVERY AFTER DRY SPELLS (days after the first rainy day; null = not recovered; *_cens: not recovered = ' + MAX_RECOVERY_DAYS + '):',
      res.episodes, ['district', 'season', 'spell_start', 'spell_end', 'spell_days', 'rain_returned', 'vegetation_loss', 'NDVI_before', 'NDVI_trough',
        'NDVI_drop', 'NDVI_half_days', 'NDVI_full_days', 'NDMI_half_days', 'MSI_half_days', 'RVI_half_days', 'VH_dB_half_days',
        'rain_next20_mm', 'tmax_spell']);
    showRows('RESPONSE AFTER RAINFALL EVENTS (days until the index moves by the threshold; null = no response in ' + EVENT_WINDOW_DAYS + ' days):',
      res.events, ['district', 'season', 'event_date', 'event_3day_mm', 'NDVI_response_days', 'NDVI_max_rise_30d', 'NDMI_response_days',
        'MSI_response_days', 'RVI_response_days', 'VH_dB_response_days', 'tmax_after10']);
    DISTRICT_NAMES.forEach(function (d) {
      var S = byDistrict[d].filter(function (x) { return x.Y === SEASON_YEAR; })[0];
      if (!S) { return; }
      var rows = S.dayTimes.map(function (t, i) {
        return cleanRow({date: isoDay(t), rain_mm: S.rain[i], NDVI: S.ser.NDVI[i], NDMI: S.ser.NDMI[i], MSI: S.ser.MSI[i], Tmax: S.tmax[i],
                         RVI: S.ser.RVI[i], VH_dB: S.ser.VH_dB[i]});
      });
      var fc = ee.FeatureCollection(rows.map(function (r) { return ee.Feature(null, r); }));
      var combo = function (bar, lines, title, axis2, fig) {
        var series = {0: {type: 'bars', targetAxisIndex: 0, color: '#6baed6'}};
        lines.forEach(function (l, j) { series[j + 1] = {type: 'line', targetAxisIndex: 1, lineWidth: 2}; });
        saveFig(3, fig + '_' + d.toLowerCase());
        print(ui.Chart.feature.byFeature(fc, 'date', [bar].concat(lines)).setChartType('ComboChart')
          .setOptions({title: d + ': ' + title + ', season ' + S.season, seriesType: 'line', series: series,
            vAxes: {0: {title: 'Rainfall (mm/day)'}, 1: {title: axis2}}, hAxis: {slantedText: true, slantedTextAngle: 60, showTextEvery: 14}}));
      };
      combo('rain_mm', ['NDVI', 'NDMI'], 'daily rainfall, NDVI and NDMI (interpolated)', 'Index value', 'rain_ndvi_ndmi');
      combo('rain_mm', ['MSI', 'Tmax'], 'daily rainfall, MSI (higher = more stress) and Tmax', 'MSI / Tmax', 'rain_msi_tmax');
    });

    // ---- 2. greenness decline ----
    print('SECTION 2 - PERIODS OF VEGETATION GREENNESS DECLINE (requirement 2)');
    showRows('GREENNESS DECLINE PERIODS (type separates expected end-of-season senescence from in-season decline):', res.declines,
      ['district', 'season', 'start', 'end', 'windows', 'NDVI_start', 'NDVI_end', 'NDVI_change', 'mean_NDVI_z', 'rain_mm', 'tmax_mean',
       'overlaps_dry_spell', 'type', 'part_early_late']);
    var inSeasonDecl = res.declines.filter(function (r) { return r.type === 'in-season decline'; });
    print('In-season decline periods: ' + inSeasonDecl.length + ' of ' + res.declines.length + '; of these ' +
          inSeasonDecl.filter(function (r) { return r.overlaps_dry_spell === 'yes'; }).length + ' overlap a dry spell.');

    // ---- 3. moisture stress and possible wilting ----
    print('SECTION 3 - MOISTURE STRESS AND POSSIBLE CROP WILTING (requirement 3). These are SATELLITE PROXIES: NDMI falling and MSI rising ' +
          'show less canopy water; a "possible wilting risk" window also has NDVI falling and a dry spell or low rain. Only field ' +
          'observations can confirm wilting.');
    showRows('MOISTURE STRESS WINDOWS (6-day):', res.stress, ['district', 'season', 'window_start', 'class', 'NDMI', 'NDMI_z', 'MSI', 'MSI_z',
      'NDVI', 'NDVI_z', 'rain_mm_window', 'tmax_window', 'tmax_z', 'heat_flag', 'in_dry_spell']);

    // ---- 4. relationships ----
    print('SECTION 4 - RELATIONSHIPS between rainfall events, temperature and recovery (requirement 4). Spearman rank correlation; p-values are ' +
          'approximate and ignore dependence between events, so describe the direction and strength, not significance.');
    showRows('RELATIONSHIPS:', res.relations, ['data', 'relation', 'n', 'spearman_rho', 'p_approx']);
    var scat = recRows.map(function (e) { return cleanRow({district: e.district, tmax_spell: e.tmax_spell, rain_next20_mm: e.rain_next20_mm, NDVI_half_cens: e.NDVI_half_cens}); });
    if (scat.length) {
      var scFc = ee.FeatureCollection(scat.map(function (r) { return ee.Feature(null, r); }));
      saveFig(3, 'recovery_vs_rain');
      print(ui.Chart.feature.byFeature(scFc, 'rain_next20_mm', ['NDVI_half_cens']).setChartType('ScatterChart')
        .setOptions({title: 'NDVI half-recovery time vs rainfall in the 20 days after the dry spell', hAxis: {title: 'Rainfall (mm)'},
                     vAxis: {title: 'Days (not recovered = ' + MAX_RECOVERY_DAYS + ')'}, pointSize: 6, legend: {position: 'none'},
                     trendlines: {0: {showR2: true, visibleInLegend: true}}}));
      saveFig(3, 'recovery_vs_tmax');
      print(ui.Chart.feature.byFeature(scFc, 'tmax_spell', ['NDVI_half_cens']).setChartType('ScatterChart')
        .setOptions({title: 'NDVI half-recovery time vs Tmax during the dry spell', hAxis: {title: 'Tmax (deg C)'},
                     vAxis: {title: 'Days (not recovered = ' + MAX_RECOVERY_DAYS + ')'}, pointSize: 6, legend: {position: 'none'},
                     trendlines: {0: {showR2: true, visibleInLegend: true}}}));
    }

    // ---- 6. radar vs optical ----
    print('SECTION 5 - SENTINEL-1 RADAR vs SENTINEL-2 OPTICAL (requirement 6). radar_leads_by_days > 0 means the radar value of EARLIER windows ' +
          'correlates with the optical value (the radar responds first).');
    showRows('Correlation of window z-scores (radar vs optical, lags -2 to +2 windows):', res.radar.series,
      ['district', 'radar', 'optical', 'radar_leads_by_days', 'r', 'n']);
    showRows('Recovery and response compared (median_radar_minus_NDVI_days > 0 means radar recovers or responds later than NDVI):', res.radar.pairs,
      ['comparison', 'n', 'spearman_rho', 'median_radar_minus_NDVI_days', 'p_approx']);

    // ---- 7. Masika / Vuli ----
    print('SECTION 6 - DO RECOVERY PATTERNS DIFFER BETWEEN MASIKA AND VULI? (requirement 7). Dodoma is expected to be unimodal: check STEP 1. ' +
          'If STEP 1 found one rainy season, the comparisons below are early vs late Msimu and windows with Vuli-like and Masika-like TIMING; ' +
          'they are NOT two separate rainy seasons. Few episodes per group: use medians and counts, and say that the test has low power.');
    showRows('COMPARISON BY SEASON PART (Mann-Whitney, approximate p):', res.parts,
      ['comparison', 'districts', 'data', 'metric', 'n_first', 'median_first', 'n_second', 'median_second', 'mannwhitney_p_approx']);
    print('STEP 3 - Done. Run STEP 5 to export these tables (it repeats the analysis and writes CSV files to Google Drive).');
  });
}

// ============================ STEP 4: SPATIAL DIFFERENCES (requirement 5) =====
// Per-pixel recovery after the longest dry spell of each district, vegetation loss, greenness decline
var pixelRecovery = function (t0, t1) {       // t0, t1: first and last dry day (ms)
  var starts = [];
  for (var t = t0 - 26 * DAY; t <= t1 + MAX_RECOVERY_DAYS * DAY; t += WIN_DAYS * DAY) { starts.push(t); }
  var col = ee.ImageCollection(starts.map(function (t) {
    var st = ee.Date(t);
    return s2Period(st, st.advance(WIN_DAYS, 'day')).select('NDVI').updateMask(cropMask).set('centre', t + WIN_DAYS * DAY / 2);
  }));
  var before = col.filter(ee.Filter.and(ee.Filter.gte('centre', t0 - 20 * DAY), ee.Filter.lte('centre', t0))).max();
  var trough = col.filter(ee.Filter.and(ee.Filter.gte('centre', t0), ee.Filter.lte('centre', t1 + 10 * DAY))).min();
  var drop = before.subtract(trough).rename('ndvi_loss');
  var half = trough.add(drop.multiply(0.5));
  var after = col.filter(ee.Filter.gt('centre', t1)).map(function (im) {
    var days = ee.Number(im.get('centre')).subtract(t1).divide(DAY);
    return ee.Image.constant(days).updateMask(ee.Image(im).gte(half)).rename('days').toFloat();
  });
  var valid = drop.gte(MIN_DROP);
  var rec = ee.ImageCollection(after).min().unmask(MAX_RECOVERY_DAYS + 1).updateMask(valid).rename('half_recovery_days');
  return {rec: rec, loss: drop.updateMask(valid)};
};
var declineImage = function (Y) {             // peak NDVI minus NDVI of April, season Y
  var col = ee.ImageCollection(ee.List.sequence(0, N_WIN - 1).map(function (k) {
    var st = D(Y, 11).advance(ee.Number(k).multiply(WIN_DAYS), 'day');
    return s2Period(st, st.advance(WIN_DAYS, 'day')).select('NDVI').updateMask(cropMask).set('k', k);
  }));
  var peak = col.max();
  var late = col.filter(ee.Filter.and(ee.Filter.gte('k', 25), ee.Filter.lte('k', 29))).mean();
  return peak.subtract(late).rename('ndvi_decline');
};
// Builds the three images of a season; calls back with {rec, loss, decline, picks}
var buildMapImages = function (Y, cb) {
  seasonDailyBoth(Y).evaluate(function (res, err) {
    if (err || !res) { print('Could not load the daily climate of season ' + Y + ': ' + err); return; }
    var picks = {}, recs = [], losses = [];
    DISTRICT_NAMES.forEach(function (d) {
      var S = buildSeason(d, Y, res[d], []);
      var sp = findDrySpells(S.dayTimes, S.rain).filter(function (s) { return s.rainReturned; }).sort(function (a, b) { return b.len - a.len; });
      if (!sp.length) { picks[d] = null; return; }
      picks[d] = {t0: S.dayTimes[sp[0].s0], t1: S.dayTimes[sp[0].s1], len: sp[0].len};
      var px = pixelRecovery(picks[d].t0, picks[d].t1);
      recs.push(px.rec.clip(distGeom[d]));
      losses.push(px.loss.clip(distGeom[d]));
    });
    cb({rec: recs.length ? ee.ImageCollection(recs).mosaic() : null, loss: losses.length ? ee.ImageCollection(losses).mosaic() : null,
        decline: declineImage(Y), picks: picks});
  });
};
if (STEP === 4) {
  print('STEP 4 - SPATIAL DIFFERENCES (requirement 5). Recovery map: for each district the LONGEST dry spell of the season (rain returned) is ' +
        'used. For every cropland pixel: NDVI before the spell, lowest NDVI, and the days after the spell until NDVI regains half of its loss ' +
        '(' + (MAX_RECOVERY_DAYS + 1) + ' = not recovered or no data). Pixels with an NDVI loss below ' + MIN_DROP + ' are blank. ' +
        'Decline map: peak NDVI of the season minus NDVI of April.');
  var DIVG = ['1a9641', 'a6d96a', 'ffffbf', 'fdae61', 'd7191c'];
  var MAP_ITEMS = {
    'Half-recovery time after the longest dry spell (days)': {key: 'rec', vis: {min: 0, max: MAX_RECOVERY_DAYS + 1, palette: DIVG}, unit: 'days'},
    'NDVI loss during that dry spell': {key: 'loss', vis: {min: 0, max: 0.3, palette: ['ffffcc', 'fd8d3c', '800026']}, unit: 'NDVI'},
    'Greenness decline (peak minus April NDVI)': {key: 'decline', vis: {min: 0, max: 0.5, palette: ['ffffcc', 'fd8d3c', '800026']}, unit: 'NDVI'}
  };
  var itemNames = Object.keys(MAP_ITEMS);
  Map.centerObject(districts, 8);
  Map.setOptions('SATELLITE');
  var current = null;
  var redraw;
  var itemSelect = ui.Select({items: itemNames, value: itemNames[0], onChange: function () { redraw(); }});
  var yearSelect = ui.Select({items: SEASON_YEARS.map(String), value: String(MAP_SEASON), onChange: function () { load(); }});
  var load = function () {
    var Y = parseInt(yearSelect.getValue(), 10);
    legendPanel.clear();
    legendPanel.add(ui.Label('Loading season ' + Y + '...'));
    buildMapImages(Y, function (imgs) {
      current = {Y: Y, imgs: imgs};
      DISTRICT_NAMES.forEach(function (d) {
        var p = imgs.picks[d];
        print('Season ' + Y + '/' + String(Y + 1).slice(2) + ' ' + d + ': dry spell used = ' + (p ? isoDay(p.t0) + ' to ' + isoDay(p.t1) + ' (' + p.len + ' days)' : 'none with rain returning'));
      });
      redraw();
    });
  };
  redraw = function () {
    if (!current) { return; }
    var info = MAP_ITEMS[itemSelect.getValue()];
    var img = current.imgs[info.key];
    var title = itemSelect.getValue() + ', season ' + current.Y + '/' + String(current.Y + 1).slice(2);
    Map.layers().reset();
    if (img) { Map.addLayer(img.clip(studyArea), info.vis, title); }
    outlines();
    showColourLegend(title, info.vis, info.unit, 'Sentinel-2 L2A 6-day composites, CHIRPS; cropland only (ESA WorldCover).');
  };
  Map.add(ui.Panel([itemSelect, yearSelect], ui.Panel.Layout.flow('horizontal'), {position: 'top-left', padding: '0'}));
  load();
  // Ward table of the default season
  buildMapImages(MAP_SEASON, function (imgs) {
    var stack = ee.Image.cat([imgs.rec ? imgs.rec : fallback(['half_recovery_days']), imgs.loss ? imgs.loss : fallback(['ndvi_loss']), imgs.decline]);
    var wardFc = stack.reduceRegions({collection: wardInfo, reducer: ee.Reducer.mean(), scale: STATS_SCALE, tileScale: 16})
      .map(function (f) { return f.setGeometry(null); });
    print('STEP 4 - WARD TABLE, season ' + MAP_SEASON + '/' + String(MAP_SEASON + 1).slice(2) + ' (mean over cropland pixels of each ward; ' +
          'half_recovery_days ' + (MAX_RECOVERY_DAYS + 1) + ' = not recovered):',
      wardFc.sort('half_recovery_days', false).select(['DISTRICT', 'WARD', 'AREA_KM2', 'half_recovery_days', 'ndvi_loss', 'ndvi_decline'], null, false));
    saveFig(4, 'ward_recovery_chart');
    print(ui.Chart.feature.byFeature(wardFc.sort('half_recovery_days', false), 'WARD', ['half_recovery_days']).setChartType('ColumnChart')
      .setOptions({title: 'Mean half-recovery time by ward (days)', legend: {position: 'none'}, vAxis: {title: 'Days'},
                   hAxis: {slantedText: true, slantedTextAngle: 70}}));
    wardFc.evaluate(function (fc) {
      var vals = function (d, f) { return fc.features.filter(function (x) { return x.properties.DISTRICT === d; }).map(function (x) { return x.properties[f]; }); };
      ['half_recovery_days', 'ndvi_loss', 'ndvi_decline'].forEach(function (f) {
        var a = vals('Kondoa', f), b = vals('Bahi', f), t = mannWhitney(a, b);
        print('STEP 4 - ' + f + ': Kondoa median ' + (isNum(median(a)) ? median(a).toFixed(3) : 'NA') + ' (' + finiteOnly(a).length +
              ' wards) vs Bahi median ' + (isNum(median(b)) ? median(b).toFixed(3) : 'NA') + ' (' + finiteOnly(b).length +
              ' wards); Mann-Whitney p approx ' + (isNum(t.p) ? t.p.toFixed(3) : 'NA'));
      });
    });
  });
  saveFig(4, 'map_<ITEM>_<season>  (screenshots)');
  print('STEP 4 - Choose a map and a season in the drop-down lists (top left). Screenshot the three maps for a dry and a wetter season. ' +
        'Interpret differences between Kondoa and Bahi and between wards, and discuss alternatives (soils, crop type, planting date).');
}

// ============================ STEP 5: EXPORTS ================================
if (STEP === 5) {
  var table = function (rows, name, cols) {
    if (!rows.length) { print('No rows for ' + name); return; }
    Export.table.toDrive({collection: ee.FeatureCollection(rows.map(function (r) { return ee.Feature(null, cleanRow(r)); })),
                          description: name, folder: DRIVE_FOLDER, fileFormat: 'CSV', selectors: cols});
  };
  var raster = function (img, name) {
    Export.image.toDrive({image: img.toFloat(), description: name, folder: DRIVE_FOLDER, region: studyArea, scale: RASTER_SCALE,
                          crs: 'EPSG:21036', maxPixels: 1e10});
  };
  // To save ANY other result to Drive, copy one of these lines:
  //   table(someArrayOfRows, 'T1_6_xx_my_table', ['col1', 'col2']);      (rows = array of plain objects)
  //   raster(someImage, 'G1_6_xx_my_raster');
  loadAll(true, function (byDistrict) {
    var res = analyse(byDistrict);
    table(res.summary, 'T1_6_01_season_summary', ['district', 'season', 'season_rain_mm', 'tmax_mean', 'dry_spells', 'longest_dry_spell_days',
      'rain_events', 'stress_episodes_with_NDVI_loss', 'median_NDVI_half_recovery_days', 'decline_periods', 'moisture_stress_windows', 'possible_wilting_windows']);
    var epCols = ['district', 'season', 'spell_start', 'spell_end', 'spell_days', 'rain_returned', 'vegetation_loss', 'part_early_late', 'part_vuli_masika',
      'rain_next20_mm', 'tmax_spell', 'tmax_next20', 'NDVI_before', 'NDVI_trough', 'NDVI_drop', 'NDVI_half_days', 'NDVI_full_days', 'NDVI_half_cens',
      'NDMI_drop', 'NDMI_half_days', 'NDMI_half_cens', 'MSI_drop', 'MSI_half_days', 'MSI_half_cens', 'RVI_drop', 'RVI_half_days', 'RVI_half_cens',
      'VH_dB_drop', 'VH_dB_half_days', 'VH_dB_half_cens'];
    table(res.episodes, 'T1_6_02_recovery_after_dry_spells', epCols);
    table(res.events, 'T1_6_03_response_after_rain_events', ['district', 'season', 'event_date', 'event_3day_mm', 'part_early_late', 'part_vuli_masika',
      'tmax_after10', 'NDVI_response_days', 'NDVI_response_cens', 'NDVI_max_rise_30d', 'NDMI_response_days', 'NDMI_max_rise_30d', 'MSI_response_days',
      'MSI_max_rise_30d', 'RVI_response_days', 'RVI_max_rise_30d', 'VH_dB_response_days', 'VH_dB_max_rise_30d']);
    table(res.declines, 'T1_6_04_greenness_decline_periods', ['district', 'season', 'start', 'end', 'windows', 'NDVI_start', 'NDVI_end', 'NDVI_change',
      'mean_NDVI_z', 'rain_mm', 'tmax_mean', 'overlaps_dry_spell', 'type', 'part_early_late']);
    table(res.stress, 'T1_6_05_moisture_stress_windows', ['district', 'season', 'window_start', 'class', 'NDMI', 'NDMI_z', 'MSI', 'MSI_z', 'NDVI', 'NDVI_z',
      'rain_mm_window', 'tmax_window', 'tmax_z', 'heat_flag', 'in_dry_spell', 'part_early_late']);
    table(res.relations, 'T1_6_06_rain_temperature_recovery_relations', ['data', 'relation', 'n', 'spearman_rho', 'p_approx']);
    table(res.radar.series, 'T1_6_07_radar_optical_window_correlation', ['district', 'radar', 'optical', 'radar_leads_by_windows', 'radar_leads_by_days', 'r', 'n']);
    table(res.radar.pairs, 'T1_6_08_radar_optical_recovery_comparison', ['comparison', 'n', 'spearman_rho', 'median_radar_minus_NDVI_days', 'p_approx']);
    table(res.parts, 'T1_6_09_season_part_comparison', ['comparison', 'districts', 'data', 'metric', 'n_first', 'median_first', 'n_second', 'median_second', 'mannwhitney_p_approx']);
    var nTasks = 9;
    EXPORT_MAP_SEASONS.forEach(function (Y) {
      buildMapImages(Y, function (imgs) {
        if (imgs.rec) { raster(imgs.rec, 'G1_6_half_recovery_days_' + Y); }
        if (imgs.loss) { raster(imgs.loss, 'G1_6_ndvi_loss_' + Y); }
        raster(imgs.decline, 'G1_6_ndvi_decline_' + Y);
        print('Raster export tasks added for season ' + Y + '. Press RUN in the Tasks tab.');
      });
    });
    print('STEP 5 - Tasks tab: click RUN on each of the ' + nTasks + ' table tasks (and the raster tasks that appear after a minute). ' +
          'Files arrive in Google Drive > ' + DRIVE_FOLDER + '. Copy T* to outputs/1.6_recovery/tables and G* to outputs/1.6_recovery/gis.');
  });
}