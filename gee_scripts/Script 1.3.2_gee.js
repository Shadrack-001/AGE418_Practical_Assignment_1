/*******************************************************************************
 * AGE 418 - Practical Assignment 1
 * Section 1.3  Vegetation Index Computation and Analysis  -  SENTINEL-2 BASED
 * Kondoa and Bahi Districts, Dodoma Region, Tanzania, EVERY YEAR 2016-2026
 *
 * The 19 optical indices of groups A-E (items 1-19) are computed from Sentinel-2
 * imagery (Level-2A surface reflectance from 2019, Level-1C top-of-atmosphere
 * reflectance for 2016-2018, because Level-2A does not exist in Earth Engine for
 * this area before 2019). Results are produced for EVERY YEAR in YEARS, for the
 * annual, wet-season and dry-season composites, and for every month.
 * Group F (Sentinel-1 radar, items 20-23) is an OPTIONAL module: set
 * INCLUDE_RADAR = true to switch it on (the assignment mandate still asks for
 * radar indicators, and Section 1.2 already produced radar products).
 *
 * HOW TO RUN: set STEP = 1, press Run, study the Console and Map; then 2, 3 ... 10.
 *
 *   STEP 1   Study area, Sentinel-2 coverage per year (L1C vs L2A) and INDEX CATALOGUE
 *   STEP 2   GROUP A  General greenness and crop growth:  NDVI, EVI, EVI2, GNDVI
 *   STEP 3   GROUP B  Soil-adjusted indices:              SAVI, MSAVI2, OSAVI
 *   STEP 4   GROUP C  Chlorophyll and crop health:        NDRE, CIre, MTCI
 *   STEP 5   GROUP D  Vegetation moisture and water:      NDMI, MSI, NDWI, MNDWI
 *   STEP 6   GROUP E  Biomass, disturbance, productivity: NBR, NBR2, NIRv, SIPI, VARI
 *   STEP 7   GROUP F  Sentinel-1 radar indicators (only if INCLUDE_RADAR = true)
 *            Each of STEPS 2-6 gives, for the group: catalogue rows; a table and charts of the
 *            district mean for EVERY YEAR (annual, wet, dry); monthly profiles 2016-2026;
 *            calendar-month climatology; spatial maps (drop-downs: index, YEAR, period).
 *   STEP 8   SENSITIVITY: per-year separability / soil noise / validity for every index, plus the
 *            correlation analysis (greenness, chlorophyll, moisture, biomass, soil background)
 *   STEP 9   Moisture vs surface-water indices by land cover; Level-1C vs Level-2A consistency
 *            check; radar vs optical (only if INCLUDE_RADAR = true)
 *   STEP 10  Exports -> Google Drive folder AGE418_1.3_indices
 *
 * OUTPUT FOLDERS (local repository)
 *   T* tables  -> outputs/1.3_indices/tables
 *   G* rasters -> outputs/1.3_indices/gis
 *   F* figures -> outputs/1.3_indices/figures  (charts: pop-out icon > Download PNG;
 *                                               maps: screenshot, Win + Shift + S)
 *
 * IMPORTANT FOR THE REPORT
 *   - 2016-2018 use Level-1C (top of atmosphere): indices are NOT directly comparable with the
 *     Level-2A years (2019-2026). Every table has a 'product' column; STEP 9 quantifies the
 *     difference. Sentinel-2A started in 2015 and Sentinel-2B in 2017, so early years have fewer
 *     scenes (see the n_scenes column and STEP 1). Some seasons may have no usable scene.
 *   - 2026 is an incomplete year (data stop at the run date).
 *   - The 23 listed indices are candidates: use STEP 8 to justify the final choice (>= 8 optical).
 ******************************************************************************/

var STEP = 3;                                   // <-- change to 2, 3, ... 10 and press Run

// ============================ SETTINGS ======================================
var PROJECT = 'projects/ultra-reflector-516009-c6';      // <-- your Earth Engine Cloud project ID
var NATIONAL_WARDS = 'projects/projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';
var DRIVE_FOLDER = 'AGE418_1.3_indices';
var FIG = 'outputs/1.3_indices/figures/';
var INCLUDE_KONDOA_TOWN_COUNCIL = true;         // keep the same value as in Sections 1.1 and 1.2

var START = '2016-01-01';
var END = '2027-01-01';              // exclusive; every series stops at the latest data
var L2A_START = '2019-01-01';        // Level-2A from this date, Level-1C (TOA) before it
var YEARS = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026];   // years analysed
var CHART_START = START;             // monthly charts start here
var MAP_YEAR = 2024;                 // default year of the maps, land-cover table and correlation analysis
// Provisional seasons (refined in Sections 1.4 and 1.5; do not call them Masika/Vuli before testing)
var WET = {startMonth: 2, months: 2};   // Feb-Mar: peak crop canopy
var DRY = {startMonth: 8, months: 2};   // Aug-Sep: post-harvest, dry soils

// Sentinel-2
var CS_THRESHOLD = 0.60;        // Cloud Score+ clear-sky threshold
var MAX_SCENE_CLOUD = 80;       // skip scenes with more cloud than this (%)
var S2_BANDS = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B8A', 'B11', 'B12'];
// Optional radar module (Sentinel-1, group F)
var INCLUDE_RADAR = false;
var ORBIT_PASS = 'AUTO';    // 'AUTO' (pass with most scenes), 'ASCENDING' or 'DESCENDING'
var LEE_RADIUS = 2;         // Lee filter window radius in pixels (2 -> 5 x 5)
var ENL = 4.4;              // equivalent number of looks, IW GRD high resolution
// Statistics and exports (kept light: Earth Engine noncommercial projects have a monthly compute quota)
var STATS_SCALE = 200;      // m, zonal statistics (use 100 or 30 only if your quota allows)
var RASTER_SCALE = 200;     // m, exported rasters
var SAMPLE_N = 500;         // random cropland pixels per season for the correlation analysis
var EXPORT_WARD_LEVEL = false;   // true = also export ward tables (much heavier)
var EXPORT_MONTHLY_TABLE = true; // monthly index table for 2016-2026 (heavy; set false to skip)
var PRINT_CORR_MATRIX = false;   // true = also print the full correlation matrix in STEP 8 (slow)

// ---- OPTIONAL EXTRA EXPORTS ----
var EXPORT_ANNUAL_RASTERS = true;    // annual median of EXTRA_INDICES, one raster per year in YEARS
var EXPORT_MAP_IMAGES = false;       // 8-bit coloured GeoTIFFs of each index (MAP_YEAR wet season), for QGIS
var EXTRA_INDICES = ['NDVI', 'EVI', 'SAVI', 'NDMI', 'NDRE'];

// ============================ COMMON SETUP (same in every section script) ===
var DISTRICT_NAMES = ['Kondoa', 'Bahi'];
var COLOURS = {Kondoa: '1b9e77', Bahi: 'd95f02'};
var L2A_YEAR = parseInt(L2A_START.substring(0, 4), 10);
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
var distGeom = {
  Kondoa: districts.filter(ee.Filter.eq('DISTRICT', 'Kondoa')).geometry(),
  Bahi: districts.filter(ee.Filter.eq('DISTRICT', 'Bahi')).geometry()
};
var distUnits = districts.map(function (f) { return f.set({UNIT: 'district', WARD: 'ALL'}); });
var wardUnits = wards.map(function (f) { return f.select(['DISTRICT', 'WARD']).set('UNIT', 'ward'); });
var units = EXPORT_WARD_LEVEL ? wardUnits.merge(distUnits) : distUnits;
var worldcover = ee.ImageCollection('ESA/WorldCover/v200').first().select('Map');
var cropMask = worldcover.eq(40);
var today = ee.Date(Date.now());

// Map furniture: north arrow, legend panel (the Code Editor map has its own scale bar).
Map.add(ui.Panel([
  ui.Label('▲', {fontSize: '26px', margin: '0', padding: '0 0 0 2px'}),
  ui.Label('N', {fontSize: '16px', fontWeight: 'bold', margin: '-6px 0 0 6px'})
], null, {position: 'top-right', padding: '4px 10px'}));
var legendPanel = ui.Panel(null, null, {position: 'bottom-left', padding: '6px 10px'});
Map.add(legendPanel);
var showColourLegend = function (title, vis, unitLabel, source) {
  legendPanel.clear();
  legendPanel.add(ui.Label(title, {fontWeight: 'bold', fontSize: '13px', margin: '0 0 4px 0'}));
  var ramp = ee.Image.pixelLonLat().select('longitude')
    .multiply((vis.max - vis.min) / 100).add(vis.min)
    .visualize({min: vis.min, max: vis.max, palette: vis.palette});
  legendPanel.add(ui.Thumbnail({image: ramp, params: {bbox: '0,0,100,8', dimensions: '220x12'},
                                style: {margin: '0'}}));
  legendPanel.add(ui.Panel([
    ui.Label(String(vis.min), {margin: '0', fontSize: '11px', width: '110px'}),
    ui.Label(vis.max + ' ' + unitLabel, {margin: '0', fontSize: '11px', width: '110px', textAlign: 'right'})
  ], ui.Panel.Layout.flow('horizontal')));
  legendPanel.add(ui.Label(source, {fontSize: '10px', color: '555555', maxWidth: '260px'}));
};
var showTextLegend = function (title, lines, source) {
  legendPanel.clear();
  legendPanel.add(ui.Label(title, {fontWeight: 'bold', fontSize: '13px', margin: '0 0 4px 0'}));
  lines.forEach(function (l) { legendPanel.add(ui.Label(l, {fontSize: '11px', margin: '0'})); });
  legendPanel.add(ui.Label(source, {fontSize: '10px', color: '555555', maxWidth: '260px'}));
};
var outlines = function () {
  Map.addLayer(ee.Image().byte().paint({featureCollection: wards, color: 1, width: 1}),
               {palette: 'ffffff'}, 'Ward boundaries');
  Map.addLayer(ee.Image().byte().paint({featureCollection: districts, color: 1, width: 3}),
               {palette: '000000'}, 'District boundaries');
};
var figCount = {};
var saveFig = function (step, name) {          // numbers the figure files for each step
  figCount[step] = (figCount[step] || 0) + 1;
  var n = figCount[step] < 10 ? '0' + figCount[step] : String(figCount[step]);
  print('→ Save the next figure as: ' + FIG + 'F1_3_S' + step + '_' + n + '_' + name + '.png');
};

// ============================ INDEX CATALOGUE (items 1-19, optical) ==========
// Reflectance (0-1) bands: B1 coastal, B2 blue, B3 green, B4 red, B5 red edge 1, B6 red edge 2,
// B7 red edge 3, B8 NIR, B8A narrow NIR, B11 SWIR1, B12 SWIR2.
var VEG = ['a6611a', 'dfc27d', 'f5f5f5', '80cdc1', '018571'];
var MOIST = ['d73027', 'fee090', 'ffffbf', '91bfdb', '4575b4'];
var MOIST_REV = ['4575b4', '91bfdb', 'ffffbf', 'fee090', 'd73027'];
var WATER = ['ffffcc', 'a1dab4', '41b6c4', '225ea8'];
var INDEX_INFO = [
  {item: 1, name: 'NDVI', group: 'A', formula: '(B8-B4)/(B8+B4)', bands: 'B8,B4',
   purpose: 'Normalised difference of NIR and red; tracks green leaf area and canopy cover.',
   agri: 'Crop establishment, peak growth and senescence timing; general vigour and biomass proxy.',
   limit: 'Saturates at high canopy density; affected by soil brightness when cover is sparse.',
   ref: 'Rouse et al. 1974', vis: {min: 0, max: 0.8, palette: VEG}},
  {item: 2, name: 'EVI', group: 'A', formula: '2.5(B8-B4)/(B8+6B4-7.5B2+1)', bands: 'B8,B4,B2',
   purpose: 'NDVI-like index with a blue-band aerosol correction and canopy-background adjustment.',
   agri: 'Better discrimination of dense, well-developed crop canopy than NDVI.',
   limit: 'Needs the blue band; noisy under residual haze. Values clamped to -1..1.5.',
   ref: 'Huete et al. 2002', vis: {min: 0, max: 0.6, palette: VEG}},
  {item: 3, name: 'EVI2', group: 'A', formula: '2.5(B8-B4)/(B8+2.4B4+1)', bands: 'B8,B4',
   purpose: 'Two-band EVI: EVI-like behaviour without the blue band.',
   agri: 'Greenness monitoring where the blue band is unreliable; consistent long time series.',
   limit: 'No aerosol correction. Values clamped to -1..1.5.',
   ref: 'Jiang et al. 2008', vis: {min: 0, max: 0.6, palette: VEG}},
  {item: 4, name: 'GNDVI', group: 'A', formula: '(B8-B3)/(B8+B3)', bands: 'B8,B3',
   purpose: 'Greenness using the green band; more sensitive to chlorophyll concentration than NDVI.',
   agri: 'Crop vigour and nitrogen status in mid-to-late growth.',
   limit: 'Saturates at high chlorophyll; weak in sparse cover.',
   ref: 'Gitelson et al. 1996', vis: {min: 0, max: 0.7, palette: VEG}},
  {item: 5, name: 'SAVI', group: 'B', formula: '1.5(B8-B4)/(B8+B4+0.5)', bands: 'B8,B4',
   purpose: 'NDVI with a soil-adjustment factor (L = 0.5) that suppresses the soil background.',
   agri: 'Early-season emergence and sparse canopies typical of semi-arid cropland.',
   limit: 'Fixed L is a compromise; reduced dynamic range.',
   ref: 'Huete 1988', vis: {min: 0, max: 0.6, palette: VEG}},
  {item: 6, name: 'MSAVI2', group: 'B', formula: '(2B8+1-sqrt((2B8+1)^2-8(B8-B4)))/2', bands: 'B8,B4',
   purpose: 'Soil-adjusted index whose soil factor adjusts itself to vegetation cover.',
   agri: 'Sparse crops and fallow-to-crop transitions; reduces bare-soil noise.',
   limit: 'Very low values over bare soil; scale differs from NDVI.',
   ref: 'Qi et al. 1994', vis: {min: 0, max: 0.6, palette: VEG}},
  {item: 7, name: 'OSAVI', group: 'B', formula: '(B8-B4)/(B8+B4+0.16)', bands: 'B8,B4',
   purpose: 'Soil-adjusted index with an optimised soil factor (0.16).',
   agri: 'Stable greenness over mixed soil colours, especially at early crop stages.',
   limit: 'Assumes a soil line; little benefit under dense canopy.',
   ref: 'Rondeaux et al. 1996', vis: {min: 0, max: 0.7, palette: VEG}},
  {item: 8, name: 'NDRE', group: 'C', formula: '(B8A-B5)/(B8A+B5)', bands: 'B8A,B5',
   purpose: 'Red-edge reflectance responds to leaf chlorophyll content.',
   agri: 'Crop health and nitrogen status; keeps responding where NDVI saturates.',
   limit: 'Red-edge bands are 20 m; weak signal in sparse cover.',
   ref: 'Gitelson and Merzlyak 1994', vis: {min: 0, max: 0.5, palette: VEG}},
  {item: 9, name: 'CIre', group: 'C', formula: 'B7/B5 - 1', bands: 'B7,B5',
   purpose: 'Chlorophyll index with a near-linear response to chlorophyll content.',
   agri: 'Chlorophyll and nitrogen estimation; vigour differences within and between fields.',
   limit: 'Unbounded; unstable where B5 is very low. Values clamped to -1..10.',
   ref: 'Gitelson et al. 2003', vis: {min: 0, max: 3, palette: VEG}},
  {item: 10, name: 'MTCI', group: 'C', formula: '(B6-B5)/(B5-B4)', bands: 'B6,B5,B4',
   purpose: 'Red-edge slope ratio (MERIS Terrestrial Chlorophyll Index) related to chlorophyll content.',
   agri: 'Chlorophyll and nitrogen monitoring in mid-season crops.',
   limit: 'Unstable when B5 is close to B4 (bare soil, sparse crops): pixels with |B5-B4| < 0.005 are masked; clamped to -2..8.',
   ref: 'Dash and Curran 2004', vis: {min: 0, max: 5, palette: VEG}},
  {item: 11, name: 'NDMI', group: 'D', formula: '(B8-B11)/(B8+B11)', bands: 'B8,B11',
   purpose: 'NIR against SWIR1: sensitive to the water content of the canopy.',
   agri: 'Earlier detection of crop moisture stress and wilting risk than NDVI.',
   limit: 'Also responds to soil moisture and canopy structure; not a direct measure of leaf water.',
   ref: 'Gao 1996', vis: {min: -0.2, max: 0.5, palette: MOIST}},
  {item: 12, name: 'MSI', group: 'D', formula: 'B11/B8', bands: 'B11,B8',
   purpose: 'Moisture stress index: HIGHER values mean LESS leaf water (inverse of NDMI).',
   agri: 'Drought-stress screening and irrigation scheduling support.',
   limit: 'Inverse scale; sensitive to dry soil background. Values clamped to 0..5.',
   ref: 'Hunt and Rock 1989', vis: {min: 0.4, max: 1.6, palette: MOIST_REV}},
  {item: 13, name: 'NDWI', group: 'D', formula: '(B3-B8)/(B3+B8)', bands: 'B3,B8',
   purpose: 'Green against NIR (McFeeters): highlights open surface water. NOT vegetation moisture.',
   agri: 'Mapping dams, ponds, flooded fields and water-body masks; not crop water status.',
   limit: 'Vegetation gives negative values; confused by built-up areas and shadows.',
   ref: 'McFeeters 1996', vis: {min: -0.6, max: 0.1, palette: WATER}},
  {item: 14, name: 'MNDWI', group: 'D', formula: '(B3-B11)/(B3+B11)', bands: 'B3,B11',
   purpose: 'Green against SWIR1: better open-water delineation. NOT vegetation moisture.',
   agri: 'Reservoirs, seasonal wetlands, flooding and irrigation water bodies.',
   limit: 'Wet soils and shadows can give false positives; not a crop moisture measure.',
   ref: 'Xu 2006', vis: {min: -0.6, max: 0.1, palette: WATER}},
  {item: 15, name: 'NBR', group: 'E', formula: '(B8-B12)/(B8+B12)', bands: 'B8,B12',
   purpose: 'NIR against SWIR2: sensitive to vegetation vigour and burned or disturbed surfaces.',
   agri: 'Burn scars, clearing, residue burning and vegetation disturbance.',
   limit: 'Designed for fire; absolute values vary with soil and moisture.',
   ref: 'Key and Benson 2006', vis: {min: -0.1, max: 0.6, palette: VEG}},
  {item: 16, name: 'NBR2', group: 'E', formula: '(B11-B12)/(B11+B12)', bands: 'B11,B12',
   purpose: 'SWIR1 against SWIR2: sensitive to residual moisture and to burned or dry soils.',
   agri: 'Separating burned, harvested or bare dry fields; crop-residue detection.',
   limit: 'Low sensitivity to green vegetation; read together with NBR.',
   ref: 'Storey et al. 2016', vis: {min: -0.2, max: 0.3, palette: VEG}},
  {item: 17, name: 'NIRv', group: 'E', formula: 'NDVI x B8', bands: 'B8,B4',
   purpose: 'NIR reflectance of vegetation: emphasises canopy structure and photosynthetic capacity.',
   agri: 'Productivity proxy; reduces soil and mixed-pixel effects.',
   limit: 'Depends on illumination and viewing geometry; no direct biomass units.',
   ref: 'Badgley et al. 2017', vis: {min: 0, max: 0.25, palette: VEG}},
  {item: 18, name: 'SIPI', group: 'E', formula: '(B8-B1)/(B8-B4)', bands: 'B8,B1,B4',
   purpose: 'Structure-insensitive pigment index: carotenoid to chlorophyll ratio.',
   agri: 'Early signs of crop stress and senescence.',
   limit: 'B1 is 60 m and haze-sensitive; unstable when B8 is close to B4: pixels with |B8-B4| < 0.02 are masked; clamped to 0..3.',
   ref: 'Penuelas et al. 1995', vis: {min: 0.8, max: 1.6, palette: MOIST_REV}},
  {item: 19, name: 'VARI', group: 'E', formula: '(B3-B4)/(B3+B4-B2)', bands: 'B3,B4,B2',
   purpose: 'Visible Atmospherically Resistant Index: greenness from visible bands only.',
   agri: 'Greenness where NIR is unavailable; comparison with RGB drone imagery.',
   limit: 'Low sensitivity in dense canopy; unstable where the denominator is near zero (masked below 0.01).',
   ref: 'Gitelson et al. 2002', vis: {min: -0.1, max: 0.4, palette: VEG}}
];
var INDEX_NAMES = INDEX_INFO.map(function (i) { return i.name; });
var INDEX_LOOKUP = {};
INDEX_INFO.forEach(function (i) { INDEX_LOOKUP[i.name] = i; });

// ---- radar indicators (items 20-23, optional module) ----
var RADAR_INFO = [
  {item: '20', name: 'RVI', group: 'F', formula: '4VH/(VV+VH)  (linear gamma0, dual-pol form)', bands: 'VV,VH',
   purpose: 'Dual-polarisation radar vegetation index: rises with the randomness of scattering from vegetation volume.',
   agri: 'Canopy and biomass development through clouds, all season.',
   limit: 'Also affected by soil moisture, roughness and incidence angle; the dual-pol form is an approximation.',
   ref: 'Kim and van Zyl 2009'},
  {item: '21', name: 'VVVH_ratio', group: 'F', formula: 'VV/VH  (linear)', bands: 'VV,VH',
   purpose: 'Co-polarised to cross-polarised backscatter: high when surface scattering dominates.',
   agri: 'Separates soil-dominated (bare, early season) from vegetation-dominated scattering.',
   limit: 'Sensitive to soil moisture, roughness and incidence angle.',
   ref: 'Veloso et al. 2017'},
  {item: '22', name: 'VHVV_ratio', group: 'F', formula: 'VH/VV  (linear); VHVV_dB = VH_dB - VV_dB', bands: 'VV,VH',
   purpose: 'Cross-ratio: rises with vegetation structure and volume scattering.',
   agri: 'Crop growth-stage tracking and phenology.',
   limit: 'Same sensitivities as VV/VH; rain can change it.',
   ref: 'Veloso et al. 2017'},
  {item: '23', name: 'dVV_dB, dVH_dB, VV_anom_dB, VH_anom_dB', group: 'F',
   formula: 'month-to-month change; anomaly = month minus calendar-month mean', bands: 'VV,VH',
   purpose: 'Temporal change indicators of VV and VH backscatter.',
   agri: 'Detecting planting, canopy growth, harvest and rainfall-driven surface change.',
   limit: 'Rain and soil moisture also change backscatter; Sentinel-1B failure (Dec 2021) reduces sampling.',
   ref: 'this assignment'}
];
var indexCatalogue = ee.FeatureCollection(INDEX_INFO.concat(INCLUDE_RADAR ? RADAR_INFO : []).map(function (i) {
  return ee.Feature(null, {item: String(i.item), index: i.name, group: i.group, formula: i.formula,
    bands: i.bands, purpose: i.purpose, agricultural_relevance: i.agri, limitation: i.limit,
    reference: i.ref});
}));
var CATALOGUE_COLS = ['item', 'index', 'formula', 'bands', 'purpose', 'agricultural_relevance', 'limitation'];

var GROUPS = [
  {id: 'A', step: 2, title: 'GROUP A - General vegetation greenness and crop growth',
   names: ['NDVI', 'EVI', 'EVI2', 'GNDVI'],
   guide: 'Compare when each index rises, peaks and falls, and how the wet-season and dry-season values ' +
          'change from year to year. EVI/EVI2 should keep separating dense canopy where NDVI flattens; ' +
          'GNDVI should react more to chlorophyll.'},
  {id: 'B', step: 3, title: 'GROUP B - Soil-adjusted vegetation indices',
   names: ['SAVI', 'MSAVI2', 'OSAVI'],
   guide: 'Look at the dry season and the start of the rains: soil-adjusted indices should stay lower and ' +
          'more stable over bare soil than NDVI. Compare with NDVI from STEP 2.'},
  {id: 'C', step: 4, title: 'GROUP C - Chlorophyll and crop health indices',
   names: ['NDRE', 'CIre', 'MTCI'],
   guide: 'Compare red-edge indices with NDVI at peak growth. Check MTCI maps for masked (blank) pixels: ' +
          'its denominator is unstable over bare soil.'},
  {id: 'D', step: 5, title: 'GROUP D - Vegetation water content, moisture stress and surface water',
   names: ['NDMI', 'MSI', 'NDWI', 'MNDWI'],
   guide: 'NDMI and MSI describe vegetation/soil moisture (MSI is the inverse). NDWI and MNDWI describe ' +
          'OPEN SURFACE WATER and are negative over crops: do not interpret them as plant moisture.'},
  {id: 'E', step: 6, title: 'GROUP E - Biomass, vegetation disturbance and productivity indices',
   names: ['NBR', 'NBR2', 'NIRv', 'SIPI', 'VARI'],
   guide: 'NBR/NBR2 highlight burned, harvested or dry soils; NIRv follows canopy productivity; SIPI and VARI ' +
          'are noisy and are expected to rank lower in STEP 8.'}
];

// Computes all 19 optical indices from a reflectance image (bands scaled 0-1).
var addIndices = function (img) {
  var b1 = img.select('B1'), b2 = img.select('B2'), b3 = img.select('B3'), b4 = img.select('B4');
  var b5 = img.select('B5'), b6 = img.select('B6'), b7 = img.select('B7'), b8 = img.select('B8');
  var b8a = img.select('B8A'), b11 = img.select('B11'), b12 = img.select('B12');
  var ndvi = b8.subtract(b4).divide(b8.add(b4)).rename('NDVI');
  var evi = b8.subtract(b4).multiply(2.5)
    .divide(b8.add(b4.multiply(6)).subtract(b2.multiply(7.5)).add(1)).clamp(-1, 1.5).rename('EVI');
  var evi2 = b8.subtract(b4).multiply(2.5).divide(b8.add(b4.multiply(2.4)).add(1))
    .clamp(-1, 1.5).rename('EVI2');
  var gndvi = b8.subtract(b3).divide(b8.add(b3)).rename('GNDVI');
  var savi = b8.subtract(b4).multiply(1.5).divide(b8.add(b4).add(0.5)).rename('SAVI');
  var t = b8.multiply(2).add(1);
  var msavi2 = t.subtract(t.pow(2).subtract(b8.subtract(b4).multiply(8)).max(0).sqrt())
    .divide(2).rename('MSAVI2');
  var osavi = b8.subtract(b4).divide(b8.add(b4).add(0.16)).rename('OSAVI');
  var ndre = b8a.subtract(b5).divide(b8a.add(b5)).rename('NDRE');
  var cire = b7.divide(b5).subtract(1).clamp(-1, 10).rename('CIre');
  var denM = b5.subtract(b4);
  var mtci = b6.subtract(b5).divide(denM).updateMask(denM.abs().gt(0.005)).clamp(-2, 8).rename('MTCI');
  var ndmi = b8.subtract(b11).divide(b8.add(b11)).rename('NDMI');
  var msi = b11.divide(b8).clamp(0, 5).rename('MSI');
  var ndwi = b3.subtract(b8).divide(b3.add(b8)).rename('NDWI');
  var mndwi = b3.subtract(b11).divide(b3.add(b11)).rename('MNDWI');
  var nbr = b8.subtract(b12).divide(b8.add(b12)).rename('NBR');
  var nbr2 = b11.subtract(b12).divide(b11.add(b12)).rename('NBR2');
  var nirv = ndvi.multiply(b8).rename('NIRv');
  var denS = b8.subtract(b4);
  var sipi = b8.subtract(b1).divide(denS).updateMask(denS.abs().gt(0.02)).clamp(0, 3).rename('SIPI');
  var denV = b3.add(b4).subtract(b2);
  var vari = b3.subtract(b4).divide(denV).updateMask(denV.abs().gt(0.01)).clamp(-1, 1).rename('VARI');
  return ee.Image.cat([ndvi, evi, evi2, gndvi, savi, msavi2, osavi, ndre, cire, mtci, ndmi, msi,
                       ndwi, mndwi, nbr, nbr2, nirv, sipi, vari]);
};

// ============================ SENTINEL-2 COLLECTIONS (2016-2026) =============
// Level-1C (top-of-atmosphere) before L2A_START, Level-2A surface reflectance from L2A_START.
var l1cAll = ee.ImageCollection('COPERNICUS/S2_HARMONIZED').filterBounds(bbox);
var l2aAll = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(bbox);
var csPlus = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED');
var withCloudScore = function (col) {
  return col.filter(ee.Filter.lte('CLOUDY_PIXEL_PERCENTAGE', MAX_SCENE_CLOUD))
    .linkCollection(csPlus, ['cs_cdf'])
    .filter(ee.Filter.listContains('system:band_names', 'cs_cdf'));
};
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
// The date filter is applied BEFORE the Cloud Score+ join. Joining the whole 2016-2026 archive first
// needs far too much memory ("User memory limit exceeded").
var scenesBetween = function (start, end) {       // start, end: ee.Date; Level-1C before L2A_YEAR, else Level-2A
  var l1 = withCloudScore(l1cAll.filterDate(start, end)).map(maskL1C);
  var l2 = withCloudScore(l2aAll.filterDate(start, end)).map(maskL2A);
  return ee.ImageCollection(ee.Algorithms.If(start.get('year').lt(L2A_YEAR), l1, l2));
};
var rawCount = function (start, end) {            // cheap scene count (no join) after the cloud-cover filter
  var c1 = l1cAll.filterDate(start, end).filter(ee.Filter.lte('CLOUDY_PIXEL_PERCENTAGE', MAX_SCENE_CLOUD)).size();
  var c2 = l2aAll.filterDate(start, end).filter(ee.Filter.lte('CLOUDY_PIXEL_PERCENTAGE', MAX_SCENE_CLOUD)).size();
  return ee.Number(ee.Algorithms.If(start.get('year').lt(L2A_YEAR), c1, c2));
};

// Median composite of clear observations, plus the 19 indices and the number of clear views.
var s2Composite = function (col) {
  var med = col.median();
  return ee.Image.cat([med, addIndices(med), col.select('B4').count().rename('n_clear')]);
};
var rawTimes = function (col) {
  return ee.List(col.filter(ee.Filter.lte('CLOUDY_PIXEL_PERCENTAGE', MAX_SCENE_CLOUD))
    .aggregate_array('system:time_start'));
};
var s2MonthKeys = rawTimes(l1cAll.filterDate(START, L2A_START)).cat(rawTimes(l2aAll.filterDate(L2A_START, END)))
  .map(function (t) { return ee.Date(t).format('YYYY-MM'); }).distinct().sort();
var MONTH_BANDS = S2_BANDS.concat(INDEX_NAMES).concat(['n_clear']);
var fallbackMonth = ee.Image.constant(MONTH_BANDS.map(function () { return 0; })).rename(MONTH_BANDS)
  .updateMask(ee.Image.constant(0));
var s2Monthly = ee.ImageCollection.fromImages(s2MonthKeys.map(function (m) {
  var start = ee.Date.parse('YYYY-MM', m);
  var sub = scenesBetween(start, start.advance(1, 'month'));
  var n = sub.size();
  var img = ee.Image(ee.Algorithms.If(n.gt(0), s2Composite(sub), fallbackMonth));
  return img.set({'system:time_start': start.millis(), month: m, n_scenes: n,
                  product: ee.Algorithms.If(start.get('year').lt(L2A_YEAR), 'L1C', 'L2A')});
}));

// ---- Period composites for EVERY year (annual, wet, dry); empty periods return a masked image ----
var PERIODS = [
  {id: 'annual', label: 'Annual median', startMonth: 1, months: 12},
  {id: 'wet', label: 'Wet season (Feb-Mar)', startMonth: WET.startMonth, months: WET.months},
  {id: 'dry', label: 'Dry season (Aug-Sep)', startMonth: DRY.startMonth, months: DRY.months}
];
var COMP_BANDS = INDEX_NAMES.concat(['B8']);
var fallbackFull = ee.Image.constant(COMP_BANDS.map(function () { return 0; })).rename(COMP_BANDS)
  .updateMask(ee.Image.constant(0));
var periodScenes = function (y, p) {
  var start = ee.Date.fromYMD(y, p.startMonth, 1);
  return scenesBetween(start, start.advance(p.months, 'month'));
};
var periodCount = function (y, p) {         // scenes that pass the cloud-cover filter (cheap, no join)
  var start = ee.Date.fromYMD(y, p.startMonth, 1);
  return rawCount(start, start.advance(p.months, 'month'));
};
var periodFull = function (y, p) {         // indices + B8 of the period median (masked if no scene)
  var sub = periodScenes(y, p);
  var med = sub.median();
  return ee.Image(ee.Algorithms.If(sub.size().gt(0), addIndices(med).addBands(med.select('B8')), fallbackFull));
};
var periodIndices = function (y, p) { return periodFull(y, p).select(INDEX_NAMES); };
var productOf = function (y) { return y < L2A_YEAR ? 'L1C' : 'L2A'; };

// Mean of the chosen indices over cropland for every year and period, per region.
var yearlyTable = function (names, regions) {
  var rows = [];
  YEARS.forEach(function (y) {
    PERIODS.forEach(function (p) {
      var img = periodIndices(y, p).select(names).updateMask(cropMask);
      var nScenes = periodCount(y, p);
      rows.push(img.reduceRegions({collection: regions, reducer: ee.Reducer.mean(),
          scale: STATS_SCALE, tileScale: 16})
        .map(function (f) {
          return f.set({year: y, year_label: String(y), period: p.id, n_scenes: nScenes,
                        product: productOf(y)});
        }));
    });
  });
  return ee.FeatureCollection(rows).flatten();
};

// Seasonal composites of the example year (full band set, used for maps-free tests)
var s2Season = function (year, season) {
  var start = ee.Date.fromYMD(year, season.startMonth, 1);
  return s2Composite(scenesBetween(start, start.advance(season.months, 'month'))).clip(studyArea);
};
var s2Wet = s2Season(MAP_YEAR, WET);
var s2Dry = s2Season(MAP_YEAR, DRY);

// ============================ SENTINEL-1 (OPTIONAL MODULE, GROUP F) ==========
var s1All = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filterBounds(bbox).filterDate(START, END)
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.eq('resolution_meters', 10))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VV'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'));
var passHist = ee.Dictionary(s1All.aggregate_histogram('orbitProperties_pass'));
var passCounts = ee.List(passHist.values());
var autoPass = ee.String(passHist.keys().get(passCounts.indexOf(passCounts.reduce(ee.Reducer.max()))));
var pass = ORBIT_PASS === 'AUTO' ? autoPass : ee.String(ORBIT_PASS);
var s1 = s1All.filter(ee.Filter.eq('orbitProperties_pass', pass));
var toLinear = function (db) { return db.multiply(Math.LN10 / 10).exp(); };   // 10^(dB/10)
var toDb = function (lin) { return lin.log10().multiply(10); };
var leeFilter = function (band) {            // Lee (1980) speckle filter, linear power units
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
  var valid = db.select('VV').gt(-30).and(db.select('VH').gt(-35));
  var cosTheta = img.select('angle').multiply(Math.PI / 180).cos();
  var gamma0 = toLinear(db).divide(cosTheta);                             // sigma0 -> gamma0
  if (applySpeckle) {
    gamma0 = ee.Image.cat([leeFilter(gamma0.select('VV')), leeFilter(gamma0.select('VH'))]);
  }
  return ee.Image(gamma0.updateMask(valid).copyProperties(img, [
    'system:time_start', 'platform_number', 'relativeOrbitNumber_start']));
};
var s1Indicators = function (lin) {
  var vv = lin.select('VV');
  var vh = lin.select('VH');
  return ee.Image.cat([
    toDb(vv).rename('VV_dB'), toDb(vh).rename('VH_dB'),
    toDb(vh.divide(vv)).rename('VHVV_dB'),
    vv.divide(vh).rename('VVVH_ratio'), vh.divide(vv).rename('VHVV_ratio'),
    vh.multiply(4).divide(vv.add(vh)).rename('RVI')
  ]).copyProperties(lin, ['system:time_start']);
};
var s1Stats = s1.map(function (img) { return s1Preprocess(img, false); });
var s1Maps = s1.map(function (img) { return s1Preprocess(img, true); });
var s1MonthKeys = ee.List(s1Stats.aggregate_array('system:time_start'))
  .map(function (t) { return ee.Date(t).format('YYYY-MM'); }).distinct().sort();
var s1Monthly = ee.ImageCollection.fromImages(s1MonthKeys.map(function (m) {
  var start = ee.Date.parse('YYYY-MM', m);
  var sub = s1Stats.filterDate(start, start.advance(1, 'month'));
  return ee.Image(s1Indicators(sub.mean())).set({
    'system:time_start': start.millis(), month: m, n_images: sub.size()});
}));
var s1Clim = ee.ImageCollection.fromImages(ee.List.sequence(1, 12).map(function (m) {
  return s1Monthly.filter(ee.Filter.calendarRange(m, m, 'month')).select(['VV_dB', 'VH_dB'])
    .mean().set('month', m);
}));
var s1Change = s1Monthly.map(function (img) {            // item 23: temporal change indicators
  var start = ee.Date(img.get('system:time_start'));
  var prevCol = s1Monthly.filterDate(start.advance(-1, 'month'), start);
  var emptyImg = ee.Image.constant([0, 0]).rename(['VV_dB', 'VH_dB']).updateMask(ee.Image.constant(0));
  var prev = ee.Image(ee.Algorithms.If(prevCol.size().gt(0),
    prevCol.first().select(['VV_dB', 'VH_dB']), emptyImg));
  var clim = ee.Image(s1Clim.filter(ee.Filter.eq('month', start.get('month'))).first());
  return ee.Image(img
    .addBands(img.select('VV_dB').subtract(prev.select('VV_dB')).rename('dVV_dB'))
    .addBands(img.select('VH_dB').subtract(prev.select('VH_dB')).rename('dVH_dB'))
    .addBands(img.select('VV_dB').subtract(clim.select('VV_dB')).rename('VV_anom_dB'))
    .addBands(img.select('VH_dB').subtract(clim.select('VH_dB')).rename('VH_anom_dB'))
    .copyProperties(img, ['system:time_start', 'month', 'n_images']));
});
var s1Season = function (year, season) {
  var start = ee.Date.fromYMD(year, season.startMonth, 1);
  return ee.Image(s1Indicators(s1Maps.filterDate(start, start.advance(season.months, 'month')).mean()))
    .clip(studyArea);
};
var s1Wet = s1Season(MAP_YEAR, WET);
var s1Dry = s1Season(MAP_YEAR, DRY);
var s1Annual = ee.Image(s1Indicators(s1Maps.filterDate(MAP_YEAR + '-01-01', (MAP_YEAR + 1) + '-01-01')
  .mean())).clip(studyArea);
var S1_INFO = {
  VV_dB: {label: 'VV backscatter (dB)', vis: {min: -16, max: -4, palette: ['000004', '721f81', 'f1605d', 'fcfdbf']}},
  VH_dB: {label: 'VH backscatter (dB)', vis: {min: -23, max: -11, palette: ['000004', '721f81', 'f1605d', 'fcfdbf']}},
  VHVV_dB: {label: 'VH/VV ratio (dB)', vis: {min: -12, max: -5, palette: ['440154', '31688e', '35b779', 'fde725']}},
  VVVH_ratio: {label: 'VV/VH ratio (linear)', vis: {min: 2, max: 10, palette: ['fde725', '35b779', '31688e', '440154']}},
  VHVV_ratio: {label: 'VH/VV ratio (linear)', vis: {min: 0.1, max: 0.4, palette: ['440154', '31688e', '35b779', 'fde725']}},
  RVI: {label: 'Radar vegetation index (RVI)', vis: {min: 0.2, max: 0.8, palette: ['a6611a', 'f5f5f5', '018571']}}
};
var S1_NAMES = Object.keys(S1_INFO);

// ============================ HELPERS ========================================
var s2MonthlyCrop = function (bands) {
  return s2Monthly.filterDate(CHART_START, END).map(function (img) {
    return ee.Image(img.select(bands).updateMask(cropMask).copyProperties(img, ['system:time_start']));
  });
};
var s1MonthlyCrop = function (bands) {
  return s1Change.filterDate(CHART_START, END).map(function (img) {
    return ee.Image(img.select(bands).updateMask(cropMask).copyProperties(img, ['system:time_start']));
  });
};
var districtLines = function (col, title, yTitle) {   // one chart per district, one line per band
  DISTRICT_NAMES.forEach(function (name) {
    print(ui.Chart.image.series({imageCollection: col, region: distGeom[name],
        reducer: ee.Reducer.mean(), scale: 300})
      .setOptions({title: name + ': ' + title, vAxis: {title: yTitle}, lineWidth: 1.5, pointSize: 3}));
  });
};
var twoDistrictLine = function (col, title, yTitle) {        // one chart, one line per district
  print(ui.Chart.image.seriesByRegion({imageCollection: col, regions: districts,
      reducer: ee.Reducer.mean(), scale: 300, seriesProperty: 'DISTRICT'})
    .setOptions({title: title, vAxis: {title: yTitle}, lineWidth: 1.5, pointSize: 3,
                 colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));
};
var DIVERGING = ['d7191c', 'ffffbf', '1a9641'];
var CHANGE_LABEL = 'Change: wet minus dry';

// ============================ STEP 1: STUDY AREA, COVERAGE PER YEAR, CATALOGUE
if (STEP === 1) {
  print('STEP 1 - Wards in the study area:', wards.size());
  print('STEP 1 - Wards per district:', wards.aggregate_histogram('DISTRICT'));
  print('STEP 1 - Run date (2026 is an incomplete year):', today.format('YYYY-MM-dd'));
  var perYear = ee.FeatureCollection(YEARS.map(function (y) {
    return ee.Feature(null, {
      year_label: String(y),
      'Level-1C scenes (TOA)': l1cAll.filter(ee.Filter.calendarRange(y, y, 'year')).size(),
      'Level-2A scenes (surface reflectance)': l2aAll.filter(ee.Filter.calendarRange(y, y, 'year')).size(),
      'Scenes used in this script': rawCount(ee.Date.fromYMD(y, 1, 1), ee.Date.fromYMD(y + 1, 1, 1)),
      product_used: productOf(y)});
  }));
  print('STEP 1 - SENTINEL-2 COVERAGE PER YEAR (scenes over the study area; the product used is shown):',
    perYear.select(['year_label', 'Level-1C scenes (TOA)', 'Level-2A scenes (surface reflectance)',
                    'Scenes used in this script', 'product_used'], null, false));
  saveFig(1, 's2_scenes_per_year');
  print(ui.Chart.feature.byFeature(perYear, 'year_label',
      ['Level-1C scenes (TOA)', 'Level-2A scenes (surface reflectance)']).setChartType('ColumnChart')
    .setOptions({title: 'Sentinel-2 scenes per year over Kondoa and Bahi', vAxis: {title: 'Scenes'},
                 hAxis: {title: 'Year'}, colors: ['#bdbdbd', '#e31a1c']}));
  print('STEP 1 - First and last Level-1C date:',
    ee.Date(l1cAll.aggregate_min('system:time_start')).format('YYYY-MM-dd'),
    ee.Date(l1cAll.aggregate_max('system:time_start')).format('YYYY-MM-dd'));
  print('STEP 1 - First and last Level-2A date:',
    ee.Date(l2aAll.aggregate_min('system:time_start')).format('YYYY-MM-dd'),
    ee.Date(l2aAll.aggregate_max('system:time_start')).format('YYYY-MM-dd'));
  print('STEP 1 - 2016-2018 use Level-1C (TOA reflectance, no atmospheric correction) because Level-2A ' +
        'is not available for this area before ' + L2A_START + '. From ' + L2A_START + ' Level-2A is used. ' +
        'Treat comparisons across this boundary with caution (see STEP 9).');
  print('STEP 1 - INDEX CATALOGUE (formula, bands, purpose, agricultural relevance, limitation):',
    indexCatalogue.select(CATALOGUE_COLS, null, false));
  print('STEP 1 - Bands: B1 coastal, B2 blue, B3 green, B4 red, B5/B6/B7 red edge, B8 NIR, ' +
        'B8A narrow NIR, B11 SWIR1, B12 SWIR2. Reflectance = DN / 10000.');
  Map.centerObject(districts, 8);
  Map.setOptions('SATELLITE');
  Map.addLayer(cropMask.selfMask().clip(studyArea), {palette: ['f096ff']}, 'Cropland (WorldCover)');
  outlines();
  showTextLegend('Study area and cropland',
    ['Pink: cropland, ESA WorldCover 2021 (class 40)', 'Black: district boundary',
     'White: ward boundary', 'All index statistics use the cropland mask'],
    'Sources: NBS 2022 PHC; ESA WorldCover v200.');
}

// ============================ OPTICAL GROUP STEPS (2-6) ======================
var runOpticalGroup = function (g) {
  var names = g.names;
  var tag = 'STEP ' + g.step + ' (' + g.id + ') - ';
  print(g.title);
  print(tag + 'Scientific purpose, agricultural relevance and limitations:',
    indexCatalogue.filter(ee.Filter.inList('index', names)).select(CATALOGUE_COLS, null, false));
  print(tag + 'Sentinel-2 preprocessing: Cloud Score+ cs_cdf >= ' + CS_THRESHOLD + ' (plus the L2A scene ' +
        'classification from ' + L2A_START + '); Level-1C before ' + L2A_START + ', Level-2A after; ' +
        'median composites; cropland pixels only; statistics at ' + STATS_SCALE + ' m.');

  // 1) EVERY YEAR: district mean over cropland for the annual, wet-season and dry-season composites
  var yearly = yearlyTable(names, districts);
  print(tag + 'DISTRICT MEAN FOR EVERY YEAR ' + YEARS[0] + '-' + YEARS[YEARS.length - 1] +
        ' (period: annual, wet = Feb-Mar, dry = Aug-Sep; n_scenes = 0 means no usable scene):',
    yearly.sort('year').select(['DISTRICT', 'year', 'period', 'product', 'n_scenes'].concat(names), null, false));
  DISTRICT_NAMES.forEach(function (name) {
    PERIODS.forEach(function (p) {
      saveFig(g.step, 'yearly_' + p.id + '_' + name.toLowerCase());
      print(ui.Chart.feature.byFeature(yearly.filter(ee.Filter.and(
          ee.Filter.eq('DISTRICT', name), ee.Filter.eq('period', p.id))).sort('year'),
          'year_label', names).setChartType('ColumnChart')
        .setOptions({title: name + ': ' + p.label + ' mean of group ' + g.id + ' indices by year (cropland)',
                     vAxis: {title: 'Index value'}, hAxis: {title: 'Year (2016-2018 Level-1C, 2019+ Level-2A)'}}));
    });
  });

  // 2) Spatial maps: drop-down lists for the index, YEAR and period
  var periodNames = PERIODS.map(function (p) { return p.label; }).concat([CHANGE_LABEL]);
  Map.centerObject(districts, 8);
  Map.setOptions('SATELLITE');
  var draw;
  var indexSelect = ui.Select({items: names, value: names[0], onChange: function () { draw(); }});
  var yearSelect = ui.Select({items: YEARS.map(String), value: String(MAP_YEAR), onChange: function () { draw(); }});
  var periodSelect = ui.Select({items: periodNames, value: periodNames[1], onChange: function () { draw(); }});
  draw = function () {
    var name = indexSelect.getValue();
    var y = parseInt(yearSelect.getValue(), 10);
    var period = periodSelect.getValue();
    var info = INDEX_LOOKUP[name];
    var img, vis, title;
    if (period === CHANGE_LABEL) {
      var d = (info.vis.max - info.vis.min) / 3;
      img = periodIndices(y, PERIODS[1]).select(name).subtract(periodIndices(y, PERIODS[2]).select(name));
      vis = {min: -d, max: d, palette: DIVERGING};
      title = name + ': wet minus dry season, ' + y;
    } else {
      var p = PERIODS.filter(function (q) { return q.label === period; })[0];
      img = periodIndices(y, p).select(name);
      vis = info.vis;
      title = name + ' - ' + period + ', ' + y;
      periodCount(y, p).evaluate(function (n) {
        print(title + ': scenes passing the cloud-cover filter = ' + n + ' (' + productOf(y) + ')');
      });
    }
    Map.layers().reset();
    Map.addLayer(img.clip(studyArea).updateMask(cropMask.multiply(0.55).add(0.45)), vis, title);
    outlines();
    showColourLegend(title, vis, '', info.formula + '. Sentinel-2 ' + productOf(y) +
      ', Cloud Score+ masked. Non-cropland faded.');
  };
  Map.add(ui.Panel([indexSelect, yearSelect, periodSelect], ui.Panel.Layout.flow('horizontal'),
    {position: 'top-left', padding: '0'}));
  draw();
  print(tag + 'MAPS: choose index, YEAR and period in the drop-down lists (top left). Screenshot at least ' +
        'the wet and dry season of the first, middle and last year for every index of this group.');
  saveFig(g.step, 'map_<INDEX>_<year>_<period>  (screenshots)');

  // 3) Monthly profiles 2016-2026 and calendar-month climatology
  print(tag + 'MONTHLY PROFILES from ' + CHART_START + ' (district mean over cropland; gaps = no usable scene).');
  DISTRICT_NAMES.forEach(function (name) { saveFig(g.step, 'monthly_profile_' + name.toLowerCase()); });
  districtLines(s2MonthlyCrop(names), 'monthly group ' + g.id + ' indices over cropland (' +
    names.join(', ') + ')', 'Index value');
  DISTRICT_NAMES.forEach(function (name) {
    var clim = ee.FeatureCollection(ee.List.sequence(1, 12).map(function (m) {
      var img = s2Monthly.filter(ee.Filter.calendarRange(L2A_YEAR, 2025, 'year'))
        .filter(ee.Filter.calendarRange(m, m, 'month')).select(names).mean().updateMask(cropMask);
      return ee.Feature(null, img.reduceRegion({reducer: ee.Reducer.mean(), geometry: distGeom[name],
        scale: 300, maxPixels: 1e10, tileScale: 8})).set('month', m);
    }));
    saveFig(g.step, 'climatology_' + name.toLowerCase());
    print(ui.Chart.feature.byFeature(clim, 'month', names)
      .setOptions({title: name + ': mean monthly group ' + g.id + ' index values ' + L2A_YEAR +
                          '-2025 (Level-2A years, cropland)',
                   hAxis: {title: 'Month (1 = January)'}, vAxis: {title: 'Index value'},
                   lineWidth: 2, pointSize: 3}));
  });
  print(tag + 'HOW TO INTERPRET: ' + g.guide);
};
GROUPS.forEach(function (g) {
  if (STEP === g.step) { runOpticalGroup(g); }
});

// ============================ STEP 7: GROUP F, SENTINEL-1 RADAR (OPTIONAL) ===
if (STEP === 7) {
  if (!INCLUDE_RADAR) {
    print('STEP 7 - The radar module is switched off (INCLUDE_RADAR = false). This section is based on ' +
          'Sentinel-2. Set INCLUDE_RADAR = true in SETTINGS to compute items 20-23 (Sentinel-1) here; ' +
          'the assignment mandate still asks for radar indicators, and Section 1.2 produced radar products.');
  } else {
    print('GROUP F - Sentinel-1 radar-derived vegetation indicators (items 20-23)');
    print('STEP 7 (F) - Scientific purpose, agricultural relevance and limitations:',
      indexCatalogue.filter(ee.Filter.eq('group', 'F')).select(CATALOGUE_COLS, null, false));
    print('STEP 7 (F) - Orbit pass used:', pass);
    print('STEP 7 (F) - Preprocessing: dB -> linear; sigma0 -> gamma0 = sigma0/cos(incidence angle); Lee ' +
          (2 * LEE_RADIUS + 1) + 'x' + (2 * LEE_RADIUS + 1) + ' filter (ENL ' + ENL + ') for maps; ' +
          'monthly mean composites in linear units for time series.');
    var s1Means = function (img, label) {
      return img.select(S1_NAMES).updateMask(cropMask).reduceRegions({
        collection: districts, reducer: ee.Reducer.mean(), scale: STATS_SCALE, tileScale: 16})
        .map(function (f) { return f.set('period', label); });
    };
    print('STEP 7 (F) - District mean over cropland, ' + MAP_YEAR + ':',
      s1Means(s1Wet, 'wet').merge(s1Means(s1Dry, 'dry')).merge(s1Means(s1Annual, 'annual'))
        .select(['DISTRICT', 'period'].concat(S1_NAMES), null, false));
    var s1Periods = {};
    s1Periods['Wet season, Feb-Mar ' + MAP_YEAR] = s1Wet;
    s1Periods['Dry season, Aug-Sep ' + MAP_YEAR] = s1Dry;
    s1Periods['Annual mean ' + MAP_YEAR] = s1Annual;
    s1Periods[CHANGE_LABEL] = 'change';
    var s1PeriodNames = Object.keys(s1Periods);
    var s1Choices = ['RGB (R=VV, G=VH, B=VH/VV)'].concat(S1_NAMES);
    Map.centerObject(districts, 8);
    Map.setOptions('SATELLITE');
    var drawRadar;
    var radarSelect = ui.Select({items: s1Choices, value: 'RVI', onChange: function () { drawRadar(); }});
    var radarPeriod = ui.Select({items: s1PeriodNames, value: s1PeriodNames[0], onChange: function () { drawRadar(); }});
    drawRadar = function () {
      var name = radarSelect.getValue();
      var period = radarPeriod.getValue();
      var wetDryChange = period === CHANGE_LABEL;
      Map.layers().reset();
      if (name === s1Choices[0]) {
        var rgbVis = {bands: ['VV_dB', 'VH_dB', 'VHVV_dB'], min: [-14, -21, -10], max: [-4, -11, -4]};
        var src = wetDryChange ? s1Wet : s1Periods[period];
        Map.addLayer(src, rgbVis, 'S1 RGB - ' + (wetDryChange ? s1PeriodNames[0] : period));
        showTextLegend('Sentinel-1 colour composite',
          ['Red: VV (dB)', 'Green: VH (dB)', 'Blue: VH/VV (dB)', 'Green-yellow: dense vegetation',
           'Dark: smooth, dry surfaces'], 'Sentinel-1 GRD, gamma0, Lee filtered.');
      } else {
        var info = S1_INFO[name];
        var img, vis, title;
        if (wetDryChange) {
          var d = (info.vis.max - info.vis.min) / 3;
          img = s1Wet.select(name).subtract(s1Dry.select(name));
          vis = {min: -d, max: d, palette: DIVERGING};
          title = info.label + ': wet minus dry season ' + MAP_YEAR;
        } else {
          img = s1Periods[period].select(name);
          vis = info.vis;
          title = info.label + ' - ' + period;
        }
        Map.addLayer(img.updateMask(cropMask.multiply(0.55).add(0.45)), vis, title);
        showColourLegend(title, vis, '', 'Sentinel-1 GRD IW, gamma0, Lee filtered. Non-cropland faded.');
      }
      outlines();
    };
    Map.add(ui.Panel([radarSelect, radarPeriod], ui.Panel.Layout.flow('horizontal'),
      {position: 'top-left', padding: '0'}));
    drawRadar();
    saveFig(7, 'map_<INDICATOR>_<period>  (screenshots)');
    DISTRICT_NAMES.forEach(function (name) { saveFig(7, 'vv_vh_monthly_' + name.toLowerCase()); });
    districtLines(s1MonthlyCrop(['VV_dB', 'VH_dB']), 'monthly Sentinel-1 backscatter over cropland (gamma0)',
      'Backscatter (dB)');
    saveFig(7, 'rvi_monthly');
    twoDistrictLine(s1MonthlyCrop('RVI'), 'Monthly radar vegetation index (RVI) over cropland', 'RVI');
    saveFig(7, 'vvvh_ratio_monthly');
    twoDistrictLine(s1MonthlyCrop('VVVH_ratio'), 'Monthly VV/VH ratio over cropland (linear)', 'VV/VH');
    saveFig(7, 'vhvv_ratio_monthly');
    twoDistrictLine(s1MonthlyCrop('VHVV_ratio'), 'Monthly VH/VV ratio over cropland (linear)', 'VH/VV');
    DISTRICT_NAMES.forEach(function (name) { saveFig(7, 'change_dvv_dvh_' + name.toLowerCase()); });
    districtLines(s1MonthlyCrop(['dVV_dB', 'dVH_dB']),
      'month-to-month change in backscatter over cropland (dB)', 'Change (dB)');
    saveFig(7, 'vh_anomaly');
    twoDistrictLine(s1MonthlyCrop('VH_anom_dB'), 'VH anomaly against the calendar-month mean (dB)', 'Anomaly (dB)');
    print('Note: Sentinel-1B failed in December 2021, so scene counts fall afterwards.');
  }
}

// ============================ SENSITIVITY ANALYSIS (STEPS 8 and 10) ==========
var statsReducer = ee.Reducer.mean().combine({reducer2: ee.Reducer.stdDev(), sharedInputs: true});
var periodStatsDict = function (img, names) {
  return ee.Dictionary(img.select(names).updateMask(cropMask).reduceRegion({
    reducer: statsReducer, geometry: studyArea, scale: STATS_SCALE, maxPixels: 1e10, tileScale: 16}));
};
var validDict = function (img) {          // share of cropland pixels where each index is valid
  return ee.Dictionary(img.select(INDEX_NAMES.concat(['B8'])).mask().updateMask(cropMask).reduceRegion({
    reducer: ee.Reducer.mean(), geometry: studyArea, scale: STATS_SCALE, maxPixels: 1e10, tileScale: 16}));
};
var num = function (v) { return ee.Number(ee.Algorithms.If(v, v, 0)); };   // null (no data) -> 0

// ---- (a) per-year sensitivity: separability, soil noise and validity for EVERY year ----
var yearSens = [];
YEARS.forEach(function (y) {
  var wetImg = periodFull(y, PERIODS[1]);
  var dryImg = periodFull(y, PERIODS[2]);
  var wd = periodStatsDict(wetImg, INDEX_NAMES);
  var dd = periodStatsDict(dryImg, INDEX_NAMES);
  var wv = validDict(wetImg);
  var dv = validDict(dryImg);
  var nWet = periodCount(y, PERIODS[1]);
  var nDry = periodCount(y, PERIODS[2]);
  INDEX_NAMES.forEach(function (n) {
    var mw = num(wd.get(n + '_mean')), md = num(dd.get(n + '_mean'));
    var sw = num(wd.get(n + '_stdDev')), sd = num(dd.get(n + '_stdDev'));
    var diff = mw.subtract(md).abs();
    yearSens.push(ee.Feature(null, {
      year: y, year_label: String(y), product: productOf(y), index: n, group: INDEX_LOOKUP[n].group,
      n_scenes_wet: nWet, n_scenes_dry: nDry,
      mean_wet: mw, mean_dry: md, sd_wet: sw, sd_dry: sd,
      separability: diff.divide(sw.pow(2).add(sd.pow(2)).divide(2).sqrt()),
      soil_noise_ratio: sd.divide(diff),
      valid_fraction: num(wv.get(n)).divide(num(wv.get('B8'))).add(num(dv.get(n)).divide(num(dv.get('B8')))).divide(2)
    }));
  });
});
var yearlySensitivity = ee.FeatureCollection(yearSens);

// ---- (b) correlation analysis for the example year MAP_YEAR ----
var wetD = periodStatsDict(s2Wet, INDEX_NAMES);
var dryD = periodStatsDict(s2Dry, INDEX_NAMES);
var wetV = validDict(s2Wet);
var dryV = validDict(s2Dry);
var sampleStack = function (img, label) {      // random cropland pixels (stratified on the cropland class)
  var stack = img.select(INDEX_NAMES.concat(['B4', 'B8', 'B11'])).addBands(cropMask.rename('crop'));
  return stack.stratifiedSample({numPoints: SAMPLE_N, classBand: 'crop', classValues: [1],
    classPoints: [SAMPLE_N], region: studyArea, scale: 30, seed: 11, dropNulls: false, tileScale: 16})
    .map(function (f) { return f.set('period', label); });
};
var allSamples = sampleStack(s2Wet, 'wet').merge(sampleStack(s2Dry, 'dry'));
var drySamples = allSamples.filter(ee.Filter.eq('period', 'dry'));
var corr = function (fc, a, b) {
  var ok = fc.filter(ee.Filter.notNull([a, b]));
  return ee.Number(ee.Dictionary(ok.reduceColumns({
    reducer: ee.Reducer.pearsonsCorrelation(), selectors: [a, b]})).get('correlation'));
};
var sensitivity = ee.FeatureCollection(INDEX_NAMES.map(function (n) {
  var mw = ee.Number(wetD.get(n + '_mean')), md = ee.Number(dryD.get(n + '_mean'));
  var sw = ee.Number(wetD.get(n + '_stdDev')), sd = ee.Number(dryD.get(n + '_stdDev'));
  var diff = mw.subtract(md).abs();
  var separability = diff.divide(sw.pow(2).add(sd.pow(2)).divide(2).sqrt());
  var validFrac = ee.Number(wetV.get(n)).divide(ee.Number(wetV.get('B8')))
    .add(ee.Number(dryV.get(n)).divide(ee.Number(dryV.get('B8')))).divide(2);
  var rSoil = corr(drySamples, n, 'B4');
  return ee.Feature(null, {
    year: MAP_YEAR, index: n, group: INDEX_LOOKUP[n].group,
    mean_wet: mw, mean_dry: md, sd_wet: sw, sd_dry: sd,
    separability: separability, soil_noise_ratio: sd.divide(diff), valid_fraction: validFrac,
    r_soil_B4_dry: rSoil,                               // soil brightness (red) in the dry season
    r_soil_B11_dry: corr(drySamples, n, 'B11'),         // soil brightness (SWIR1) in the dry season
    r_greenness_NDVI: corr(allSamples, n, 'NDVI'),
    r_chlorophyll_NDRE: corr(allSamples, n, 'NDRE'),
    r_moisture_NDMI: corr(allSamples, n, 'NDMI'),
    r_biomass_NIRv: corr(allSamples, n, 'NIRv'),
    // Ranking aid only: seasonal signal x validity x robustness to soil background.
    screening_score: separability.multiply(validFrac).multiply(ee.Number(1).subtract(rSoil.abs().min(1)))
  });
}));
var corrMatrix = ee.FeatureCollection(INDEX_NAMES.map(function (a) {
  var props = {index: a};
  INDEX_NAMES.forEach(function (b) { props[b] = corr(allSamples, a, b); });
  return ee.Feature(null, props);
}));
// Radar indicators (optional): wet-dry separability of the Lee-filtered seasonal composites
var radarSens = ee.FeatureCollection(S1_NAMES.map(function (n) {
  var wd = periodStatsDict(s1Wet, S1_NAMES);
  var dd = periodStatsDict(s1Dry, S1_NAMES);
  var mw = ee.Number(wd.get(n + '_mean')), md = ee.Number(dd.get(n + '_mean'));
  var sw = ee.Number(wd.get(n + '_stdDev')), sd = ee.Number(dd.get(n + '_stdDev'));
  return ee.Feature(null, {index: n, mean_wet: mw, mean_dry: md, sd_wet: sw, sd_dry: sd,
    separability: mw.subtract(md).abs().divide(sw.pow(2).add(sd.pow(2)).divide(2).sqrt()),
    soil_noise_ratio: sd.divide(mw.subtract(md).abs())});
}));

// ============================ STEP 8: SENSITIVITY COMPARISON =================
if (STEP === 8) {
  print('STEP 8a - SENSITIVITY FOR EVERY YEAR ' + YEARS[0] + '-' + YEARS[YEARS.length - 1] +
        ': wet-dry separability, soil-background noise and validity of all ' + INDEX_NAMES.length +
        ' optical indices (n_scenes_wet or n_scenes_dry = 0 means that year has no usable scene, values are 0):');
  print('STEP 8a - Table (sorted by year):',
    yearlySensitivity.sort('year').select(['year', 'product', 'index', 'group', 'n_scenes_wet', 'n_scenes_dry',
      'separability', 'soil_noise_ratio', 'valid_fraction'], null, false));
  GROUPS.forEach(function (g) {
    saveFig(8, 'separability_by_year_group_' + g.id);
    print(ui.Chart.feature.groups(yearlySensitivity.filter(ee.Filter.inList('index', g.names)),
        'year_label', 'separability', 'index').setChartType('LineChart')
      .setOptions({title: 'Wet-dry separability by year, group ' + g.id + ' (' + g.names.join(', ') + ')',
                   vAxis: {title: 'Separability (d prime)'}, hAxis: {title: 'Year'}, lineWidth: 2, pointSize: 4}));
  });
  print('STEP 8b - Correlation analysis for the example year ' + MAP_YEAR + ' (wet Feb-Mar and dry Aug-Sep ' +
        'composites, cropland pixels sampled):', allSamples.size());
  var shown = ['index', 'group', 'mean_wet', 'mean_dry', 'separability', 'soil_noise_ratio',
               'valid_fraction', 'r_soil_B4_dry', 'r_soil_B11_dry', 'r_greenness_NDVI',
               'r_chlorophyll_NDRE', 'r_moisture_NDMI', 'r_biomass_NIRv', 'screening_score'];
  print('STEP 8b - SENSITIVITY TABLE ' + MAP_YEAR + ' (sorted by screening score):',
    sensitivity.sort('screening_score', false).select(shown, null, false));
  print('STEP 8b - Top 5 indices by screening score:',
    sensitivity.sort('screening_score', false).limit(5).select(['index', 'group', 'separability',
      'soil_noise_ratio', 'valid_fraction', 'screening_score'], null, false));
  saveFig(8, 'correlation_with_concepts_chart');
  print(ui.Chart.feature.byFeature(sensitivity, 'index',
      ['r_greenness_NDVI', 'r_chlorophyll_NDRE', 'r_moisture_NDMI', 'r_biomass_NIRv'])
    .setChartType('ColumnChart')
    .setOptions({title: 'Correlation of each index with NDVI (greenness), NDRE (chlorophyll), NDMI (moisture), NIRv (biomass), ' + MAP_YEAR,
                 vAxis: {title: 'Pearson r', minValue: -1, maxValue: 1},
                 hAxis: {slantedText: true, slantedTextAngle: 60}}));
  if (INCLUDE_RADAR) {
    print('STEP 8c - RADAR indicators: wet-dry separability (Lee-filtered composites):',
      radarSens.sort('separability', false).select(['index', 'mean_wet', 'mean_dry', 'separability',
        'soil_noise_ratio'], null, false));
  }
  if (PRINT_CORR_MATRIX) {
    print('STEP 8 - FULL CORRELATION MATRIX:', corrMatrix);
  } else {
    print('STEP 8 - The full correlation matrix is exported in STEP 10; set PRINT_CORR_MATRIX = true to print it.');
  }
  print('HOW TO READ: separability = |mean wet - mean dry| / pooled standard deviation (higher = separates the ' +
        'rainy and dry season better). soil_noise_ratio = dry-season spread / seasonal signal (lower is better). ' +
        'A soil-adjusted index should have a LOW soil_noise_ratio and a LOW |r_soil_B4_dry|. High r with NDVI ' +
        'means little added information. valid_fraction below 1 means the index is undefined for some pixels ' +
        '(MTCI, SIPI, VARI). screening_score is only a ranking aid: justify your final choice with the columns.');
  print('Years 2016-2018 are Level-1C (TOA): compare their values with 2019+ only after reading STEP 9c.');
}

// ============================ WATER vs MOISTURE, PRODUCT CHECK, RADAR-OPTICAL (STEPS 9, 10) ===
var LC = [{name: 'Cropland', code: 40}, {name: 'Tree cover', code: 10}, {name: 'Shrubland', code: 20},
          {name: 'Grassland', code: 30}, {name: 'Bare / sparse', code: 60},
          {name: 'Permanent water', code: 80}, {name: 'Herbaceous wetland', code: 90}];
var lcFeatures = [];
LC.forEach(function (c) {
  [['wet', s2Wet], ['dry', s2Dry]].forEach(function (p) {
    var d = p[1].select(INDEX_NAMES).updateMask(worldcover.eq(c.code)).reduceRegion({
      reducer: ee.Reducer.mean(), geometry: studyArea, scale: STATS_SCALE, maxPixels: 1e10, tileScale: 16});
    lcFeatures.push(ee.Feature(null, d).set({landcover: c.name, period: p[0], year: MAP_YEAR}));
  });
});
var lcTable = ee.FeatureCollection(lcFeatures);

// Level-1C vs Level-2A consistency for the example year (both products exist from 2019)
var productDiff = [];
DISTRICT_NAMES.forEach(function (name) {
  [['wet', WET], ['dry', DRY]].forEach(function (p) {
    var start = ee.Date.fromYMD(MAP_YEAR, p[1].startMonth, 1);
    var end = start.advance(p[1].months, 'month');
    var a = addIndices(withCloudScore(l1cAll.filterDate(start, end)).map(maskL1C).median()).updateMask(cropMask).reduceRegion({
      reducer: ee.Reducer.mean(), geometry: distGeom[name], scale: STATS_SCALE, maxPixels: 1e10, tileScale: 16});
    var b = addIndices(withCloudScore(l2aAll.filterDate(start, end)).map(maskL2A).median()).updateMask(cropMask).reduceRegion({
      reducer: ee.Reducer.mean(), geometry: distGeom[name], scale: STATS_SCALE, maxPixels: 1e10, tileScale: 16});
    INDEX_NAMES.forEach(function (n) {
      var va = num(a.get(n)), vb = num(b.get(n));
      productDiff.push(ee.Feature(null, {DISTRICT: name, year: MAP_YEAR, period: p[0], index: n,
        L1C: va, L2A: vb, L1C_minus_L2A: va.subtract(vb)}));
    });
  });
});
var productTable = ee.FeatureCollection(productDiff);

var RADAR_VARS = ['VH_dB', 'VV_dB', 'RVI', 'VHVV_dB'];
var OPT_VARS = ['NDVI', 'EVI', 'SAVI', 'NDMI', 'NDRE', 'NIRv'];
var commonKeys = s2MonthKeys.filter(ee.Filter.inList('item', s1MonthKeys));
var joinedFor = function (name) {
  return ee.FeatureCollection(commonKeys.map(function (m) {
    var o = ee.Image(s2Monthly.filter(ee.Filter.eq('month', m)).first());
    var r = ee.Image(s1Change.filter(ee.Filter.eq('month', m)).first());
    var img = o.select(OPT_VARS).addBands(r.select(RADAR_VARS)).updateMask(cropMask);
    return ee.Feature(null, img.reduceRegion({reducer: ee.Reducer.mean(), geometry: distGeom[name],
      scale: STATS_SCALE, maxPixels: 1e10, tileScale: 16})).set({DISTRICT: name, month: m});
  }));
};
var joinedByDistrict = {Kondoa: joinedFor('Kondoa'), Bahi: joinedFor('Bahi')};
var joinedAll = joinedByDistrict.Kondoa.merge(joinedByDistrict.Bahi);
var radarOptCorr = [];
DISTRICT_NAMES.forEach(function (name) {
  RADAR_VARS.forEach(function (rv) {
    OPT_VARS.forEach(function (ov) {
      radarOptCorr.push(ee.Feature(null, {DISTRICT: name, radar: rv, optical: ov,
        r: corr(joinedByDistrict[name], rv, ov), n_months: joinedByDistrict[name].size()}));
    });
  });
});
var radarOptTable = ee.FeatureCollection(radarOptCorr);

if (STEP === 9) {
  print('STEP 9a - Mean index value by land cover (ESA WorldCover), ' + MAP_YEAR + ' wet and dry seasons. ' +
        'Surface-water indices (NDWI, MNDWI) separate open water and wetlands from vegetation; ' +
        'moisture indices (NDMI, MSI) describe the water content of vegetation and soil:',
    lcTable.select(['landcover', 'period', 'NDVI', 'NDMI', 'MSI', 'NDWI', 'MNDWI', 'NBR', 'NBR2'], null, false));
  print('STEP 9a - A class with no pixels in the study area returns empty values.');
  saveFig(9, 'landcover_moisture_vs_water_chart');
  print(ui.Chart.feature.byFeature(lcTable.filter(ee.Filter.eq('period', 'wet')), 'landcover',
      ['NDVI', 'NDMI', 'NDWI', 'MNDWI']).setChartType('ColumnChart')
    .setOptions({title: 'Wet-season index values by land cover, ' + MAP_YEAR, vAxis: {title: 'Index value'},
                 hAxis: {slantedText: true, slantedTextAngle: 40}}));
  print('STEP 9a - LIMITATIONS to explain: NDMI/MSI respond to canopy water, canopy structure and soil ' +
        'moisture, so they are proxies; NDWI/MNDWI detect open water and are negative over crops; neither ' +
        'pair measures crop wilting directly.');
  print('STEP 9c - LEVEL-1C vs LEVEL-2A CONSISTENCY, ' + MAP_YEAR + ' (cropland mean; L1C_minus_L2A shows the ' +
        'bias you must keep in mind for the 2016-2018 Level-1C years):',
    productTable.select(['DISTRICT', 'period', 'index', 'L1C', 'L2A', 'L1C_minus_L2A'], null, false));
  saveFig(9, 'product_difference_chart');
  print(ui.Chart.feature.byFeature(productTable.filter(ee.Filter.eq('period', 'wet'))
      .filter(ee.Filter.eq('DISTRICT', 'Kondoa')), 'index', ['L1C_minus_L2A']).setChartType('ColumnChart')
    .setOptions({title: 'Kondoa, wet season ' + MAP_YEAR + ': Level-1C minus Level-2A index values',
                 vAxis: {title: 'Difference'}, legend: {position: 'none'},
                 hAxis: {slantedText: true, slantedTextAngle: 60}}));
  if (INCLUDE_RADAR) {
    print('STEP 9b - Months with both Sentinel-1 and Sentinel-2 composites:', commonKeys.size());
    print('STEP 9b - Radar vs optical monthly correlations (Pearson r; monthly series are autocorrelated, ' +
          'treat significance with caution):', radarOptTable
          .select(['DISTRICT', 'radar', 'optical', 'r', 'n_months'], null, false));
    DISTRICT_NAMES.forEach(function (name) {
      saveFig(9, 'scatter_ndvi_rvi_' + name.toLowerCase());
      print(ui.Chart.feature.byFeature(joinedByDistrict[name], 'NDVI', ['RVI']).setChartType('ScatterChart')
        .setOptions({title: name + ': monthly NDVI (Sentinel-2) vs RVI (Sentinel-1) over cropland',
                     hAxis: {title: 'NDVI'}, vAxis: {title: 'RVI'}, pointSize: 4, legend: {position: 'none'},
                     trendlines: {0: {showR2: true, visibleInLegend: true}}}));
    });
  }
}

// ============================ STEP 10: EXPORTS ===============================
if (STEP >= 10) {
  var table = function (fc, name, columns) {
    Export.table.toDrive({collection: fc, description: name, folder: DRIVE_FOLDER,
                          fileFormat: 'CSV', selectors: columns});
  };
  var raster = function (img, name, scale, crs) {
    Export.image.toDrive({image: img, description: name, folder: DRIVE_FOLDER, region: studyArea,
                          scale: scale, crs: crs || 'EPSG:21036', maxPixels: 1e10});
  };
  // To save ANY other result to Drive, copy one of these lines:
  //   table(someFeatureCollection, 'T1_3_xx_my_table', ['col1', 'col2']);
  //   raster(someImage.toFloat(), 'G1_3_xx_my_raster', RASTER_SCALE);
  var nTasks = 0;

  // T1_3_01 index catalogue
  table(indexCatalogue, 'T1_3_01_index_catalogue',
    ['item', 'index', 'group', 'formula', 'bands', 'purpose', 'agricultural_relevance', 'limitation', 'reference']);
  nTasks++;

  // T1_3_02 EVERY YEAR: annual / wet / dry index means per district (and per ward if EXPORT_WARD_LEVEL)
  table(yearlyTable(INDEX_NAMES, units), 'T1_3_02_s2_yearly_indices_units',
    ['UNIT', 'DISTRICT', 'WARD', 'year', 'period', 'product', 'n_scenes'].concat(INDEX_NAMES));
  nTasks++;

  // T1_3_03 monthly index values 2016-2026 per district (and per ward if EXPORT_WARD_LEVEL)
  if (EXPORT_MONTHLY_TABLE) {
    table(s2Monthly.map(function (img) {
      return img.select(INDEX_NAMES).updateMask(cropMask)
        .addBands(img.select('n_clear').gt(0).unmask(0).rename('clear_frac'))
        .reduceRegions({collection: units, reducer: ee.Reducer.mean(), scale: STATS_SCALE, tileScale: 16})
        .map(function (f) { return f.set({month: img.get('month'), n_scenes: img.get('n_scenes'),
                                           product: img.get('product')}); });
    }).flatten(), 'T1_3_03_s2_monthly_indices_units',
      ['UNIT', 'DISTRICT', 'WARD', 'month', 'product', 'n_scenes', 'clear_frac'].concat(INDEX_NAMES));
    nTasks++;
  }

  // T1_3_04 per-year sensitivity; T1_3_05 correlation analysis of MAP_YEAR; T1_3_06 matrix; T1_3_07 pixels
  table(yearlySensitivity, 'T1_3_04_yearly_index_sensitivity',
    ['year', 'product', 'index', 'group', 'n_scenes_wet', 'n_scenes_dry', 'mean_wet', 'mean_dry', 'sd_wet',
     'sd_dry', 'separability', 'soil_noise_ratio', 'valid_fraction']);
  table(sensitivity, 'T1_3_05_index_sensitivity_' + MAP_YEAR,
    ['year', 'index', 'group', 'mean_wet', 'mean_dry', 'sd_wet', 'sd_dry', 'separability', 'soil_noise_ratio',
     'valid_fraction', 'r_soil_B4_dry', 'r_soil_B11_dry', 'r_greenness_NDVI', 'r_chlorophyll_NDRE',
     'r_moisture_NDMI', 'r_biomass_NIRv', 'screening_score']);
  table(corrMatrix, 'T1_3_06_index_correlation_matrix_' + MAP_YEAR, ['index'].concat(INDEX_NAMES));
  table(allSamples, 'T1_3_07_sampled_cropland_pixels_' + MAP_YEAR, ['period', 'B4', 'B8', 'B11'].concat(INDEX_NAMES));
  nTasks += 4;

  // T1_3_08 land cover, T1_3_09 Level-1C vs Level-2A
  table(lcTable, 'T1_3_08_index_by_landcover_' + MAP_YEAR, ['landcover', 'period', 'year'].concat(INDEX_NAMES));
  table(productTable, 'T1_3_09_l1c_vs_l2a_' + MAP_YEAR,
    ['DISTRICT', 'year', 'period', 'index', 'L1C', 'L2A', 'L1C_minus_L2A']);
  nTasks += 2;

  // G1_3_01-02 index stacks of the example year (float)
  raster(s2Wet.select(INDEX_NAMES).toFloat(), 'G1_3_01_s2_indices_wet_' + MAP_YEAR, RASTER_SCALE);
  raster(s2Dry.select(INDEX_NAMES).toFloat(), 'G1_3_02_s2_indices_dry_' + MAP_YEAR, RASTER_SCALE);
  nTasks += 2;

  // G1_3_annual_YEAR: annual median of EXTRA_INDICES for EVERY year
  if (EXPORT_ANNUAL_RASTERS) {
    YEARS.forEach(function (y) {
      raster(periodIndices(y, PERIODS[0]).select(EXTRA_INDICES).clip(studyArea).toFloat(),
             'G1_3_annual_' + y + '_' + EXTRA_INDICES.join('_'), RASTER_SCALE);
      nTasks++;
    });
  }
  if (EXPORT_MAP_IMAGES) {
    INDEX_NAMES.forEach(function (n) {
      raster(s2Wet.select(n).visualize(INDEX_LOOKUP[n].vis), 'G1_3_map_' + n + '_wet_' + MAP_YEAR, RASTER_SCALE);
      nTasks++;
    });
  }

  // Optional radar module
  if (INCLUDE_RADAR) {
    var S1_EXPORT = ['VV_dB', 'VH_dB', 'VHVV_dB', 'VVVH_ratio', 'VHVV_ratio', 'RVI',
                     'dVV_dB', 'dVH_dB', 'VV_anom_dB', 'VH_anom_dB'];
    table(s1Change.map(function (img) {
      return img.select(S1_EXPORT).updateMask(cropMask)
        .reduceRegions({collection: units, reducer: ee.Reducer.mean(), scale: STATS_SCALE, tileScale: 16})
        .map(function (f) { return f.set({month: img.get('month'), n_images: img.get('n_images')}); });
    }).flatten(), 'T1_3_10_s1_monthly_indicators_units',
      ['UNIT', 'DISTRICT', 'WARD', 'month', 'n_images'].concat(S1_EXPORT));
    table(radarSens, 'T1_3_11_radar_indicator_sensitivity',
      ['index', 'mean_wet', 'mean_dry', 'sd_wet', 'sd_dry', 'separability', 'soil_noise_ratio']);
    table(joinedAll, 'T1_3_12_radar_optical_monthly_districts',
      ['DISTRICT', 'month'].concat(OPT_VARS).concat(RADAR_VARS));
    table(radarOptTable, 'T1_3_13_radar_optical_correlations',
      ['DISTRICT', 'radar', 'optical', 'r', 'n_months']);
    raster(s1Wet.select(S1_NAMES).toFloat(), 'G1_3_03_s1_indicators_wet_' + MAP_YEAR, RASTER_SCALE);
    raster(s1Dry.select(S1_NAMES).toFloat(), 'G1_3_04_s1_indicators_dry_' + MAP_YEAR, RASTER_SCALE);
    nTasks += 6;
  }
  print('STEP 10 - Tasks tab: click RUN on each of the ' + nTasks + ' tasks. Heaviest: T1_3_02 and T1_3_03. ' +
        'If your quota is low, run them last, or reduce YEARS, or set EXPORT_MONTHLY_TABLE = false.');
  print('Files arrive in Google Drive > ' + DRIVE_FOLDER + '. Copy T* files to ' +
        'outputs/1.3_indices/tables and G* files to outputs/1.3_indices/gis.');
}
