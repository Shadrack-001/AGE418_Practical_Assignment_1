/*******************************************************************************
 * AGE 418 - RAINFALL AND TEMPERATURE VARIABILITY ANALYSIS
 * Study area: Kondoa and Bahi Districts, Dodoma Region, Tanzania
 *
 * GOOGLE EARTH ENGINE PROJECT: master-gee
 * WARD ASSET: projects/master-gee/assets/tz_wards_2022_gee
 *
 * ANALYSIS PERIOD: January 2016 - September 2026
 *
 * DATASETS:
 * 1. CHIRPS Daily V2 - rainfall (mm/day)
 * 2. ERA5-Land Daily Aggregated - 2m temperature (Kelvin -> Celsius)
 * 3. MODIS MOD13Q1 - NDVI vegetation response
 *
 * ANALYSES:
 * - Monthly, seasonal and annual rainfall
 * - Seasonal rainfall totals and anomalies
 * - Monthly, seasonal and annual temperature
 * - Annual rainfall and temperature anomalies
 * - Rainfall onset and cessation estimates
 * - Dry-spell duration and frequency
 * - Spatial rainfall and temperature distribution
 * - Kondoa vs Bahi comparison
 * - Climate and vegetation (NDVI) relationships
 *
 * SEASONS:
 * Wet season: November-April
 * Dry season: May-October
 *
 * NOTE:
 * 2026 is incomplete. CHIRPS analysis ends on 30 September 2026.
 ******************************************************************************/

// ============================================================================
// 1. SETTINGS
// ============================================================================

var PROJECT = 'ultra-reflector-516009-c6';

var NATIONAL_WARDS =
  'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';

var DRIVE_FOLDER = 'AGE418_Climate_Variability';

var START = '2016-01-01';
var END = '2026-10-01'; // Exclusive: includes data through 30 September 2026.

var FIRST_YEAR = 2016;
var LAST_YEAR = 2026;
var BASELINE_END_YEAR = 2025;

var INCLUDE_KONDOA_TOWN_COUNCIL = true;

var RAIN_THRESHOLD = 1.0;       // Dry day: rainfall below 1 mm/day.
var MIN_DRY_DAYS = 7;           // Qualifying dry spell.
var ONSET_RAIN_THRESHOLD = 50;  // Monthly rainfall threshold in mm.
var ONSET_FOLLOWING_THRESHOLD = 30;
var CESSATION_RAIN_THRESHOLD = 30;

var RAIN_SCALE = 5566;
var TEMP_SCALE = 11132;
var NDVI_SCALE = 500;

var RUN_DRY_SPELL = true;
var EXPORT_RASTERS = true;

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
  wards = wards.filter(
    ee.Filter.stringContains('COUNCIL', 'Mji').not()
  );
}

var districts = ee.FeatureCollection(
  DISTRICT_NAMES.map(function(name) {
    var geometry = wards
      .filter(ee.Filter.eq('DISTRICT', name))
      .geometry()
      .dissolve(1);

    return ee.Feature(geometry, {
      DISTRICT: name
    });
  })
);

var studyArea = districts.geometry();

Map.centerObject(districts, 8);
Map.setOptions('SATELLITE');

Map.addLayer(
  ee.Image().byte().paint(districts, 1, 3),
  {palette: ['yellow']},
  'District boundaries'
);

Map.addLayer(
  ee.Image().byte().paint(wards, 1, 1),
  {palette: ['white']},
  'Ward boundaries',
  false
);

print('STUDY AREA:', districts);
print('NUMBER OF WARDS:', wards.size());

// ============================================================================
// 3. LOAD CHIRPS RAINFALL DATA
// ============================================================================

var chirps = ee.ImageCollection('UCSB-CHG/CHIRPS/DAILY')
  .filterDate(START, END)
  .filterBounds(studyArea)
  .select('precipitation');

print('CHIRPS DAILY IMAGE COUNT:', chirps.size());

print('FIRST CHIRPS DATE:',
  ee.Date(chirps.first().get('system:time_start'))
    .format('YYYY-MM-dd'));

print('LAST CHIRPS DATE:',
  ee.Date(
    chirps.sort('system:time_start', false)
      .first()
      .get('system:time_start')
  ).format('YYYY-MM-dd'));

// ============================================================================
// 4. LOAD ERA5-LAND TEMPERATURE DATA
// ============================================================================

var era5 = ee.ImageCollection('ECMWF/ERA5_LAND/DAILY_AGGR')
  .filterDate(START, END)
  .filterBounds(studyArea);

print('ERA5-LAND IMAGE COUNT:', era5.size());

// Convert Kelvin to Celsius.
var era5Mean = era5.map(function(image) {
  return image.select('temperature_2m')
    .subtract(273.15)
    .rename('tmean_c')
    .copyProperties(image, ['system:time_start']);
});

var era5Maximum = era5.map(function(image) {
  return image.select('temperature_2m_max')
    .subtract(273.15)
    .rename('tmax_c')
    .copyProperties(image, ['system:time_start']);
});

var era5Minimum = era5.map(function(image) {
  return image.select('temperature_2m_min')
    .subtract(273.15)
    .rename('tmin_c')
    .copyProperties(image, ['system:time_start']);
});

// ============================================================================
// 5. MONTHLY RAINFALL AND TEMPERATURE
// ============================================================================

var startDate = ee.Date(START);
var endDate = ee.Date(END);

var numberOfMonths = endDate
  .difference(startDate, 'month')
  .toInt();

var monthOffsets = ee.List.sequence(
  0, numberOfMonths.subtract(1)
);

var monthlyRows = ee.FeatureCollection(
  monthOffsets.map(function(offset) {

    var date = startDate.advance(offset, 'month');
    var nextDate = date.advance(1, 'month');

    var rainfall = chirps
      .filterDate(date, nextDate)
      .sum()
      .rename('rain_mm');

    var tmean = era5Mean
      .filterDate(date, nextDate)
      .mean()
      .rename('tmean_c');

    var tmax = era5Maximum
      .filterDate(date, nextDate)
      .mean()
      .rename('tmax_c');

    var tmin = era5Minimum
      .filterDate(date, nextDate)
      .mean()
      .rename('tmin_c');

    var climateImage = rainfall
      .addBands(tmean)
      .addBands(tmax)
      .addBands(tmin);

    var rows = climateImage.reduceRegions({
      collection: districts,
      reducer: ee.Reducer.mean(),
      scale: TEMP_SCALE,
      tileScale: 4
    });

    return rows.map(function(f) {
      return f.set({
        year: date.get('year'),
        month: date.get('month'),
        month_label: date.format('YYYY-MM'),
        date_millis: date.millis()
      });
    });
  })
).flatten();

print('MONTHLY CLIMATE TABLE:', monthlyRows.limit(20));

// Monthly rainfall chart.
print('MONTHLY RAINFALL:',
  ui.Chart.feature.groups(
    monthlyRows, 'month_label', 'rain_mm', 'DISTRICT'
  ).setChartType('LineChart').setOptions({
    title: 'Monthly Rainfall Distribution: Kondoa and Bahi',
    hAxis: {
      title: 'Month',
      slantedText: true,
      slantedTextAngle: 60
    },
    vAxis: {title: 'Rainfall (mm)'},
    lineWidth: 2,
    pointSize: 2
  })
);

// Monthly mean temperature chart.
print('MONTHLY MEAN TEMPERATURE:',
  ui.Chart.feature.groups(
    monthlyRows, 'month_label', 'tmean_c', 'DISTRICT'
  ).setChartType('LineChart').setOptions({
    title: 'Monthly Mean Temperature',
    hAxis: {
      title: 'Month',
      slantedText: true,
      slantedTextAngle: 60
    },
    vAxis: {title: 'Temperature (°C)'},
    lineWidth: 2
  })
);

// Monthly maximum temperature chart.
print('MONTHLY MAXIMUM TEMPERATURE:',
  ui.Chart.feature.groups(
    monthlyRows, 'month_label', 'tmax_c', 'DISTRICT'
  ).setChartType('LineChart').setOptions({
    title: 'Monthly Mean Daily Maximum Temperature',
    hAxis: {title: 'Month', slantedText: true},
    vAxis: {title: 'Temperature (°C)'}
  })
);

// Monthly minimum temperature chart.
print('MONTHLY MINIMUM TEMPERATURE:',
  ui.Chart.feature.groups(
    monthlyRows, 'month_label', 'tmin_c', 'DISTRICT'
  ).setChartType('LineChart').setOptions({
    title: 'Monthly Mean Daily Minimum Temperature',
    hAxis: {title: 'Month', slantedText: true},
    vAxis: {title: 'Temperature (°C)'}
  })
);

// ============================================================================
// 6. ANNUAL RAINFALL AND TEMPERATURE
// ============================================================================

var years = ee.List.sequence(FIRST_YEAR, LAST_YEAR);

var annualRowsRaw = ee.FeatureCollection(
  years.map(function(year) {

    var start = ee.Date.fromYMD(year, 1, 1);
    var normalEnd = start.advance(1, 'year');

    // Limit the last year to the actual analysis end date.
    var effectiveEnd = ee.Date(
      ee.Number(normalEnd.millis())
        .min(endDate.millis())
    );

    var rainfall = chirps
      .filterDate(start, effectiveEnd)
      .sum()
      .rename('rain_mm');

    var tmean = era5Mean
      .filterDate(start, effectiveEnd)
      .mean()
      .rename('tmean_c');

    var tmax = era5Maximum
      .filterDate(start, effectiveEnd)
      .mean()
      .rename('tmax_c');

    var tmin = era5Minimum
      .filterDate(start, effectiveEnd)
      .mean()
      .rename('tmin_c');

    var image = rainfall
      .addBands(tmean)
      .addBands(tmax)
      .addBands(tmin);

    return image.reduceRegions({
      collection: districts,
      reducer: ee.Reducer.mean(),
      scale: TEMP_SCALE,
      tileScale: 4
    }).map(function(f) {
      return f.set({
        year: year,
        complete_year: ee.Number(year).lt(LAST_YEAR)
      });
    });
  })
).flatten();

// Calculate anomalies using the complete 2016-2025 baseline.
var annualRows = annualRowsRaw.map(function(f) {

  var districtName = f.get('DISTRICT');

  var baseline = annualRowsRaw
    .filter(ee.Filter.eq('DISTRICT', districtName))
    .filter(ee.Filter.lte('year', BASELINE_END_YEAR));

  var meanRain = baseline.aggregate_mean('rain_mm');
  var meanTemp = baseline.aggregate_mean('tmean_c');

  return f.set({
    rain_anomaly_mm:
      ee.Number(f.get('rain_mm')).subtract(meanRain),

    temp_anomaly_c:
      ee.Number(f.get('tmean_c')).subtract(meanTemp)
  });
});

print('ANNUAL CLIMATE STATISTICS:', annualRows);

print('ANNUAL RAINFALL TOTALS:',
  ui.Chart.feature.groups(
    annualRows, 'year', 'rain_mm', 'DISTRICT'
  ).setChartType('ColumnChart').setOptions({
    title: 'Annual Rainfall: Kondoa and Bahi',
    hAxis: {title: 'Year'},
    vAxis: {title: 'Rainfall (mm)'}
  })
);

print('ANNUAL RAINFALL ANOMALIES:',
  ui.Chart.feature.groups(
    annualRows, 'year', 'rain_anomaly_mm', 'DISTRICT'
  ).setChartType('ColumnChart').setOptions({
    title: 'Annual Rainfall Anomalies (2016-2025 baseline)',
    hAxis: {title: 'Year'},
    vAxis: {title: 'Rainfall anomaly (mm)'}
  })
);

print('ANNUAL MEAN TEMPERATURE:',
  ui.Chart.feature.groups(
    annualRows, 'year', 'tmean_c', 'DISTRICT'
  ).setChartType('LineChart').setOptions({
    title: 'Annual Mean Temperature',
    hAxis: {title: 'Year'},
    vAxis: {title: 'Temperature (°C)'},
    lineWidth: 3,
    pointSize: 5
  })
);

print('ANNUAL TEMPERATURE ANOMALIES:',
  ui.Chart.feature.groups(
    annualRows, 'year', 'temp_anomaly_c', 'DISTRICT'
  ).setChartType('ColumnChart').setOptions({
    title: 'Annual Temperature Anomalies (2016-2025 baseline)',
    hAxis: {title: 'Year'},
    vAxis: {title: 'Temperature anomaly (°C)'}
  })
);

// ============================================================================
// 7. SEASONAL RAINFALL AND TEMPERATURE
// ============================================================================

// Wet season: November-April.
// The season is named after the year in which it ends.
// Example: 2020 wet season = November 2019 to April 2020.
//
// Dry season: May-October of the same year.

function createSeasonRows(year, seasonName, start, end) {

  var rainfall = chirps
    .filterDate(start, end)
    .sum()
    .rename('rain_mm');

  var tmean = era5Mean
    .filterDate(start, end)
    .mean()
    .rename('tmean_c');

  var tmax = era5Maximum
    .filterDate(start, end)
    .mean()
    .rename('tmax_c');

  var tmin = era5Minimum
    .filterDate(start, end)
    .mean()
    .rename('tmin_c');

  var image = rainfall
    .addBands(tmean)
    .addBands(tmax)
    .addBands(tmin);

  return image.reduceRegions({
    collection: districts,
    reducer: ee.Reducer.mean(),
    scale: TEMP_SCALE,
    tileScale: 4
  }).map(function(f) {
    return f.set({
      year: year,
      season: seasonName,
      season_start: start.format('YYYY-MM-dd'),
      season_end: end.format('YYYY-MM-dd'),
      complete_season: end.millis().lte(endDate.millis())
    });
  });
}

// Wet seasons ending in 2017-2026.
var wetSeasonRows = ee.FeatureCollection(
  ee.List.sequence(2017, LAST_YEAR).map(function(year) {

    var start = ee.Date.fromYMD(
      ee.Number(year).subtract(1), 11, 1
    );

    var end = ee.Date.fromYMD(year, 5, 1);

    return createSeasonRows(
      year, 'Wet_Nov_Apr', start, end
    );
  })
).flatten();

// Dry seasons 2016-2026.
// Corrected end date: 1 November includes the whole month of October.
var drySeasonRows = ee.FeatureCollection(
  years.map(function(year) {

    var start = ee.Date.fromYMD(year, 5, 1);
    var end = ee.Date.fromYMD(year, 11, 1);

    return createSeasonRows(
      year, 'Dry_May_Oct', start, end
    );
  })
).flatten();

var seasonalRowsRaw = wetSeasonRows.merge(drySeasonRows);

// Seasonal anomalies, calculated separately for each season type.
var seasonalRows = seasonalRowsRaw.map(function(f) {

  var districtName = f.get('DISTRICT');
  var seasonName = f.get('season');

  var baseline = seasonalRowsRaw
    .filter(ee.Filter.eq('DISTRICT', districtName))
    .filter(ee.Filter.eq('season', seasonName))
    .filter(ee.Filter.lte('year', BASELINE_END_YEAR));

  var meanRain = baseline.aggregate_mean('rain_mm');
  var meanTemp = baseline.aggregate_mean('tmean_c');

  return f.set({
    rain_anomaly_mm:
      ee.Number(f.get('rain_mm')).subtract(meanRain),

    temp_anomaly_c:
      ee.Number(f.get('tmean_c')).subtract(meanTemp)
  });
});

print('SEASONAL CLIMATE TABLE:', seasonalRows);

// Separate wet-season rainfall chart.
print('WET SEASON RAINFALL:',
  ui.Chart.feature.groups(
    seasonalRows.filter(
      ee.Filter.eq('season', 'Wet_Nov_Apr')
    ),
    'year',
    'rain_mm',
    'DISTRICT'
  ).setChartType('ColumnChart').setOptions({
    title: 'Wet Season Rainfall (November-April)',
    hAxis: {title: 'Season year'},
    vAxis: {title: 'Rainfall (mm)'}
  })
);

// Separate dry-season rainfall chart.
print('DRY SEASON RAINFALL:',
  ui.Chart.feature.groups(
    seasonalRows.filter(
      ee.Filter.eq('season', 'Dry_May_Oct')
    ),
    'year',
    'rain_mm',
    'DISTRICT'
  ).setChartType('ColumnChart').setOptions({
    title: 'Dry Season Rainfall (May-October)',
    hAxis: {title: 'Year'},
    vAxis: {title: 'Rainfall (mm)'}
  })
);

// Wet-season rainfall anomaly.
print('WET SEASON RAINFALL ANOMALIES:',
  ui.Chart.feature.groups(
    seasonalRows.filter(
      ee.Filter.eq('season', 'Wet_Nov_Apr')
    ),
    'year',
    'rain_anomaly_mm',
    'DISTRICT'
  ).setChartType('ColumnChart').setOptions({
    title: 'Wet Season Rainfall Anomalies',
    hAxis: {title: 'Season year'},
    vAxis: {title: 'Rainfall anomaly (mm)'}
  })
);

// Dry-season rainfall anomaly.
print('DRY SEASON RAINFALL ANOMALIES:',
  ui.Chart.feature.groups(
    seasonalRows.filter(
      ee.Filter.eq('season', 'Dry_May_Oct')
    ),
    'year',
    'rain_anomaly_mm',
    'DISTRICT'
  ).setChartType('ColumnChart').setOptions({
    title: 'Dry Season Rainfall Anomalies',
    hAxis: {title: 'Year'},
    vAxis: {title: 'Rainfall anomaly (mm)'}
  })
);

// Seasonal mean temperature.
print('SEASONAL TEMPERATURE:',
  ui.Chart.feature.groups(
    seasonalRows,
    'year',
    'tmean_c',
    'DISTRICT'
  ).setChartType('LineChart').setOptions({
    title: 'Seasonal Mean Temperature',
    hAxis: {title: 'Season year'},
    vAxis: {title: 'Temperature (°C)'}
  })
);

// ============================================================================
// 8. RAINFALL ONSET AND CESSATION
// ============================================================================

// Monthly-threshold estimate.
//
// Onset:
// First month from October to January with >= 50 mm rainfall,
// followed by a month with >= 30 mm rainfall.
//
// Cessation:
// Last month from February to May with >= 30 mm rainfall,
// followed by a month with < 30 mm rainfall.
//
// These are monthly estimates, not exact daily onset dates.

function getMonthlyRain(districtName, date) {

  var matching = monthlyRows
    .filter(ee.Filter.eq('DISTRICT', districtName))
    .filter(ee.Filter.eq('year', date.get('year')))
    .filter(ee.Filter.eq('month', date.get('month')));

  return ee.Number(ee.Algorithms.If(
    matching.size().gt(0),
    ee.Feature(matching.first()).get('rain_mm'),
    -999
  ));
}

function onsetCessationForDistrict(districtName, seasonYear) {

  var year = ee.Number(seasonYear);

  // Onset candidates: October of previous year to January.
  var onsetCandidates = ee.FeatureCollection(
    ee.List.sequence(0, 3).map(function(index) {

      var date = ee.Date.fromYMD(
        year.subtract(1), 10, 1
      ).advance(index, 'month');

      var followingDate = date.advance(1, 'month');

      var currentRain = getMonthlyRain(
        districtName, date
      );

      var nextRain = getMonthlyRain(
        districtName, followingDate
      );

      return ee.Feature(null, {
        candidate_ms: date.millis(),
        rainfall_mm: currentRain,
        following_rain_mm: nextRain,
        qualifies: currentRain.gte(ONSET_RAIN_THRESHOLD)
          .and(nextRain.gte(ONSET_FOLLOWING_THRESHOLD))
      });
    })
  );

  var validOnsets = onsetCandidates
    .filter(ee.Filter.eq('qualifies', true))
    .sort('candidate_ms');

  // Cessation candidates: February-May.
  var cessationCandidates = ee.FeatureCollection(
    ee.List.sequence(0, 3).map(function(index) {

      var date = ee.Date.fromYMD(year, 2, 1)
        .advance(index, 'month');

      var followingDate = date.advance(1, 'month');

      var currentRain = getMonthlyRain(
        districtName, date
      );

      var nextRain = getMonthlyRain(
        districtName, followingDate
      );

      return ee.Feature(null, {
        candidate_ms: date.millis(),
        rainfall_mm: currentRain,
        following_rain_mm: nextRain,
        qualifies: currentRain.gte(CESSATION_RAIN_THRESHOLD)
          .and(nextRain.lt(CESSATION_RAIN_THRESHOLD))
      });
    })
  );

  var validCessations = cessationCandidates
    .filter(ee.Filter.eq('qualifies', true))
    .sort('candidate_ms', false);

  var onsetText = ee.Algorithms.If(
    validOnsets.size().gt(0),
    ee.Date(
      ee.Feature(validOnsets.first()).get('candidate_ms')
    ).format('YYYY-MM'),
    'Not detected'
  );

  var cessationText = ee.Algorithms.If(
    validCessations.size().gt(0),
    ee.Date(
      ee.Feature(validCessations.first()).get('candidate_ms')
    ).format('YYYY-MM'),
    'Not detected'
  );

  return ee.Feature(null, {
    DISTRICT: districtName,
    season_year: year,
    estimated_onset_month: onsetText,
    estimated_cessation_month: cessationText,
    onset_threshold_mm: ONSET_RAIN_THRESHOLD,
    onset_following_threshold_mm: ONSET_FOLLOWING_THRESHOLD,
    cessation_threshold_mm: CESSATION_RAIN_THRESHOLD,
    method: 'Monthly rainfall threshold method'
  });
}

var onsetRows = ee.FeatureCollection(
  ee.List.sequence(2017, LAST_YEAR).map(function(year) {

    return ee.FeatureCollection(
      DISTRICT_NAMES.map(function(name) {
        return onsetCessationForDistrict(name, year);
      })
    );
  })
).flatten();

print('RAINFALL ONSET AND CESSATION:', onsetRows);

// ============================================================================
// 9. DRY-SPELL DURATION AND FREQUENCY
// ============================================================================

// Dry day = daily rainfall below 1 mm.
// Qualifying dry spell = at least 7 consecutive dry days.
// Calculated for each November-April wet season.
//
// Output:
// - Maximum dry-spell duration (days), averaged across district pixels.
// - Number of qualifying dry spells, averaged across district pixels.

function calculateDrySpell(year) {

  var start = ee.Date.fromYMD(
    ee.Number(year).subtract(1), 11, 1
  );

  var end = ee.Date.fromYMD(year, 5, 1);

  var daily = chirps
    .filterDate(start, end)
    .sort('system:time_start');

  var initial = ee.Image.constant([0, 0, 0])
    .rename(['run', 'max_run', 'spell_count'])
    .clip(studyArea)
    .toInt16();

  var finalState = ee.Image(
    daily.iterate(function(image, previous) {

      image = ee.Image(image);
      previous = ee.Image(previous);

      var dry = image
        .select('precipitation')
        .lt(RAIN_THRESHOLD)
        .unmask(0);

      var previousRun = previous.select('run');

      var currentRun = previousRun
        .add(1)
        .where(dry.not(), 0);

      var maximumRun = previous
        .select('max_run')
        .max(currentRun);

      var endedSpell = dry.not().and(
        previousRun.gte(MIN_DRY_DAYS)
      );

      var spellCount = previous
        .select('spell_count')
        .add(endedSpell);

      return ee.Image.cat([
        currentRun.rename('run'),
        maximumRun.rename('max_run'),
        spellCount.rename('spell_count')
      ]).toInt16();

    }, initial)
  );

  // Count a qualifying spell that continues to the final day.
  var finalSpellCount = finalState
    .select('spell_count')
    .add(finalState.select('run').gte(MIN_DRY_DAYS))
    .rename('dry_spells_7days');

  var result = finalState
    .select('max_run')
    .rename('max_dry_spell_days')
    .addBands(finalSpellCount);

  return result.reduceRegions({
    collection: districts,
    reducer: ee.Reducer.mean(),
    scale: RAIN_SCALE,
    tileScale: 4
  }).map(function(f) {
    return f.set({
      year: year,
      season: 'Wet_Nov_Apr',
      dry_day_threshold_mm: RAIN_THRESHOLD,
      minimum_dry_spell_days: MIN_DRY_DAYS
    });
  });
}

var drySpellRows = ee.FeatureCollection([]);

if (RUN_DRY_SPELL) {

  drySpellRows = ee.FeatureCollection(
    ee.List.sequence(2017, LAST_YEAR).map(function(year) {
      return calculateDrySpell(year);
    })
  ).flatten();

  print('DRY-SPELL STATISTICS:', drySpellRows);

  print('MAXIMUM DRY-SPELL DURATION:',
    ui.Chart.feature.groups(
      drySpellRows,
      'year',
      'max_dry_spell_days',
      'DISTRICT'
    ).setChartType('LineChart').setOptions({
      title: 'Mean Maximum Dry-Spell Duration',
      hAxis: {title: 'Year'},
      vAxis: {title: 'Duration (days)'}
    })
  );

  print('DRY-SPELL FREQUENCY:',
    ui.Chart.feature.groups(
      drySpellRows,
      'year',
      'dry_spells_7days',
      'DISTRICT'
    ).setChartType('ColumnChart').setOptions({
      title: 'Mean Frequency of Dry Spells >= 7 Days',
      hAxis: {title: 'Year'},
      vAxis: {title: 'Number of dry spells'}
    })
  );

} else {
  print('Dry-spell analysis disabled.');
}

// ============================================================================
// 10. VEGETATION DEVELOPMENT: MODIS NDVI
// ============================================================================

// MODIS NDVI scale factor = 0.0001.
// SummaryQA <= 1 retains good and marginal quality observations.

var modis = ee.ImageCollection('MODIS/061/MOD13Q1')
  .filterDate(START, END)
  .filterBounds(studyArea)
  .map(function(image) {

    var ndvi = image.select('NDVI')
      .multiply(0.0001)
      .rename('ndvi');

    var quality = image.select('SummaryQA').lte(1);

    return ndvi.updateMask(quality)
      .copyProperties(image, ['system:time_start']);
  });

var monthlyNDVIRows = ee.FeatureCollection(
  monthOffsets.map(function(offset) {

    var date = startDate.advance(offset, 'month');
    var nextDate = date.advance(1, 'month');

    var ndviImage = modis
      .filterDate(date, nextDate)
      .mean()
      .rename('ndvi');

    var rows = ndviImage.reduceRegions({
      collection: districts,
      reducer: ee.Reducer.mean(),
      scale: NDVI_SCALE,
      tileScale: 4
    });

    return rows.map(function(f) {
      return f.set({
        year: date.get('year'),
        month: date.get('month'),
        month_label: date.format('YYYY-MM')
      });
    });
  })
).flatten();

print('MONTHLY MODIS NDVI:', monthlyNDVIRows.limit(20));

print('MONTHLY VEGETATION DEVELOPMENT:',
  ui.Chart.feature.groups(
    monthlyNDVIRows,
    'month_label',
    'ndvi',
    'DISTRICT'
  ).setChartType('LineChart').setOptions({
    title: 'Monthly Vegetation Development (MODIS NDVI)',
    hAxis: {
      title: 'Month',
      slantedText: true,
      slantedTextAngle: 60
    },
    vAxis: {
      title: 'NDVI',
      viewWindow: {min: 0, max: 1}
    },
    lineWidth: 2,
    pointSize: 2
  })
);

// ============================================================================
// 11. CLIMATE AND VEGETATION RELATIONSHIP
// ============================================================================

// Match monthly climate and NDVI records by district, year and month.

var climateJoin = ee.Join.inner().apply({
  primary: monthlyRows,
  secondary: monthlyNDVIRows,
  condition: ee.Filter.and(
    ee.Filter.equals({
      leftField: 'DISTRICT',
      rightField: 'DISTRICT'
    }),
    ee.Filter.equals({
      leftField: 'year',
      rightField: 'year'
    }),
    ee.Filter.equals({
      leftField: 'month',
      rightField: 'month'
    })
  )
});

var climateVegetationRows = ee.FeatureCollection(
  climateJoin.map(function(pair) {

    var climate = ee.Feature(pair.get('primary'));
    var vegetation = ee.Feature(pair.get('secondary'));

    return climate.set({
      ndvi: vegetation.get('ndvi')
    });
  })
).filter(
  ee.Filter.notNull(['rain_mm', 'tmean_c', 'ndvi'])
);

print('CLIMATE-VEGETATION MATCHED DATA:',
  climateVegetationRows.limit(20)
);

// Pearson correlations for each district.
var correlationRows = ee.FeatureCollection(
  DISTRICT_NAMES.map(function(name) {

    var subset = climateVegetationRows
      .filter(ee.Filter.eq('DISTRICT', name))
      .filter(ee.Filter.lte('year', BASELINE_END_YEAR));

    var rainCorrelation = subset.reduceColumns({
      reducer: ee.Reducer.pearsonsCorrelation(),
      selectors: ['rain_mm', 'ndvi']
    });

    var tempCorrelation = subset.reduceColumns({
      reducer: ee.Reducer.pearsonsCorrelation(),
      selectors: ['tmean_c', 'ndvi']
    });

    return ee.Feature(null, {
      DISTRICT: name,
      rainfall_NDVI_correlation:
        rainCorrelation.get('correlation'),
      rainfall_NDVI_p_value:
        rainCorrelation.get('p-value'),
      temperature_NDVI_correlation:
        tempCorrelation.get('correlation'),
      temperature_NDVI_p_value:
        tempCorrelation.get('p-value'),
      observations: subset.size()
    });
  })
);

print('CLIMATE-VEGETATION CORRELATIONS:', correlationRows);

// Scatter plots for Kondoa and Bahi.
DISTRICT_NAMES.forEach(function(name) {

  var subset = climateVegetationRows
    .filter(ee.Filter.eq('DISTRICT', name))
    .filter(ee.Filter.lte('year', BASELINE_END_YEAR));

  print(name + ': RAINFALL VS NDVI',
    ui.Chart.feature.byFeature(
      subset, 'rain_mm', ['ndvi']
    ).setChartType('ScatterChart').setOptions({
      title: name + ': Monthly Rainfall vs NDVI',
      hAxis: {title: 'Rainfall (mm)'},
      vAxis: {title: 'NDVI'},
      pointSize: 3,
      trendlines: {
        0: {showR2: true, visibleInLegend: true}
      }
    })
  );

  print(name + ': TEMPERATURE VS NDVI',
    ui.Chart.feature.byFeature(
      subset, 'tmean_c', ['ndvi']
    ).setChartType('ScatterChart').setOptions({
      title: name + ': Mean Temperature vs NDVI',
      hAxis: {title: 'Temperature (°C)'},
      vAxis: {title: 'NDVI'},
      pointSize: 3,
      trendlines: {
        0: {showR2: true, visibleInLegend: true}
      }
    })
  );
});

// ============================================================================
// 12. SPATIAL DISTRIBUTION OF RAINFALL AND TEMPERATURE
// ============================================================================

// Long-term mean annual rainfall: complete years 2016-2025.

var baselineYears = ee.List.sequence(
  FIRST_YEAR, BASELINE_END_YEAR
);

var annualRainImages = ee.ImageCollection.fromImages(
  baselineYears.map(function(year) {

    var start = ee.Date.fromYMD(year, 1, 1);
    var end = start.advance(1, 'year');

    return chirps
      .filterDate(start, end)
      .sum()
      .rename('annual_rainfall_mm')
      .set('year', year);
  })
);

var meanAnnualRainfall = annualRainImages
  .mean()
  .clip(studyArea);

// Long-term mean temperature, 2016-2025.
var meanAnnualTemperature = era5Mean
  .filterDate('2016-01-01', '2026-01-01')
  .mean()
  .rename('mean_temperature_c')
  .clip(studyArea);

// Mean wet-season rainfall per wet season, 2017-2026.
var wetSeasonRainImages = ee.ImageCollection.fromImages(
  ee.List.sequence(2017, 2026).map(function(year) {

    var start = ee.Date.fromYMD(
      ee.Number(year).subtract(1), 11, 1
    );

    var end = ee.Date.fromYMD(year, 5, 1);

    return chirps
      .filterDate(start, end)
      .sum()
      .rename('wet_rain_mm')
      .set('year', year);
  })
);

var meanWetSeasonRainfall = wetSeasonRainImages
  .mean()
  .clip(studyArea);

var rainfallVis = {
  min: 300,
  max: 1000,
  palette: [
    'fff7bc', 'fec44f', 'd95f0e', '993404', '2b8cbe'
  ]
};

var temperatureVis = {
  min: 18,
  max: 32,
  palette: [
    '313695', '74add1', 'ffffbf', 'fdae61', 'a50026'
  ]
};

Map.addLayer(
  meanAnnualRainfall,
  rainfallVis,
  'Mean annual rainfall 2016-2025'
);

Map.addLayer(
  meanAnnualTemperature,
  temperatureVis,
  'Mean annual temperature 2016-2025',
  false
);

Map.addLayer(
  meanWetSeasonRainfall,
  {
    min: 100,
    max: 700,
    palette: ['ffffcc', 'a1dab4', '41b6c4', '225ea8']
  },
  'Mean wet-season rainfall',
  false
);

print('MEAN ANNUAL RAINFALL MAP:', meanAnnualRainfall);
print('MEAN ANNUAL TEMPERATURE MAP:', meanAnnualTemperature);
print('MEAN WET-SEASON RAINFALL MAP:', meanWetSeasonRainfall);

// ============================================================================
// 13. EXPORT TABLES TO GOOGLE DRIVE
// ============================================================================

Export.table.toDrive({
  collection: monthlyRows,
  description: 'AGE418_Monthly_Climate_2016_2026',
  folder: DRIVE_FOLDER,
  fileNamePrefix: 'Monthly_Rainfall_Temperature',
  fileFormat: 'CSV'
});

Export.table.toDrive({
  collection: annualRows,
  description: 'AGE418_Annual_Climate_2016_2026',
  folder: DRIVE_FOLDER,
  fileNamePrefix: 'Annual_Rainfall_Temperature_Anomalies',
  fileFormat: 'CSV'
});

Export.table.toDrive({
  collection: seasonalRows,
  description: 'AGE418_Seasonal_Climate_2016_2026',
  folder: DRIVE_FOLDER,
  fileNamePrefix: 'Seasonal_Rainfall_Temperature_Anomalies',
  fileFormat: 'CSV'
});

Export.table.toDrive({
  collection: onsetRows,
  description: 'AGE418_Rainfall_Onset_Cessation',
  folder: DRIVE_FOLDER,
  fileNamePrefix: 'Rainfall_Onset_Cessation',
  fileFormat: 'CSV'
});

Export.table.toDrive({
  collection: monthlyNDVIRows,
  description: 'AGE418_Monthly_MODIS_NDVI',
  folder: DRIVE_FOLDER,
  fileNamePrefix: 'Monthly_MODIS_NDVI',
  fileFormat: 'CSV'
});

Export.table.toDrive({
  collection: climateVegetationRows,
  description: 'AGE418_Climate_Vegetation_Relationship',
  folder: DRIVE_FOLDER,
  fileNamePrefix: 'Climate_Vegetation_Matched_Data',
  fileFormat: 'CSV'
});

Export.table.toDrive({
  collection: correlationRows,
  description: 'AGE418_Climate_NDVI_Correlations',
  folder: DRIVE_FOLDER,
  fileNamePrefix: 'Climate_NDVI_Correlations',
  fileFormat: 'CSV'
});

if (RUN_DRY_SPELL) {
  Export.table.toDrive({
    collection: drySpellRows,
    description: 'AGE418_Dry_Spell_Statistics',
    folder: DRIVE_FOLDER,
    fileNamePrefix: 'Wet_Season_Dry_Spell_Statistics',
    fileFormat: 'CSV'
  });
}

// ============================================================================
// 14. EXPORT SPATIAL RASTERS
// ============================================================================

if (EXPORT_RASTERS) {

  Export.image.toDrive({
    image: meanAnnualRainfall,
    description: 'AGE418_Mean_Annual_Rainfall_2016_2025',
    folder: DRIVE_FOLDER,
    fileNamePrefix: 'Mean_Annual_Rainfall_2016_2025',
    region: studyArea,
    scale: RAIN_SCALE,
    maxPixels: 1e13
  });

  Export.image.toDrive({
    image: meanAnnualTemperature,
    description: 'AGE418_Mean_Annual_Temperature_2016_2025',
    folder: DRIVE_FOLDER,
    fileNamePrefix: 'Mean_Annual_Temperature_2016_2025',
    region: studyArea,
    scale: TEMP_SCALE,
    maxPixels: 1e13
  });

  Export.image.toDrive({
    image: meanWetSeasonRainfall,
    description: 'AGE418_Mean_Wet_Season_Rainfall',
    folder: DRIVE_FOLDER,
    fileNamePrefix: 'Mean_Wet_Season_Rainfall',
    region: studyArea,
    scale: RAIN_SCALE,
    maxPixels: 1e13
  });
}

// ============================================================================
// 15. FINAL INFORMATION
// ============================================================================

print('====================================================');
print('AGE 418 - CLIMATE VARIABILITY ANALYSIS');
print('Study area: Kondoa and Bahi, Dodoma, Tanzania');
print('Cloud project: ' + PROJECT);
print('Period: January 2016 - September 2026');
print('Rainfall: CHIRPS Daily V2');
print('Temperature: ERA5-Land Daily Aggregated');
print('Vegetation: MODIS MOD13Q1 NDVI');
print('Wet season: November-April');
print('Dry season: May-October');
print('Dry-day threshold: ' + RAIN_THRESHOLD + ' mm/day');
print('Qualifying dry spell: ' + MIN_DRY_DAYS + ' consecutive days');
print('Google Drive folder: ' + DRIVE_FOLDER);
print('====================================================');

print('INTERPRETATION NOTES:');
print('1. 2026 annual and dry-season totals are incomplete.');
print('2. Onset and cessation are monthly-threshold estimates.');
print('3. CHIRPS spatial resolution is approximately 5.6 km.');
print('4. ERA5-Land spatial resolution is approximately 11.1 km.');
print('5. MODIS NDVI is a vegetation-response indicator.');
print('6. Correlation does not establish causation.');
print('7. Compare results with local crop calendars and field observations.');
print('8. Validate climate data against available meteorological stations.');

print('SCRIPT INITIALIZATION COMPLETE.');
