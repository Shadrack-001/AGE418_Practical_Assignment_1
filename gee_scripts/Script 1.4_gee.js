/*******************************************************************************
 AGE 418 - PRACTICAL ASSIGNMENT 1
 SECTION 1.4: SEASONAL CROPPING PATTERNS AND VEGETATION DYNAMICS

 Study Area: Kondoa and Bahi Districts, Dodoma Region, Tanzania
 Analysis Period: 2016-2026

 DATASETS:
 1. Sentinel-2 L1C (2016-2018)
 2. Sentinel-2 L2A (2019-2026)
 3. Sentinel-1 GRD
 4. CHIRPS Daily Rainfall
 5. ESA WorldCover Cropland Mask

 OUTPUT:
 - Seasonal vegetation and rainfall statistics
 - Seasonal vegetation charts
 - Monthly rainfall climatology
 - Seasonal vegetation maps
 - Sentinel-1 radar maps
 - CSV and GeoTIFF exports
*******************************************************************************/

// ============================================================================
// 1. GENERAL SETTINGS
// ============================================================================

var PROJECT = 'ultra-reflector-516009-c6';

var NATIONAL_WARDS =
    'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';

var START = '2016-01-01';
var END = '2027-01-01';

var L2A_START = '2019-01-01';

var YEARS = [
  2016, 2017, 2018, 2019, 2020, 2021,
  2022, 2023, 2024, 2025, 2026
];

var DISTRICT_NAMES = ['Kondoa', 'Bahi'];

var MAP_YEAR = 2025;

var STATS_SCALE = 200;
var EXPORT_SCALE = 20;

var DRIVE_FOLDER = 'AGE418_1.4_Seasonal_Dynamics';

var CS_THRESHOLD = 0.60;
var MAX_SCENE_CLOUD = 80;

// Set this to the same orbit used in your Section 1.2 analysis.
var ORBIT_PASS = 'DESCENDING';

// ============================================================================
// 2. STUDY AREA AND DISTRICT BOUNDARIES
// ============================================================================

var wards = ee.FeatureCollection(NATIONAL_WARDS)
  .filter(ee.Filter.eq('reg_name', 'Dodoma'))
  .filter(ee.Filter.inList('dist_name', DISTRICT_NAMES))
  .map(function(f) {
    return ee.Feature(f.geometry(), {
      DISTRICT: f.get('dist_name'),
      WARD: f.get('ward_name'),
      COUNCIL_SW: f.get('counc_name')
    });
  });

// Combine ward boundaries into district boundaries.
var districts = ee.FeatureCollection(
  DISTRICT_NAMES.map(function(name) {

    var selectedWards = wards.filter(
      ee.Filter.eq('DISTRICT', name)
    );

    return ee.Feature(
      selectedWards.geometry().dissolve(1),
      {DISTRICT: name}
    );

  })
);

var studyArea = districts.geometry();

var bbox = studyArea.bounds(1);

var distGeom = {
  Kondoa: districts.filter(
    ee.Filter.eq('DISTRICT', 'Kondoa')
  ).geometry(),

  Bahi: districts.filter(
    ee.Filter.eq('DISTRICT', 'Bahi')
  ).geometry()
};

Map.centerObject(districts, 8);

Map.addLayer(
  districts.style({
    color: 'red',
    fillColor: '00000000',
    width: 2
  }),
  {},
  'Study Districts'
);

print('Study districts:', districts);
print('Study area:', studyArea);

// ============================================================================
// 3. CROPLAND MASK
// ============================================================================

var worldCover = ee.ImageCollection(
  'ESA/WorldCover/v200'
).first().select('Map');

var cropMask = worldCover.eq(40);

Map.addLayer(
  cropMask.selfMask().clip(studyArea),
  {palette: ['yellow']},
  'ESA WorldCover Cropland',
  false
);

// ============================================================================
// 4. SEASONAL PERIODS
// ============================================================================

// These are candidate seasonal windows.
// Rainfall analysis is required before confirming their local applicability.

var SEASONS = [
  {
    id: 'Vuli',
    label: 'Vuli (October-December)',
    startMonth: 10,
    duration: 3
  },
  {
    id: 'Masika',
    label: 'Masika (March-May)',
    startMonth: 3,
    duration: 3
  },
  {
    id: 'Msimu',
    label: 'Msimu (November-April)',
    startMonth: 11,
    duration: 6
  }
];

print('Candidate seasonal periods:', SEASONS);

// ============================================================================
// 5. SENTINEL-2 IMAGE COLLECTIONS
// ============================================================================

var S2_BANDS = [
  'B1', 'B2', 'B3', 'B4', 'B5', 'B6',
  'B7', 'B8', 'B8A', 'B11', 'B12'
];

var l1c = ee.ImageCollection(
  'COPERNICUS/S2_HARMONIZED'
).filterBounds(bbox);

var l2a = ee.ImageCollection(
  'COPERNICUS/S2_SR_HARMONIZED'
).filterBounds(bbox);

var cloudScore = ee.ImageCollection(
  'GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED'
);

// Apply Cloud Score+.
function applyCloudScore(collection) {

  return collection
    .filter(
      ee.Filter.lte(
        'CLOUDY_PIXEL_PERCENTAGE',
        MAX_SCENE_CLOUD
      )
    )
    .linkCollection(cloudScore, ['cs_cdf'])
    .filter(
      ee.Filter.listContains(
        'system:band_names',
        'cs_cdf'
      )
    );
}

// Level-1C masking.
function maskL1C(image) {

  var clear = image.select('cs_cdf')
    .gte(CS_THRESHOLD);

  return image.select(S2_BANDS)
    .divide(10000)
    .updateMask(clear)
    .copyProperties(image, ['system:time_start']);
}

// Level-2A masking.
function maskL2A(image) {

  var scl = image.select('SCL');

  var sclMask = scl.neq(0)
    .and(scl.neq(1))
    .and(scl.neq(3))
    .and(scl.neq(8))
    .and(scl.neq(9))
    .and(scl.neq(10));

  var clear = image.select('cs_cdf')
    .gte(CS_THRESHOLD)
    .and(sclMask);

  return image.select(S2_BANDS)
    .divide(10000)
    .updateMask(clear)
    .copyProperties(image, ['system:time_start']);
}

// Select the appropriate Sentinel-2 product.
function getS2Scenes(start, end) {

  var year = ee.Date(start).get('year');

  var collectionL1C = applyCloudScore(
    l1c.filterDate(start, end)
  ).map(maskL1C);

  var collectionL2A = applyCloudScore(
    l2a.filterDate(start, end)
  ).map(maskL2A);

  return ee.ImageCollection(
    ee.Algorithms.If(
      year.lt(2019),
      collectionL1C,
      collectionL2A
    )
  );
}

// ============================================================================
// 6. SENTINEL-2 VEGETATION INDICES
// ============================================================================

var OPTICAL_INDICES = [
  'NDVI', 'EVI', 'EVI2', 'GNDVI',
  'SAVI', 'MSAVI2', 'OSAVI',
  'NDMI', 'NDRE', 'NIRv'
];

function calculateIndices(image) {

  var blue = image.select('B2');
  var green = image.select('B3');
  var red = image.select('B4');
  var redEdge = image.select('B5');
  var nir = image.select('B8');
  var nirNarrow = image.select('B8A');
  var swir = image.select('B11');

  var ndvi = nir.subtract(red)
    .divide(nir.add(red))
    .rename('NDVI');

  var evi = nir.subtract(red)
    .multiply(2.5)
    .divide(
      nir.add(red.multiply(6))
        .subtract(blue.multiply(7.5))
        .add(1)
    )
    .clamp(-1, 1.5)
    .rename('EVI');

  var evi2 = nir.subtract(red)
    .multiply(2.5)
    .divide(
      nir.add(red.multiply(2.4)).add(1)
    )
    .clamp(-1, 1.5)
    .rename('EVI2');

  var gndvi = nir.subtract(green)
    .divide(nir.add(green))
    .rename('GNDVI');

  var savi = nir.subtract(red)
    .multiply(1.5)
    .divide(nir.add(red).add(0.5))
    .rename('SAVI');

  var t = nir.multiply(2).add(1);

  var msavi2 = t.subtract(
    t.pow(2)
      .subtract(nir.subtract(red).multiply(8))
      .max(0)
      .sqrt()
  )
  .divide(2)
  .rename('MSAVI2');

  var osavi = nir.subtract(red)
    .divide(nir.add(red).add(0.16))
    .rename('OSAVI');

  var ndmi = nir.subtract(swir)
    .divide(nir.add(swir))
    .rename('NDMI');

  var ndre = nirNarrow.subtract(redEdge)
    .divide(nirNarrow.add(redEdge))
    .rename('NDRE');

  var nirv = ndvi.multiply(nir)
    .rename('NIRv');

  return ee.Image.cat([
    ndvi, evi, evi2, gndvi, savi,
    msavi2, osavi, ndmi, ndre, nirv
  ]);
}

// Masked fallback for periods with no valid observations.
var emptyS2 = ee.Image.constant(
  S2_BANDS.map(function() { return 0; })
).rename(S2_BANDS)
 .updateMask(ee.Image.constant(0));

// Generate seasonal Sentinel-2 composite.
function seasonalS2(year, season) {

  var start = ee.Date.fromYMD(
    year,
    season.startMonth,
    1
  );

  var end = start.advance(
    season.duration,
    'month'
  );

  var collection = getS2Scenes(start, end);

  var median = ee.Image(
    ee.Algorithms.If(
      collection.size().gt(0),
      collection.median(),
      emptyS2
    )
  );

  return calculateIndices(median)
    .clip(studyArea);
}

// ============================================================================
// 7. SENTINEL-1 RADAR COLLECTION
// ============================================================================

var s1All = ee.ImageCollection(
  'COPERNICUS/S1_GRD'
)
.filterBounds(bbox)
.filterDate(START, END)
.filter(
  ee.Filter.eq('instrumentMode', 'IW')
)
.filter(
  ee.Filter.eq('resolution_meters', 10)
)
.filter(
  ee.Filter.listContains(
    'transmitterReceiverPolarisation',
    'VV'
  )
)
.filter(
  ee.Filter.listContains(
    'transmitterReceiverPolarisation',
    'VH'
  )
);

var s1 = s1All.filter(
  ee.Filter.eq('orbitProperties_pass', ORBIT_PASS)
);

print('Sentinel-1 selected orbit:', ORBIT_PASS);
print('Sentinel-1 image count:', s1.size());

// Convert dB to linear power.
function toLinear(db) {
  return db.multiply(Math.LN10 / 10).exp();
}

// Convert linear power to dB.
function toDb(linear) {
  return linear.log10().multiply(10);
}

// Preprocess Sentinel-1 and reduce speckle using a median filter.
function preprocessS1(image) {

  var db = image.select(['VV', 'VH']);

  var valid = db.select('VV').gt(-30)
    .and(db.select('VH').gt(-35));

  var angle = image.select('angle')
    .multiply(Math.PI / 180);

  var gamma0 = toLinear(db)
    .divide(angle.cos());

  var filtered = gamma0.focalMedian({
    radius: 2,
    units: 'pixels'
  });

  return filtered.updateMask(valid)
    .copyProperties(image, ['system:time_start']);
}

// Calculate radar indicators from linear backscatter.
function calculateRadar(linearImage) {

  var vv = linearImage.select('VV');
  var vh = linearImage.select('VH');

  var vvDb = toDb(vv).rename('VV_dB');
  var vhDb = toDb(vh).rename('VH_dB');

  var ratio = vv.divide(vh)
    .rename('VVVH_ratio');

  var reverseRatio = vh.divide(vv)
    .rename('VHVV_ratio');

  var rvi = vh.multiply(4)
    .divide(vv.add(vh))
    .rename('RVI');

  return ee.Image.cat([
    vvDb,
    vhDb,
    ratio,
    reverseRatio,
    rvi
  ]);
}

var s1Processed = s1.map(preprocessS1);

var emptyS1 = ee.Image.constant([0, 0])
  .rename(['VV', 'VH'])
  .updateMask(ee.Image.constant(0));

// Generate seasonal Sentinel-1 composite.
function seasonalS1(year, season) {

  var start = ee.Date.fromYMD(
    year,
    season.startMonth,
    1
  );

  var end = start.advance(
    season.duration,
    'month'
  );

  var collection = s1Processed.filterDate(
    start,
    end
  );

  var meanImage = ee.Image(
    ee.Algorithms.If(
      collection.size().gt(0),
      collection.mean(),
      emptyS1
    )
  );

  return calculateRadar(meanImage)
    .clip(studyArea);
}

// ============================================================================
// 8. CHIRPS RAINFALL DATA
// ============================================================================

var chirps = ee.ImageCollection(
  'UCSB-CHG/CHIRPS/DAILY'
)
.filterBounds(bbox)
.filterDate(START, END)
.select('precipitation');

// Generate seasonal rainfall totals.
function seasonalRainfall(year, season) {

  var start = ee.Date.fromYMD(
    year,
    season.startMonth,
    1
  );

  var end = start.advance(
    season.duration,
    'month'
  );

  return chirps.filterDate(start, end)
    .sum()
    .rename('Rainfall_mm')
    .clip(studyArea);
}

// ============================================================================
// 9. SEASONAL STATISTICS FOR EVERY YEAR AND DISTRICT
// ============================================================================

var seasonalFeatures = [];

YEARS.forEach(function(year) {

  SEASONS.forEach(function(season) {

    var optical = seasonalS2(year, season);

    var radar = seasonalS1(year, season);

    var rainfall = seasonalRainfall(year, season);

    var opticalCount = getS2Scenes(
      ee.Date.fromYMD(year, season.startMonth, 1),
      ee.Date.fromYMD(year, season.startMonth, 1)
        .advance(season.duration, 'month')
    ).size();

    var radarCount = s1Processed.filterDate(
      ee.Date.fromYMD(year, season.startMonth, 1),
      ee.Date.fromYMD(year, season.startMonth, 1)
        .advance(season.duration, 'month')
    ).size();

    DISTRICT_NAMES.forEach(function(name) {

      var opticalStats = optical
        .updateMask(cropMask)
        .reduceRegion({
          reducer: ee.Reducer.mean(),
          geometry: distGeom[name],
          scale: STATS_SCALE,
          maxPixels: 1e10,
          tileScale: 8
        });

      var radarStats = radar
        .updateMask(cropMask)
        .reduceRegion({
          reducer: ee.Reducer.mean(),
          geometry: distGeom[name],
          scale: STATS_SCALE,
          maxPixels: 1e10,
          tileScale: 8
        });

      var rainfallStats = rainfall.reduceRegion({
        reducer: ee.Reducer.mean(),
        geometry: distGeom[name],
        scale: 5000,
        maxPixels: 1e10,
        tileScale: 8
      });

      var properties = ee.Dictionary(opticalStats)
        .combine(radarStats, true)
        .combine(rainfallStats, true);

      var feature = ee.Feature(
        null,
        properties
      ).set({
        year: year,
        year_label: String(year),
        district: name,
        season: season.id,
        season_label: season.label,
        s2_scene_count: opticalCount,
        s1_scene_count: radarCount,
        sentinel2_product: year < 2019 ? 'L1C' : 'L2A',
        completeness: year === 2026 ? 'Incomplete year' : 'Yearly period'
      });

      seasonalFeatures.push(feature);

    });

  });

});

var seasonalTable = ee.FeatureCollection(
  seasonalFeatures
);

print(
  'SECTION 1.4 - Seasonal vegetation, radar and rainfall statistics:',
  seasonalTable
);

print(
  'Seasonal table preview:',
  seasonalTable.limit(10)
);

// ============================================================================
// 10. SEASONAL VEGETATION CHARTS
// ============================================================================

var chartIndices = [
  'NDVI',
  'EVI',
  'SAVI',
  'NDMI'
];

DISTRICT_NAMES.forEach(function(name) {

  var districtData = seasonalTable.filter(
    ee.Filter.eq('district', name)
  );

  chartIndices.forEach(function(indexName) {

    var chart = ui.Chart.feature.groups(
      districtData,
      'year_label',
      indexName,
      'season'
    )
    .setChartType('LineChart')
    .setOptions({

      title: name + ': Seasonal ' + indexName +
        ' Dynamics (2016-2026)',

      hAxis: {
        title: 'Year',
        slantedText: true
      },

      vAxis: {
        title: indexName,
        viewWindow: {min: -0.5, max: 1}
      },

      lineWidth: 2,
      pointSize: 4,

      legend: {
        position: 'bottom'
      }

    });

    print(chart);

  });

});

// ============================================================================
// 11. SENTINEL-1 RADAR VEGETATION CHART
// ============================================================================

DISTRICT_NAMES.forEach(function(name) {

  var districtData = seasonalTable.filter(
    ee.Filter.eq('district', name)
  );

  var radarChart = ui.Chart.feature.groups(
    districtData,
    'year_label',
    'RVI',
    'season'
  )
  .setChartType('LineChart')
  .setOptions({

    title: name + ': Seasonal Sentinel-1 RVI Dynamics',

    hAxis: {
      title: 'Year'
    },

    vAxis: {
      title: 'Radar Vegetation Index (RVI)'
    },

    lineWidth: 2,
    pointSize: 4,
    legend: {
      position: 'bottom'
    }

  });

  print(radarChart);

});

// ============================================================================
// 12. SEASONAL RAINFALL CHARTS
// ============================================================================

DISTRICT_NAMES.forEach(function(name) {

  var districtData = seasonalTable.filter(
    ee.Filter.eq('district', name)
  );

  var rainChart = ui.Chart.feature.groups(
    districtData,
    'year_label',
    'Rainfall_mm',
    'season'
  )
  .setChartType('LineChart')
  .setOptions({

    title: name + ': Seasonal Rainfall Variability (2016-2026)',

    hAxis: {
      title: 'Year'
    },

    vAxis: {
      title: 'Mean Seasonal Rainfall (mm)'
    },

    lineWidth: 2,
    pointSize: 4,
    legend: {
      position: 'bottom'
    }

  });

  print(rainChart);

});

// ============================================================================
// 13. MONTHLY RAINFALL CLIMATOLOGY (2016-2025)
// ============================================================================

// Calculate average monthly rainfall totals over complete years.
var climatologyYears = ee.List.sequence(2016, 2025);

var rainfallClimatology = ee.ImageCollection.fromImages(
  ee.List.sequence(1, 12).map(function(month) {

    var yearlyMonthlyRainfall = ee.ImageCollection.fromImages(
      climatologyYears.map(function(year) {

        var start = ee.Date.fromYMD(year, month, 1);

        var end = start.advance(1, 'month');

        return chirps.filterDate(start, end)
          .sum()
          .rename('Rainfall_mm');

      })
    );

    var meanRainfall = yearlyMonthlyRainfall.mean();

    var chartDate = ee.Date.fromYMD(2000, month, 1);

    return meanRainfall.set({
      month: month,
      'system:time_start': chartDate.millis()
    });

  })
);

var rainfallChart = ui.Chart.image.series({
  imageCollection: rainfallClimatology,
  region: studyArea,
  reducer: ee.Reducer.mean(),
  scale: 5000,
  xProperty: 'system:time_start'
})
.setOptions({

  title: 'Mean Monthly Rainfall Climatology (2016-2025)',

  hAxis: {
    title: 'Month'
  },

  vAxis: {
    title: 'Mean Rainfall (mm)'
  },

  lineWidth: 2,
  pointSize: 4

});

print('MONTHLY RAINFALL CLIMATOLOGY');
print(rainfallChart);

// ============================================================================
// 14. MONTHLY VEGETATION DYNAMICS FOR MAP_YEAR
// ============================================================================

var monthlyVegetation = ee.ImageCollection.fromImages(
  ee.List.sequence(1, 12).map(function(month) {

    var start = ee.Date.fromYMD(
      MAP_YEAR,
      month,
      1
    );

    var end = start.advance(1, 'month');

    var collection = getS2Scenes(start, end);

    var median = ee.Image(
      ee.Algorithms.If(
        collection.size().gt(0),
        collection.median(),
        emptyS2
      )
    );

    var indices = calculateIndices(median);

    return indices.set({
      month: month,
      'system:time_start': start.millis()
    });

  })
);

DISTRICT_NAMES.forEach(function(name) {

  var monthlyChart = ui.Chart.image.series({
    imageCollection: monthlyVegetation.select([
      'NDVI', 'EVI', 'SAVI', 'NDMI'
    ]).map(function(image) {
      return image.updateMask(cropMask);
    }),

    region: distGeom[name],

    reducer: ee.Reducer.mean(),

    scale: STATS_SCALE,

    xProperty: 'system:time_start'

  })
  .setOptions({

    title: name + ': Monthly Vegetation Dynamics - ' + MAP_YEAR,

    hAxis: {
      title: 'Month'
    },

    vAxis: {
      title: 'Vegetation Index'
    },

    lineWidth: 2,
    pointSize: 3

  });

  print(monthlyChart);

});

// ============================================================================
// 15. SEASONAL VEGETATION MAPS
// ============================================================================

var vegetationPalette = [
  'A6611A',
  'DFC27D',
  'F5F5F5',
  '80CDC1',
  '018571'
];

var indexVisualization = {
  NDVI: {min: 0, max: 0.8},
  EVI: {min: 0, max: 0.6},
  SAVI: {min: 0, max: 0.6},
  NDMI: {min: -0.2, max: 0.5},
  RVI: {min: 0.2, max: 0.8}
};

// Generate the three seasonal maps for the selected year.
SEASONS.forEach(function(season) {

  var optical = seasonalS2(MAP_YEAR, season);

  var radar = seasonalS1(MAP_YEAR, season);

  Map.addLayer(
    optical.select('NDVI')
      .updateMask(cropMask),
    {
      min: 0,
      max: 0.8,
      palette: vegetationPalette
    },
    season.id + ' NDVI ' + MAP_YEAR,
    false
  );

  Map.addLayer(
    optical.select('EVI')
      .updateMask(cropMask),
    {
      min: 0,
      max: 0.6,
      palette: vegetationPalette
    },
    season.id + ' EVI ' + MAP_YEAR,
    false
  );

  Map.addLayer(
    optical.select('SAVI')
      .updateMask(cropMask),
    {
      min: 0,
      max: 0.6,
      palette: vegetationPalette
    },
    season.id + ' SAVI ' + MAP_YEAR,
    false
  );

  Map.addLayer(
    radar.select('RVI')
      .updateMask(cropMask),
    {
      min: 0.2,
      max: 0.8,
      palette: vegetationPalette
    },
    season.id + ' Sentinel-1 RVI ' + MAP_YEAR,
    false
  );

});

// ============================================================================
// 16. SEASONAL NDVI DIFFERENCE MAP
// ============================================================================

var vuliNDVI = seasonalS2(
  MAP_YEAR,
  SEASONS[0]
).select('NDVI');

var masikaNDVI = seasonalS2(
  MAP_YEAR,
  SEASONS[1]
).select('NDVI');

var seasonalDifference = masikaNDVI
  .subtract(vuliNDVI)
  .rename('NDVI_Difference');

Map.addLayer(
  seasonalDifference.updateMask(cropMask),
  {
    min: -0.4,
    max: 0.4,
    palette: [
      'B2182B',
      'F4A582',
      'F7F7F7',
      '92C5DE',
      '2166AC'
    ]
  },
  'Masika minus Vuli NDVI ' + MAP_YEAR,
  false
);

// ============================================================================
// 17. EXPORT SEASONAL STATISTICS AS CSV
// ============================================================================

Export.table.toDrive({

  collection: seasonalTable,

  description:
    'AGE418_Section_1_4_Seasonal_Statistics_2016_2026',

  folder: DRIVE_FOLDER,

  fileNamePrefix:
    'T1_4_Seasonal_Vegetation_Radar_Rainfall_2016_2026',

  fileFormat: 'CSV'

});

// ============================================================================
// 18. EXPORT SEASONAL VEGETATION MAPS AS GEOTIFF
// ============================================================================

var EXPORT_INDICES = [
  'NDVI',
  'EVI',
  'SAVI',
  'NDMI'
];

SEASONS.forEach(function(season) {

  var optical = seasonalS2(MAP_YEAR, season);

  EXPORT_INDICES.forEach(function(indexName) {

    var image = optical.select(indexName)
      .clip(studyArea)
      .updateMask(cropMask);

    Export.image.toDrive({

      image: image,

      description:
        'S14_' + indexName + '_' + season.id + '_' + MAP_YEAR,

      folder: DRIVE_FOLDER,

      fileNamePrefix:
        indexName + '_' + season.id + '_' + MAP_YEAR,

      region: studyArea,

      scale: EXPORT_SCALE,

      crs: 'EPSG:21036',

      maxPixels: 1e13

    });

  });

});

// ============================================================================
// 19. EXPORT SENTINEL-1 SEASONAL RVI MAPS
// ============================================================================

SEASONS.forEach(function(season) {

  var radar = seasonalS1(MAP_YEAR, season);

  Export.image.toDrive({

    image: radar.select('RVI')
      .clip(studyArea)
      .updateMask(cropMask),

    description:
      'S14_RVI_' + season.id + '_' + MAP_YEAR,

    folder: DRIVE_FOLDER,

    fileNamePrefix:
      'RVI_' + season.id + '_' + MAP_YEAR,

    region: studyArea,

    scale: EXPORT_SCALE,

    crs: 'EPSG:21036',

    maxPixels: 1e13

  });

});

// ============================================================================
// 20. EXPORT LONG-TERM SEASONAL NDVI MAPS (2016-2025)
// ============================================================================

var COMPLETE_YEARS = [
  2016, 2017, 2018, 2019, 2020,
  2021, 2022, 2023, 2024, 2025
];

SEASONS.forEach(function(season) {

  var annualSeasonalImages = ee.ImageCollection.fromImages(
    COMPLETE_YEARS.map(function(year) {

      return seasonalS2(year, season)
        .select('NDVI')
        .set('year', year);

    })
  );

  var longTermMean = annualSeasonalImages
    .mean()
    .rename('NDVI_Mean');

  var longTermStdDev = annualSeasonalImages
    .reduce(ee.Reducer.stdDev())
    .rename('NDVI_StdDev');

  Export.image.toDrive({

    image: longTermMean.clip(studyArea)
      .updateMask(cropMask),

    description:
      'S14_LongTerm_Mean_NDVI_' + season.id,

    folder: DRIVE_FOLDER,

    fileNamePrefix:
      'LongTerm_Mean_NDVI_' + season.id + '_2016_2025',

    region: studyArea,

    scale: EXPORT_SCALE,

    crs: 'EPSG:21036',

    maxPixels: 1e13

  });

  Export.image.toDrive({

    image: longTermStdDev.clip(studyArea)
      .updateMask(cropMask),

    description:
      'S14_LongTerm_StdDev_NDVI_' + season.id,

    folder: DRIVE_FOLDER,

    fileNamePrefix:
      'LongTerm_StdDev_NDVI_' + season.id + '_2016_2025',

    region: studyArea,

    scale: EXPORT_SCALE,

    crs: 'EPSG:21036',

    maxPixels: 1e13

  });

});

// ============================================================================
// 21. FINAL INFORMATION
// ============================================================================

print('================================================');
print('SECTION 1.4 PROCESSING COMPLETED');
print('================================================');

print('Study area: Kondoa and Bahi Districts');
print('Analysis period: 2016-2026');
print('Optical data: Sentinel-2');
print('Radar data: Sentinel-1 GRD');
print('Rainfall data: CHIRPS Daily');
print('Cropland mask: ESA WorldCover');

print('Candidate seasonal periods: Vuli, Masika and Msimu');

print('CSV and GeoTIFF exports are available in the Tasks tab.');

print('IMPORTANT: 2026 is incomplete. Msimu 2026 also extends into 2027.');

print('IMPORTANT: 2016-2018 use Sentinel-2 Level-1C, while 2019-2026 use Level-2A.');

print('Check rainfall seasonality before concluding that Vuli and Masika are distinct local cropping seasons.');
