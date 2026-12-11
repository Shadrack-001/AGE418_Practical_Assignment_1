/*****************************************************************************
 AGE 418 | Practical Assignment 1 | Section 1.3
 Vegetation-index selection, sensitivity comparison and radar indicators

 Selected OPTICAL indices (14), grouped by what they are meant to measure:
   greenness     : NDVI, EVI2, GNDVI
   soil-adjusted : SAVI, OSAVI, MSAVI2
   chlorophyll   : NDRE, CIre, MTCI
   canopy water  : NDMI, MSI
   productivity  : NIRv, VARI
   surface water : NDWI, MNDWI   (shown only to separate them from canopy-water indices)
 Sensitivity is quantified with (i) a wet-vs-dry season effect size (Cohen's d) and
 (ii) correlation with NDVI and with dry-season soil brightness (SWIR1), using a
 random sample of cropland pixels. Results appear in the Console.
*****************************************************************************/

var WARDS_ASSET = 'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';
var DISTRICT_NAMES = ['Kondoa', 'Bahi'];
var S2_START = '2019-01-01';
var END = '2026-12-01';
var MAP_YEAR = 2024;
var N_SAMPLE = 1500;

var wards = ee.FeatureCollection(WARDS_ASSET)
  .filter(ee.Filter.eq('reg_name', 'Dodoma')).filter(ee.Filter.inList('dist_name', DISTRICT_NAMES));
var districts = ee.FeatureCollection(DISTRICT_NAMES.map(function (n) {
  return ee.Feature(wards.filter(ee.Filter.eq('dist_name', n)).geometry().dissolve(100), {district: n});
}));
var roi = districts.geometry();
var cropland = ee.Image('ESA/WorldCover/v200/2021').eq(40).selfMask();
Map.setOptions('SATELLITE'); Map.centerObject(roi, 8);

// ---------------------------- Sentinel-2 L2A -------------------------------
var BANDS = ['B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B8A', 'B11', 'B12'];
var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
  .filterBounds(roi).filterDate(S2_START, END)
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 70))
  .map(function (img) {
    var scl = img.select('SCL');
    var ok = scl.eq(4).or(scl.eq(5)).or(scl.eq(6)).or(scl.eq(7));
    return img.select(BANDS).divide(10000).updateMask(ok).copyProperties(img, ['system:time_start']);
  });

// ------------------------------- INDICES -----------------------------------
function addIndices(img) {
  var B = function (n) { return img.select(n); };
  var m = {B: B('B2'), G: B('B3'), R: B('B4'), RE1: B('B5'), RE2: B('B6'), RE3: B('B7'),
           N: B('B8'), N2: B('B8A'), S1: B('B11'), S2: B('B12')};
  var ndvi = img.normalizedDifference(['B8', 'B4']).rename('NDVI');
  return ee.Image.cat([
    ndvi,
    img.expression('2.5*(N-R)/(N+2.4*R+1)', m).rename('EVI2'),
    img.normalizedDifference(['B8', 'B3']).rename('GNDVI'),
    img.expression('1.5*(N-R)/(N+R+0.5)', m).rename('SAVI'),
    img.expression('(N-R)/(N+R+0.16)', m).rename('OSAVI'),
    img.expression('(2*N+1-sqrt((2*N+1)*(2*N+1)-8*(N-R)))/2', m).rename('MSAVI2'),
    img.normalizedDifference(['B8A', 'B5']).rename('NDRE'),
    img.expression('RE3/RE1-1', m).clamp(-1, 10).rename('CIre'),
    img.expression('(RE2-RE1)/(RE1-R)', m).clamp(-2, 10).rename('MTCI'),
    img.normalizedDifference(['B8', 'B11']).rename('NDMI'),
    img.expression('S1/N', m).clamp(0, 3).rename('MSI'),
    ndvi.multiply(B('B8')).rename('NIRv'),
    img.expression('(G-R)/(G+R-B)', m).clamp(-1, 1).rename('VARI'),
    img.normalizedDifference(['B3', 'B8']).rename('NDWI'),
    img.normalizedDifference(['B3', 'B11']).rename('MNDWI')
  ]);
}
var INDEX_NAMES = ['NDVI', 'EVI2', 'GNDVI', 'SAVI', 'OSAVI', 'MSAVI2', 'NDRE', 'CIre',
                   'MTCI', 'NDMI', 'MSI', 'NIRv', 'VARI', 'NDWI', 'MNDWI'];

function composite(y, m1, m2) {
  return s2.filterDate(ee.Date.fromYMD(y, m1, 1), ee.Date.fromYMD(y, m2, 1).advance(1, 'month')).median();
}
var wet = composite(MAP_YEAR, 2, 3);
var dry = composite(MAP_YEAR, 8, 9);
var wetIdx = addIndices(wet), dryIdx = addIndices(dry);

// ------------------------------- SPATIAL MAPS ------------------------------
var pal = ['a6611a', 'dfc27d', 'f5f5f5', '80cdc1', '018571'];
var VIS = {NDVI: [0, 0.8], EVI2: [0, 0.6], SAVI: [0, 0.5], NDRE: [0, 0.4], NDMI: [-0.1, 0.4],
           MSI: [0.3, 1.5], NIRv: [0, 0.3], GNDVI: [0, 0.7]};
Object.keys(VIS).forEach(function (k, i) {
  Map.addLayer(wetIdx.select(k).updateMask(cropland).clip(roi),
    {min: VIS[k][0], max: VIS[k][1], palette: k === 'MSI' ? pal.slice().reverse() : pal},
    k + ' Feb-Mar ' + MAP_YEAR, i === 0);
});
Map.addLayer(wetIdx.select('NDWI').clip(roi), {min: -0.6, max: 0.2, palette: ['8c510a', 'f6e8c3', '5ab4ac']},
  'NDWI (surface water, not canopy water)', false);

// ------------------------ SENSITIVITY / REDUNDANCY -------------------------
var stack = wetIdx.rename(INDEX_NAMES.map(function (n) { return 'W_' + n; }))
  .addBands(dryIdx.rename(INDEX_NAMES.map(function (n) { return 'D_' + n; })))
  .addBands(dry.select('B11').rename('D_SWIR1'))
  .updateMask(cropland);

stack.sample({region: roi, scale: 100, numPixels: N_SAMPLE, seed: 11, dropNulls: true, tileScale: 4})
  .evaluate(function (fc) {
    var rows = fc.features.map(function (f) { return f.properties; });
    function col(k) { return rows.map(function (r) { return r[k]; }); }
    function mean(a) { return a.reduce(function (s, v) { return s + v; }, 0) / a.length; }
    function sd(a) { var m = mean(a); return Math.sqrt(mean(a.map(function (v) { return (v - m) * (v - m); }))); }
    function corr(a, b) {
      var ma = mean(a), mb = mean(b), num = 0, da = 0, db = 0;
      for (var i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) * (a[i] - ma); db += (b[i] - mb) * (b[i] - mb); }
      return num / Math.sqrt(da * db);
    }
    print('Sample size (cropland pixels):', rows.length);
    var out = INDEX_NAMES.map(function (n) {
      var w = col('W_' + n), d = col('D_' + n);
      var dEffect = (mean(w) - mean(d)) / Math.sqrt((Math.pow(sd(w), 2) + Math.pow(sd(d), 2)) / 2);
      return n + ' | wet mean ' + mean(w).toFixed(3) + ' | dry mean ' + mean(d).toFixed(3) +
        ' | Cohen d ' + dEffect.toFixed(2) +
        ' | r(NDVI) ' + corr(w, col('W_NDVI')).toFixed(2) +
        ' | r(dry SWIR1 brightness) ' + corr(d, col('D_SWIR1')).toFixed(2);
    });
    print('INDEX SENSITIVITY TABLE (larger |d| = better wet/dry separation; |r(SWIR1)| near 0 = low soil influence)');
    out.forEach(function (s) { print(s); });
    print(ui.Chart.array.values({
      array: INDEX_NAMES.map(function (n) { return corr(col('W_' + n), col('W_NDVI')); }),
      axis: 0, xLabels: INDEX_NAMES
    }).setChartType('ColumnChart').setOptions({title: 'Correlation of each index with NDVI (wet season)', legend: {position: 'none'}}));
  });

// ------------------------- OPTICAL TEMPORAL PROFILES -----------------------
var N = ee.Date(END).difference(ee.Date(S2_START), 'month').round();
var blank = ee.Image.constant(ee.List.repeat(0, BANDS.length)).rename(BANDS).updateMask(ee.Image(0));
var monthlyIdx = ee.ImageCollection(ee.List.sequence(0, N.subtract(1)).map(function (k) {
  var t0 = ee.Date(S2_START).advance(k, 'month');
  var sub = s2.filterDate(t0, t0.advance(1, 'month'));
  var img = ee.Image(ee.Algorithms.If(sub.size().gt(0), sub.median(), blank));
  return addIndices(img).updateMask(cropland).set('system:time_start', t0.millis());
}));

var rows = monthlyIdx.map(function (img) {
  var d = ee.Date(img.get('system:time_start'));
  return img.reduceRegions({collection: districts, reducer: ee.Reducer.mean(), scale: 500, tileScale: 4})
    .map(function (f) { return f.set('date', d.format('YYYY-MM')).setGeometry(null); });
}).flatten();

['NDVI', 'EVI2', 'SAVI', 'NDRE', 'NDMI', 'MSI', 'NIRv', 'NDWI'].forEach(function (n) {
  print(ui.Chart.feature.groups(rows, 'date', n, 'district').setChartType('LineChart')
    .setOptions({title: n + ' monthly profile (cropland mean)', lineWidth: 1.5, hAxis: {slantedText: true}}));
});
Export.table.toDrive({collection: rows, description: 'S1_3_monthly_indices_districts',
  folder: 'AGE418_S1_3_outputs', fileFormat: 'CSV'});

// ----------------------------- RADAR INDICATORS ----------------------------
var s1 = ee.ImageCollection('COPERNICUS/S1_GRD').filterBounds(roi).filterDate('2016-01-01', END)
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.eq('transmitterReceiverPolarisation', ['VV', 'VH']));
var PASS = ee.String(ee.Algorithms.If(
  s1.filter(ee.Filter.eq('orbitProperties_pass', 'ASCENDING')).size().gte(
    s1.filter(ee.Filter.eq('orbitProperties_pass', 'DESCENDING')).size()), 'ASCENDING', 'DESCENDING'));
var s1lin = s1.filter(ee.Filter.eq('orbitProperties_pass', PASS)).map(function (i) {
  return ee.Image(10).pow(i.select(['VV', 'VH']).divide(10)).rename(['VV', 'VH']).copyProperties(i, ['system:time_start']);
});
var NS1 = ee.Date(END).difference(ee.Date('2016-01-01'), 'month').round();
var s1blank = ee.Image.constant([0, 0]).rename(['VV', 'VH']).updateMask(ee.Image(0));
var s1m = ee.ImageCollection(ee.List.sequence(0, NS1.subtract(1)).map(function (k) {
  var t0 = ee.Date('2016-01-01').advance(k, 'month');
  var sub = s1lin.filterDate(t0, t0.advance(1, 'month'));
  var f = ee.Image(ee.Algorithms.If(sub.size().gt(0), sub.median(), s1blank)).focalMedian(30, 'circle', 'meters');
  var vv = f.select('VV'), vh = f.select('VH');
  return ee.Image.cat([
    vv.log10().multiply(10).rename('VV_dB'), vh.log10().multiply(10).rename('VH_dB'),
    vv.divide(vh).rename('VV_VH'), vh.divide(vv).rename('VH_VV'),
    vh.multiply(4).divide(vv.add(vh)).rename('RVI')
  ]).updateMask(cropland).set('system:time_start', t0.millis());
}));
// temporal change indicators: month-to-month difference in dB
var s1sorted = s1m.sort('system:time_start');
var s1list = s1sorted.toList(s1sorted.size());
var s1delta = ee.ImageCollection(ee.List.sequence(1, s1sorted.size().subtract(1)).map(function (i) {
  var cur = ee.Image(s1list.get(i)), prev = ee.Image(s1list.get(ee.Number(i).subtract(1)));
  return cur.select(['VV_dB', 'VH_dB']).subtract(prev.select(['VV_dB', 'VH_dB'])).rename(['dVV_dB', 'dVH_dB'])
    .set('system:time_start', cur.get('system:time_start'));
}));
['VV_VH', 'VH_VV', 'RVI'].forEach(function (b) {
  print(ui.Chart.image.seriesByRegion({imageCollection: s1m, regions: districts, reducer: ee.Reducer.mean(),
    band: b, scale: 500, xProperty: 'system:time_start', seriesProperty: 'district'})
    .setOptions({title: 'Sentinel-1 ' + b + ' (linear ratio / index, monthly)', lineWidth: 1.5}));
});
['dVV_dB', 'dVH_dB'].forEach(function (b) {
  print(ui.Chart.image.seriesByRegion({imageCollection: s1delta, regions: districts, reducer: ee.Reducer.mean(),
    band: b, scale: 500, xProperty: 'system:time_start', seriesProperty: 'district'})
    .setOptions({title: 'Month-to-month change ' + b, lineWidth: 1}));
});
