/*****************************************************************************
 AGE 418 | Practical Assignment 1 | Section 1.4
 Seasonal cropping pattern and vegetation dynamics (Sentinel-2 + Sentinel-1)

 Step 1  Test whether the rainfall regime is unimodal or bimodal (CHIRPS 1991-2020)
         BEFORE choosing the cropping seasons (do not force Masika/Vuli).
 Step 2  Monthly NDVI / EVI2 / SAVI (S2) and VH_dB / RVI (S1) district series.
 Step 3  Phenology per season (season Y = Oct Y to Jul Y+1): emergence, peak, decline.
 Step 4  Spatial: seasonal-peak NDVI, inter-seasonal CV and trend maps, ward table.
*****************************************************************************/

var WARDS_ASSET = 'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';
var DISTRICT_NAMES = ['Kondoa', 'Bahi'];
var S2_START = '2019-01-01';
var END = '2026-12-01';
var FIRST_SEASON = 2019, LAST_SEASON = 2025;   // season 2025 = Oct 2025 - Jul 2026 (last complete one)

var wards = ee.FeatureCollection(WARDS_ASSET)
  .filter(ee.Filter.eq('reg_name', 'Dodoma')).filter(ee.Filter.inList('dist_name', DISTRICT_NAMES));
var districts = ee.FeatureCollection(DISTRICT_NAMES.map(function (n) {
  return ee.Feature(wards.filter(ee.Filter.eq('dist_name', n)).geometry().dissolve(100), {district: n});
}));
var roi = districts.geometry();
var cropland = ee.Image('ESA/WorldCover/v200/2021').eq(40).selfMask();
Map.setOptions('SATELLITE'); Map.centerObject(roi, 8);

// ---------------- STEP 1: unimodal or bimodal? (CHIRPS climatology) --------
var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation');
var climRows = ee.FeatureCollection(ee.List.sequence(1, 12).map(function (m) {
  var img = chirps.filterDate('1991-01-01', '2021-01-01')
    .filter(ee.Filter.calendarRange(m, m, 'month')).sum().divide(30).rename('rain');
  return img.reduceRegions({collection: districts, reducer: ee.Reducer.mean(), scale: 5566})
    .map(function (f) { return f.set('month', m).setGeometry(null); });
})).flatten();

climRows.evaluate(function (fc) {
  var byD = {};
  fc.features.forEach(function (f) {
    var p = f.properties; (byD[p.district] = byD[p.district] || [])[p.month - 1] = p.mean;
  });
  var table = [['Month'].concat(DISTRICT_NAMES)];
  for (var m = 0; m < 12; m++) table.push([m + 1].concat(DISTRICT_NAMES.map(function (d) { return byD[d][m]; })));
  print(ui.Chart(table, 'ColumnChart', {title: 'CHIRPS mean monthly rainfall 1991-2020 (mm)', hAxis: {title: 'Month'}}));
  DISTRICT_NAMES.forEach(function (d) {
    var r = byD[d];
    var sum = function (a) { return a.reduce(function (s, v) { return s + v; }, 0); };
    var ond = r[9] + r[10] + r[11], mam = r[2] + r[3] + r[4], ndjfma = sum([r[10], r[11], r[0], r[1], r[2], r[3]]);
    var total = sum(r);
    var peaks = 0;
    for (var i = 0; i < 12; i++) if (r[i] > r[(i + 11) % 12] && r[i] > r[(i + 1) % 12] && r[i] > total / 12) peaks++;
    print(d + ': annual ' + total.toFixed(0) + ' mm | Nov-Apr ' + (100 * ndjfma / total).toFixed(0) +
      '% | Oct-Dec ' + ond.toFixed(0) + ' mm | Mar-May ' + mam.toFixed(0) + ' mm | local maxima above mean: ' + peaks);
    print('  -> ' + (peaks <= 1 ? 'UNIMODAL: one rainy season (Msimu)' : 'possible BIMODAL pattern, inspect chart'));
  });
});

// ---------------- STEP 2: monthly optical and radar series -----------------
var BANDS = ['B2', 'B3', 'B4', 'B8', 'B11'];
var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(roi).filterDate(S2_START, END)
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 70))
  .map(function (img) {
    var s = img.select('SCL');
    var ok = s.eq(4).or(s.eq(5)).or(s.eq(6)).or(s.eq(7));
    return img.select(BANDS).divide(10000).updateMask(ok).copyProperties(img, ['system:time_start']);
  });
var blank = ee.Image.constant(ee.List.repeat(0, BANDS.length)).rename(BANDS).updateMask(ee.Image(0));
var NM = ee.Date(END).difference(ee.Date(S2_START), 'month').round();

var optical = ee.ImageCollection(ee.List.sequence(0, NM.subtract(1)).map(function (k) {
  var t0 = ee.Date(S2_START).advance(k, 'month');
  var sub = s2.filterDate(t0, t0.advance(1, 'month'));
  var i = ee.Image(ee.Algorithms.If(sub.size().gt(0), sub.median(), blank));
  var ndvi = i.normalizedDifference(['B8', 'B4']).rename('NDVI');
  var evi2 = i.expression('2.5*(N-R)/(N+2.4*R+1)', {N: i.select('B8'), R: i.select('B4')}).rename('EVI2');
  var savi = i.expression('1.5*(N-R)/(N+R+0.5)', {N: i.select('B8'), R: i.select('B4')}).rename('SAVI');
  return ee.Image.cat([ndvi, evi2, savi]).updateMask(cropland).set('system:time_start', t0.millis());
}));

var s1raw = ee.ImageCollection('COPERNICUS/S1_GRD').filterBounds(roi).filterDate(S2_START, END)
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.eq('transmitterReceiverPolarisation', ['VV', 'VH']));
var PASS = ee.String(ee.Algorithms.If(
  s1raw.filter(ee.Filter.eq('orbitProperties_pass', 'ASCENDING')).size().gte(
    s1raw.filter(ee.Filter.eq('orbitProperties_pass', 'DESCENDING')).size()), 'ASCENDING', 'DESCENDING'));
var s1lin = s1raw.filter(ee.Filter.eq('orbitProperties_pass', PASS)).map(function (i) {
  return ee.Image(10).pow(i.select(['VV', 'VH']).divide(10)).rename(['VV', 'VH']).copyProperties(i, ['system:time_start']);
});
var sblank = ee.Image.constant([0, 0]).rename(['VV', 'VH']).updateMask(ee.Image(0));
var radar = ee.ImageCollection(ee.List.sequence(0, NM.subtract(1)).map(function (k) {
  var t0 = ee.Date(S2_START).advance(k, 'month');
  var sub = s1lin.filterDate(t0, t0.advance(1, 'month'));
  var f = ee.Image(ee.Algorithms.If(sub.size().gt(0), sub.median(), sblank)).focalMedian(30, 'circle', 'meters');
  return ee.Image.cat([f.select('VH').log10().multiply(10).rename('VH_dB'),
    f.select('VH').multiply(4).divide(f.select('VV').add(f.select('VH'))).rename('RVI')])
    .updateMask(cropland).set('system:time_start', t0.millis());
}));

function tableOf(col) {
  return col.map(function (img) {
    var d = ee.Date(img.get('system:time_start'));
    return img.reduceRegions({collection: districts, reducer: ee.Reducer.mean(), scale: 500, tileScale: 4})
      .map(function (f) { return f.set('date', d.format('YYYY-MM')).setGeometry(null); });
  }).flatten();
}
var optRows = tableOf(optical), radRows = tableOf(radar);

['NDVI', 'EVI2', 'SAVI'].forEach(function (n) {
  print(ui.Chart.feature.groups(optRows, 'date', n, 'district').setChartType('LineChart')
    .setOptions({title: 'Monthly ' + n + ' (cropland)', lineWidth: 1.5, hAxis: {slantedText: true}}));
});
['VH_dB', 'RVI'].forEach(function (n) {
  print(ui.Chart.feature.groups(radRows, 'date', n, 'district').setChartType('LineChart')
    .setOptions({title: 'Monthly Sentinel-1 ' + n + ' (cropland)', lineWidth: 1.5, hAxis: {slantedText: true}}));
});

// ---------------- STEP 3: phenology metrics (client side) ------------------
function seriesFor(fc, district, key) {
  return fc.features.map(function (f) { return f.properties; })
    .filter(function (p) { return p.district === district && p[key] !== undefined && p[key] !== null; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}
function phenology(series, key, label, district) {
  for (var y = FIRST_SEASON; y <= LAST_SEASON; y++) {
    var win = series.filter(function (r) {
      var yy = +r.date.slice(0, 4), mm = +r.date.slice(5, 7);
      return (yy === y && mm >= 10) || (yy === y + 1 && mm <= 7);
    });
    if (win.length < 8) { print(district + ' ' + label + ' season ' + y + '/' + (y + 1) + ': too few valid months'); continue; }
    var vals = win.map(function (r) { return r[key]; });
    var pk = vals.indexOf(Math.max.apply(null, vals));
    var base = Math.min.apply(null, vals), amp = vals[pk] - base;
    var em = -1, dec = -1;
    for (var i = 0; i <= pk; i++) if (vals[i] >= base + 0.2 * amp) { em = i; break; }
    for (var j = pk + 1; j < vals.length; j++) if (vals[j] <= vals[pk] - 0.5 * amp) { dec = j; break; }
    print(district + ' | ' + label + ' | ' + y + '/' + (y + 1) +
      ' | emergence ' + (em >= 0 ? win[em].date : 'n/a') +
      ' | peak ' + win[pk].date + ' (' + vals[pk].toFixed(2) + ')' +
      ' | decline ' + (dec >= 0 ? win[dec].date : 'n/a') + ' | amplitude ' + amp.toFixed(2));
  }
}
optRows.evaluate(function (fc) {
  DISTRICT_NAMES.forEach(function (d) {
    phenology(seriesFor(fc, d, 'NDVI'), 'NDVI', 'NDVI', d);
    // compare the two candidate frameworks
    var s = seriesFor(fc, d, 'NDVI');
    var avg = function (months) {
      var v = s.filter(function (r) { return months.indexOf(+r.date.slice(5, 7)) >= 0; }).map(function (r) { return r.NDVI; });
      return v.reduce(function (a, b) { return a + b; }, 0) / v.length;
    };
    print(d + ': mean NDVI Oct-Dec (Vuli-like) ' + avg([10, 11, 12]).toFixed(2) +
      ' | Mar-May (Masika-like) ' + avg([3, 4, 5]).toFixed(2) +
      ' | Jan-Mar (Msimu peak) ' + avg([1, 2, 3]).toFixed(2) + ' | Aug-Sep (dry) ' + avg([8, 9]).toFixed(2));
  });
});
radRows.evaluate(function (fc) {
  DISTRICT_NAMES.forEach(function (d) { phenology(seriesFor(fc, d, 'VH_dB'), 'VH_dB', 'S1 VH_dB', d); });
});

// ---------------- STEP 4: spatial behaviour among seasons ------------------
var seasonPeak = ee.ImageCollection(ee.List.sequence(FIRST_SEASON, LAST_SEASON).map(function (y) {
  y = ee.Number(y);
  var s = ee.Date.fromYMD(y, 11, 1);
  return optical.filterDate(s, s.advance(7, 'month')).select('NDVI').max()
    .addBands(ee.Image.constant(y).float().rename('year')).set('season', y);
}));
var meanPeak = seasonPeak.select('NDVI').mean();
var cvPeak = seasonPeak.select('NDVI').reduce(ee.Reducer.stdDev()).divide(meanPeak).multiply(100);
var trend = seasonPeak.select(['year', 'NDVI']).reduce(ee.Reducer.linearFit()).select('scale');

var pal = ['a6611a', 'dfc27d', 'f5f5f5', '80cdc1', '018571'];
Map.addLayer(meanPeak.clip(roi), {min: 0.2, max: 0.7, palette: pal}, 'Mean seasonal-peak NDVI');
Map.addLayer(cvPeak.clip(roi), {min: 5, max: 30, palette: ['ffffb2', 'fd8d3c', 'bd0026']}, 'CV of seasonal peak (%)', false);
Map.addLayer(trend.clip(roi), {min: -0.03, max: 0.03, palette: ['b2182b', 'f7f7f7', '1a9850']}, 'Peak NDVI trend (per season)', false);

// behaviour classes: 1 stable-high, 2 stable-low, 3 variable, 4 greening, 5 browning
var cls = ee.Image(0)
  .where(cvPeak.lt(12).and(meanPeak.gte(0.4)), 1)
  .where(cvPeak.lt(12).and(meanPeak.lt(0.4)), 2)
  .where(cvPeak.gte(12), 3)
  .where(trend.gt(0.02), 4)
  .where(trend.lt(-0.02), 5)
  .updateMask(cropland);
Map.addLayer(cls.clip(roi), {min: 1, max: 5, palette: ['1a9850', 'fee08b', 'fc8d59', '2166ac', 'b2182b']},
  'Behaviour classes (1 stable-high,2 stable-low,3 variable,4 greening,5 browning)', false);

var wardTable = meanPeak.rename('meanPeakNDVI').addBands(cvPeak.rename('cvPeak_pct')).addBands(trend.rename('trend'))
  .updateMask(cropland).reduceRegions({collection: wards, reducer: ee.Reducer.mean(), scale: 500, tileScale: 4})
  .map(function (f) { return f.set('area_km2', f.geometry().area(100).divide(1e6)); });
print('Most variable wards (highest CV of seasonal peak NDVI):', wardTable.sort('cvPeak_pct', false).limit(10, 'cvPeak_pct', false)
  .select(['dist_name', 'ward_name', 'meanPeakNDVI', 'cvPeak_pct', 'trend']));
Export.table.toDrive({collection: wardTable, description: 'S1_4_ward_seasonal_stats', folder: 'AGE418_S1_4_outputs', fileFormat: 'CSV',
  selectors: ['dist_name', 'ward_name', 'area_km2', 'meanPeakNDVI', 'cvPeak_pct', 'trend']});
Export.table.toDrive({collection: optRows, description: 'S1_4_monthly_optical', folder: 'AGE418_S1_4_outputs', fileFormat: 'CSV'});
Export.table.toDrive({collection: radRows, description: 'S1_4_monthly_radar', folder: 'AGE418_S1_4_outputs', fileFormat: 'CSV'});
