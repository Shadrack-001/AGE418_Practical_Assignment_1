/*******************************************************************************
 * AGE 418 - Practical Assignment 1
 * Section 1.2  Satellite and Climate Data Acquisition and Preprocessing
 * Kondoa and Bahi Districts, Dodoma Region, Tanzania (2016-2026)
 *
 * HOW TO RUN: set STEP = 1, press Run, study the Console and Map; then 2, 3 ... 9.
 * Each step shows only its own charts and map layers; STEP 9 creates the exports.
 *
 *   STEP 1  Study area, cropland mask and data coverage (acquisition dates)
 *   STEP 2  Sentinel-1: scene inventory and orbit selection
 *   STEP 3  Sentinel-1: preprocessing (gamma0, Lee speckle filter), composites,
 *           VV/VH backscatter, VH/VV and VV/VH ratios, radar vegetation index
 *   STEP 4  Sentinel-2: scene inventory (Level-2A vs Level-1C)
 *   STEP 5  Sentinel-2: cloud/shadow masking, band selection, monthly/seasonal/annual
 *           composites, NDVI profiles (full index set in Section 1.3)
 *   STEP 6  CHIRPS: daily, monthly, seasonal and annual rainfall, spatial variability
 *   STEP 7  ERA5-Land: 2 m temperature in deg C, monthly/seasonal/annual statistics
 *   STEP 8  Summary of what was produced (preprocessing choices to report)
 *   STEP 9  Exports -> Google Drive folder AGE418_1.2_preprocessing
 *
 * OUTPUT FOLDERS (local repository)
 *   T* tables  -> outputs/1.2_preprocessing/tables
 *   G* rasters -> outputs/1.2_preprocessing/gis
 *   F* figures -> outputs/1.2_preprocessing/figures  (charts: pop-out icon > Download PNG;
 *                                                     maps: screenshot, Win + Shift + S)
 * Rainfall onset, cessation, dry spells and anomalies are analysed in Section 1.5,
 * using the CHIRPS products prepared here.
 ******************************************************************************/

var STEP = 1;                                   // <-- change to 2, 3, ... 9 and press Run

// ============================ SETTINGS ======================================
var PROJECT = 'ultra-reflector-516009-c6';      // <-- your Earth Engine Cloud project ID
var NATIONAL_WARDS = 'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';
var DRIVE_FOLDER = 'AGE418_1.2_preprocessing';
var FIG = 'outputs/1.2_preprocessing/figures/';
var INCLUDE_KONDOA_TOWN_COUNCIL = true;

var START = '2016-01-01';
var END = '2027-01-01';              // exclusive; every series stops at the latest data
var DAILY_START = '2015-10-01';      // daily climate tables start here (complete 2015/16 season)
var BASE_FIRST = 1991, BASE_LAST = 2020;   // WMO climatological normal
var CHART_START = '2021-01-01';      // interactive monthly charts start here (exports: 2016-)
var MAP_YEAR = 2024;                 // year of the example seasonal maps
// Provisional seasons for maps (refined with the rainfall calendar in Section 1.5)
var WET = {startMonth: 2, months: 2};   // Feb-Mar: peak crop canopy
var DRY = {startMonth: 8, months: 2};   // Aug-Sep: post-harvest, dry soils

// Sentinel-1
var ORBIT_PASS = 'AUTO';    // 'AUTO' (pass with most scenes), 'ASCENDING' or 'DESCENDING'
var LEE_RADIUS = 2;         // Lee filter window radius in pixels (2 -> 5 x 5)
var ENL = 4.4;              // equivalent number of looks, IW GRD high resolution
// Sentinel-2
var L2A_START = '2019-01-01';   // Level-2A from this date, Level-1C before (see STEP 4)
var CS_THRESHOLD = 0.60;        // Cloud Score+ clear-sky threshold
var MAX_SCENE_CLOUD = 80;       // skip scenes with more cloud than this (%)
var S2_BANDS = ['B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B8A', 'B11', 'B12'];
// Climate
var CHIRPS_ID = 'UCSB-CHC/CHIRPS/V3/DAILY_RNL';
var STATS_SCALE = 30;       // m, satellite statistics per ward/district
var CLIMATE_SCALE = 1000;   // m, climate statistics (finer than the grid so small wards get values)

// ============================ COMMON SETUP (same in every section script) ===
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
  return ee.Feature(wards.filter(ee.Filter.eq('DISTRICT', name)).geometry().dissolve(1),
                    {DISTRICT: name});
}));
var studyArea = districts.geometry();
var bbox = studyArea.bounds(1);
var units = wards.map(function (f) { return f.select(['DISTRICT', 'WARD']).set('UNIT', 'ward'); })
  .merge(districts.map(function (f) { return f.set({UNIT: 'district', WARD: 'ALL'}); }));
var cropMask = ee.ImageCollection('ESA/WorldCover/v200').first().select('Map').eq(40);
var today = ee.Date(Date.now());

// Map furniture: north arrow, legend panel (the Code Editor map has its own scale bar).
Map.add(ui.Panel([
  ui.Label('▲', {fontSize: '26px', margin: '0', padding: '0 0 0 2px'}),
  ui.Label('N', {fontSize: '16px', fontWeight: 'bold', margin: '-6px 0 0 6px'})
], null, {position: 'top-right', padding: '4px 10px'}));
var legendPanel = ui.Panel(null, null, {position: 'bottom-left', padding: '6px 10px'});
Map.add(legendPanel);
var showColourLegend = function (title, vis, units, source) {
  legendPanel.clear();
  legendPanel.add(ui.Label(title, {fontWeight: 'bold', fontSize: '13px', margin: '0 0 4px 0'}));
  var ramp = ee.Image.pixelLonLat().select('longitude')
    .multiply((vis.max - vis.min) / 100).add(vis.min)
    .visualize({min: vis.min, max: vis.max, palette: vis.palette});
  legendPanel.add(ui.Thumbnail({image: ramp, params: {bbox: '0,0,100,8', dimensions: '220x12'},
                                style: {margin: '0'}}));
  legendPanel.add(ui.Panel([
    ui.Label(String(vis.min), {margin: '0', fontSize: '11px', width: '110px'}),
    ui.Label(vis.max + ' ' + units, {margin: '0', fontSize: '11px', width: '110px', textAlign: 'right'})
  ], ui.Panel.Layout.flow('horizontal')));
  legendPanel.add(ui.Label(source, {fontSize: '10px', color: '555555', maxWidth: '240px'}));
};
var showTextLegend = function (title, lines, source) {
  legendPanel.clear();
  legendPanel.add(ui.Label(title, {fontWeight: 'bold', fontSize: '13px', margin: '0 0 4px 0'}));
  lines.forEach(function (l) { legendPanel.add(ui.Label(l, {fontSize: '11px', margin: '0'})); });
  legendPanel.add(ui.Label(source, {fontSize: '10px', color: '555555', maxWidth: '240px'}));
};
var outlines = function () {
  Map.addLayer(ee.Image().byte().paint({featureCollection: wards, color: 1, width: 1}),
               {palette: 'ffffff'}, 'Ward boundaries');
  Map.addLayer(ee.Image().byte().paint({featureCollection: districts, color: 1, width: 3}),
               {palette: '000000'}, 'District boundaries');
};
var saveAs = function (name) { print('→ Save the next figure as: ' + FIG + name); };

// ============================ DATA COLLECTIONS ===============================
// Sentinel-1 GRD: Earth Engine has applied orbit correction, border- and thermal-noise
// removal, radiometric calibration (sigma0) and terrain correction; values are in dB.
var s1All = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filterBounds(bbox).filterDate(START, END)
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.eq('resolution_meters', 10))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VV'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'));
var l2aAll = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(bbox).filterDate(START, END);
var l1cAll = ee.ImageCollection('COPERNICUS/S2_HARMONIZED').filterBounds(bbox).filterDate(START, END);
var csPlus = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED');
var chirps = ee.ImageCollection(CHIRPS_ID).select('precipitation');
var era = ee.ImageCollection('ECMWF/ERA5_LAND/DAILY_AGGR')
  .select(['temperature_2m', 'temperature_2m_min', 'temperature_2m_max'])
  .map(function (img) {             // Kelvin -> degrees Celsius
    return ee.Image(img.subtract(273.15).rename(['Tmean', 'Tmin', 'Tmax'])
      .copyProperties(img, ['system:time_start']));
  });
var chirpsEnd = ee.Date(chirps.aggregate_max('system:time_start')).advance(1, 'day');
var eraEnd = ee.Date(era.aggregate_max('system:time_start')).advance(1, 'day');

var coverageRow = function (name, id, col, note) {
  return ee.Feature(null, {
    dataset: name, gee_id: id, n_images: col.size(), note: note,
    first_date: ee.Date(col.aggregate_min('system:time_start')).format('YYYY-MM-dd'),
    last_date: ee.Date(col.aggregate_max('system:time_start')).format('YYYY-MM-dd'),
    run_date: today.format('YYYY-MM-dd')
  });
};
var coverage = ee.FeatureCollection([
  coverageRow('Sentinel-1 GRD IW VV+VH', 'COPERNICUS/S1_GRD', s1All, 'all orbit passes'),
  coverageRow('Sentinel-2 Level-2A', 'COPERNICUS/S2_SR_HARMONIZED', l2aAll, 'surface reflectance'),
  coverageRow('Sentinel-2 Level-1C', 'COPERNICUS/S2_HARMONIZED', l1cAll, 'top-of-atmosphere'),
  coverageRow('CHIRPS v3 daily', CHIRPS_ID, chirps.filterDate(DAILY_START, END), 'rainfall, mm/day'),
  coverageRow('ERA5-Land daily', 'ECMWF/ERA5_LAND/DAILY_AGGR', era.filterDate(DAILY_START, END),
              '2 m temperature, converted to deg C')
]);

// ============================ STEP 1: STUDY AREA & COVERAGE ==================
if (STEP === 1) {
  print('STEP 1 - Wards in the study area:', wards.size());
  print('STEP 1 - Wards per district:', wards.aggregate_histogram('DISTRICT'));
  print('STEP 1 - Share of each district that is cropland (ESA WorldCover 2021):',
    cropMask.reduceRegions({collection: districts, reducer: ee.Reducer.mean(), scale: 30,
                            tileScale: 8}).select(['DISTRICT', 'mean'], null, false));
  print('STEP 1 - Data coverage (record these acquisition dates in the report):', coverage);
  Map.centerObject(districts, 8);
  Map.setOptions('SATELLITE');
  Map.addLayer(cropMask.selfMask().clip(studyArea), {palette: ['f096ff']}, 'Cropland (WorldCover)');
  outlines();
  showTextLegend('Study area and cropland',
    ['Pink: cropland, ESA WorldCover 2021 (class 40)', 'Black: district boundary',
     'White: ward boundary'], 'Sources: NBS 2022 PHC; ESA WorldCover v200.');
  saveAs('F1_2_01_study_area_cropland_map.png  (screenshot)');
}

// ============================ STEP 2: SENTINEL-1 INVENTORY ===================
if (STEP >= 2) {
  var passHist = ee.Dictionary(s1All.aggregate_histogram('orbitProperties_pass'));
  var passCounts = ee.List(passHist.values());
  var autoPass = ee.String(passHist.keys().get(passCounts.indexOf(passCounts.reduce(ee.Reducer.max()))));
  var pass = ORBIT_PASS === 'AUTO' ? autoPass : ee.String(ORBIT_PASS);
  var s1 = s1All.filter(ee.Filter.eq('orbitProperties_pass', pass));

  if (STEP === 2) {
    print('STEP 2 - Sentinel-1 IW VV+VH scenes over the study area:', s1All.size());
    print('STEP 2 - Scenes per orbit pass:', passHist);
    print('STEP 2 - Scenes per relative orbit (track):', s1All.aggregate_histogram('relativeOrbitNumber_start'));
    print('STEP 2 - Orbit pass used (one viewing geometry for consistent backscatter):', pass);
    var perYear = ee.FeatureCollection(ee.List.sequence(2016, 2026).map(function (y) {
      var c = s1.filter(ee.Filter.calendarRange(y, y, 'year'));
      return ee.Feature(null, {
        year: ee.Number(y).format('%d'),
        'Sentinel-1A': c.filter(ee.Filter.eq('platform_number', 'A')).size(),
        'Sentinel-1B': c.filter(ee.Filter.eq('platform_number', 'B')).size(),
        'Sentinel-1C': c.filter(ee.Filter.eq('platform_number', 'C')).size()
      });
    }));
    saveAs('F1_2_02_s1_scenes_per_year.png');
    print(ui.Chart.feature.byFeature(perYear, 'year', ['Sentinel-1A', 'Sentinel-1B', 'Sentinel-1C'])
      .setChartType('ColumnChart')
      .setOptions({title: 'Sentinel-1 scenes per year over Kondoa and Bahi (orbit pass used)',
                   isStacked: true, hAxis: {title: 'Year'}, vAxis: {title: 'Number of scenes'},
                   colors: ['#1f78b4', '#a6cee3', '#33a02c']}));
    print('Note: Sentinel-1B failed in December 2021, so 2022 onwards has fewer scenes until ' +
          'Sentinel-1C data appear. Discuss this gap in the report.');
  }
}

// ============================ STEP 3: SENTINEL-1 PREPROCESSING ===============
if (STEP >= 3) {
  var toLinear = function (db) { return db.multiply(Math.LN10 / 10).exp(); };   // 10^(dB/10)
  var toDb = function (lin) { return lin.log10().multiply(10); };
  // Lee (1980) speckle filter on one band in linear power units.
  var leeFilter = function (band) {
    var kernel = ee.Kernel.square({radius: LEE_RADIUS, units: 'pixels'});
    var mean = band.reduceNeighborhood({reducer: ee.Reducer.mean(), kernel: kernel});
    var variance = band.reduceNeighborhood({reducer: ee.Reducer.variance(), kernel: kernel});
    var cu2 = 1 / ENL;
    var varSignal = variance.subtract(mean.pow(2).multiply(cu2)).divide(1 + cu2).max(0);
    var weight = varSignal.divide(variance.max(1e-12));
    return mean.add(weight.multiply(band.subtract(mean))).rename(band.bandNames());
  };
  var s1Preprocess = function (img, applySpeckle) {
    var db = img.select(['VV', 'VH']);
    var valid = db.select('VV').gt(-30).and(db.select('VH').gt(-35));      // noise floor / no data
    var cosTheta = img.select('angle').multiply(Math.PI / 180).cos();
    var gamma0 = toLinear(db).divide(cosTheta);                             // sigma0 -> gamma0
    if (applySpeckle) {
      gamma0 = ee.Image.cat([leeFilter(gamma0.select('VV')), leeFilter(gamma0.select('VH'))]);
    }
    return ee.Image(gamma0.updateMask(valid).copyProperties(img, [
      'system:time_start', 'platform_number', 'relativeOrbitNumber_start']));
  };
  // Radar indicators per pixel, from linear gamma0.
  var s1Indicators = function (lin) {
    var vv = lin.select('VV');
    var vh = lin.select('VH');
    return ee.Image.cat([
      toDb(vv).rename('VV_dB'), toDb(vh).rename('VH_dB'),
      toDb(vh.divide(vv)).rename('VHVV_dB'),           // = VH_dB - VV_dB
      vv.divide(vh).rename('VVVH_ratio'), vh.divide(vv).rename('VHVV_ratio'),
      vh.multiply(4).divide(vv.add(vh)).rename('RVI')  // dual-pol radar vegetation index
    ]).copyProperties(lin, ['system:time_start']);
  };

  var s1Stats = s1.map(function (img) { return s1Preprocess(img, false); });   // for averages
  var s1Maps = s1.map(function (img) { return s1Preprocess(img, true); });     // for maps

  var s1MonthKeys = ee.List(s1Stats.aggregate_array('system:time_start'))
    .map(function (t) { return ee.Date(t).format('YYYY-MM'); }).distinct().sort();
  var s1Monthly = ee.ImageCollection.fromImages(s1MonthKeys.map(function (m) {
    var start = ee.Date.parse('YYYY-MM', m);
    var sub = s1Stats.filterDate(start, start.advance(1, 'month'));
    return ee.Image(s1Indicators(sub.mean())).set({
      'system:time_start': start.millis(), month: m, n_images: sub.size()});
  }));
  var s1Season = function (year, season) {
    var start = ee.Date.fromYMD(year, season.startMonth, 1);
    return ee.Image(s1Indicators(s1Maps.filterDate(start, start.advance(season.months, 'month')).mean()))
      .clip(studyArea);
  };
  var s1Wet = s1Season(MAP_YEAR, WET);
  var s1Dry = s1Season(MAP_YEAR, DRY);
  var s1Annual = ee.Image(s1Indicators(s1Maps.filterDate(MAP_YEAR + '-01-01', (MAP_YEAR + 1) + '-01-01')
    .mean())).clip(studyArea);

  if (STEP === 3) {
    print('STEP 3 - Preprocessing: dB -> linear power; sigma0 -> gamma0 = sigma0/cos(incidence ' +
          'angle); Lee ' + (2 * LEE_RADIUS + 1) + 'x' + (2 * LEE_RADIUS + 1) + ' speckle filter ' +
          '(ENL ' + ENL + ') for maps; monthly mean composites for time series.');
    print('STEP 3 - Months with Sentinel-1 data:', s1MonthKeys.size());
    Map.centerObject(districts, 8);
    Map.setOptions('SATELLITE');
    var rgbVis = {bands: ['VV_dB', 'VH_dB', 'VHVV_dB'], min: [-14, -21, -10], max: [-4, -11, -4]};
    Map.addLayer(s1Annual, rgbVis, 'S1 annual mean ' + MAP_YEAR + ' (R=VV, G=VH, B=VH/VV)', false);
    Map.addLayer(s1Dry, rgbVis, 'S1 dry season ' + MAP_YEAR + ' (R=VV, G=VH, B=VH/VV)', false);
    Map.addLayer(s1Wet, rgbVis, 'S1 wet season ' + MAP_YEAR + ' (R=VV, G=VH, B=VH/VV)', false);
    Map.addLayer(s1Wet.select('VH_dB').subtract(s1Dry.select('VH_dB')),
      {min: -3, max: 3, palette: ['d7191c', 'ffffbf', '1a9641']}, 'VH change wet - dry (dB)', false);
    var rviVis = {min: 0.2, max: 0.8, palette: ['a6611a', 'f5f5f5', '018571']};
    Map.addLayer(s1Wet.select('RVI'), rviVis, 'RVI wet season ' + MAP_YEAR);
    outlines();
    showColourLegend('Radar vegetation index (RVI), Feb-Mar ' + MAP_YEAR, rviVis, '',
      'RVI = 4VH/(VV+VH), Sentinel-1 gamma0, Lee-filtered. Other layers: Layers menu.');
    saveAs('F1_2_03_s1_rvi_wet_season_map.png  (screenshot; switch layers for the RGB and change maps)');

    var cropOnly = function (band) {
      return s1Monthly.filterDate(CHART_START, END).map(function (img) {
        return ee.Image(img.select(band).updateMask(cropMask)
          .copyProperties(img, ['system:time_start']));   // keep the date for the chart
      });
    };
    saveAs('F1_2_04_s1_vh_monthly_chart.png');
    print(ui.Chart.image.seriesByRegion({
      imageCollection: cropOnly('VH_dB'), regions: districts, reducer: ee.Reducer.mean(),
      scale: 200, seriesProperty: 'DISTRICT'
    }).setOptions({title: 'Monthly Sentinel-1 VH backscatter over cropland (gamma0, dB)',
                   vAxis: {title: 'VH (dB)'}, lineWidth: 1.5, pointSize: 3,
                   colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));
    saveAs('F1_2_05_s1_vhvv_monthly_chart.png');
    print(ui.Chart.image.seriesByRegion({
      imageCollection: cropOnly('VHVV_dB'), regions: districts, reducer: ee.Reducer.mean(),
      scale: 200, seriesProperty: 'DISTRICT'
    }).setOptions({title: 'Monthly cross-polarisation ratio VH/VV over cropland (dB)',
                   vAxis: {title: 'VH/VV (dB)'}, lineWidth: 1.5, pointSize: 3,
                   colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));
    saveAs('F1_2_06_s1_rvi_monthly_chart.png');
    print(ui.Chart.image.seriesByRegion({
      imageCollection: cropOnly('RVI'), regions: districts, reducer: ee.Reducer.mean(),
      scale: 200, seriesProperty: 'DISTRICT'
    }).setOptions({title: 'Monthly radar vegetation index (RVI) over cropland',
                   vAxis: {title: 'RVI'}, lineWidth: 1.5, pointSize: 3,
                   colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));
    print('Charts start in ' + CHART_START + ' to keep them fast; the STEP 9 tables cover 2016-2026.');
  }
}

// ============================ STEP 4: SENTINEL-2 INVENTORY ===================
if (STEP >= 4) {
  if (STEP === 4) {
    print('STEP 4 - Level-2A scenes:', l2aAll.size(), 'Level-1C scenes:', l1cAll.size());
    print('STEP 4 - Sentinel-2 tiles covering the study area:', l2aAll.aggregate_histogram('MGRS_TILE'));
    var s2Years = ee.FeatureCollection(ee.List.sequence(2016, 2026).map(function (y) {
      return ee.Feature(null, {
        year: ee.Number(y).format('%d'),
        'Level-2A (surface reflectance)': l2aAll.filter(ee.Filter.calendarRange(y, y, 'year')).size(),
        'Level-1C (top of atmosphere)': l1cAll.filter(ee.Filter.calendarRange(y, y, 'year')).size()
      });
    }));
    saveAs('F1_2_07_s2_scenes_per_year.png');
    print(ui.Chart.feature.byFeature(s2Years, 'year',
        ['Level-1C (top of atmosphere)', 'Level-2A (surface reflectance)'])
      .setChartType('ColumnChart')
      .setOptions({title: 'Sentinel-2 scenes (tiles) per year over Kondoa and Bahi',
                   hAxis: {title: 'Year'}, vAxis: {title: 'Number of scenes'},
                   colors: ['#bdbdbd', '#e31a1c']}));
    print('Read the chart: where Level-2A is much lower than Level-1C, surface reflectance ' +
          'is incomplete. L2A_START = ' + L2A_START + ' (L1C is used before it). Adjust if needed.');
  }
}

// ============================ STEP 5: SENTINEL-2 PREPROCESSING ===============
if (STEP >= 5) {
  var maskL2A = function (img) {
    var scl = img.select('SCL');
    // SCL classes removed: 0 no data, 1 saturated, 3 cloud shadow, 8/9 cloud, 10 cirrus
    var sclOk = scl.neq(0).and(scl.neq(1)).and(scl.neq(3)).and(scl.neq(8))
                  .and(scl.neq(9)).and(scl.neq(10));
    var clear = img.select('cs_cdf').gte(CS_THRESHOLD).and(sclOk);
    return ee.Image(img.select(S2_BANDS).divide(10000).updateMask(clear)
      .set('product', 'L2A').copyProperties(img, ['system:time_start', 'MGRS_TILE']));
  };
  var maskL1C = function (img) {        // Level-1C has no SCL band: Cloud Score+ only
    var clear = img.select('cs_cdf').gte(CS_THRESHOLD);
    return ee.Image(img.select(S2_BANDS).divide(10000).updateMask(clear)
      .set('product', 'L1C').copyProperties(img, ['system:time_start', 'MGRS_TILE']));
  };
  var withCloudScore = function (col) {
    return col.filter(ee.Filter.lte('CLOUDY_PIXEL_PERCENTAGE', MAX_SCENE_CLOUD))
      .linkCollection(csPlus, ['cs_cdf'])
      .filter(ee.Filter.listContains('system:band_names', 'cs_cdf'));
  };
  var s2 = withCloudScore(l1cAll.filterDate(START, L2A_START)).map(maskL1C)
    .merge(withCloudScore(l2aAll.filterDate(L2A_START, END)).map(maskL2A));

  // Median composite of clear observations + NDVI + number of clear observations.
  var s2Composite = function (col) {
    var med = col.median();
    return med.addBands(med.normalizedDifference(['B8', 'B4']).rename('NDVI'))
              .addBands(col.select('B4').count().rename('n_clear'));
  };
  var s2MonthKeys = ee.List(s2.aggregate_array('system:time_start'))
    .map(function (t) { return ee.Date(t).format('YYYY-MM'); }).distinct().sort();
  var s2Monthly = ee.ImageCollection.fromImages(s2MonthKeys.map(function (m) {
    var start = ee.Date.parse('YYYY-MM', m);
    var sub = s2.filterDate(start, start.advance(1, 'month'));
    return s2Composite(sub).set({'system:time_start': start.millis(), month: m,
                                 n_scenes: sub.size(), product: sub.first().get('product')});
  }));
  var s2Season = function (year, season) {
    var start = ee.Date.fromYMD(year, season.startMonth, 1);
    return s2Composite(s2.filterDate(start, start.advance(season.months, 'month'))).clip(studyArea);
  };
  var s2Wet = s2Season(MAP_YEAR, WET);
  var s2Dry = s2Season(MAP_YEAR, DRY);
  var s2Annual = s2Composite(s2.filterDate(MAP_YEAR + '-01-01', (MAP_YEAR + 1) + '-01-01')).clip(studyArea);
  var trueVis = {bands: ['B4', 'B3', 'B2'], min: 0.02, max: 0.30, gamma: 1.2};
  var falseVis = {bands: ['B8', 'B4', 'B3'], min: 0.02, max: 0.40, gamma: 1.2};
  var ndviVis = {min: 0, max: 0.8, palette: ['a6611a', 'dfc27d', 'f5f5f5', '80cdc1', '018571']};

  if (STEP === 5) {
    print('STEP 5 - Cloud masking: Cloud Score+ cs_cdf >= ' + CS_THRESHOLD + ' plus the L2A scene ' +
          'classification (shadow, cloud, cirrus, saturated). Reflectance = DN / 10000.');
    print('STEP 5 - Bands kept: B2 blue, B3 green, B4 red, B5/B6/B7 red-edge, B8 NIR, ' +
          'B8A narrow NIR, B11/B12 SWIR.');
    print('STEP 5 - Months with Sentinel-2 composites:', s2MonthKeys.size());
    Map.centerObject(districts, 8);
    Map.setOptions('SATELLITE');
    Map.addLayer(s2Dry, trueVis, 'True colour, dry season ' + MAP_YEAR, false);
    Map.addLayer(s2Wet, trueVis, 'True colour, wet season ' + MAP_YEAR, false);
    Map.addLayer(s2Wet, falseVis, 'False colour (NIR-red-green), wet season ' + MAP_YEAR, false);
    Map.addLayer(s2Annual.select('NDVI'), ndviVis, 'NDVI annual median ' + MAP_YEAR, false);
    Map.addLayer(s2Dry.select('NDVI'), ndviVis, 'NDVI dry season ' + MAP_YEAR, false);
    Map.addLayer(s2Wet.select('n_clear'), {min: 0, max: 15, palette: ['d7191c', 'ffffbf', '1a9641']},
      'Clear observations, wet season ' + MAP_YEAR, false);
    Map.addLayer(s2Wet.select('NDVI'), ndviVis, 'NDVI wet season ' + MAP_YEAR);
    outlines();
    showColourLegend('NDVI, Feb-Mar ' + MAP_YEAR + ' median composite', ndviVis, '',
      'Sentinel-2 L2A, Cloud Score+ masked. Other layers (true/false colour): Layers menu.');
    saveAs('F1_2_08_s2_ndvi_wet_season_map.png  (screenshot; also the false-colour layer as F1_2_09)');

    var monthlyBand = function (band, crop) {
      return s2Monthly.filterDate(CHART_START, END).map(function (img) {
        var b = band === 'clear' ? img.select('n_clear').gt(0).unmask(0).rename('clear')
                                 : img.select(band);
        b = crop ? b.updateMask(cropMask) : b;
        return ee.Image(b.copyProperties(img, ['system:time_start']));   // keep the date for the chart
      });
    };
    saveAs('F1_2_10_s2_ndvi_monthly_chart.png');
    print(ui.Chart.image.seriesByRegion({
      imageCollection: monthlyBand('NDVI', true), regions: districts, reducer: ee.Reducer.mean(),
      scale: 200, seriesProperty: 'DISTRICT'
    }).setOptions({title: 'Monthly median NDVI over cropland (Sentinel-2)', vAxis: {title: 'NDVI'},
                   lineWidth: 1.5, pointSize: 3, colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));
    saveAs('F1_2_11_s2_clear_fraction_chart.png');
    print(ui.Chart.image.seriesByRegion({
      imageCollection: monthlyBand('clear', false), regions: districts, reducer: ee.Reducer.mean(),
      scale: 200, seriesProperty: 'DISTRICT'
    }).setChartType('ColumnChart')
      .setOptions({title: 'Share of each district with at least one clear Sentinel-2 view per month',
                   vAxis: {title: 'Fraction of area', minValue: 0, maxValue: 1},
                   colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));
  }
}

// ============================ STEP 6: CHIRPS RAINFALL ========================
if (STEP >= 6) {
  // Mean monthly rainfall 1991-2020 (climatology) for each month.
  var chirpsClim = ee.ImageCollection.fromImages(ee.List.sequence(1, 12).map(function (m) {
    return chirps.filter(ee.Filter.calendarRange(BASE_FIRST, BASE_LAST, 'year'))
      .filter(ee.Filter.calendarRange(m, m, 'month')).sum()
      .divide(BASE_LAST - BASE_FIRST + 1).rename('rain_mm').set('month', m);
  }));
  var annualTotal = function (y) {
    var s = ee.Date.fromYMD(y, 1, 1);
    return chirps.filterDate(s, s.advance(1, 'year')).sum().rename('rain_mm');
  };
  var meanAnnual = function (y1, y2) {
    return ee.ImageCollection.fromImages(ee.List.sequence(y1, y2).map(annualTotal)).mean();
  };
  var rainBase = meanAnnual(BASE_FIRST, BASE_LAST).clip(studyArea);
  var rainRecent = meanAnnual(2016, 2025).clip(studyArea);
  var seasonTotal = function (y) {      // Nov(y) - Apr(y+1)
    var s = ee.Date.fromYMD(y, 11, 1);
    var col = chirps.filterDate(s, s.advance(6, 'month'));
    return col.sum().rename('rain_mm').set({season_year: y, n_days: col.size()});
  };
  var rainVis = {min: 400, max: 900, palette: ['f7fbff', '9ecae1', '4292c6', '08519c', '08306b']};

  if (STEP === 6) {
    print('STEP 6 - CHIRPS dataset: ' + CHIRPS_ID + ' (0.05 deg, about 5.5 km)');
    print('STEP 6 - Latest available day:', chirpsEnd.advance(-1, 'day').format('YYYY-MM-dd'));
    Map.centerObject(districts, 8);
    Map.setOptions('TERRAIN');
    Map.addLayer(rainBase, rainVis, 'Mean annual rainfall 1991-2020 (mm)', false);
    Map.addLayer(rainRecent.divide(rainBase).multiply(100),
      {min: 85, max: 115, palette: ['a6611a', 'f5f5f5', '018571']},
      'Mean annual rainfall 2016-2025 as % of 1991-2020', false);
    Map.addLayer(rainRecent, rainVis, 'Mean annual rainfall 2016-2025 (mm)');
    outlines();
    showColourLegend('Mean annual rainfall 2016-2025', rainVis, 'mm',
      'CHIRPS v3 daily (UCSB Climate Hazards Center).');
    saveAs('F1_2_12_rainfall_mean_annual_map.png  (screenshot)');

    print('STEP 6 - Spatial variability of mean annual rainfall 2016-2025 (mm) across each district:',
      rainRecent.reduceRegions({collection: districts, scale: 5566,
        reducer: ee.Reducer.mean().combine({reducer2: ee.Reducer.minMax(), sharedInputs: true})
                  .combine({reducer2: ee.Reducer.stdDev(), sharedInputs: true})})
        .select(['DISTRICT', 'mean', 'min', 'max', 'stdDev'], null, false));

    var byDistrict = function (img, scale) {
      var s = img.reduceRegions({collection: districts, reducer: ee.Reducer.mean(), scale: scale});
      return {Kondoa: s.filter(ee.Filter.eq('DISTRICT', 'Kondoa')).first().get('mean'),
              Bahi: s.filter(ee.Filter.eq('DISTRICT', 'Bahi')).first().get('mean')};
    };
    var climFc = ee.FeatureCollection(chirpsClim.map(function (img) {
      return ee.Feature(null, byDistrict(img, 5566)).set('month', img.get('month'));
    }));
    saveAs('F1_2_13_rainfall_monthly_climatology_chart.png');
    print(ui.Chart.feature.byFeature(climFc, 'month', ['Kondoa', 'Bahi']).setChartType('ColumnChart')
      .setOptions({title: 'Mean monthly rainfall 1991-2020 (CHIRPS): one rainy season (Msimu)',
                   hAxis: {title: 'Month (1 = January)'}, vAxis: {title: 'Rainfall (mm)'},
                   colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));

    var annualFc = ee.FeatureCollection(ee.List.sequence(2016, 2025).map(function (y) {
      return ee.Feature(null, byDistrict(annualTotal(y), 5566)).set('year', ee.Number(y).format('%d'));
    }));
    saveAs('F1_2_14_rainfall_annual_totals_chart.png');
    print(ui.Chart.feature.byFeature(annualFc, 'year', ['Kondoa', 'Bahi']).setChartType('ColumnChart')
      .setOptions({title: 'Annual rainfall 2016-2025 (CHIRPS)', vAxis: {title: 'Rainfall (mm)'},
                   colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));

    var seasonFc = ee.FeatureCollection(ee.List.sequence(2015, 2025).map(function (y) {
      var img = seasonTotal(y);
      var v = byDistrict(img, 5566);
      var complete = ee.Number(img.get('n_days')).gte(181);
      return ee.Feature(null, {
        season: ee.Number(y).format('%d').cat('/').cat(ee.Number(y).add(1).format('%d').slice(2)),
        Kondoa: ee.Algorithms.If(complete, v.Kondoa, null),
        Bahi: ee.Algorithms.If(complete, v.Bahi, null)
      });
    }));
    saveAs('F1_2_15_rainfall_season_totals_chart.png');
    print(ui.Chart.feature.byFeature(seasonFc, 'season', ['Kondoa', 'Bahi']).setChartType('ColumnChart')
      .setOptions({title: 'Seasonal rainfall, November-April (CHIRPS)', vAxis: {title: 'Rainfall (mm)'},
                   colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));

    var dailySeason = MAP_YEAR - 1;
    saveAs('F1_2_16_rainfall_daily_season_chart.png');
    print(ui.Chart.image.seriesByRegion({
      imageCollection: chirps.filterDate(dailySeason + '-10-01', MAP_YEAR + '-07-01'),
      regions: districts, reducer: ee.Reducer.mean(), scale: 5566, seriesProperty: 'DISTRICT'
    }).setChartType('ColumnChart')
      .setOptions({title: 'Daily rainfall, October ' + dailySeason + ' to June ' + MAP_YEAR + ' (CHIRPS)',
                   vAxis: {title: 'Rainfall (mm/day)'}, colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));
  }
}

// ============================ STEP 7: ERA5-LAND TEMPERATURE ==================
if (STEP >= 7) {
  var eraBase = era.filter(ee.Filter.calendarRange(BASE_FIRST, BASE_LAST, 'year')).mean().clip(studyArea);
  var eraRecent = era.filterDate('2016-01-01', '2026-01-01').mean().clip(studyArea);
  var tempVis = {min: 18, max: 25, palette: ['4575b4', 'ffffbf', 'd73027']};

  if (STEP === 7) {
    print('STEP 7 - ERA5-Land daily aggregates (0.1 deg, about 11 km), converted Kelvin -> deg C.');
    print('STEP 7 - Latest available day (ERA5-Land runs about 3 months behind):',
      eraEnd.advance(-1, 'day').format('YYYY-MM-dd'));
    Map.centerObject(districts, 8);
    Map.setOptions('TERRAIN');
    Map.addLayer(eraRecent.select('Tmax'), {min: 24, max: 32, palette: tempVis.palette},
      'Mean daily maximum temperature 2016-2025 (deg C)', false);
    Map.addLayer(eraRecent.select('Tmean').subtract(eraBase.select('Tmean')),
      {min: 0, max: 1, palette: ['ffffcc', 'fd8d3c', 'bd0026']},
      'Change in mean temperature, 2016-2025 minus 1991-2020 (deg C)', false);
    Map.addLayer(eraRecent.select('Tmean'), tempVis, 'Mean temperature 2016-2025 (deg C)');
    outlines();
    showColourLegend('Mean 2 m air temperature 2016-2025', tempVis, '°C',
      'ERA5-Land daily aggregates (Copernicus Climate Change Service).');
    saveAs('F1_2_17_temperature_mean_map.png  (screenshot)');

    DISTRICT_NAMES.forEach(function (name, i) {
      var region = districts.filter(ee.Filter.eq('DISTRICT', name)).geometry();
      var clim = ee.FeatureCollection(ee.List.sequence(1, 12).map(function (m) {
        var img = era.filter(ee.Filter.calendarRange(BASE_FIRST, BASE_LAST, 'year'))
                     .filter(ee.Filter.calendarRange(m, m, 'month')).mean();
        return ee.Feature(null, img.reduceRegion({reducer: ee.Reducer.mean(), geometry: region,
                                                  scale: 11132})).set('month', m);
      }));
      saveAs('F1_2_1' + (8 + i) + '_temperature_climatology_' + name.toLowerCase() + '_chart.png');
      print(ui.Chart.feature.byFeature(clim, 'month', ['Tmin', 'Tmean', 'Tmax'])
        .setOptions({title: name + ': mean monthly temperature 1991-2020 (ERA5-Land)',
                     hAxis: {title: 'Month (1 = January)'}, vAxis: {title: 'Temperature (°C)'},
                     colors: ['#2c7bb6', '#636363', '#d7191c'], lineWidth: 2, pointSize: 3}));
    });

    var nMonths = eraEnd.difference(ee.Date(CHART_START), 'month').ceil();
    var eraMonthly = ee.ImageCollection.fromImages(ee.List.sequence(0, nMonths.subtract(1)).map(function (i) {
      var s = ee.Date(CHART_START).advance(i, 'month');
      return era.filterDate(s, s.advance(1, 'month')).mean().set('system:time_start', s.millis());
    }));
    saveAs('F1_2_20_temperature_monthly_chart.png');
    print(ui.Chart.image.seriesByRegion({
      imageCollection: eraMonthly.select('Tmean'), regions: districts, reducer: ee.Reducer.mean(),
      scale: 11132, seriesProperty: 'DISTRICT'
    }).setOptions({title: 'Monthly mean 2 m temperature (ERA5-Land)', vAxis: {title: 'Temperature (°C)'},
                   lineWidth: 1.5, pointSize: 3, colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));

    var baseMean = era.filter(ee.Filter.calendarRange(BASE_FIRST, BASE_LAST, 'year')).select('Tmean').mean();
    var anomFc = ee.FeatureCollection(ee.List.sequence(2016, 2025).map(function (y) {
      var s = ee.Date.fromYMD(y, 1, 1);
      var anom = era.filterDate(s, s.advance(1, 'year')).select('Tmean').mean().subtract(baseMean);
      var st = anom.reduceRegions({collection: districts, reducer: ee.Reducer.mean(), scale: 11132});
      return ee.Feature(null, {year: ee.Number(y).format('%d'),
        Kondoa: st.filter(ee.Filter.eq('DISTRICT', 'Kondoa')).first().get('mean'),
        Bahi: st.filter(ee.Filter.eq('DISTRICT', 'Bahi')).first().get('mean')});
    }));
    saveAs('F1_2_21_temperature_annual_anomaly_chart.png');
    print(ui.Chart.feature.byFeature(anomFc, 'year', ['Kondoa', 'Bahi']).setChartType('ColumnChart')
      .setOptions({title: 'Annual mean temperature anomaly relative to 1991-2020 (ERA5-Land)',
                   vAxis: {title: 'Anomaly (°C)'}, colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));
  }
}

// ============================ STEP 8: SUMMARY ================================
if (STEP === 8) {
  print('STEP 8 - Preprocessing choices to describe in the methods section:');
  print('Sentinel-1: IW GRD, VV+VH, one orbit pass (' + ORBIT_PASS + '), gamma0 normalisation, ' +
        'Lee filter (' + (2 * LEE_RADIUS + 1) + 'x' + (2 * LEE_RADIUS + 1) + ', ENL ' + ENL + ') for maps, ' +
        'monthly mean composites in linear units, statistics over WorldCover cropland.');
  print('Sentinel-2: L1C before ' + L2A_START + ', L2A after; Cloud Score+ >= ' + CS_THRESHOLD +
        ' and SCL masking; scenes > ' + MAX_SCENE_CLOUD + ' % cloud skipped; median composites.');
  print('CHIRPS: ' + CHIRPS_ID + '; climatology ' + BASE_FIRST + '-' + BASE_LAST + '.');
  print('ERA5-Land: daily mean/min/max 2 m temperature, Kelvin - 273.15 = deg C.');
  print('Data coverage:', coverage);
}

// ============================ STEP 9: EXPORTS ================================
if (STEP >= 9) {
  var table = function (fc, name, columns) {
    Export.table.toDrive({collection: fc, description: name, folder: DRIVE_FOLDER,
                          fileFormat: 'CSV', selectors: columns});
  };
  var raster = function (img, name, scale, crs) {
    Export.image.toDrive({image: img, description: name, folder: DRIVE_FOLDER, region: studyArea,
                          scale: scale, crs: crs || 'EPSG:21036', maxPixels: 1e10});
  };

  // T1_2_01 data coverage (acquisition dates)
  table(coverage, 'T1_2_01_data_coverage',
        ['dataset', 'gee_id', 'first_date', 'last_date', 'n_images', 'note', 'run_date']);

  // T1_2_02 Sentinel-1 scene inventory
  table(s1All.map(function (img) {
    return ee.Feature(null, {date: img.date().format('YYYY-MM-dd'), platform: img.get('platform_number'),
      pass: img.get('orbitProperties_pass'), rel_orbit: img.get('relativeOrbitNumber_start'), pass_used: pass});
  }), 'T1_2_02_s1_scene_inventory', ['date', 'platform', 'pass', 'rel_orbit', 'pass_used']);

  // T1_2_03 Sentinel-1 monthly indicators per ward and district (cropland and all land)
  var s1Bands = ['VV_dB', 'VH_dB', 'VHVV_dB', 'RVI'];
  var s1Crop = s1Bands.map(function (b) { return b + '_crop'; });
  var s1AllLand = s1Bands.map(function (b) { return b + '_all'; });
  table(s1Monthly.map(function (img) {
    var stack = img.select(s1Bands).updateMask(cropMask).rename(s1Crop)
      .addBands(img.select(s1Bands).rename(s1AllLand));
    return stack.reduceRegions({collection: units, reducer: ee.Reducer.mean(), scale: STATS_SCALE,
                                tileScale: 8})
      .map(function (f) { return f.set({month: img.get('month'), n_images: img.get('n_images')}); });
  }).flatten(), 'T1_2_03_s1_monthly_units',
    ['UNIT', 'DISTRICT', 'WARD', 'month', 'n_images'].concat(s1Crop).concat(s1AllLand));

  // T1_2_04 Sentinel-1 per acquisition date, district means over cropland
  var s1DateKeys = ee.List(s1Stats.aggregate_array('system:time_start'))
    .map(function (t) { return ee.Date(t).format('YYYY-MM-dd'); }).distinct().sort();
  var s1Dates = ee.ImageCollection.fromImages(s1DateKeys.map(function (d) {
    var day = ee.Date.parse('YYYY-MM-dd', d);
    var sub = s1Stats.filterDate(day, day.advance(1, 'day'));
    return ee.Image(s1Indicators(sub.mosaic())).set({date: d,
      platform: sub.first().get('platform_number'), rel_orbit: sub.first().get('relativeOrbitNumber_start')})
      .addBands(sub.mosaic().select('VV').mask().rename('coverage'));
  }));
  table(s1Dates.map(function (img) {
    return img.select(['VV_dB', 'VH_dB', 'VHVV_dB', 'RVI']).updateMask(cropMask)
      .addBands(img.select('coverage'))
      .reduceRegions({collection: districts, reducer: ee.Reducer.mean(), scale: STATS_SCALE, tileScale: 8})
      .map(function (f) { return f.set({date: img.get('date'), platform: img.get('platform'),
                                         rel_orbit: img.get('rel_orbit')}); });
  }).flatten(), 'T1_2_04_s1_date_districts',
    ['DISTRICT', 'date', 'platform', 'rel_orbit', 'coverage', 'VV_dB', 'VH_dB', 'VHVV_dB', 'RVI']);

  // T1_2_05 Sentinel-2 scene inventory
  var s2Inventory = function (col, product) {
    return col.map(function (img) {
      return ee.Feature(null, {date: img.date().format('YYYY-MM-dd'), product: product,
        tile: img.get('MGRS_TILE'), spacecraft: img.get('SPACECRAFT_NAME'),
        cloud_pct: img.get('CLOUDY_PIXEL_PERCENTAGE')});
    });
  };
  table(s2Inventory(l2aAll, 'L2A').merge(s2Inventory(l1cAll, 'L1C')), 'T1_2_05_s2_scene_inventory',
        ['date', 'product', 'tile', 'spacecraft', 'cloud_pct']);

  // T1_2_06 Sentinel-2 monthly clear fraction and NDVI per ward and district
  table(s2Monthly.map(function (img) {
    return ee.Image.cat([
      img.select('n_clear').gt(0).unmask(0).rename('clear_frac'),
      img.select('NDVI').rename('NDVI_all'),
      img.select('NDVI').updateMask(cropMask).rename('NDVI_crop')
    ]).reduceRegions({collection: units, reducer: ee.Reducer.mean(), scale: STATS_SCALE, tileScale: 16})
      .map(function (f) { return f.set({month: img.get('month'), n_scenes: img.get('n_scenes'),
                                         product: img.get('product')}); });
  }).flatten(), 'T1_2_06_s2_monthly_units',
    ['UNIT', 'DISTRICT', 'WARD', 'month', 'product', 'n_scenes', 'clear_frac', 'NDVI_all', 'NDVI_crop']);

  // T1_2_07 CHIRPS daily rainfall per ward and district
  table(chirps.filterDate(DAILY_START, chirpsEnd).map(function (img) {
    var date = img.date().format('YYYY-MM-dd');
    return img.reduceRegions({collection: units, reducer: ee.Reducer.mean(), scale: CLIMATE_SCALE})
      .map(function (f) { return f.set({date: date, rain_mm: f.get('mean')}); });
  }).flatten(), 'T1_2_07_chirps_daily_units', ['UNIT', 'DISTRICT', 'WARD', 'date', 'rain_mm']);

  // T1_2_08 CHIRPS monthly rainfall from 1991 per ward and district
  var mStart = ee.Date.fromYMD(BASE_FIRST, 1, 1);
  var chirpsMonthly = ee.ImageCollection.fromImages(
    ee.List.sequence(0, chirpsEnd.difference(mStart, 'month').ceil().subtract(1)).map(function (i) {
      var s = mStart.advance(i, 'month');
      var sub = chirps.filterDate(s, s.advance(1, 'month'));
      return sub.sum().rename('rain_mm').set({month: s.format('YYYY-MM'), n_days: sub.size()});
    }));
  table(chirpsMonthly.map(function (img) {
    return img.reduceRegions({collection: units, reducer: ee.Reducer.mean(), scale: CLIMATE_SCALE})
      .map(function (f) { return f.set({month: img.get('month'), n_days: img.get('n_days'),
                                         rain_mm: f.get('mean')}); });
  }).flatten(), 'T1_2_08_chirps_monthly_units', ['UNIT', 'DISTRICT', 'WARD', 'month', 'n_days', 'rain_mm']);

  // T1_2_09 ERA5-Land daily temperature per ward and district
  table(era.filterDate(DAILY_START, eraEnd).map(function (img) {
    var date = img.date().format('YYYY-MM-dd');
    return img.reduceRegions({collection: units, reducer: ee.Reducer.mean(), scale: CLIMATE_SCALE})
      .map(function (f) { return f.set('date', date); });
  }).flatten(), 'T1_2_09_era5_daily_units', ['UNIT', 'DISTRICT', 'WARD', 'date', 'Tmean', 'Tmin', 'Tmax']);

  // T1_2_10 ERA5-Land monthly temperature from 1991 per ward and district
  var eraMonthlyAll = ee.ImageCollection.fromImages(
    ee.List.sequence(0, eraEnd.difference(mStart, 'month').ceil().subtract(1)).map(function (i) {
      var s = mStart.advance(i, 'month');
      var sub = era.filterDate(s, s.advance(1, 'month'));
      return sub.mean().set({month: s.format('YYYY-MM'), n_days: sub.size()});
    }));
  table(eraMonthlyAll.map(function (img) {
    return img.reduceRegions({collection: units, reducer: ee.Reducer.mean(), scale: CLIMATE_SCALE})
      .map(function (f) { return f.set({month: img.get('month'), n_days: img.get('n_days')}); });
  }).flatten(), 'T1_2_10_era5_monthly_units', ['UNIT', 'DISTRICT', 'WARD', 'month', 'n_days', 'Tmean', 'Tmin', 'Tmax']);

  // G1_2_01-02 Sentinel-1 seasonal indicator composites (float, 40 m)
  raster(s1Wet.select(['VV_dB', 'VH_dB', 'VHVV_dB', 'RVI']).toFloat(), 'G1_2_01_s1_wet_' + MAP_YEAR, 40);
  raster(s1Dry.select(['VV_dB', 'VH_dB', 'VHVV_dB', 'RVI']).toFloat(), 'G1_2_02_s1_dry_' + MAP_YEAR, 40);
  // G1_2_03-06 Sentinel-2 false colour (8-bit) and NDVI (float), 30 m
  raster(s2Wet.visualize(falseVis), 'G1_2_03_s2_falsecolour_wet_' + MAP_YEAR, 30);
  raster(s2Dry.visualize(falseVis), 'G1_2_04_s2_falsecolour_dry_' + MAP_YEAR, 30);
  raster(s2Wet.select('NDVI').toFloat(), 'G1_2_05_s2_ndvi_wet_' + MAP_YEAR, 30);
  raster(s2Dry.select('NDVI').toFloat(), 'G1_2_06_s2_ndvi_dry_' + MAP_YEAR, 30);
  // G1_2_07 CHIRPS season totals (one band per season), G1_2_08 mean annual rainfall
  var seasonBands = [];
  for (var y = 2015; y <= 2025; y++) {
    seasonBands.push(seasonTotal(y).rename('S' + y + '_' + String(y + 1).slice(2)));
  }
  raster(ee.Image.cat(seasonBands).clip(studyArea).toFloat(), 'G1_2_07_chirps_season_totals', 5566, 'EPSG:4326');
  raster(ee.Image.cat([rainBase.rename('mean_1991_2020'), rainRecent.rename('mean_2016_2025')]).toFloat(),
         'G1_2_08_chirps_mean_annual', 5566, 'EPSG:4326');
  // G1_2_09 ERA5-Land temperature means and change
  raster(ee.Image.cat([
    eraBase.select('Tmean').rename('Tmean_1991_2020'), eraRecent.select('Tmean').rename('Tmean_2016_2025'),
    eraRecent.select('Tmax').rename('Tmax_2016_2025'),
    eraRecent.select('Tmean').subtract(eraBase.select('Tmean')).rename('Tmean_change')
  ]).toFloat(), 'G1_2_09_era5_temperature_means', 11132, 'EPSG:4326');

  print('STEP 9 - Tasks tab: click RUN on each of the 19 tasks (the large tables can take 1-2 hours).');
  print('Files arrive in Google Drive > ' + DRIVE_FOLDER + '. Copy T* files to ' +
        'outputs/1.2_preprocessing/tables and G* files to outputs/1.2_preprocessing/gis.');
}
