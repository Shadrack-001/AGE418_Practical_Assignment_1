/*******************************************************************************
 * AGE 418 - SECTION 1.7
 * INTEGRATED CLIMATE-VEGETATION AND PRECISION AGRICULTURE ASSESSMENT
 * Study area: Kondoa and Bahi Districts, Dodoma Region, Tanzania
 *
 * GOOGLE EARTH ENGINE PROJECT: shepherd-assg-01
 * WARD ASSET: projects/shepherd-assg-01/assets/tz_wards_2022_gee
 *
 * ANALYSIS PERIOD: January 2016 - September 2026 (2026 is incomplete)
 *
 * DATASETS
 *  1. Sentinel-2 (Level-1C harmonised + Cloud Score+)  -> optical indices
 *  2. Sentinel-1 GRD (IW, VV + VH)                      -> radar indicators
 *  3. CHIRPS Daily                                      -> rainfall
 *  4. ERA5-Land Daily Aggregated                        -> 2 m temperature (K -> C)
 *  5. ESA WorldCover 2021                               -> cropland mask
 *
 * WHAT THE SCRIPT DOES (matches the bullet points of Section 1.7)
 *  A. Builds ONE integrated monthly table (district x month) holding every
 *     optical index, radar indicator, rainfall and temperature value,
 *     averaged over CROPLAND only.
 *  B. Removes the seasonal cycle (standardised monthly anomalies, z-scores)
 *     so correlations do not just reflect "everything is higher in the rains".
 *  C. Relationships rainfall / temperature vs vegetation indicators
 *     (lags 0-3 months), with effective sample size that allows for
 *     temporal dependence (autocorrelation).
 *  D. Regression of NDVI anomaly on lagged rainfall and temperature, with
 *     Durbin-Watson and an AR(1) (Cochrane-Orcutt) corrected version.
 *  E. Season-by-season analysis: rainfall total vs greenness, timing of the
 *     NDVI/RVI peak relative to the rainfall peak.
 *  F. Temperature-related stress months (hot AND drying vegetation).
 *  G. Radar vs optical comparison (Sentinel-1 vs Sentinel-2).
 *  H. Spatial analysis: pixel-wise correlation maps, variability maps,
 *     "consistent / variable / contrasting" classes, ward statistics.
 *  I. Ranking of the most informative indicators.
 *  J. Exports (tables + rasters) to Google Drive.
 *
 * HOW TO RUN
 *  - Paste into the GEE Code Editor and press Run.
 *  - If the Console says "Computation timed out" while printing charts:
 *      1) set PRINT_CHARTS = false, run, and start the export tasks
 *         (Tasks tab). Run the task  AGE418_17_Monthly_Integrated_ASSET .
 *      2) Put the new asset path in PRECOMPUTED_ASSET, set PRINT_CHARTS = true
 *         and run again. Everything else then runs from the saved table.
 *  - Choose ORBIT_PASS after reading the scene counts printed in the Console.
 *
 * SEASONS (unimodal Msimu, NOT Masika/Vuli)
 *  Wet season: November-April   (season year = year in which it ends)
 *  Dry season: May-October
 ******************************************************************************/

// ============================================================================
// 1. SETTINGS
// ============================================================================

var PROJECT = 'ultra-reflector-516009-c6';
var NATIONAL_WARDS = 'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';
var DRIVE_FOLDER = 'AGE418_Integrated_Analysis';
var ASSET_FOLDER = 'projects/ultra-reflector-516009-c6/assets/';

var START = '2016-01-01';
var END = '2026-10-01';            // exclusive: data through 30 Sep 2026
var FIRST_YEAR = 2016;
var LAST_YEAR = 2026;
var BASELINE_END_YEAR = 2025;      // baseline for anomalies: 2016-2025
var SEASON_YEARS = [2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026];

var INCLUDE_KONDOA_TOWN_COUNCIL = true;

var ORBIT_PASS = 'DESCENDING';     // 'ASCENDING' or 'DESCENDING' (see counts)
var CLOUD_SCORE_MIN = 0.6;         // Cloud Score+ cs_cdf threshold (clear >= 0.6)

var SCALE = 250;                   // metres, for district/ward statistics
var TILE_SCALE = 8;

var PRECOMPUTED_ASSET = '';        // e.g. 'projects/shepherd-assg-01/assets/age418_monthly_integrated'

var PRINT_CHARTS = true;
var RUN_REGRESSION = true;
var RUN_SPATIAL = true;
var EXPORTS = true;

// Thresholds (edit if needed)
var STRESS_T_Z = 1.0;              // hot month: Tmax anomaly > +1 SD
var STRESS_MOIST_Z = -0.5;         // drying vegetation: NDMI anomaly < -0.5 SD
var CV_LOW = 0.10;                 // NDVI inter-seasonal CV: consistent below this
var CV_HIGH = 0.20;                // NDVI inter-seasonal CV: highly variable above
var NDVI_MID = 0.30;               // separates "high" and "low" greenness

// ============================================================================
// 2. STUDY AREA: KONDOA AND BAHI
// ============================================================================

var DISTRICT_NAMES = ['Kondoa', 'Bahi'];

var wards = ee.FeatureCollection(NATIONAL_WARDS)
  .filter(ee.Filter.eq('reg_name', 'Dodoma'))
  .filter(ee.Filter.inList('dist_name', DISTRICT_NAMES))
  .map(function(f) {
    return ee.Feature(f.geometry(), {
      DISTRICT: f.get('dist_name'),
      WARD: f.get('ward_name'),
      COUNCIL: f.get('counc_name')
    });
  });

if (!INCLUDE_KONDOA_TOWN_COUNCIL) {
  wards = wards.filter(ee.Filter.stringContains('COUNCIL', 'Mji').not());
}

var districts = ee.FeatureCollection(
  DISTRICT_NAMES.map(function(name) {
    var geometry = wards
      .filter(ee.Filter.eq('DISTRICT', name))
      .geometry()
      .dissolve(1);
    return ee.Feature(geometry, {DISTRICT: name});
  })
);

var studyArea = districts.geometry();

Map.centerObject(districts, 8);
Map.setOptions('SATELLITE');

print('STUDY AREA:', districts);
print('NUMBER OF WARDS:', wards.size());

// Cropland mask (ESA WorldCover 2021, class 40). All statistics use cropland.
var crop = ee.Image('ESA/WorldCover/v200/2021').select('Map').eq(40);

// ============================================================================
// 3. LOAD DATASETS
// ============================================================================

// ---- 3.1 Sentinel-2 + Cloud Score+ -> indices ------------------------------
var OPT_BANDS = ['ndvi', 'savi', 'evi2', 'ndre', 'ndmi', 'msi'];

var s2 = ee.ImageCollection('COPERNICUS/S2_HARMONIZED')
  .filterDate(START, END)
  .filterBounds(studyArea);

var csPlus = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED')
  .filterDate(START, END)
  .filterBounds(studyArea);

var s2Idx = s2.linkCollection(csPlus, ['cs_cdf']).map(function(img) {
  var clear = img.select('cs_cdf').gte(CLOUD_SCORE_MIN);
  var nir = img.select('B8').divide(10000);    // near-infrared
  var red = img.select('B4').divide(10000);    // red
  var re = img.select('B5').divide(10000);     // red edge
  var swir = img.select('B11').divide(10000);  // shortwave infrared

  var ndvi = nir.subtract(red).divide(nir.add(red)).rename('ndvi');
  var savi = nir.subtract(red).multiply(1.5)
    .divide(nir.add(red).add(0.5)).rename('savi');
  var evi2 = nir.subtract(red).multiply(2.5)
    .divide(nir.add(red.multiply(2.4)).add(1)).rename('evi2');
  var ndre = nir.subtract(re).divide(nir.add(re)).rename('ndre');
  var ndmi = nir.subtract(swir).divide(nir.add(swir)).rename('ndmi');
  var msi = swir.divide(nir).rename('msi');

  return ee.Image.cat([ndvi, savi, evi2, ndre, ndmi, msi])
    .updateMask(clear)
    .copyProperties(img, ['system:time_start']);
});

print('SENTINEL-2 SCENES (L1C):', s2.size());

// ---- 3.2 Sentinel-1 GRD -> linear VV, VH -----------------------------------
var s1Base = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filterDate(START, END)
  .filterBounds(studyArea)
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VV'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'));

print('SENTINEL-1 SCENES - ASCENDING:',
  s1Base.filter(ee.Filter.eq('orbitProperties_pass', 'ASCENDING')).size());
print('SENTINEL-1 SCENES - DESCENDING:',
  s1Base.filter(ee.Filter.eq('orbitProperties_pass', 'DESCENDING')).size());
print('ORBIT PASS USED:', ORBIT_PASS);

// GRD values in GEE are in dB; convert to linear power before averaging.
var s1Lin = s1Base
  .filter(ee.Filter.eq('orbitProperties_pass', ORBIT_PASS))
  .map(function(img) {
    var lin = ee.Image(10).pow(img.select(['VV', 'VH']).divide(10))
      .rename(['vv_lin', 'vh_lin']);
    return lin.copyProperties(img, ['system:time_start']);
  });

// ---- 3.3 CHIRPS rainfall ---------------------------------------------------
var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY')
  .filterDate(START, END)
  .filterBounds(studyArea)
  .select('precipitation');

// ---- 3.4 ERA5-Land temperature (Kelvin -> Celsius) -------------------------
var era5 = ee.ImageCollection('ECMWF/ERA5_LAND/DAILY_AGGR')
  .filterDate(START, END)
  .filterBounds(studyArea);

var era5Mean = era5.map(function(i) {
  return i.select('temperature_2m').subtract(273.15).rename('tmean')
    .copyProperties(i, ['system:time_start']);
});
var era5Max = era5.map(function(i) {
  return i.select('temperature_2m_max').subtract(273.15).rename('tmax')
    .copyProperties(i, ['system:time_start']);
});
var era5Min = era5.map(function(i) {
  return i.select('temperature_2m_min').subtract(273.15).rename('tmin')
    .copyProperties(i, ['system:time_start']);
});

// ============================================================================
// 4. MONTHLY INTEGRATED TABLE (district x month)
// ============================================================================

var startDate = ee.Date(START);
var endDate = ee.Date(END);
var numberOfMonths = endDate.difference(startDate, 'month').toInt();
var monthOffsets = ee.List.sequence(0, numberOfMonths.subtract(1));

// Mean of a collection; returns a fully masked image if the collection is empty.
function safeMean(col, bands) {
  var zeros = ee.Image.constant(bands.map(function() { return 0; }))
    .rename(bands)
    .updateMask(ee.Image.constant(0))
    .toFloat();
  return ee.Image(ee.Algorithms.If(
    col.size().gt(0), col.mean().select(bands).toFloat(), zeros));
}

function monthStack(date) {
  var next = date.advance(1, 'month');

  var opt = safeMean(s2Idx.filterDate(date, next), OPT_BANDS);

  // Radar: monthly mean (linear), light spatial smoothing against speckle.
  var rad = safeMean(s1Lin.filterDate(date, next), ['vv_lin', 'vh_lin'])
    .focal_mean({radius: 30, kernelType: 'circle', units: 'meters'});
  var vvLin = rad.select('vv_lin');
  var vhLin = rad.select('vh_lin');
  var vv = vvLin.log10().multiply(10).rename('vv');            // dB
  var vh = vhLin.log10().multiply(10).rename('vh');            // dB
  var rvi = vhLin.multiply(4).divide(vvLin.add(vhLin)).rename('rvi');
  var vhvv = vh.subtract(vv).rename('vhvv');                   // dB

  var rain = chirps.filterDate(date, next).sum().rename('rain');
  var tmean = era5Mean.filterDate(date, next).mean().rename('tmean');
  var tmax = era5Max.filterDate(date, next).mean().rename('tmax');
  var tmin = era5Min.filterDate(date, next).mean().rename('tmin');

  return opt
    .addBands([vv, vh, rvi, vhvv, rain, tmean, tmax, tmin])
    .updateMask(crop);
}

var rawMonthly;

if (PRECOMPUTED_ASSET === '') {
  rawMonthly = ee.FeatureCollection(
    monthOffsets.map(function(offset) {
      var date = startDate.advance(offset, 'month');
      var rows = monthStack(date).reduceRegions({
        collection: districts,
        reducer: ee.Reducer.mean(),
        scale: SCALE,
        tileScale: TILE_SCALE
      });
      return rows.map(function(f) {
        return ee.Feature(null, f.toDictionary()).set({
          year: date.get('year'),
          month: date.get('month'),
          month_label: date.format('YYYY-MM'),
          date_millis: date.millis()
        });
      });
    })
  ).flatten();
} else {
  rawMonthly = ee.FeatureCollection(PRECOMPUTED_ASSET);
  print('USING PRECOMPUTED TABLE:', PRECOMPUTED_ASSET);
}

// Fill gaps with -999 and add season fields.
var RAWVARS = ['ndvi', 'savi', 'evi2', 'ndre', 'ndmi', 'msi',
               'vv', 'vh', 'rvi', 'vhvv', 'rain', 'tmean', 'tmax', 'tmin'];

var monthlyRows = rawMonthly.map(function(f) {
  var o = {};
  RAWVARS.forEach(function(v) {
    var val = f.get(v);
    o[v] = ee.Algorithms.If(ee.Algorithms.IsEqual(val, null), -999, val);
  });
  var month = ee.Number(f.get('month'));
  var year = ee.Number(f.get('year'));
  o.wet = ee.Algorithms.If(month.gte(11).or(month.lte(4)), 1, 0);
  o.season_year = ee.Algorithms.If(month.gte(11), year.add(1), year);
  o.one = 1;
  return f.set(o);
});

print('MONTHLY INTEGRATED TABLE (first rows):', monthlyRows.limit(6));

// ============================================================================
// 5. HELPERS: valid-value filters, lags, standardised anomalies
// ============================================================================

function validF(props) {
  var fs = props.map(function(p) { return ee.Filter.gt(p, -900); });
  return ee.Filter.and.apply(null, fs);
}

// Adds lagged copies (suffix _lK) of properties. Missing -> -999.
// lagSpec = [[k, [props]], ...]
function addLagColumns(rows, lagSpec) {
  return rows.map(function(f) {
    var d = f.get('DISTRICT');
    var base = ee.Date(f.get('date_millis'));
    var out = f;
    lagSpec.forEach(function(spec) {
      var k = spec[0];
      var props = spec[1];
      var ms = base.advance(-k, 'month').millis();
      var m = rows.filter(ee.Filter.and(
        ee.Filter.eq('DISTRICT', d), ee.Filter.eq('date_millis', ms)));
      var has = m.size().gt(0);
      var first = ee.Feature(ee.Algorithms.If(has, m.first(), f));
      props.forEach(function(p) {
        out = out.set(p + '_l' + k, ee.Algorithms.If(has, first.get(p), -999));
      });
    });
    return out;
  });
}

// ---- Monthly climatology (mean and SD per district and calendar month) -----
var ZVARS = ['ndvi', 'savi', 'evi2', 'ndre', 'ndmi', 'msi', 'rvi', 'vh',
             'vhvv', 'rain', 'tmean', 'tmax'];
var ZNAMES = ZVARS.map(function(v) { return 'z_' + v; });

var climList = [];
DISTRICT_NAMES.forEach(function(d) {
  for (var m = 1; m <= 12; m++) {
    var base = monthlyRows.filter(ee.Filter.and(
      ee.Filter.eq('DISTRICT', d),
      ee.Filter.eq('month', m),
      ee.Filter.lte('year', BASELINE_END_YEAR)));
    var props = {DISTRICT: d, month: m};
    ZVARS.forEach(function(v) {
      var s = base.filter(ee.Filter.gt(v, -900));
      props['m_' + v] = s.aggregate_mean(v);
      props['s_' + v] = s.aggregate_sample_sd(v);
    });
    climList.push(ee.Feature(null, props));
  }
});
var clim = ee.FeatureCollection(climList);

// ---- Standardised anomalies (z-scores) -------------------------------------
var zRows = monthlyRows.map(function(f) {
  var cf = ee.Feature(clim.filter(ee.Filter.and(
    ee.Filter.eq('DISTRICT', f.get('DISTRICT')),
    ee.Filter.eq('month', f.get('month')))).first());
  var cd = ee.Dictionary(cf.toDictionary());
  var o = {};
  ZVARS.forEach(function(v) {
    var x = ee.Number(f.get(v));
    var mu = ee.Number(cd.get('m_' + v, 0));
    var sd = ee.Number(cd.get('s_' + v, 0));
    o['z_' + v] = ee.Algorithms.If(
      x.gt(-900).and(sd.gt(0)), x.subtract(mu).divide(sd), -999);
  });
  return f.set(o);
});

// Lags: all z variables at lag 1 (for autocorrelation), rainfall at lags 1-3.
var zLag = addLagColumns(zRows, [[1, ZNAMES], [2, ['z_rain']], [3, ['z_rain']]]);

print('ANOMALY TABLE (first rows):', zLag.limit(4));

function rowsFor(d, subsetName) {
  var r = zLag.filter(ee.Filter.eq('DISTRICT', d));
  if (subsetName === 'wet') { r = r.filter(ee.Filter.eq('wet', 1)); }
  return r;
}

// ============================================================================
// 6. CHARTS: MONTHLY TIME SERIES, DUAL AXES, SEASONAL CYCLE
// ============================================================================

function lineByDistrict(prop, title, ytitle) {
  print(title,
    ui.Chart.feature.groups(
      monthlyRows.filter(ee.Filter.gt(prop, -900)),
      'month_label', prop, 'DISTRICT')
    .setChartType('LineChart')
    .setOptions({
      title: title,
      hAxis: {title: 'Month', slantedText: true, slantedTextAngle: 60},
      vAxis: {title: ytitle},
      lineWidth: 2
    }));
}

function dualAxis(d, p1, t1, p2, t2, title) {
  var r = monthlyRows
    .filter(ee.Filter.eq('DISTRICT', d))
    .filter(validF([p1, p2]));
  print(d + ': ' + title,
    ui.Chart.feature.byFeature(r, 'month_label', [p1, p2])
    .setChartType('LineChart')
    .setOptions({
      title: d + ': ' + title,
      hAxis: {title: 'Month', slantedText: true, slantedTextAngle: 60},
      series: {0: {targetAxisId: 0}, 1: {targetAxisId: 1}},
      vAxes: {0: {title: t1}, 1: {title: t2}},
      lineWidth: 2
    }));
}

if (PRINT_CHARTS) {
  lineByDistrict('ndvi', 'Monthly NDVI (Sentinel-2, cropland)', 'NDVI');
  lineByDistrict('savi', 'Monthly SAVI (Sentinel-2, cropland)', 'SAVI');
  lineByDistrict('ndmi', 'Monthly NDMI (leaf moisture)', 'NDMI');
  lineByDistrict('msi', 'Monthly MSI (higher = drier vegetation)', 'MSI');
  lineByDistrict('rvi', 'Monthly Radar Vegetation Index (Sentinel-1)', 'RVI');
  lineByDistrict('vh', 'Monthly VH backscatter (dB)', 'VH (dB)');
  lineByDistrict('rain', 'Monthly rainfall over cropland (CHIRPS)', 'Rainfall (mm)');
  lineByDistrict('tmax', 'Monthly mean daily maximum temperature (ERA5-Land)', 'Tmax (C)');

  DISTRICT_NAMES.forEach(function(d) {
    dualAxis(d, 'rain', 'Rainfall (mm)', 'ndvi', 'NDVI', 'rainfall and NDVI');
    dualAxis(d, 'rain', 'Rainfall (mm)', 'rvi', 'RVI', 'rainfall and RVI');
    dualAxis(d, 'tmax', 'Tmax (C)', 'ndmi', 'NDMI', 'Tmax and NDMI');
  });

  // Mean seasonal cycle (climatology 2016-2025)
  [['ndvi', 'NDVI'], ['rvi', 'RVI'], ['ndmi', 'NDMI'], ['rain', 'Rainfall (mm)'],
   ['tmax', 'Tmax (C)']].forEach(function(p) {
    print('Mean seasonal cycle: ' + p[1],
      ui.Chart.feature.groups(clim, 'month', 'm_' + p[0], 'DISTRICT')
      .setChartType('LineChart')
      .setOptions({
        title: 'Mean seasonal cycle 2016-2025: ' + p[1],
        hAxis: {title: 'Month (1 = January)', ticks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]},
        vAxis: {title: p[1]},
        lineWidth: 3, pointSize: 4
      }));
  });

  // Standardised anomalies per district
  DISTRICT_NAMES.forEach(function(d) {
    var r = zLag.filter(ee.Filter.eq('DISTRICT', d))
      .filter(validF(['z_rain', 'z_ndvi', 'z_tmax']));
    print(d + ': standardised anomalies (rain, NDVI, Tmax)',
      ui.Chart.feature.byFeature(r, 'month_label', ['z_rain', 'z_ndvi', 'z_tmax'])
      .setChartType('LineChart')
      .setOptions({
        title: d + ': monthly anomalies in SD units (seasonal cycle removed)',
        hAxis: {title: 'Month', slantedText: true, slantedTextAngle: 60},
        vAxis: {title: 'Anomaly (SD)'}
      }));
  });
}

// ============================================================================
// 7. CORRELATIONS WITH TEMPORAL DEPENDENCE (effective sample size)
// ============================================================================
// Anomalies remove the seasonal cycle. Monthly data are still autocorrelated,
// so the effective number of independent observations is reduced:
//     n_eff = n * (1 - r1x*r1y) / (1 + r1x*r1y)
// where r1x, r1y are the lag-1 autocorrelations of the two series.
// A correlation is flagged significant if |r| > 1.96 / sqrt(n_eff).

function ac1(rows, base) {
  var s = rows.filter(validF([base, base + '_l1']));
  var res = ee.Dictionary(s.reduceColumns(
    ee.Reducer.pearsonsCorrelation(), [base, base + '_l1']));
  return ee.Number(res.get('correlation', 0));
}

function corrFeature(rows, d, subsetName, yBase, xBase, lag) {
  var xProp = (lag === 0) ? xBase : (xBase + '_l' + lag);
  var s = rows.filter(validF([yBase, xProp]));
  var n = ee.Number(s.size());
  var cr = ee.Dictionary(s.reduceColumns(
    ee.Reducer.pearsonsCorrelation(), [xProp, yBase]));
  var r = ee.Number(cr.get('correlation', 0));
  var rr = ac1(s, xBase).multiply(ac1(s, yBase));
  var nEff = n.multiply(ee.Number(1).subtract(rr))
    .divide(ee.Number(1).add(rr)).max(3);
  var rCrit = ee.Number(1.96).divide(nEff.sqrt());
  var yName = yBase.replace('z_', '');
  var xName = xBase.replace('z_', '');
  return ee.Feature(null, {
    DISTRICT: d,
    subset: subsetName,
    y_var: yName,
    x_var: xName,
    lag: lag,
    pair: yName + ' ~ ' + xName + ' (lag ' + lag + ')',
    r: r,
    abs_r: r.abs(),
    n: n,
    n_eff: nEff,
    r_crit: rCrit,
    significant: ee.Algorithms.If(r.abs().gt(rCrit), 1, 0)
  });
}

var INDICATORS = ['ndvi', 'savi', 'evi2', 'ndre', 'ndmi', 'msi', 'rvi', 'vh', 'vhvv'];
// [y, x]: compares radar with optical indicators (anomalies)
var PAIRS = [['ndvi', 'rvi'], ['ndvi', 'vh'], ['savi', 'rvi'], ['ndmi', 'vh'],
             ['ndvi', 'vhvv'], ['ndvi', 'ndmi'], ['ndmi', 'msi']];

var corrList = [];
DISTRICT_NAMES.forEach(function(d) {
  ['all', 'wet'].forEach(function(sn) {
    var rs = rowsFor(d, sn);
    INDICATORS.forEach(function(ind) {
      [0, 1, 2, 3].forEach(function(lag) {
        corrList.push(corrFeature(rs, d, sn, 'z_' + ind, 'z_rain', lag));
      });
      corrList.push(corrFeature(rs, d, sn, 'z_' + ind, 'z_tmax', 0));
    });
    PAIRS.forEach(function(p) {
      corrList.push(corrFeature(rs, d, sn, 'z_' + p[0], 'z_' + p[1], 0));
    });
  });
});
var corrFC = ee.FeatureCollection(corrList);

print('CORRELATION TABLE (anomalies):', corrFC.limit(60));

print('MOST INFORMATIVE INDICATORS vs RAINFALL (largest |r|, all months):',
  corrFC.filter(ee.Filter.and(
    ee.Filter.eq('x_var', 'rain'), ee.Filter.eq('subset', 'all')))
  .sort('abs_r', false).limit(20));

print('MOST INFORMATIVE INDICATORS vs Tmax (largest |r|):',
  corrFC.filter(ee.Filter.eq('x_var', 'tmax'))
  .sort('abs_r', false).limit(20));

if (PRINT_CHARTS) {
  DISTRICT_NAMES.forEach(function(d) {
    ['all', 'wet'].forEach(function(sn) {
      var label = d + ' (' + (sn === 'wet' ? 'wet-season months' : 'all months') + ')';

      // Lag profile: how fast does each indicator respond to rainfall?
      print('LAG PROFILE: ' + label,
        ui.Chart.feature.groups(
          corrFC.filter(ee.Filter.and(
            ee.Filter.eq('DISTRICT', d), ee.Filter.eq('subset', sn),
            ee.Filter.eq('x_var', 'rain'))),
          'lag', 'r', 'y_var')
        .setChartType('LineChart')
        .setOptions({
          title: label + ': correlation of indicator anomaly with rainfall anomaly at lag 0-3 months',
          hAxis: {title: 'Rainfall lead (months)', ticks: [0, 1, 2, 3]},
          vAxis: {title: 'Pearson r', viewWindow: {min: -1, max: 1}},
          lineWidth: 2, pointSize: 4
        }));

      // Temperature relationship
      print('TEMPERATURE CORRELATION: ' + label,
        ui.Chart.feature.byFeature(
          corrFC.filter(ee.Filter.and(
            ee.Filter.eq('DISTRICT', d), ee.Filter.eq('subset', sn),
            ee.Filter.eq('x_var', 'tmax'))),
          'y_var', ['r', 'r_crit'])
        .setChartType('ColumnChart')
        .setOptions({
          title: label + ': correlation of indicators with Tmax anomaly (r_crit = significance threshold)',
          vAxis: {title: 'Pearson r', viewWindow: {min: -1, max: 1}},
          hAxis: {title: 'Indicator'}
        }));

      // Radar vs optical
      print('RADAR vs OPTICAL: ' + label,
        ui.Chart.feature.byFeature(
          corrFC.filter(ee.Filter.and(
            ee.Filter.eq('DISTRICT', d), ee.Filter.eq('subset', sn),
            ee.Filter.inList('x_var', ['rvi', 'vh', 'vhvv', 'ndmi', 'msi']))),
          'pair', ['r', 'r_crit'])
        .setChartType('ColumnChart')
        .setOptions({
          title: label + ': radar vs optical and moisture indicator agreement (anomalies)',
          vAxis: {title: 'Pearson r', viewWindow: {min: -1, max: 1}},
          hAxis: {slantedText: true, slantedTextAngle: 40}
        }));
    });

    // Scatter plots
    var rs = rowsFor(d, 'all');
    print(d + ': NDVI anomaly vs rainfall anomaly (1-month lead)',
      ui.Chart.feature.byFeature(rs.filter(validF(['z_rain_l1', 'z_ndvi'])),
        'z_rain_l1', ['z_ndvi'])
      .setChartType('ScatterChart')
      .setOptions({
        title: d + ': NDVI anomaly vs previous-month rainfall anomaly',
        hAxis: {title: 'Rainfall anomaly, previous month (SD)'},
        vAxis: {title: 'NDVI anomaly (SD)'},
        pointSize: 3, trendlines: {0: {showR2: true, visibleInLegend: true}}
      }));
    print(d + ': NDVI anomaly vs Tmax anomaly',
      ui.Chart.feature.byFeature(rs.filter(validF(['z_tmax', 'z_ndvi'])),
        'z_tmax', ['z_ndvi'])
      .setChartType('ScatterChart')
      .setOptions({
        title: d + ': NDVI anomaly vs Tmax anomaly',
        hAxis: {title: 'Tmax anomaly (SD)'},
        vAxis: {title: 'NDVI anomaly (SD)'},
        pointSize: 3, trendlines: {0: {showR2: true, visibleInLegend: true}}
      }));
    print(d + ': optical (NDVI) vs radar (RVI), raw monthly values',
      ui.Chart.feature.byFeature(
        monthlyRows.filter(ee.Filter.eq('DISTRICT', d)).filter(validF(['rvi', 'ndvi'])),
        'rvi', ['ndvi'])
      .setChartType('ScatterChart')
      .setOptions({
        title: d + ': NDVI (Sentinel-2) vs RVI (Sentinel-1)',
        hAxis: {title: 'RVI'}, vAxis: {title: 'NDVI'},
        pointSize: 3, trendlines: {0: {showR2: true, visibleInLegend: true}}
      }));
    print(d + ': NDVI anomaly vs VH anomaly',
      ui.Chart.feature.byFeature(rs.filter(validF(['z_vh', 'z_ndvi'])),
        'z_vh', ['z_ndvi'])
      .setChartType('ScatterChart')
      .setOptions({
        title: d + ': NDVI anomaly vs VH backscatter anomaly',
        hAxis: {title: 'VH anomaly (SD)'}, vAxis: {title: 'NDVI anomaly (SD)'},
        pointSize: 3, trendlines: {0: {showR2: true, visibleInLegend: true}}
      }));
  });
}

// ============================================================================
// 8. REGRESSION WITH TEMPORAL DEPENDENCE
// ============================================================================
// Model: z_NDVI(t) = b0 + b1 z_rain(t) + b2 z_rain(t-1) + b3 z_rain(t-2) + b4 z_Tmax(t) + e(t)
// 1) OLS, with R2, Durbin-Watson (DW ~ 2 = no autocorrelation) and residual rho.
// 2) AR(1)-corrected model (Cochrane-Orcutt): all variables transformed with
//    x*(t) = x(t) - rho * x(t-1) so residual autocorrelation is removed.
// Coefficients are associations, NOT proof of cause.

var regressionRows = ee.FeatureCollection([]);

function regressionFor(d) {
  var props = ['z_ndvi', 'z_rain', 'z_rain_l1', 'z_rain_l2', 'z_rain_l3',
               'z_tmax', 'z_tmax_l1', 'z_ndvi_l1'];
  var rs = zLag.filter(ee.Filter.eq('DISTRICT', d)).filter(validF(props));
  var n = rs.size();

  var ols = ee.Dictionary(rs.reduceColumns({
    reducer: ee.Reducer.linearRegression({numX: 5, numY: 1}),
    selectors: ['one', 'z_rain', 'z_rain_l1', 'z_rain_l2', 'z_tmax', 'z_ndvi']
  }));
  var b = ee.Array(ols.get('coefficients')).project([0]).toList();

  var withRes = rs.map(function(f) {
    var fit = ee.Number(b.get(0))
      .add(ee.Number(b.get(1)).multiply(ee.Number(f.get('z_rain'))))
      .add(ee.Number(b.get(2)).multiply(ee.Number(f.get('z_rain_l1'))))
      .add(ee.Number(b.get(3)).multiply(ee.Number(f.get('z_rain_l2'))))
      .add(ee.Number(b.get(4)).multiply(ee.Number(f.get('z_tmax'))));
    return f.set('ols_resid', ee.Number(f.get('z_ndvi')).subtract(fit));
  });

  var withLag = addLagColumns(withRes, [[1, ['ols_resid']]]);
  var okRes = withLag.filter(ee.Filter.gt('ols_resid_l1', -900));

  var rho = ee.Number(ee.Dictionary(okRes.reduceColumns(
    ee.Reducer.pearsonsCorrelation(), ['ols_resid', 'ols_resid_l1'])).get('correlation', 0));

  var dwNum = okRes.map(function(f) {
    return f.set('d2', ee.Number(f.get('ols_resid'))
      .subtract(ee.Number(f.get('ols_resid_l1'))).pow(2));
  }).aggregate_sum('d2');

  var ssr = withRes.map(function(f) {
    return f.set('e2', ee.Number(f.get('ols_resid')).pow(2));
  }).aggregate_sum('e2');

  var yMean = ee.Number(rs.aggregate_mean('z_ndvi'));
  var sst = rs.map(function(f) {
    return f.set('t2', ee.Number(f.get('z_ndvi')).subtract(yMean).pow(2));
  }).aggregate_sum('t2');

  var olsFeature = ee.Feature(null, {
    DISTRICT: d,
    model: 'OLS',
    n: n,
    R2: ee.Number(1).subtract(ee.Number(ssr).divide(ee.Number(sst))),
    durbin_watson: ee.Number(dwNum).divide(ee.Number(ssr)),
    rho_residual: rho,
    intercept: b.get(0),
    b_rain_t: b.get(1),
    b_rain_lag1: b.get(2),
    b_rain_lag2: b.get(3),
    b_tmax_t: b.get(4)
  });

  // Cochrane-Orcutt transformation
  var tr = rs.map(function(f) {
    var g = function(p) { return ee.Number(f.get(p)); };
    return f.set({
      c_star: ee.Number(1).subtract(rho),
      y_star: g('z_ndvi').subtract(rho.multiply(g('z_ndvi_l1'))),
      x1: g('z_rain').subtract(rho.multiply(g('z_rain_l1'))),
      x2: g('z_rain_l1').subtract(rho.multiply(g('z_rain_l2'))),
      x3: g('z_rain_l2').subtract(rho.multiply(g('z_rain_l3'))),
      x4: g('z_tmax').subtract(rho.multiply(g('z_tmax_l1')))
    });
  });
  var co = ee.Dictionary(tr.reduceColumns({
    reducer: ee.Reducer.linearRegression({numX: 5, numY: 1}),
    selectors: ['c_star', 'x1', 'x2', 'x3', 'x4', 'y_star']
  }));
  var cb = ee.Array(co.get('coefficients')).project([0]).toList();

  var coFeature = ee.Feature(null, {
    DISTRICT: d,
    model: 'AR(1) corrected (Cochrane-Orcutt)',
    n: n,
    rho_residual: rho,
    rmse_transformed: ee.Array(co.get('residuals')).get([0]),
    intercept: cb.get(0),
    b_rain_t: cb.get(1),
    b_rain_lag1: cb.get(2),
    b_rain_lag2: cb.get(3),
    b_tmax_t: cb.get(4)
  });

  return [olsFeature, coFeature];
}

if (RUN_REGRESSION) {
  var regList = [];
  DISTRICT_NAMES.forEach(function(d) {
    regList = regList.concat(regressionFor(d));
  });
  regressionRows = ee.FeatureCollection(regList);
  print('REGRESSION RESULTS (z_NDVI on rainfall lags and Tmax):', regressionRows);
}

// ============================================================================
// 9. SEASON-BY-SEASON ANALYSIS: RAINFALL VARIABILITY, TIMING AND STRESS
// ============================================================================

function seasonFeature(d, y) {
  var s = ee.Date.fromYMD(y - 1, 11, 1);
  var wEnd = ee.Date.fromYMD(y, 8, 1);   // peak search window Nov(y-1) - Jul(y)
  var rowsD = zLag.filter(ee.Filter.eq('DISTRICT', d));
  var wet = rowsD.filter(ee.Filter.and(
    ee.Filter.eq('season_year', y), ee.Filter.eq('wet', 1)));
  var win = rowsD.filter(ee.Filter.and(
    ee.Filter.gte('date_millis', s.millis()),
    ee.Filter.lt('date_millis', wEnd.millis())));

  var mean = function(c, v) {
    return c.filter(ee.Filter.gt(v, -900)).aggregate_mean(v);
  };

  var pkN = ee.Feature(win.filter(ee.Filter.gt('ndvi', -900)).sort('ndvi', false).first());
  var pkR = ee.Feature(win.filter(ee.Filter.gt('rvi', -900)).sort('rvi', false).first());
  var pkP = ee.Feature(win.sort('rain', false).first());

  var lagN = ee.Date(pkN.get('date_millis')).difference(ee.Date(pkP.get('date_millis')), 'month');
  var lagR = ee.Date(pkR.get('date_millis')).difference(ee.Date(pkP.get('date_millis')), 'month');

  var stress = wet.filter(ee.Filter.and(
    ee.Filter.gt('z_tmax', STRESS_T_Z),
    ee.Filter.gt('z_ndmi', -900),
    ee.Filter.lt('z_ndmi', STRESS_MOIST_Z)));

  return ee.Feature(null, {
    DISTRICT: d,
    season_year: y,
    season: (y - 1) + '/' + y,
    wet_rain: wet.aggregate_sum('rain'),
    wet_ndvi: mean(wet, 'ndvi'),
    wet_savi: mean(wet, 'savi'),
    wet_ndmi: mean(wet, 'ndmi'),
    wet_msi: mean(wet, 'msi'),
    wet_rvi: mean(wet, 'rvi'),
    wet_vh: mean(wet, 'vh'),
    wet_tmax: mean(wet, 'tmax'),
    peak_ndvi: pkN.get('ndvi'),
    peak_ndvi_month: pkN.get('month'),
    peak_rvi_month: pkR.get('month'),
    peak_rain_month: pkP.get('month'),
    lag_ndvi_after_rain_months: lagN,
    lag_rvi_after_rain_months: lagR,
    hot_months: wet.filter(ee.Filter.gt('z_tmax', STRESS_T_Z)).size(),
    stress_months: stress.size()
  });
}

var seasonList = [];
DISTRICT_NAMES.forEach(function(d) {
  SEASON_YEARS.forEach(function(y) { seasonList.push(seasonFeature(d, y)); });
});
var seasonRows = ee.FeatureCollection(seasonList);

print('SEASONAL INTEGRATED TABLE:', seasonRows);

// Inter-annual response of vegetation to rainfall variability (n = number of seasons)
var SEASON_PAIRS = [
  ['wet_rain', 'wet_ndvi'], ['wet_rain', 'peak_ndvi'], ['wet_rain', 'wet_rvi'],
  ['wet_rain', 'wet_ndmi'], ['wet_tmax', 'wet_ndvi'], ['wet_tmax', 'wet_ndmi'],
  ['wet_rvi', 'wet_ndvi']
];
var seasonCorrList = [];
DISTRICT_NAMES.forEach(function(d) {
  SEASON_PAIRS.forEach(function(p) {
    var s = seasonRows.filter(ee.Filter.eq('DISTRICT', d))
      .filter(ee.Filter.notNull([p[0], p[1]]));
    var cr = ee.Dictionary(s.reduceColumns(
      ee.Reducer.pearsonsCorrelation(), [p[0], p[1]]));
    seasonCorrList.push(ee.Feature(null, {
      DISTRICT: d, x: p[0], y: p[1],
      r: cr.get('correlation', null),
      p_value: cr.get('p-value', null),
      n_seasons: s.size()
    }));
  });
});
var seasonCorr = ee.FeatureCollection(seasonCorrList);
print('SEASON-LEVEL CORRELATIONS (annual response, n = seasons):', seasonCorr);

if (PRINT_CHARTS) {
  print('Lag of NDVI peak after rainfall peak (months)',
    ui.Chart.feature.groups(seasonRows, 'season', 'lag_ndvi_after_rain_months', 'DISTRICT')
    .setChartType('ColumnChart')
    .setOptions({title: 'NDVI peak: months after the rainfall peak',
      vAxis: {title: 'Months'}, hAxis: {title: 'Season'}}));

  print('Lag of RVI peak after rainfall peak (months)',
    ui.Chart.feature.groups(seasonRows, 'season', 'lag_rvi_after_rain_months', 'DISTRICT')
    .setChartType('ColumnChart')
    .setOptions({title: 'RVI (radar) peak: months after the rainfall peak',
      vAxis: {title: 'Months'}, hAxis: {title: 'Season'}}));

  print('Temperature-related stress months per wet season',
    ui.Chart.feature.groups(seasonRows, 'season', 'stress_months', 'DISTRICT')
    .setChartType('ColumnChart')
    .setOptions({title: 'Months with Tmax > +1 SD and NDMI < -0.5 SD (possible heat/moisture stress)',
      vAxis: {title: 'Number of months'}, hAxis: {title: 'Season'}}));

  print('Hot months per wet season',
    ui.Chart.feature.groups(seasonRows, 'season', 'hot_months', 'DISTRICT')
    .setChartType('ColumnChart')
    .setOptions({title: 'Months with Tmax anomaly > +1 SD',
      vAxis: {title: 'Number of months'}, hAxis: {title: 'Season'}}));

  print('Seasonal peak NDVI',
    ui.Chart.feature.groups(seasonRows, 'season', 'peak_ndvi', 'DISTRICT')
    .setChartType('ColumnChart')
    .setOptions({title: 'Peak NDVI per season', vAxis: {title: 'NDVI'}, hAxis: {title: 'Season'}}));

  DISTRICT_NAMES.forEach(function(d) {
    var r = seasonRows.filter(ee.Filter.eq('DISTRICT', d));
    print(d + ': wet-season rainfall vs mean NDVI',
      ui.Chart.feature.byFeature(r, 'wet_rain', ['wet_ndvi'])
      .setChartType('ScatterChart')
      .setOptions({title: d + ': wet-season rainfall vs mean NDVI (one point per season)',
        hAxis: {title: 'Wet-season rainfall (mm)'}, vAxis: {title: 'Mean NDVI'},
        pointSize: 6, trendlines: {0: {showR2: true, visibleInLegend: true}}}));
    print(d + ': wet-season rainfall vs mean RVI',
      ui.Chart.feature.byFeature(r, 'wet_rain', ['wet_rvi'])
      .setChartType('ScatterChart')
      .setOptions({title: d + ': wet-season rainfall vs mean RVI (one point per season)',
        hAxis: {title: 'Wet-season rainfall (mm)'}, vAxis: {title: 'Mean RVI'},
        pointSize: 6, trendlines: {0: {showR2: true, visibleInLegend: true}}}));
    print(d + ': wet-season Tmax vs mean NDMI',
      ui.Chart.feature.byFeature(r, 'wet_tmax', ['wet_ndmi'])
      .setChartType('ScatterChart')
      .setOptions({title: d + ': wet-season Tmax vs mean NDMI (one point per season)',
        hAxis: {title: 'Mean Tmax (C)'}, vAxis: {title: 'Mean NDMI'},
        pointSize: 6, trendlines: {0: {showR2: true, visibleInLegend: true}}}));
  });
}

// ============================================================================
// 10. SPATIAL ANALYSIS: PIXEL AND WARD LEVEL
// ============================================================================

var wardStats = ee.FeatureCollection([]);
var wardClass = ee.FeatureCollection([]);

if (RUN_SPATIAL) {

  // One image per wet season (Nov-Apr), cropland only.
  function seasonImage(y) {
    var s = ee.Date.fromYMD(y - 1, 11, 1);
    var e = ee.Date.fromYMD(y, 5, 1);
    var opt = s2Idx.filterDate(s, e).select(['ndvi', 'ndmi', 'savi']).mean();
    var rad = s1Lin.filterDate(s, e).mean();
    var vhLin = rad.select('vh_lin');
    var vvLin = rad.select('vv_lin');
    var rvi = vhLin.multiply(4).divide(vvLin.add(vhLin)).rename('rvi');
    var rain = chirps.filterDate(s, e).sum().rename('rain');
    var tmax = era5Max.filterDate(s, e).mean().rename('tmax');
    return opt.addBands([rvi, rain, tmax])
      .updateMask(crop)
      .set('year', y);
  }

  var seasonCol = ee.ImageCollection.fromImages(SEASON_YEARS.map(seasonImage));

  var meanImg = seasonCol.mean();
  var sdImg = seasonCol.reduce(ee.Reducer.stdDev());
  var ndviCV = sdImg.select('ndvi_stdDev').divide(meanImg.select('ndvi')).rename('ndvi_cv');

  // Pixel-wise correlation across seasons (n = number of seasons)
  function pixelCorr(xBand, yBand, outName) {
    return seasonCol.select([xBand, yBand])
      .reduce(ee.Reducer.pearsonsCorrelation())
      .select('correlation').rename(outName);
  }
  var rRainNdvi = pixelCorr('rain', 'ndvi', 'r_rain_ndvi');
  var rTmaxNdvi = pixelCorr('tmax', 'ndvi', 'r_tmax_ndvi');
  var rRainRvi = pixelCorr('rain', 'rvi', 'r_rain_rvi');
  var rRviNdvi = pixelCorr('rvi', 'ndvi', 'r_rvi_ndvi');
  var rTmaxNdmi = pixelCorr('tmax', 'ndmi', 'r_tmax_ndmi');

  // Classes: consistent / variable / contrasting
  var cls = ee.Image(3)
    .where(ndviCV.lt(CV_LOW).and(meanImg.select('ndvi').gte(NDVI_MID)), 1)
    .where(ndviCV.lt(CV_LOW).and(meanImg.select('ndvi').lt(NDVI_MID)), 2)
    .where(ndviCV.gte(CV_HIGH), 4)
    .where(rRainNdvi.lt(0), 5)
    .updateMask(meanImg.select('ndvi').mask())
    .rename('class');

  // Map layers
  var ndviPal = ['a50026', 'f46d43', 'fee08b', 'd9ef8b', '66bd63', '1a9850'];
  var rviPal = ['8c510a', 'd8b365', 'f6e8c3', 'c7eae5', '5ab4ac', '01665e'];
  var corrPal = ['b2182b', 'ef8a62', 'f7f7f7', '67a9cf', '2166ac'];
  var cvPal = ['1a9850', 'fee08b', 'd73027'];
  var rainPal = ['fff7bc', 'fec44f', 'd95f0e', '993404', '2b8cbe'];
  var tempPal = ['313695', '74add1', 'ffffbf', 'fdae61', 'a50026'];
  var clsPal = ['1a9850', 'fee08b', 'fdae61', 'd73027', '7b3294'];

  var wetRainMean = meanImg.select('rain').clip(studyArea);
  var wetTmaxMean = meanImg.select('tmax').clip(studyArea);

  Map.addLayer(meanImg.select('ndvi').clip(studyArea),
    {min: 0.1, max: 0.6, palette: ndviPal}, 'Mean wet-season NDVI (Sentinel-2)');
  Map.addLayer(meanImg.select('rvi').clip(studyArea),
    {min: 0.4, max: 0.9, palette: rviPal}, 'Mean wet-season RVI (Sentinel-1)', false);
  Map.addLayer(meanImg.select('ndmi').clip(studyArea),
    {min: -0.1, max: 0.3, palette: ndviPal}, 'Mean wet-season NDMI (moisture)', false);
  Map.addLayer(wetRainMean,
    {min: 400, max: 1000, palette: rainPal}, 'Mean wet-season rainfall (CHIRPS)', false);
  Map.addLayer(wetTmaxMean,
    {min: 24, max: 32, palette: tempPal}, 'Mean wet-season Tmax (ERA5-Land)', false);
  Map.addLayer(ndviCV.clip(studyArea),
    {min: 0, max: 0.4, palette: cvPal}, 'NDVI inter-seasonal variability (CV)', false);
  Map.addLayer(rRainNdvi.clip(studyArea),
    {min: -1, max: 1, palette: corrPal}, 'r: seasonal rainfall vs NDVI', false);
  Map.addLayer(rTmaxNdvi.clip(studyArea),
    {min: -1, max: 1, palette: corrPal}, 'r: seasonal Tmax vs NDVI', false);
  Map.addLayer(rRainRvi.clip(studyArea),
    {min: -1, max: 1, palette: corrPal}, 'r: seasonal rainfall vs RVI (radar)', false);
  Map.addLayer(rRviNdvi.clip(studyArea),
    {min: -1, max: 1, palette: corrPal}, 'r: RVI vs NDVI (radar-optical agreement)', false);
  Map.addLayer(rTmaxNdmi.clip(studyArea),
    {min: -1, max: 1, palette: corrPal}, 'r: seasonal Tmax vs NDMI (heat stress)', false);
  Map.addLayer(cls.clip(studyArea),
    {min: 1, max: 5, palette: clsPal}, 'Vegetation behaviour classes', false);

  Map.addLayer(ee.Image().byte().paint(wards, 1, 1), {palette: ['white']}, 'Ward boundaries', false);
  Map.addLayer(ee.Image().byte().paint(districts, 1, 3), {palette: ['yellow']}, 'District boundaries');

  // Legends (one panel)
  var legendPanel = ui.Panel({style: {position: 'bottom-left', padding: '8px 12px'}});
  function addColorbar(title, palette, minLabel, maxLabel) {
    legendPanel.add(ui.Label(title, {fontWeight: 'bold', fontSize: '12px', margin: '6px 0 2px 0'}));
    legendPanel.add(ui.Thumbnail({
      image: ee.Image.pixelLonLat().select('longitude'),
      params: {bbox: [0, 0, 1, 0.1], dimensions: '160x12', format: 'png',
               min: 0, max: 1, palette: palette},
      style: {margin: '0px'}
    }));
    legendPanel.add(ui.Panel([
      ui.Label(minLabel, {margin: '0 90px 0 0', fontSize: '11px'}),
      ui.Label(maxLabel, {margin: '0', fontSize: '11px'})
    ], ui.Panel.Layout.flow('horizontal')));
  }
  function addClassEntry(color, text) {
    legendPanel.add(ui.Panel([
      ui.Label('', {backgroundColor: '#' + color, padding: '8px', margin: '0 6px 4px 0'}),
      ui.Label(text, {margin: '0 0 4px 0', fontSize: '11px'})
    ], ui.Panel.Layout.flow('horizontal')));
  }
  addColorbar('NDVI / NDMI (low - high)', ndviPal, 'low', 'high');
  addColorbar('RVI (low - high)', rviPal, '0.4', '0.9');
  addColorbar('Correlation r (select r layers)', corrPal, '-1', '+1');
  addColorbar('NDVI variability, CV', cvPal, '0', '0.4');
  legendPanel.add(ui.Label('Behaviour classes', {fontWeight: 'bold', fontSize: '12px', margin: '6px 0 2px 0'}));
  addClassEntry(clsPal[0], 'Consistent, high greenness');
  addClassEntry(clsPal[1], 'Consistent, low greenness');
  addClassEntry(clsPal[2], 'Moderately variable');
  addClassEntry(clsPal[3], 'Highly variable');
  addClassEntry(clsPal[4], 'Contrasting (greener in drier years)');
  Map.add(legendPanel);

  // Ward statistics
  var wardStack = meanImg.select(['ndvi', 'ndmi', 'savi', 'rvi', 'rain', 'tmax'])
    .addBands([ndviCV, rRainNdvi, rTmaxNdvi, rRainRvi, rRviNdvi, rTmaxNdmi]);

  wardStats = wardStack.reduceRegions({
    collection: wards,
    reducer: ee.Reducer.mean(),
    scale: SCALE,
    tileScale: TILE_SCALE
  }).map(function(f) { return ee.Feature(null, f.toDictionary()); });

  wardClass = cls.reduceRegions({
    collection: wards,
    reducer: ee.Reducer.mode(),
    scale: SCALE,
    tileScale: TILE_SCALE
  }).map(function(f) {
    return ee.Feature(null, {
      DISTRICT: f.get('DISTRICT'), WARD: f.get('WARD'), behaviour_class: f.get('mode')
    });
  });

  print('WARD STATISTICS:', wardStats);
  print('WARD BEHAVIOUR CLASS (1 consistent-high, 2 consistent-low, 3 moderate, 4 variable, 5 contrasting):', wardClass);
  print('WARDS WITH CONTRASTING BEHAVIOUR (negative rainfall-NDVI correlation):',
    wardStats.filter(ee.Filter.lt('r_rain_ndvi', 0)).aggregate_array('WARD'));
  print('WARDS WITH HIGHEST NDVI VARIABILITY:',
    wardStats.sort('ndvi_cv', false).limit(10));

  if (PRINT_CHARTS) {
    print('Ward NDVI variability',
      ui.Chart.feature.byFeature(wardStats.sort('ndvi_cv', false).limit(30), 'WARD', ['ndvi_cv'])
      .setChartType('ColumnChart')
      .setOptions({title: '30 wards with the highest inter-seasonal NDVI variability (CV)',
        vAxis: {title: 'CV of wet-season NDVI'}, hAxis: {slantedText: true, slantedTextAngle: 60}}));
    print('Ward correlation rainfall-NDVI',
      ui.Chart.feature.byFeature(wardStats.sort('r_rain_ndvi', false), 'WARD', ['r_rain_ndvi'])
      .setChartType('ColumnChart')
      .setOptions({title: 'Ward-level correlation between wet-season rainfall and NDVI',
        vAxis: {title: 'Pearson r', viewWindow: {min: -1, max: 1}},
        hAxis: {slantedText: true, slantedTextAngle: 60}}));
    print('Ward correlation Tmax-NDMI',
      ui.Chart.feature.byFeature(wardStats.sort('r_tmax_ndmi', false), 'WARD', ['r_tmax_ndmi'])
      .setChartType('ColumnChart')
      .setOptions({title: 'Ward-level correlation between wet-season Tmax and NDMI (strongly negative = heat/moisture stress)',
        vAxis: {title: 'Pearson r', viewWindow: {min: -1, max: 1}},
        hAxis: {slantedText: true, slantedTextAngle: 60}}));
    print('Ward correlation radar-optical',
      ui.Chart.feature.histogram(wardStats, 'r_rvi_ndvi', 12)
      .setOptions({title: 'Ward-level agreement between RVI (radar) and NDVI (optical), r',
        hAxis: {title: 'Pearson r'}, vAxis: {title: 'Number of wards'}}));
  }

  // ---- Raster exports ----
  if (EXPORTS) {
    var rasterExports = [
      ['Mean_wet_NDVI', meanImg.select('ndvi')],
      ['Mean_wet_RVI', meanImg.select('rvi')],
      ['NDVI_CV', ndviCV],
      ['r_rain_NDVI', rRainNdvi],
      ['r_tmax_NDVI', rTmaxNdvi],
      ['r_rain_RVI', rRainRvi],
      ['r_RVI_NDVI', rRviNdvi],
      ['r_tmax_NDMI', rTmaxNdmi],
      ['Behaviour_class', cls]
    ];
    rasterExports.forEach(function(p) {
      Export.image.toDrive({
        image: p[1].clip(studyArea).toFloat(),
        description: 'AGE418_17_' + p[0],
        folder: DRIVE_FOLDER,
        fileNamePrefix: p[0],
        region: studyArea,
        scale: SCALE,
        crs: 'EPSG:4326',
        maxPixels: 1e13
      });
    });
  }
}

// ============================================================================
// 11. EXPORT TABLES
// ============================================================================

if (EXPORTS) {

  function exportTable(fc, name, desc) {
    Export.table.toDrive({
      collection: fc, description: desc, folder: DRIVE_FOLDER,
      fileNamePrefix: name, fileFormat: 'CSV'
    });
  }

  exportTable(rawMonthly, 'Monthly_Integrated_Raw', 'AGE418_17_Monthly_Integrated_RAW');
  exportTable(zLag, 'Monthly_Integrated_Anomalies', 'AGE418_17_Monthly_Anomalies');
  exportTable(clim, 'Monthly_Climatology_2016_2025', 'AGE418_17_Climatology');
  exportTable(corrFC, 'Correlations_Anomalies_EffectiveN', 'AGE418_17_Correlations');
  exportTable(seasonRows, 'Seasonal_Integrated_Table', 'AGE418_17_Seasonal');
  exportTable(seasonCorr, 'Seasonal_Correlations', 'AGE418_17_Season_Correlations');
  if (RUN_REGRESSION) {
    exportTable(regressionRows, 'Regression_NDVI_Rain_Tmax', 'AGE418_17_Regression');
  }
  if (RUN_SPATIAL) {
    exportTable(wardStats, 'Ward_Statistics_Integrated', 'AGE418_17_Ward_Stats');
    exportTable(wardClass, 'Ward_Behaviour_Class', 'AGE418_17_Ward_Class');
  }

  // Save the heavy base table as an asset so later runs are fast
  if (PRECOMPUTED_ASSET === '') {
    Export.table.toAsset({
      collection: rawMonthly,
      description: 'AGE418_17_Monthly_Integrated_ASSET',
      assetId: ASSET_FOLDER + 'age418_monthly_integrated'
    });
  }
}

// ============================================================================
// 12. FINAL INFORMATION AND INTERPRETATION NOTES
// ============================================================================

print('====================================================');
print('AGE 418 - SECTION 1.7 INTEGRATED ASSESSMENT');
print('Study area: Kondoa and Bahi, Dodoma, Tanzania');
print('Period: January 2016 - September 2026');
print('Optical: Sentinel-2 L1C + Cloud Score+ (indices: NDVI, SAVI, EVI2, NDRE, NDMI, MSI)');
print('Radar: Sentinel-1 GRD IW, ' + ORBIT_PASS + ' (VV, VH, VH/VV, RVI)');
print('Rainfall: CHIRPS Daily | Temperature: ERA5-Land (K -> C)');
print('All statistics are averaged over ESA WorldCover cropland only');
print('====================================================');

print('INTERPRETATION NOTES:');
print('1. 2026 is incomplete (data end 30 September 2026).');
print('2. Anomalies use a 2016-2025 monthly baseline (only 10 values per calendar month).');
print('3. Significance uses effective sample size (temporal dependence); n_eff < n.');
print('4. Seasonal (n = 10 seasons) correlations are indicative only.');
print('5. Regression coefficients are associations, not causal effects.');
print('6. Satellite stress indicators are indirect; they are not field measurements of wilting.');
print('7. NDWI/MNDWI are surface-water indices and are NOT used as vegetation-moisture indicators.');
print('8. CHIRPS (~5.6 km) and ERA5-Land (~11 km) are coarse relative to field size.');
print('9. Validate with field observations and station data before management decisions.');
print('SCRIPT INITIALIZATION COMPLETE.');
