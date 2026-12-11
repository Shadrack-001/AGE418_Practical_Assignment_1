/*****************************************************************************
 AGE 418 | Practical Assignment 1 | Section 1.5
 Rainfall (CHIRPS) and temperature (ERA5-Land) variability

 Conventions of THIS workflow
  * Rainy season "Y" = Nov Y to Apr Y+1 (Msimu); anomalies use the WMO 1991-2020 normal.
  * Daily-rainfall rules (district mean of CHIRPS daily):
      onset     : first day on/after 1 Nov with >= 20 mm in 3 days AND no 10-day dry run
                  in the following 20 days
      cessation : first day on/after 1 Mar after which the next 20 days total < 10 mm
      dry day   : < 1 mm ; dry spell = >= 7 consecutive dry days between onset and cessation
  * Temperature: ERA5-Land monthly means converted K -> degrees C.
 2026 and the 2026/27 season are incomplete and are excluded from anomaly statistics.
*****************************************************************************/

var WARDS_ASSET = 'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';
var DISTRICT_NAMES = ['Kondoa', 'Bahi'];
var BASE_FIRST = 1991, BASE_LAST = 2020;
var FIRST_SEASON = 1991, LAST_SEASON = 2025;
var END_TABLE = '2026-07-01';   // monthly tables stop after Apr-Jun 2026 (complete data in both products)
var RUN_DAILY = true;      // set false if the daily-series step times out; export instead

var wards = ee.FeatureCollection(WARDS_ASSET)
  .filter(ee.Filter.eq('reg_name', 'Dodoma')).filter(ee.Filter.inList('dist_name', DISTRICT_NAMES));
var districts = ee.FeatureCollection(DISTRICT_NAMES.map(function (n) {
  return ee.Feature(wards.filter(ee.Filter.eq('dist_name', n)).geometry().dissolve(100), {district: n});
}));
var roi = districts.geometry();
Map.setOptions('TERRAIN'); Map.centerObject(roi, 8);

var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation');
var era5 = ee.ImageCollection('ECMWF/ERA5_LAND/MONTHLY_AGGR')
  .select(['temperature_2m', 'temperature_2m_min', 'temperature_2m_max']);

// -------------------- monthly district tables, 1991 onwards ----------------
var NM = ee.Date(END_TABLE).difference(ee.Date('1991-01-01'), 'month').round();
var monthIdx = ee.List.sequence(0, NM.subtract(1));

var rainRows = ee.FeatureCollection(monthIdx.map(function (k) {
  var t0 = ee.Date('1991-01-01').advance(k, 'month');
  var img = chirps.filterDate(t0, t0.advance(1, 'month')).sum().rename('rain');
  return img.reduceRegions({collection: districts, reducer: ee.Reducer.mean(), scale: 5566})
    .map(function (f) { return f.set({year: t0.get('year'), month: t0.get('month')}).setGeometry(null); });
})).flatten();

var tempRows = ee.FeatureCollection(monthIdx.map(function (k) {
  var t0 = ee.Date('1991-01-01').advance(k, 'month');
  var img = era5.filterDate(t0, t0.advance(1, 'month')).mean().subtract(273.15)
    .rename(['tmean', 'tmin', 'tmax']);
  return img.reduceRegions({collection: districts, reducer: ee.Reducer.mean(), scale: 11132})
    .map(function (f) { return f.set({year: t0.get('year'), month: t0.get('month')}).setGeometry(null); });
})).flatten();

// ---------------------------- small client helpers -------------------------
function mean(a) { a = a.filter(function (v) { return v !== null && v !== undefined && !isNaN(v); });
  return a.reduce(function (s, v) { return s + v; }, 0) / a.length; }
function sd(a) { var m = mean(a); return Math.sqrt(mean(a.map(function (v) { return (v - m) * (v - m); }))); }
function toGrid(fc, key) {            // {district: {year: {month: value}}}
  var g = {};
  fc.features.forEach(function (f) {
    var p = f.properties;
    g[p.district] = g[p.district] || {};
    g[p.district][p.year] = g[p.district][p.year] || {};
    g[p.district][p.year][p.month] = p[key];
  });
  return g;
}
function seasonTotal(g, d, y) {        // Nov y .. Apr y+1
  var t = 0, ms = [[y, 11], [y, 12], [y + 1, 1], [y + 1, 2], [y + 1, 3], [y + 1, 4]];
  for (var i = 0; i < ms.length; i++) {
    var v = g[d][ms[i][0]] && g[d][ms[i][0]][ms[i][1]];
    if (v === undefined || v === null) return null;
    t += v;
  }
  return t;
}

// ------------------------------ RAINFALL -----------------------------------
rainRows.evaluate(function (fc) {
  var g = toGrid(fc, 'mean');
  DISTRICT_NAMES.forEach(function (d) {
    // monthly climatology
    var clim = [];
    for (var m = 1; m <= 12; m++) {
      var v = []; for (var y = BASE_FIRST; y <= BASE_LAST; y++) v.push(g[d][y][m]);
      clim.push(mean(v));
    }
    // seasonal totals and anomalies
    var base = []; for (var yb = BASE_FIRST; yb <= BASE_LAST; yb++) base.push(seasonTotal(g, d, yb));
    var bm = mean(base), bs = sd(base);
    var tab = [['Season', 'Total (mm)', 'Anomaly (mm)', 'Anomaly (%)', 'z']];
    var anomChart = [['Season', 'Anomaly (%)']];
    for (var y = 2016; y <= LAST_SEASON; y++) {
      var t = seasonTotal(g, d, y);
      tab.push([y + '/' + (y + 1), +t.toFixed(0), +(t - bm).toFixed(0), +(100 * (t - bm) / bm).toFixed(0), +((t - bm) / bs).toFixed(2)]);
      anomChart.push([y + '/' + (y + 1), 100 * (t - bm) / bm]);
    }
    print(d + ': Nov-Apr normal ' + bm.toFixed(0) + ' mm (SD ' + bs.toFixed(0) + ', CV ' + (100 * bs / bm).toFixed(0) + '%)');
    print(ui.Chart(tab, 'Table', {title: d + ' seasonal rainfall'}));
    print(ui.Chart(anomChart, 'ColumnChart', {title: d + ' seasonal rainfall anomaly vs 1991-2020 (%)', legend: {position: 'none'}}));
    // annual totals (complete years only)
    var annual = [['Year', d + ' annual rain (mm)']];
    for (var ya = 2016; ya <= 2025; ya++) {
      var s = 0; for (var mm = 1; mm <= 12; mm++) s += g[d][ya][mm];
      annual.push([String(ya), s]);
    }
    print(ui.Chart(annual, 'ColumnChart', {title: d + ' annual rainfall (2026 excluded: incomplete)', legend: {position: 'none'}}));
    print(ui.Chart([['Month', 'Mean rain (mm)']].concat(clim.map(function (v, i) { return [String(i + 1), v]; })),
      'ColumnChart', {title: d + ' monthly rainfall climatology 1991-2020', legend: {position: 'none'}}));
  });
});

// ----------------------------- TEMPERATURE ---------------------------------
tempRows.evaluate(function (fc) {
  var gm = toGrid(fc, 'tmean'), gx = toGrid(fc, 'tmax'), gn = toGrid(fc, 'tmin');
  var rows = [['Year'].concat(DISTRICT_NAMES.map(function (d) { return d + ' Tmean anomaly (C)'; }))];
  var annualMean = {};
  DISTRICT_NAMES.forEach(function (d) {
    annualMean[d] = {};
    for (var y = 1991; y <= 2025; y++) {
      var v = []; for (var m = 1; m <= 12; m++) v.push(gm[d][y][m]);
      annualMean[d][y] = mean(v);
    }
  });
  for (var y = 2016; y <= 2025; y++) {
    rows.push([String(y)].concat(DISTRICT_NAMES.map(function (d) {
      var b = []; for (var yb = BASE_FIRST; yb <= BASE_LAST; yb++) b.push(annualMean[d][yb]);
      return annualMean[d][y] - mean(b);
    })));
  }
  print(ui.Chart(rows, 'ColumnChart', {title: 'Annual mean 2 m temperature anomaly vs 1991-2020 (C)'}));
  DISTRICT_NAMES.forEach(function (d) {
    var clim = [['Month', 'Tmean', 'Tmax', 'Tmin']];
    for (var m = 1; m <= 12; m++) {
      var a = [], b = [], c = [];
      for (var yy = BASE_FIRST; yy <= BASE_LAST; yy++) { a.push(gm[d][yy][m]); b.push(gx[d][yy][m]); c.push(gn[d][yy][m]); }
      clim.push([String(m), mean(a), mean(b), mean(c)]);
    }
    print(ui.Chart(clim, 'LineChart', {title: d + ' monthly temperature climatology 1991-2020 (C)'}));
    var tw = []; var td = [];
    for (var y2 = 2016; y2 <= 2025; y2++) {
      tw.push(mean([gm[d][y2][11], gm[d][y2][12], gm[d][y2 + 1] ? gm[d][y2 + 1][1] : null, gm[d][y2 + 1] ? gm[d][y2 + 1][2] : null,
                    gm[d][y2 + 1] ? gm[d][y2 + 1][3] : null, gm[d][y2 + 1] ? gm[d][y2 + 1][4] : null]));
      td.push(mean([gm[d][y2][6], gm[d][y2][7], gm[d][y2][8], gm[d][y2][9]]));
    }
    print(d + ' wet-season (Nov-Apr) mean temperature 2016-2025: ' + mean(tw).toFixed(1) + ' C | dry-season (Jun-Sep): ' + mean(td).toFixed(1) + ' C');
  });
});

// --------------------- ONSET, CESSATION, DRY SPELLS (daily) ----------------
function dailySeries(district) {
  var geom = districts.filter(ee.Filter.eq('district', district)).geometry();
  var col = chirps.filterDate('2016-10-01', '2026-07-01');
  return col.map(function (img) {
    return ee.Feature(null, {
      d: img.date().format('YYYY-MM-dd'),
      r: img.reduceRegion({reducer: ee.Reducer.mean(), geometry: geom, scale: 5566}).get('precipitation')
    });
  });
}
// ES5-safe replacement for Array.findIndex (the GEE Code Editor has no ES6 methods)
function firstIndex(arr, pred) {
  for (var i = 0; i < arr.length; i++) if (pred(arr[i])) return i;
  return -1;
}
function analyseSeason(days, y) {      // days: array of {d, r}, y = season start year
  var s = days.filter(function (x) { return x.d >= y + '-10-01' && x.d <= (y + 1) + '-06-30'; });
  var iNov = firstIndex(s, function (x) { return x.d >= y + '-11-01'; });
  if (iNov < 0) return {season: y + '/' + (y + 1), note: 'no daily data from 1 Nov'};
  var onset = -1, cess = -1;
  for (var i = iNov; i < s.length - 25; i++) {
    var acc = s[i].r + s[i + 1].r + s[i + 2].r;
    if (acc >= 20) {
      var run = 0, maxRun = 0;
      for (var j = i + 3; j < i + 23; j++) { if (s[j].r < 1) { run++; maxRun = Math.max(maxRun, run); } else run = 0; }
      if (maxRun < 10) { onset = i; break; }
    }
  }
  var iMar = firstIndex(s, function (x) { return x.d >= (y + 1) + '-03-01'; });
  if (iMar < 0) return {season: y + '/' + (y + 1), note: 'no daily data from 1 Mar'};
  for (var k = iMar; k < s.length - 20; k++) {
    var t = 0; for (var q = k; q < k + 20; q++) t += s[q].r;
    if (t < 10) { cess = k; break; }
  }
  if (onset < 0 || cess < 0) return {season: y + '/' + (y + 1), note: 'onset or cessation not found'};
  var spells = [], run2 = 0;
  for (var m = onset; m <= cess; m++) {
    if (s[m].r < 1) run2++; else { if (run2 >= 7) spells.push(run2); run2 = 0; }
  }
  if (run2 >= 7) spells.push(run2);
  return {season: y + '/' + (y + 1), onset: s[onset].d, cessation: s[cess].d, length_days: cess - onset,
          spells_ge7: spells.length, spells_ge10: spells.filter(function (v) { return v >= 10; }).length,
          longest_spell: spells.length ? Math.max.apply(null, spells) : 0,
          rain_onset_to_cessation: +s.slice(onset, cess + 1).reduce(function (a, x) { return a + x.r; }, 0).toFixed(0)};
}
if (RUN_DAILY) {
  DISTRICT_NAMES.forEach(function (d) {
    dailySeries(d).evaluate(function (fc) {
      var days = fc.features.map(function (f) { return {d: f.properties.d, r: f.properties.r || 0}; })
        .sort(function (a, b) { return a.d < b.d ? -1 : 1; });
      print('--- ' + d + ': onset, cessation and dry spells ---');
      var table = [['Season', 'Onset', 'Cessation', 'Length (d)', 'Rain (mm)', 'Spells>=7d', 'Spells>=10d', 'Longest (d)']];
      for (var y = 2016; y <= 2025; y++) {
        var r = analyseSeason(days, y);
        if (r.note) { print(d + ' ' + r.season + ': ' + r.note); continue; }
        table.push([r.season, r.onset, r.cessation, r.length_days, r.rain_onset_to_cessation, r.spells_ge7, r.spells_ge10, r.longest_spell]);
      }
      print(ui.Chart(table, 'Table', {title: d + ' seasonal calendar and dry spells'}));
    });
  });
}

// ----------------------------- SPATIAL MAPS --------------------------------
var annualRain = ee.ImageCollection(ee.List.sequence(2016, 2025).map(function (y) {
  return chirps.filterDate(ee.Date.fromYMD(y, 1, 1), ee.Date.fromYMD(y, 12, 31).advance(1, 'day')).sum().rename('rain');
}));
var wetRain = ee.ImageCollection(ee.List.sequence(2016, 2025).map(function (y) {
  var s = ee.Date.fromYMD(y, 11, 1);
  return chirps.filterDate(s, s.advance(6, 'month')).sum().rename('rain');
}));
var normalWet = ee.ImageCollection(ee.List.sequence(1991, 2020).map(function (y) {
  var s = ee.Date.fromYMD(y, 11, 1);
  return chirps.filterDate(s, s.advance(6, 'month')).sum().rename('rain');
})).mean();
var latestWetAnom = wetRain.toList(10).get(9);   // season 2025/26 (last complete)
latestWetAnom = ee.Image(latestWetAnom).subtract(normalWet).divide(normalWet).multiply(100);

Map.addLayer(annualRain.mean().clip(roi), {min: 450, max: 900, palette: ['ffffcc', '7fcdbb', '2c7fb8', '253494']}, 'Mean annual rain 2016-2025 (mm)');
Map.addLayer(annualRain.reduce(ee.Reducer.stdDev()).divide(annualRain.mean()).multiply(100).clip(roi),
  {min: 10, max: 35, palette: ['ffffb2', 'fd8d3c', 'bd0026']}, 'Interannual CV of annual rain (%)', false);
Map.addLayer(latestWetAnom.clip(roi), {min: -40, max: 40, palette: ['b2182b', 'f7f7f7', '2166ac']}, 'Season 2025/26 rainfall anomaly (%)', false);
var tmean = era5.select('temperature_2m').filterDate('2016-01-01', '2026-01-01').mean().subtract(273.15);
Map.addLayer(tmean.clip(roi), {min: 19, max: 26, palette: ['2c7bb6', 'ffffbf', 'd7191c']}, 'Mean temperature 2016-2025 (C)', false);

Export.image.toDrive({image: annualRain.mean().clip(roi), description: 'S1_5_mean_annual_rain', folder: 'AGE418_S1_5_outputs', region: roi, scale: 5566, maxPixels: 1e9});
Export.image.toDrive({image: tmean.clip(roi), description: 'S1_5_mean_temperature', folder: 'AGE418_S1_5_outputs', region: roi, scale: 11132, maxPixels: 1e9});
Export.table.toDrive({collection: rainRows, description: 'S1_5_monthly_rain_districts', folder: 'AGE418_S1_5_outputs', fileFormat: 'CSV'});
Export.table.toDrive({collection: tempRows, description: 'S1_5_monthly_temp_districts', folder: 'AGE418_S1_5_outputs', fileFormat: 'CSV'});
