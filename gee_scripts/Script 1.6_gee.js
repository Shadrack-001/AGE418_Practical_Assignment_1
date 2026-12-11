/*****************************************************************************
 AGE 418 | Practical Assignment 1 | Section 1.6
 Vegetation recovery, greenness decline and moisture-stress assessment

 Method (half-month resolution, 2019-2026, cropland only)
  1. Build half-month composites: S2 NDVI, NDMI, MSI; S1 VH_dB, RVI.
  2. Standardise each variable against its own half-month climatology
     (z = (x - mean_slot) / sd_slot): this removes the normal seasonal cycle.
  3. Stress episode = NDVI z <= -1 for >= 1 consecutive composite(s).
     Recovery time = days from the episode minimum until NDVI z >= -0.25.
  4. Link episodes to rainfall deficit (CHIRPS, prior 30 days), maximum temperature
     (ERA5-Land daily) and to the moisture indicators NDMI/MSI and the radar signal.
  5. "Masika vs Vuli" is replaced by a data-driven split of the single rainy season:
     EARLY (Nov-Jan) versus LATE (Feb-Apr).
  6. Spatial: per-pixel frequency of NDVI stress in wet-season composites, by ward.
 NOTE: all outputs are satellite PROXIES of stress; they are not field measurements
 of crop wilting (no leaf-water potential or ground observation is used).
*****************************************************************************/

var WARDS_ASSET = 'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';
var DISTRICT_NAMES = ['Kondoa', 'Bahi'];
var T0 = '2019-01-01';
var N_MONTHS = 95;                 // Jan 2019 - Nov 2026
var Z_STRESS = -1.0, Z_RECOVER = -0.25;

var wards = ee.FeatureCollection(WARDS_ASSET)
  .filter(ee.Filter.eq('reg_name', 'Dodoma')).filter(ee.Filter.inList('dist_name', DISTRICT_NAMES));
var districts = ee.FeatureCollection(DISTRICT_NAMES.map(function (n) {
  return ee.Feature(wards.filter(ee.Filter.eq('dist_name', n)).geometry().dissolve(100), {district: n});
}));
var roi = districts.geometry();
var cropland = ee.Image('ESA/WorldCover/v200/2021').eq(40).selfMask();
Map.setOptions('SATELLITE'); Map.centerObject(roi, 8);

var END = ee.Date(T0).advance(N_MONTHS, 'month');

// --------------------------- source collections ----------------------------
var BANDS = ['B3', 'B4', 'B8', 'B11'];
var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(roi).filterDate(T0, END)
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 70))
  .map(function (img) {
    var s = img.select('SCL');
    var ok = s.eq(4).or(s.eq(5)).or(s.eq(6)).or(s.eq(7));
    return img.select(BANDS).divide(10000).updateMask(ok).copyProperties(img, ['system:time_start']);
  });
var s1raw = ee.ImageCollection('COPERNICUS/S1_GRD').filterBounds(roi).filterDate(T0, END)
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.eq('transmitterReceiverPolarisation', ['VV', 'VH']));
var PASS = ee.String(ee.Algorithms.If(
  s1raw.filter(ee.Filter.eq('orbitProperties_pass', 'ASCENDING')).size().gte(
    s1raw.filter(ee.Filter.eq('orbitProperties_pass', 'DESCENDING')).size()), 'ASCENDING', 'DESCENDING'));
var s1lin = s1raw.filter(ee.Filter.eq('orbitProperties_pass', PASS)).map(function (i) {
  return ee.Image(10).pow(i.select(['VV', 'VH']).divide(10)).rename(['VV', 'VH']).copyProperties(i, ['system:time_start']);
});
var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation');
var era5d = ee.ImageCollection('ECMWF/ERA5_LAND/DAILY_AGGR').select('temperature_2m_max');

var s2blank = ee.Image.constant([0, 0, 0, 0]).rename(BANDS).updateMask(ee.Image(0));
var s1blank = ee.Image.constant([0, 0]).rename(['VV', 'VH']).updateMask(ee.Image(0));

// ----------------------- half-month composites ----------------------------
function step(k) {
  k = ee.Number(k);
  var mStart = ee.Date(T0).advance(k.divide(2).floor(), 'month');
  var h = k.mod(2);
  var a = mStart.advance(h.multiply(15), 'day');
  var b = ee.Date(ee.Algorithms.If(h.eq(0), mStart.advance(15, 'day'), mStart.advance(1, 'month')));
  var slot = mStart.get('month').subtract(1).multiply(2).add(h);

  var sub2 = s2.filterDate(a, b);
  var o = ee.Image(ee.Algorithms.If(sub2.size().gt(0), sub2.median(), s2blank));
  var ndvi = o.normalizedDifference(['B8', 'B4']).rename('NDVI');
  var ndmi = o.normalizedDifference(['B8', 'B11']).rename('NDMI');
  var msi = o.select('B11').divide(o.select('B8')).rename('MSI');

  var sub1 = s1lin.filterDate(a, b);
  var r = ee.Image(ee.Algorithms.If(sub1.size().gt(0), sub1.median(), s1blank)).focalMedian(30, 'circle', 'meters');
  var vh = r.select('VH').log10().multiply(10).rename('VH_dB');
  var rvi = r.select('VH').multiply(4).divide(r.select('VV').add(r.select('VH'))).rename('RVI');

  return ee.Image.cat([ndvi, ndmi, msi, vh, rvi]).updateMask(cropland)
    .set({k: k, slot: slot, 'system:time_start': a.millis(), start: a.format('YYYY-MM-dd')});
}
var nSteps = N_MONTHS * 2;
var steps = ee.ImageCollection(ee.List.sequence(0, nSteps - 1).map(step));

// ----------------------- district table (rows) ----------------------------
var rows = steps.map(function (img) {
  var a = ee.Date(img.get('system:time_start'));
  var b = a.advance(15, 'day');
  var zero = ee.Image.constant(0).updateMask(ee.Image(0));
  function safeSum(c) { return ee.Image(ee.Algorithms.If(c.size().gt(0), c.sum(), zero.rename('precipitation'))); }
  var rainPrev = safeSum(chirps.filterDate(a.advance(-15, 'day'), b)).rename('rain30');   // 30 d up to end of step
  var rain = safeSum(chirps.filterDate(a, b)).rename('rain15');
  var tc = era5d.filterDate(a, b);
  var tmax = ee.Image(ee.Algorithms.If(tc.size().gt(0), tc.mean(), zero.rename('temperature_2m_max')))
    .subtract(273.15).rename('tmax');
  var all = img.addBands(rain).addBands(rainPrev).addBands(tmax);
  return all.reduceRegions({collection: districts, reducer: ee.Reducer.mean(), scale: 1000, tileScale: 4})
    .map(function (f) {
      return f.set({k: img.get('k'), slot: img.get('slot'), start: img.get('start')}).setGeometry(null);
    });
}).flatten();

// ----------------------- client-side recovery analysis --------------------
function corr(a, b) {
  var x = [], y = [];
  for (var i = 0; i < a.length; i++) if (a[i] !== null && b[i] !== null && isFinite(a[i]) && isFinite(b[i])) { x.push(a[i]); y.push(b[i]); }
  if (x.length < 5) return NaN;
  var mx = x.reduce(function (s, v) { return s + v; }, 0) / x.length, my = y.reduce(function (s, v) { return s + v; }, 0) / y.length;
  var n = 0, dx = 0, dy = 0;
  for (var j = 0; j < x.length; j++) { n += (x[j] - mx) * (y[j] - my); dx += (x[j] - mx) * (x[j] - mx); dy += (y[j] - my) * (y[j] - my); }
  return n / Math.sqrt(dx * dy);
}
function zscores(series, key) {         // standardise vs same-slot climatology
  var bySlot = {};
  series.forEach(function (r) { if (r[key] !== undefined && r[key] !== null) (bySlot[r.slot] = bySlot[r.slot] || []).push(r[key]); });
  var st = {};
  Object.keys(bySlot).forEach(function (s) {
    var v = bySlot[s], m = v.reduce(function (a, b) { return a + b; }, 0) / v.length;
    var sd = Math.sqrt(v.reduce(function (a, b) { return a + (b - m) * (b - m); }, 0) / v.length);
    st[s] = {m: m, sd: Math.max(sd, 1e-6), n: v.length};
  });
  return series.map(function (r) {
    var s = st[r.slot];
    return (r[key] === undefined || r[key] === null || !s || s.n < 3) ? null : (r[key] - s.m) / s.sd;
  });
}
var WET_SLOT = function (slot) { return slot <= 7 || slot >= 20; };   // Nov-Apr

rows.evaluate(function (fc) {
  DISTRICT_NAMES.forEach(function (d) {
    var s = fc.features.map(function (f) { return f.properties; })
      .filter(function (p) { return p.district === d; }).sort(function (a, b) { return a.k - b.k; });
    var zN = zscores(s, 'NDVI'), zM = zscores(s, 'NDMI'), zH = zscores(s, 'VH_dB'), zR = zscores(s, 'RVI'),
        zP = zscores(s, 'rain30'), zT = zscores(s, 'tmax');

    // episodes
    var eps = [], i = 0;
    while (i < s.length) {
      if (zN[i] !== null && zN[i] <= Z_STRESS && WET_SLOT(s[i].slot)) {
        var st = i, minI = i;
        while (i < s.length && zN[i] !== null && zN[i] <= Z_STRESS) { if (zN[i] < zN[minI]) minI = i; i++; }
        var rec = -1;
        for (var j = minI + 1; j < s.length; j++) if (zN[j] !== null && zN[j] >= Z_RECOVER) { rec = j; break; }
        var part = (s[st].slot >= 20 || s[st].slot <= 3) ? 'EARLY (Nov-Jan)' : 'LATE (Feb-Apr)';
        eps.push({start: s[st].start, min: zN[minI], part: part, recovery_days: rec >= 0 ? (rec - minI) * 15 : null,
                  rain: zP[minI], tmax: zT[minI], ndmi: zM[minI], vh: zH[minI]});
      } else i++;
    }
    print('=== ' + d + ': ' + eps.length + ' NDVI stress episodes in wet-season composites (z <= ' + Z_STRESS + ') ===');
    eps.forEach(function (e) {
      print(e.start + ' | ' + e.part + ' | min z_NDVI ' + e.min.toFixed(2) + ' | recovery ' +
        (e.recovery_days === null ? 'not within record' : e.recovery_days + ' d') +
        ' | z_rain30 ' + (e.rain === null ? 'n/a' : e.rain.toFixed(2)) +
        ' | z_tmax ' + (e.tmax === null ? 'n/a' : e.tmax.toFixed(2)) +
        ' | z_NDMI ' + (e.ndmi === null ? 'n/a' : e.ndmi.toFixed(2)) +
        ' | z_VH ' + (e.vh === null ? 'n/a' : e.vh.toFixed(2)));
    });
    ['EARLY (Nov-Jan)', 'LATE (Feb-Apr)'].forEach(function (p) {
      var r = eps.filter(function (e) { return e.part === p && e.recovery_days !== null; }).map(function (e) { return e.recovery_days; });
      print(d + ' ' + p + ': n=' + r.length + ', mean recovery ' + (r.length ? (r.reduce(function (a, b) { return a + b; }, 0) / r.length).toFixed(0) : 'n/a') + ' days');
    });

    // lagged relationship rainfall -> NDVI (lag in half-months)
    var lagOut = [['Lag (days)', 'r (z_rain30 vs z_NDVI)']];
    for (var L = 0; L <= 4; L++) {
      lagOut.push([L * 15, corr(zP.slice(0, zP.length - L), zN.slice(L))]);
    }
    print(ui.Chart(lagOut, 'ColumnChart', {title: d + ': rainfall (30 d) leading NDVI, standardised (association, not causation)', legend: {position: 'none'}}));
    print(d + ' r(z_NDVI, z_NDMI)=' + corr(zN, zM).toFixed(2) + ' | r(z_NDVI, z_VH)=' + corr(zN, zH).toFixed(2) +
      ' | r(z_NDVI, z_RVI)=' + corr(zN, zR).toFixed(2) + ' | r(z_NDVI, z_tmax)=' + corr(zN, zT).toFixed(2));

    // z-score time series chart
    var tab = [['Start', 'z NDVI', 'z NDMI', 'z VH_dB', 'z rain30']];
    s.forEach(function (r, idx) { tab.push([r.start, zN[idx], zM[idx], zH[idx], zP[idx]]); });
    print(ui.Chart(tab, 'LineChart', {title: d + ': standardised anomalies (half-month)', lineWidth: 1, hAxis: {slantedText: true}}));
  });
});

// ------------------------- spatial stress frequency -----------------------
var ndviSteps = steps.select('NDVI');
var slotList = ee.List.sequence(0, 23);
var slotMean = slotList.map(function (s) { return ndviSteps.filter(ee.Filter.eq('slot', s)).mean(); });
var slotSd = slotList.map(function (s) { return ndviSteps.filter(ee.Filter.eq('slot', s)).reduce(ee.Reducer.stdDev()); });

var zSteps = ndviSteps.filterDate('2019-11-01', '2026-05-01')
  .filter(ee.Filter.or(ee.Filter.lte('slot', 7), ee.Filter.gte('slot', 20)))
  .map(function (img) {
    var s = ee.Number(img.get('slot'));
    var m = ee.Image(slotMean.get(s)), sd = ee.Image(slotSd.get(s)).max(0.02);
    return img.subtract(m).divide(sd).rename('z').copyProperties(img, ['slot', 'k', 'system:time_start']);
  });
var stressFreq = zSteps.map(function (i) { return i.lte(Z_STRESS).copyProperties(i, ['slot']); }).mean().multiply(100).rename('stress_pct');
var earlyFreq = zSteps.filter(ee.Filter.or(ee.Filter.gte('slot', 20), ee.Filter.lte('slot', 3)))
  .map(function (i) { return i.lte(Z_STRESS); }).mean().multiply(100).rename('early_pct');
var lateFreq = zSteps.filter(ee.Filter.and(ee.Filter.gte('slot', 4), ee.Filter.lte('slot', 7)))
  .map(function (i) { return i.lte(Z_STRESS); }).mean().multiply(100).rename('late_pct');

var palS = ['ffffcc', 'fed976', 'fd8d3c', 'e31a1c', '800026'];
Map.addLayer(stressFreq.clip(roi), {min: 0, max: 30, palette: palS}, 'NDVI stress frequency, wet seasons (% of composites)');
Map.addLayer(earlyFreq.clip(roi), {min: 0, max: 30, palette: palS}, 'Stress frequency EARLY (Nov-Jan)', false);
Map.addLayer(lateFreq.clip(roi), {min: 0, max: 30, palette: palS}, 'Stress frequency LATE (Feb-Apr)', false);

var wardStress = stressFreq.addBands(earlyFreq).addBands(lateFreq).updateMask(cropland)
  .reduceRegions({collection: wards, reducer: ee.Reducer.mean(), scale: 500, tileScale: 4});
print('Wards with highest NDVI-stress frequency:', wardStress.sort('stress_pct', false).limit(10, 'stress_pct', false)
  .select(['dist_name', 'ward_name', 'stress_pct', 'early_pct', 'late_pct']));
Export.table.toDrive({collection: wardStress, description: 'S1_6_ward_stress_frequency', folder: 'AGE418_S1_6_outputs',
  fileFormat: 'CSV', selectors: ['dist_name', 'ward_name', 'stress_pct', 'early_pct', 'late_pct']});
Export.table.toDrive({collection: rows, description: 'S1_6_halfmonth_district_table', folder: 'AGE418_S1_6_outputs', fileFormat: 'CSV'});
