/*****************************************************************************
 AGE 418 | Practical Assignment 1 | Section 1.2
 Data acquisition and preprocessing  -  Kondoa & Bahi (2016-2026)

 Design choices of THIS workflow :
  * Sentinel-1 : one orbit direction only (the one with more scenes), linear-power
                 monthly median (temporal speckle reduction) + 3x3 circular median
                 (spatial speckle reduction), then back to dB.
  * Sentinel-2 : Level-2A (SR_HARMONIZED) from 2019, cloud/shadow removed with the
                 SCL band only (keep classes 4,5,6,7). No Cloud Score+.
  * CHIRPS     : UCSB-CHG/CHIRPS/DAILY, monthly = sum of daily values.
  * ERA5-Land  : MONTHLY_AGGR, Kelvin -> Celsius (K - 273.15).
  * All statistics are computed over CROPLAND only (ESA WorldCover class 40).
 .
*****************************************************************************/

// ------------------------------- SETTINGS ----------------------------------
var WARDS_ASSET = 'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';
var DISTRICT_NAMES = ['Kondoa', 'Bahi'];
var START = '2016-01-01';
var END = '2026-12-01';            // exclusive; 2026 is an INCOMPLETE year
var S2_START = '2019-01-01';       // first month with global Level-2A
var MAP_YEAR = 2024;
var STAT_SCALE = 500;              // metres, for charts/tables
var DRIVE_FOLDER = 'AGE418_S1_2_outputs';

// ------------------------------ STUDY AREA ---------------------------------
var wards = ee.FeatureCollection(WARDS_ASSET)
  .filter(ee.Filter.eq('reg_name', 'Dodoma'))
  .filter(ee.Filter.inList('dist_name', DISTRICT_NAMES));

var districts = ee.FeatureCollection(DISTRICT_NAMES.map(function (n) {
  return ee.Feature(
    wards.filter(ee.Filter.eq('dist_name', n)).geometry().dissolve(100),
    {district: n});
}));
var roi = districts.geometry();
var cropland = ee.Image('ESA/WorldCover/v200/2021').eq(40).selfMask();

Map.setOptions('SATELLITE');
Map.centerObject(roi, 8);
Map.addLayer(districts.style({color: 'yellow', fillColor: '00000000', width: 2}), {}, 'Districts');
Map.addLayer(cropland.clip(roi), {palette: ['f096ff']}, 'Cropland (WorldCover 2021)', false);

var N_MONTHS = ee.Date(END).difference(ee.Date(START), 'month').round();
var N_MONTHS_S2 = ee.Date(END).difference(ee.Date(S2_START), 'month').round();

// Generic monthly compositor: empty months become fully masked images.
function monthly(col, blank, start, n) {
  return ee.ImageCollection(ee.List.sequence(0, ee.Number(n).subtract(1)).map(function (k) {
    var t0 = ee.Date(start).advance(k, 'month');
    var sub = col.filterDate(t0, t0.advance(1, 'month'));
    var img = ee.Image(ee.Algorithms.If(sub.size().gt(0), sub.median(), blank));
    return img.set({'system:time_start': t0.millis(), n_scenes: sub.size()});
  }));
}

// ------------------------- A. SENTINEL-1 (SAR) -----------------------------
var s1raw = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filterBounds(roi).filterDate(START, END)
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.eq('transmitterReceiverPolarisation', ['VV', 'VH']));

var nAsc = s1raw.filter(ee.Filter.eq('orbitProperties_pass', 'ASCENDING')).size();
var nDesc = s1raw.filter(ee.Filter.eq('orbitProperties_pass', 'DESCENDING')).size();
var PASS = ee.String(ee.Algorithms.If(nAsc.gte(nDesc), 'ASCENDING', 'DESCENDING'));
print('S1 scenes (ascending, descending):', nAsc, nDesc);
print('Orbit direction selected:', PASS);

var s1lin = s1raw.filter(ee.Filter.eq('orbitProperties_pass', PASS)).map(function (i) {
  // GRD in GEE is in dB -> convert to linear power before any averaging
  return ee.Image(10).pow(i.select(['VV', 'VH']).divide(10))
    .rename(['VV', 'VH']).copyProperties(i, ['system:time_start']);
});

var s1blank = ee.Image.constant([0, 0]).rename(['VV', 'VH']).updateMask(ee.Image(0));

var s1m = monthly(s1lin, s1blank, START, N_MONTHS).map(function (img) {
  var f = img.focalMedian(30, 'circle', 'meters');           // spatial speckle filter
  var vv = f.select('VV'), vh = f.select('VH');
  return ee.Image.cat([
    vv.log10().multiply(10).rename('VV_dB'),
    vh.log10().multiply(10).rename('VH_dB'),
    vv.divide(vh).rename('VV_over_VH'),
    vh.divide(vv).rename('VH_over_VV'),
    vh.multiply(4).divide(vv.add(vh)).rename('RVI')           // dual-pol RVI
  ]).updateMask(cropland).copyProperties(img, ['system:time_start', 'n_scenes']);
});

['VV_dB', 'VH_dB', 'RVI'].forEach(function (b) {
  print(ui.Chart.image.seriesByRegion({
    imageCollection: s1m, regions: districts, reducer: ee.Reducer.mean(),
    band: b, scale: STAT_SCALE, xProperty: 'system:time_start', seriesProperty: 'district'
  }).setOptions({title: 'Sentinel-1 monthly ' + b + ' (cropland mean)', lineWidth: 1.5}));
});

// ------------------------ B. SENTINEL-2 (OPTICAL) --------------------------
var S2_BANDS = ['B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B8A', 'B11', 'B12'];

var s2raw = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
  .filterBounds(roi).filterDate(S2_START, END)
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 70));

function sclMask(img) {
  var scl = img.select('SCL');
  var keep = scl.eq(4).or(scl.eq(5)).or(scl.eq(6)).or(scl.eq(7)); // veg, bare, water, unclassified
  return img.select(S2_BANDS).divide(10000).updateMask(keep)
    .copyProperties(img, ['system:time_start']);
}
var s2 = s2raw.map(sclMask);

var perYear = ee.FeatureCollection(ee.List.sequence(2019, 2026).map(function (y) {
  y = ee.Number(y);
  return ee.Feature(null, {year: y.format('%d'),
    scenes: s2raw.filter(ee.Filter.calendarRange(y, y, 'year')).size()});
}));
print(ui.Chart.feature.byFeature(perYear, 'year', 'scenes')
  .setChartType('ColumnChart').setOptions({title: 'Sentinel-2 L2A scenes per year', legend: {position: 'none'}}));

var s2blank = ee.Image.constant(ee.List.repeat(0, S2_BANDS.length)).rename(S2_BANDS).updateMask(ee.Image(0));
var s2m = monthly(s2, s2blank, S2_START, N_MONTHS_S2);          // monthly composites

function s2Window(y, m1, m2) {                                    // seasonal / annual composites
  return s2.filterDate(ee.Date.fromYMD(y, m1, 1), ee.Date.fromYMD(y, m2, 1).advance(1, 'month')).median();
}
var wetSeason = s2Window(MAP_YEAR, 2, 3);       // peak canopy
var drySeason = s2Window(MAP_YEAR, 8, 9);       // bare soils
var annual = s2.filterDate(MAP_YEAR + '-01-01', (MAP_YEAR + 1) + '-01-01').median();

var rgb = {bands: ['B4', 'B3', 'B2'], min: 0.02, max: 0.25};
Map.addLayer(wetSeason.clip(roi), rgb, 'S2 Feb-Mar ' + MAP_YEAR + ' (true colour)');
Map.addLayer(drySeason.clip(roi), rgb, 'S2 Aug-Sep ' + MAP_YEAR + ' (true colour)', false);
Map.addLayer(annual.clip(roi), rgb, 'S2 annual ' + MAP_YEAR, false);

var ndviM = s2m.map(function (i) {
  return i.normalizedDifference(['B8', 'B4']).rename('NDVI').updateMask(cropland)
    .copyProperties(i, ['system:time_start']);
});
print(ui.Chart.image.seriesByRegion({
  imageCollection: ndviM, regions: districts, reducer: ee.Reducer.mean(), band: 'NDVI',
  scale: STAT_SCALE, xProperty: 'system:time_start', seriesProperty: 'district'
}).setOptions({title: 'Sentinel-2 monthly NDVI (cropland mean)', lineWidth: 1.5}));

// --------------------------- C. CHIRPS RAINFALL ----------------------------
var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY').select('precipitation');
var chirpsStudy = chirps.filterDate(START, END);
print('CHIRPS last day available:', chirps.sort('system:time_start', false).first().date().format('YYYY-MM-dd'));

var monthlyRain = ee.ImageCollection(ee.List.sequence(0, N_MONTHS.subtract(1)).map(function (k) {
  var t0 = ee.Date(START).advance(k, 'month');
  var sub = chirpsStudy.filterDate(t0, t0.advance(1, 'month'));
  var blank = ee.Image.constant(0).rename('precipitation').updateMask(ee.Image(0));
  return ee.Image(ee.Algorithms.If(sub.size().gt(0), sub.sum(), blank)).rename('rain_mm')
    .set('system:time_start', t0.millis());
}));
print(ui.Chart.image.seriesByRegion({
  imageCollection: monthlyRain, regions: districts, reducer: ee.Reducer.mean(), band: 'rain_mm',
  scale: 5566, xProperty: 'system:time_start', seriesProperty: 'district'
}).setChartType('ColumnChart').setOptions({title: 'CHIRPS monthly rainfall (mm)'}));

var annualRain = ee.ImageCollection(ee.List.sequence(2016, 2025).map(function (y) {
  return chirps.filterDate(ee.Date.fromYMD(y, 1, 1), ee.Date.fromYMD(y, 12, 31).advance(1, 'day'))
    .sum().rename('rain_mm').set('year', y);
}));
var meanAnnualRain = annualRain.mean();
var cvAnnualRain = annualRain.reduce(ee.Reducer.stdDev()).divide(meanAnnualRain).multiply(100);
Map.addLayer(meanAnnualRain.clip(roi), {min: 400, max: 900, palette: ['ffffcc', '7fcdbb', '2c7fb8', '253494']}, 'Mean annual rain 2016-2025 (mm)', false);
Map.addLayer(cvAnnualRain.clip(roi), {min: 10, max: 30, palette: ['ffffb2', 'fd8d3c', 'bd0026']}, 'CV of annual rain (%)', false);

// ------------------------- D. ERA5-LAND TEMPERATURE ------------------------
var era5 = ee.ImageCollection('ECMWF/ERA5_LAND/MONTHLY_AGGR')
  .select(['temperature_2m', 'temperature_2m_min', 'temperature_2m_max']);
print('ERA5-Land last month available:', era5.sort('system:time_start', false).first().date().format('YYYY-MM'));

var tempC = era5.filterDate(START, END).map(function (i) {
  return i.subtract(273.15).rename(['Tmean_C', 'Tmin_C', 'Tmax_C'])
    .copyProperties(i, ['system:time_start']);
});
['Tmean_C', 'Tmin_C', 'Tmax_C'].forEach(function (b) {
  print(ui.Chart.image.seriesByRegion({
    imageCollection: tempC, regions: districts, reducer: ee.Reducer.mean(), band: b,
    scale: 11132, xProperty: 'system:time_start', seriesProperty: 'district'
  }).setOptions({title: 'ERA5-Land monthly ' + b + ' (degrees C)'}));
});
Map.addLayer(tempC.select('Tmean_C').filterDate(MAP_YEAR + '-01-01', (MAP_YEAR + 1) + '-01-01').mean().clip(roi),
  {min: 19, max: 26, palette: ['2c7bb6', 'ffffbf', 'd7191c']}, 'Mean temperature ' + MAP_YEAR + ' (C)', false);

// ------------------------------- EXPORT ------------------------------------
var wardStats = ndviM.filterDate(MAP_YEAR + '-02-01', MAP_YEAR + '-04-01').mean().rename('NDVI_FebMar')
  .addBands(s1m.filterDate(MAP_YEAR + '-02-01', MAP_YEAR + '-04-01').mean().select('VH_dB'))
  .addBands(annualRain.filter(ee.Filter.eq('year', MAP_YEAR)).first().rename('rain_annual_mm'))
  .addBands(tempC.filterDate(MAP_YEAR + '-01-01', (MAP_YEAR + 1) + '-01-01').mean().select('Tmean_C'))
  .reduceRegions({collection: wards, reducer: ee.Reducer.mean(), scale: 500, tileScale: 4})
  .map(function (f) {
    return f.set('area_km2', f.geometry().area(100).divide(1e6));
  });
Export.table.toDrive({
  collection: wardStats, description: 'S1_2_ward_stats_' + MAP_YEAR, folder: DRIVE_FOLDER,
  fileFormat: 'CSV', selectors: ['dist_name', 'ward_name', 'area_km2', 'NDVI_FebMar', 'VH_dB', 'rain_annual_mm', 'Tmean_C']
});
print('Ward statistics ready for export (Tasks tab).');
