var PROJECT = 'projects/ultra-reflector-516009-c6';

var NATIONAL_WARDS =
  PROJECT + '/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';

var DRIVE_FOLDER = 'AGE418_VEGETATION_MAPS';

var START_DATE = '2016-01-01';
var END_DATE = '2027-01-01';  // Exclusive

var L2A_START_YEAR = 2019;

var YEARS = [
  2016, 2017, 2018, 2019, 2020, 2021,
  2022, 2023, 2024, 2025, 2026
];

var DISTRICT_NAMES = ['Kondoa', 'Bahi'];

var CLOUD_SCORE_THRESHOLD = 0.60;
var MAX_SCENE_CLOUD = 80;

var EXPORT_SCALE = 20;
var EXPORT_CRS = 'EPSG:21036';

var MAP_YEAR = 2024;

// ============================================================================
// 2. STUDY AREA
// ============================================================================

// Load wards from the NBS boundary asset.
var allWards = ee.FeatureCollection(NATIONAL_WARDS);

// Select Dodoma Region and the two study districts.
var wards = allWards
  .filter(ee.Filter.eq('reg_name', 'Dodoma'))
  .filter(ee.Filter.inList('dist_name', DISTRICT_NAMES))
  .map(function(feature) {

    return ee.Feature(feature.geometry(), {
      DISTRICT: feature.get('dist_name'),
      WARD: feature.get('ward_name'),
      COUNCIL_SW: feature.get('counc_name')
    });

  });

// Dissolve ward boundaries into district boundaries.
var districts = ee.FeatureCollection(
  DISTRICT_NAMES.map(function(name) {

    var districtGeometry = wards
      .filter(ee.Filter.eq('DISTRICT', name))
      .geometry()
      .dissolve(1);

    return ee.Feature(districtGeometry, {
      DISTRICT: name
    });

  })
);

var studyArea = districts.geometry();

var studyBounds = studyArea.bounds(1);

// Display study area.
Map.centerObject(districts, 8);
Map.setOptions('SATELLITE');

Map.addLayer(
  wards.style({
    color: 'FFFFFF',
    fillColor: '00000000',
    width: 1
  }),
  {},
  'Ward boundaries'
);

Map.addLayer(
  districts.style({
    color: '000000',
    fillColor: '00000000',
    width: 2
  }),
  {},
  'District boundaries'
);

print('Study area wards:', wards.size());
print('Districts:', districts);
print('Study area geometry:', studyArea);

// ============================================================================
// 3. SENTINEL-2 DATA COLLECTIONS
// ============================================================================

// Sentinel-2 Level-1C.
var sentinel1C = ee.ImageCollection(
  'COPERNICUS/S2_HARMONIZED'
).filterBounds(studyBounds);

// Sentinel-2 Level-2A.
var sentinel2A = ee.ImageCollection(
  'COPERNICUS/S2_SR_HARMONIZED'
).filterBounds(studyBounds);

// Cloud Score+ collection.
var cloudScore = ee.ImageCollection(
  'GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED'
);

// Bands required for the four vegetation indices.
var S2_BANDS = [
  'B2',   // Blue
  'B3',   // Green
  'B4',   // Red
  'B8'    // Near Infrared
];

// ============================================================================
// 4. CLOUD SCORE+ LINKING
// ============================================================================

var addCloudScore = function(collection) {

  return collection
    .filter(
      ee.Filter.lte(
        'CLOUDY_PIXEL_PERCENTAGE',
        MAX_SCENE_CLOUD
      )
    )
    .linkCollection(
      cloudScore,
      ['cs_cdf']
    )
    .filter(
      ee.Filter.listContains(
        'system:band_names',
        'cs_cdf'
      )
    );

};

// ============================================================================
// 5. SENTINEL-2 LEVEL-1C CLOUD MASK
// ============================================================================

// Level-1C does not contain the SCL band.
// Cloud Score+ is used for cloud masking.

var maskL1C = function(image) {

  var clearMask = image
    .select('cs_cdf')
    .gte(CLOUD_SCORE_THRESHOLD);

  var reflectance = image
    .select(S2_BANDS)
    .divide(10000)
    .updateMask(clearMask);

  return reflectance
    .copyProperties(image, [
      'system:time_start',
      'MGRS_TILE'
    ])
    .set('product', 'L1C');

};

// ============================================================================
// 6. SENTINEL-2 LEVEL-2A CLOUD MASK
// ============================================================================

// Remove cloud, cloud shadow, cirrus, saturated and no-data pixels.
// SCL classes removed: 0, 1, 3, 8, 9 and 10.

var maskL2A = function(image) {

  var scl = image.select('SCL');

  var sclMask = scl.neq(0)
    .and(scl.neq(1))
    .and(scl.neq(3))
    .and(scl.neq(8))
    .and(scl.neq(9))
    .and(scl.neq(10));

  var cloudMask = image
    .select('cs_cdf')
    .gte(CLOUD_SCORE_THRESHOLD);

  var clearMask = sclMask.and(cloudMask);

  var reflectance = image
    .select(S2_BANDS)
    .divide(10000)
    .updateMask(clearMask);

  return reflectance
    .copyProperties(image, [
      'system:time_start',
      'MGRS_TILE'
    ])
    .set('product', 'L2A');

};

// ============================================================================
// 7. SELECT THE APPROPRIATE SENTINEL-2 PRODUCT
// ============================================================================

// Use Level-1C before 2019 and Level-2A from 2019 onwards.

var scenesBetween = function(startDate, endDate) {

  var l1c = addCloudScore(
    sentinel1C.filterDate(startDate, endDate)
  ).map(maskL1C);

  var l2a = addCloudScore(
    sentinel2A.filterDate(startDate, endDate)
  ).map(maskL2A);

  var year = ee.Date(startDate).get('year');

  return ee.ImageCollection(
    ee.Algorithms.If(
      ee.Number(year).lt(L2A_START_YEAR),
      l1c,
      l2a
    )
  );

};

// ============================================================================
// 8. CALCULATE THE FOUR VEGETATION INDICES
// ============================================================================

// Input reflectance values are scaled to 0-1.

var calculateIndices = function(image) {

  var blue = image.select('B2');
  var green = image.select('B3');
  var red = image.select('B4');
  var nir = image.select('B8');

  // 1. Normalized Difference Vegetation Index (NDVI).
  var ndvi = nir.subtract(red)
    .divide(nir.add(red))
    .rename('NDVI');

  // 2. Enhanced Vegetation Index (EVI).
  var evi = nir.subtract(red)
    .multiply(2.5)
    .divide(
      nir
        .add(red.multiply(6))
        .subtract(blue.multiply(7.5))
        .add(1)
    )
    .clamp(-1, 1.5)
    .rename('EVI');

  // 3. Two-band Enhanced Vegetation Index (EVI2).
  var evi2 = nir.subtract(red)
    .multiply(2.5)
    .divide(
      nir.add(red.multiply(2.4)).add(1)
    )
    .clamp(-1, 1.5)
    .rename('EVI2');

  // 4. Green Normalized Difference Vegetation Index (GNDVI).
  var gndvi = nir.subtract(green)
    .divide(nir.add(green))
    .rename('GNDVI');

  return ee.Image.cat([
    ndvi,
    evi,
    evi2,
    gndvi
  ]);

};

// ============================================================================
// 9. ANNUAL SENTINEL-2 COMPOSITES
// ============================================================================

// Empty masked image for years with no usable observations.
var emptyReflectance = ee.Image.constant([0, 0, 0, 0])
  .rename(S2_BANDS)
  .updateMask(ee.Image.constant(0));

var annualComposite = function(year) {

  var start = ee.Date.fromYMD(year, 1, 1);
  var end = start.advance(1, 'year');

  var collection = scenesBetween(start, end);

  var numberOfScenes = collection.size();

  var composite = ee.Image(
    ee.Algorithms.If(
      numberOfScenes.gt(0),
      collection.median(),
      emptyReflectance
    )
  );

  return composite
    .clip(studyArea)
    .set({
      year: year,
      n_scenes: numberOfScenes,
      product: year < L2A_START_YEAR ? 'L1C' : 'L2A'
    });

};

// ============================================================================
// 10. VISUALIZATION PARAMETERS
// ============================================================================

// Use index-specific display ranges.
// The same range is retained for all years of each index.

var VEGETATION_PALETTE = [
  'A6611A',
  'DFC27D',
  'F5F5F5',
  '80CDC1',
  '018571'
];

var INDEX_VIS = {

  NDVI: {
    min: 0,
    max: 0.8,
    palette: VEGETATION_PALETTE
  },

  EVI: {
    min: 0,
    max: 0.6,
    palette: VEGETATION_PALETTE
  },

  EVI2: {
    min: 0,
    max: 0.6,
    palette: VEGETATION_PALETTE
  },

  GNDVI: {
    min: 0,
    max: 0.7,
    palette: VEGETATION_PALETTE
  }

};

// ============================================================================
// 11. ADD DISTRICT AND WARD BOUNDARIES TO EXPORTED MAPS
// ============================================================================

var addBoundaries = function(image) {

  var wardLines = ee.Image().byte()
    .paint({
      featureCollection: wards,
      color: 1,
      width: 1
    })
    .visualize({
      palette: ['FFFFFF']
    });

  var districtLines = ee.Image().byte()
    .paint({
      featureCollection: districts,
      color: 1,
      width: 3
    })
    .visualize({
      palette: ['000000']
    });

  return image
    .blend(wardLines)
    .blend(districtLines)
    .clip(studyArea);

};

// ============================================================================
// 12. PREVIEW THE FOUR INDICES FOR THE SELECTED YEAR
// ============================================================================

var previewComposite = annualComposite(MAP_YEAR);

var previewIndices = calculateIndices(previewComposite);

print('Preview year:', MAP_YEAR);
print('Preview product:',
  MAP_YEAR < L2A_START_YEAR ? 'Sentinel-2 Level-1C' : 'Sentinel-2 Level-2A'
);
print('Number of scenes:',
  previewComposite.get('n_scenes')
);

Map.addLayer(
  addBoundaries(
    previewIndices.select('NDVI').visualize(INDEX_VIS.NDVI)
  ),
  {},
  'NDVI ' + MAP_YEAR
);

Map.addLayer(
  addBoundaries(
    previewIndices.select('EVI').visualize(INDEX_VIS.EVI)
  ),
  {},
  'EVI ' + MAP_YEAR,
  false
);

Map.addLayer(
  addBoundaries(
    previewIndices.select('EVI2').visualize(INDEX_VIS.EVI2)
  ),
  {},
  'EVI2 ' + MAP_YEAR,
  false
);

Map.addLayer(
  addBoundaries(
    previewIndices.select('GNDVI').visualize(INDEX_VIS.GNDVI)
  ),
  {},
  'GNDVI ' + MAP_YEAR,
  false
);

// ============================================================================
// 13. EXPORT ALL FOUR INDICES FOR EVERY YEAR
// ============================================================================

// This loop creates 44 Google Drive export tasks.

YEARS.forEach(function(year) {

  print('Preparing annual maps for:', year);

  var composite = annualComposite(year);

  var indices = calculateIndices(composite);

  print(
    'Year ' + year + ' scene count:',
    composite.get('n_scenes')
  );

  var indexNames = [
    'NDVI',
    'EVI',
    'EVI2',
    'GNDVI'
  ];

  indexNames.forEach(function(indexName) {

    var indexImage = indices.select(indexName);

    var visualized = indexImage.visualize(
      INDEX_VIS[indexName]
    );

    var finalMap = addBoundaries(visualized);

    var exportName = indexName + '_' + year;

    Export.image.toDrive({

      image: finalMap,

      description: exportName,

      folder: DRIVE_FOLDER,

      fileNamePrefix: exportName,

      region: studyArea,

      scale: EXPORT_SCALE,

      crs: EXPORT_CRS,

      maxPixels: 1e13,

      fileFormat: 'GeoTIFF'

    });

  });

});

print('====================================================');
print('ANNUAL VEGETATION INDEX EXPORTS PREPARED');
print('Years: 2016-2026');
print('Indices: NDVI, EVI, EVI2, GNDVI');
print('Total export tasks: 44');
print('Google Drive folder: ' + DRIVE_FOLDER);
print('====================================================