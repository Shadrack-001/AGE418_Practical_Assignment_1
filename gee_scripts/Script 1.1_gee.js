/*******************************************************************************
 * AGE 418 - Practical Assignment 1
 * Section 1.1  Study Area Characterisation and Mapping - CLASSROOM DEMONSTRATION
 * The complete Section 1.1 workflow inside Google Earth Engine.
 *
 * HOW TO DEMONSTRATE
 *   Set STEP = 1 and press Run. Discuss the Console and the Map.
 *   Then set STEP = 2, Run, and so on up to STEP = 8. Each run repeats the earlier
 *   steps and adds the next one, so the class sees the workflow build up.
 *
 *   Assignment task (Section 1.1)                       Steps
 *   1. Obtain NBS administrative boundaries              1 (asset prepared beforehand)
 *   2. Extract and map Kondoa and Bahi with wards        2, 3, 4
 *   3. Characterise geographical/administrative layout   3, 4, 6
 *   4. Maps with legend, scale bar, north arrow,
 *      coordinate system and data source                 7
 *   5. Area of each district and ward                    5
 *   Export of tables, shapefile and Section 1.2 asset    8
 *
 * INPUT: NBS 2022 PHC ward layer uploaded as a table asset
 *   (data/processed/tz_wards_2022_gee.zip from analysis/00_export_wards_for_gee.py).
 *   Upload it once and share it (Assets > asset > Share > "Anyone can read").
 *
 * No external packages are used: map labels (ward numbers, grid coordinates) are
 * drawn as simple line digits, so the script only needs the asset above.
 ******************************************************************************/

var STEP = 8;                                   // <-- change to 2, 3, ... 8 and press Run

// ============================ SETTINGS ======================================
var NATIONAL_WARDS = 'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';
var OUTPUT_ASSET   = 'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES';   // used by 02a-02d
var DRIVE_FOLDER   = 'AGE418_Assignment1';
var AUTHOR = 'S. M. Mwakifwamba';                   // printed on the maps
var REGION = 'Dodoma';
var DISTRICT_NAMES = ['Kondoa', 'Bahi'];
var INCLUDE_KONDOA_TOWN_COUNCIL = true;         // false = Kondoa District Council only
var COLOURS = {Kondoa: '1b9e77', Bahi: 'd95f02'};
var AREA_PALETTE = ['ffffcc', 'c2e699', '78c679', '31a354', '006837'];

// ============================ STEP 1: LOAD AND INSPECT ======================
// A FeatureCollection is GEE's vector layer: every ward is a Feature with a
// geometry (polygon) and properties (the attribute table).
var tzWards = ee.FeatureCollection(NATIONAL_WARDS);

print('STEP 1 - Number of wards in Tanzania:', tzWards.size());
print('STEP 1 - Attribute names:', tzWards.first().propertyNames());
print('STEP 1 - First ward (open it to see its attributes):', tzWards.first());

Map.setOptions('HYBRID');
Map.setCenter(35, -6.3, 6);
Map.addLayer(tzWards.style({color: 'ffffff', width: 0.3, fillColor: '00000000'}),
  {}, 'Tanzania wards (NBS 2022)');

// ============================ STEP 2: FILTER A REGION =======================
if (STEP >= 2) {
  print('STEP 2 - Regions in the dataset:', tzWards.aggregate_array('reg_name').distinct().sort());

  var regionWards = tzWards.filter(ee.Filter.eq('reg_name', REGION));
  print('STEP 2 - Wards in ' + REGION + ':', regionWards.size());
  print('STEP 2 - Wards per district in ' + REGION + ':', regionWards.aggregate_histogram('dist_name'));
  print('STEP 2 - Wards per council in ' + REGION + ':', regionWards.aggregate_histogram('counc_name'));

  Map.centerObject(regionWards, 8);
  Map.addLayer(regionWards.style({color: 'ffff00', width: 1, fillColor: 'ffff0022'}),
    {}, REGION + ' Region wards');
}

// ============================ STEP 3: EXTRACT THE STUDY AREA ================
if (STEP >= 3) {
  var studyWardsRaw = tzWards.filter(ee.Filter.and(
    ee.Filter.eq('reg_name', REGION),
    ee.Filter.inList('dist_name', DISTRICT_NAMES)));

  if (!INCLUDE_KONDOA_TOWN_COUNCIL) {
    // Kondoa Town Council = "Halmashauri ya Mji wa Kondoa" ("Mji" = town)
    studyWardsRaw = studyWardsRaw.filter(ee.Filter.stringContains('counc_name', 'Mji').not());
  }

  // Administrative hierarchy: Region > District > Council > Division > Ward
  print('STEP 3 - Wards selected:', studyWardsRaw.size());
  print('STEP 3 - Wards per district:', studyWardsRaw.aggregate_histogram('dist_name'));
  print('STEP 3 - Wards per council:', studyWardsRaw.aggregate_histogram('counc_name'));
  DISTRICT_NAMES.forEach(function (name) {
    var d = studyWardsRaw.filter(ee.Filter.eq('dist_name', name));
    print('STEP 3 - ' + name + ': wards per division (tarafa):', d.aggregate_histogram('div_name'));
  });
  print('STEP 3 - Ward names:', studyWardsRaw.aggregate_array('ward_name').sort());

  Map.centerObject(studyWardsRaw, 8);
  DISTRICT_NAMES.forEach(function (name) {
    Map.addLayer(studyWardsRaw.filter(ee.Filter.eq('dist_name', name))
      .style({color: '000000', width: 1, fillColor: COLOURS[name] + '99'}), {}, name + ' wards');
  });
}

// ============================ STEP 4: CLEAN, NUMBER, DISSOLVE ===============
if (STEP >= 4) {
  // Short, consistent attribute names used by all later scripts, and English
  // council names (the NBS names are in Swahili).
  var cleaned = studyWardsRaw.map(function (f) {
    var district = ee.String(f.get('dist_name'));
    var councilSw = ee.String(f.get('counc_name'));
    var low = councilSw.toLowerCase();
    var type = ee.String(ee.Algorithms.If(low.index('mji').gte(0), ' Town Council',
                 ee.Algorithms.If(low.index('jiji').gte(0), ' City Council',
                 ee.Algorithms.If(low.index('manispaa').gte(0), ' Municipal Council',
                                  ' District Council'))));
    var council = district.cat(type);
    return ee.Feature(f.geometry(), {
      DISTRICT: district, COUNCIL: council, COUNCIL_SW: councilSw,
      DIVISION: f.get('div_name'), WARD: f.get('ward_name'), WARD_CODE: f.get('ward_code'),
      SORT_KEY: council.cat('|').cat(ee.String(f.get('ward_name')))
    });
  });

  // Number the wards 1..n within each district (by council, then alphabetically).
  var numbered = ee.FeatureCollection(DISTRICT_NAMES.map(function (name) {
    var fc = cleaned.filter(ee.Filter.eq('DISTRICT', name)).sort('SORT_KEY');
    var list = fc.toList(fc.size());
    return ee.FeatureCollection(ee.List.sequence(0, fc.size().subtract(1)).map(function (i) {
      return ee.Feature(list.get(i)).set('WARD_NO', ee.Number(i).add(1));
    }));
  })).flatten();

  // Dissolve: merge the ward polygons of each district into one district polygon.
  var districts = ee.FeatureCollection(DISTRICT_NAMES.map(function (name) {
    var fc = numbered.filter(ee.Filter.eq('DISTRICT', name));
    return ee.Feature(fc.geometry().dissolve(1), {
      DISTRICT: name, N_WARDS: fc.size(),
      N_COUNCILS: fc.aggregate_count_distinct('COUNCIL'),
      N_DIVISIONS: fc.aggregate_count_distinct('DIVISION')
    });
  }));

  // Geographical extent: bounding box and centroid of each district.
  var extents = districts.map(function (f) {
    var ring = ee.List(f.geometry().bounds(1).coordinates().get(0));
    var lons = ring.map(function (p) { return ee.List(p).get(0); });
    var lats = ring.map(function (p) { return ee.List(p).get(1); });
    var c = f.geometry().centroid(1).coordinates();
    return ee.Feature(null, {
      DISTRICT: f.get('DISTRICT'),
      LON_MIN: lons.reduce(ee.Reducer.min()), LON_MAX: lons.reduce(ee.Reducer.max()),
      LAT_MIN: lats.reduce(ee.Reducer.min()), LAT_MAX: lats.reduce(ee.Reducer.max()),
      CENTROID_LON: c.get(0), CENTROID_LAT: c.get(1)
    });
  });

  print('STEP 4 - Cleaned attributes of one ward:', numbered.first());
  print('STEP 4 - Districts (wards, councils, divisions):',
    districts.select(['DISTRICT', 'N_WARDS', 'N_COUNCILS', 'N_DIVISIONS'], null, false));
  print('STEP 4 - Geographical extent (decimal degrees):', extents);
  Map.addLayer(districts.style({color: 'ff0000', width: 3, fillColor: '00000000'}),
    {}, 'District boundaries (dissolved)');
}

// ============================ STEP 5: AREAS =================================
if (STEP >= 5) {
  // .area() on a geographic (lon/lat) geometry is geodesic: it is measured on the
  // WGS84 ellipsoid, so no map projection distorts it. maxError = 1 m.
  var addArea = function (f) {
    var g = f.geometry();
    return f.set({
      AREA_KM2: g.area({maxError: 1}).divide(1e6),
      PERIM_KM: g.perimeter({maxError: 1}).divide(1e3)
    });
  };
  var districtsA = districts.map(addArea);
  var wardsA = numbered.map(addArea);

  var districtArea = ee.Dictionary.fromLists(DISTRICT_NAMES,
    DISTRICT_NAMES.map(function (name) {
      return districtsA.filter(ee.Filter.eq('DISTRICT', name)).first().get('AREA_KM2');
    }));
  wardsA = wardsA.map(function (f) {
    return f.set('PCT_OF_DIST', ee.Number(f.get('AREA_KM2'))
      .divide(ee.Number(districtArea.get(f.get('DISTRICT')))).multiply(100));
  });

  print('STEP 5 - District areas (km2):',
    districtsA.select(['DISTRICT', 'N_WARDS', 'AREA_KM2', 'PERIM_KM'], null, false));
  print('STEP 5 - Total study area (km2):', districtsA.aggregate_sum('AREA_KM2'));
  print('STEP 5 - Area per council (km2):', ee.List(wardsA.reduceColumns({
    reducer: ee.Reducer.sum().group({groupField: 1, groupName: 'COUNCIL'}),
    selectors: ['AREA_KM2', 'COUNCIL']}).get('groups')));
  DISTRICT_NAMES.forEach(function (name) {
    var fc = wardsA.filter(ee.Filter.eq('DISTRICT', name));
    print('STEP 5 - ' + name + ' ward area statistics (km2):', fc.aggregate_stats('AREA_KM2'));
    print('STEP 5 - ' + name + ' largest ward:',
      ee.Feature(fc.sort('AREA_KM2', false).first()).toDictionary(['WARD', 'AREA_KM2']));
    print('STEP 5 - ' + name + ' smallest ward:',
      ee.Feature(fc.sort('AREA_KM2').first()).toDictionary(['WARD', 'AREA_KM2']));
    print(ui.Chart.feature.byFeature(fc.sort('AREA_KM2', false), 'WARD', ['AREA_KM2'])
      .setChartType('ColumnChart')
      .setOptions({title: name + ' District: ward area (km²)', legend: {position: 'none'},
                   colors: ['#' + COLOURS[name]],
                   hAxis: {slantedText: true, slantedTextAngle: 60}, vAxis: {title: 'km²'}}));
  });
  print(ui.Chart.feature.byFeature(districtsA, 'DISTRICT', ['AREA_KM2'])
    .setChartType('PieChart')
    .setOptions({title: 'Share of the study area by district',
                 colors: ['#' + COLOURS.Kondoa, '#' + COLOURS.Bahi]}));
  print('STEP 5 - Ward table (open to read every ward):',
    wardsA.select(['DISTRICT', 'COUNCIL', 'WARD_NO', 'WARD', 'AREA_KM2', 'PCT_OF_DIST'], null, false)
      .sort('WARD_NO').sort('DISTRICT'));

  var areaImage = ee.Image().float().paint(wardsA, 'AREA_KM2');
  Map.addLayer(areaImage, {min: 50, max: 600, palette: AREA_PALETTE}, 'Ward area (km2)', false);
}

// ============================ STEP 6: CHARACTERISE ==========================
if (STEP >= 6) {
  var studyArea = districtsA.geometry();
  var dem = ee.Image('USGS/SRTMGL1_003').select('elevation');
  var slope = ee.Terrain.slope(dem).rename('slope');
  var worldcover = ee.ImageCollection('ESA/WorldCover/v200').first().select('Map');
  var cover = ee.Image.cat([
    worldcover.eq(40).rename('CROP_FRAC'), worldcover.eq(10).rename('TREE_FRAC'),
    worldcover.eq(20).rename('SHRUB_FRAC'), worldcover.eq(30).rename('GRASS_FRAC'),
    worldcover.eq(50).rename('BUILT_FRAC'), worldcover.eq(60).rename('BARE_FRAC')
  ]);
  var terrainReducer = ee.Reducer.mean()
    .combine({reducer2: ee.Reducer.minMax(), sharedInputs: true});

  var characterise = function (fc, coverScale) {
    var t = dem.addBands(slope).reduceRegions({collection: fc, reducer: terrainReducer,
                                               scale: 30, tileScale: 4});
    return cover.reduceRegions({collection: t, reducer: ee.Reducer.mean(),
                                scale: coverScale, tileScale: 8});
  };
  // District summary at 30 m for a quick on-screen answer; the export (STEP 8) uses 10 m.
  print('STEP 6 - District elevation (m), slope (deg) and land-cover fractions:',
    characterise(districtsA, 30).select(['DISTRICT', 'elevation_mean', 'elevation_min',
      'elevation_max', 'slope_mean', 'CROP_FRAC', 'TREE_FRAC', 'SHRUB_FRAC', 'GRASS_FRAC',
      'BUILT_FRAC'], null, false));

  Map.addLayer(dem.clip(studyArea),
    {min: 800, max: 2100, palette: ['1a9641', 'a6d96a', 'ffffbf', 'fdae61', 'd7191c']},
    'Elevation (SRTM, m)', false);
  Map.addLayer(worldcover.clip(studyArea), {bands: ['Map']}, 'ESA WorldCover 2021', false);
  Map.addLayer(worldcover.eq(40).selfMask().clip(studyArea), {palette: ['f096ff']},
    'Cropland (WorldCover class 40)', false);
}

// ============================ STEP 7: MAP LAYOUTS ===========================
// Finished maps with title, legend, scale bar, north arrow, coordinate grid,
// coordinate system and data source. Choose the map with the drop-down list at the
// top left; take a screenshot (Windows: Win + Shift + S) for the report.
if (STEP >= 7) {
  // Metres per screen pixel of the web map at a zoom level and latitude.
  var zoomScale = function (zoom, lat) {
    return 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, zoom);
  };
  var niceKm = function (x) {
    var e = Math.pow(10, Math.floor(Math.log(x) / Math.LN10));
    var m = x / e;
    return (m >= 5 ? 5 : (m >= 2 ? 2 : 1)) * e;
  };
  // --- Line "seven-segment" digits for map labels (GEE has no text layer) ---
  var SEG = {a: [[0, 1], [1, 1]], b: [[1, 1], [1, 0.5]], c: [[1, 0.5], [1, 0]],
             d: [[0, 0], [1, 0]], e: [[0, 0], [0, 0.5]], f: [[0, 0.5], [0, 1]],
             g: [[0, 0.5], [1, 0.5]]};
  var GLYPHS = {'0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc',
                '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg',
                'E': 'afged', 'S': 'afgcd', '-': 'g'};
  var GLYPH_W = 0.6;    // glyph width relative to its height
  var ADVANCE = 1.2;    // distance to the next character
  var charAdvance = function (ch) {
    return ch === '.' ? 0.5 : (ch === '°' ? 0.7 : ADVANCE);
  };
  // Line features drawing `str` (digits, '.', '°', E, S, -) at lon/lat.
  var segLabel = function (str, lon, lat, heightPx, mpp, alignX, alignY) {
    var h = heightPx * mpp / 111320;                  // character height in degrees
    var kx = 1 / Math.cos(lat * Math.PI / 180);       // keep glyph proportions on the map
    var total = 0, i;
    for (i = 0; i < str.length; i++) { total += charAdvance(str.charAt(i)); }
    var x = alignX === 'left' ? 0.3 : (alignX === 'right' ? -total - 0.3 : -total / 2);
    var y0 = alignY === 'top' ? -1.4 : (alignY === 'bottom' ? 0.4 : -0.5);
    var pt = function (px, py) { return [lon + px * h * kx, lat + py * h]; };
    var lines = [];
    for (i = 0; i < str.length; i++) {
      var ch = str.charAt(i);
      if (ch === '.') {
        lines.push([pt(x + 0.1, y0), pt(x + 0.22, y0)]);
      } else if (ch === '°') {
        lines.push([pt(x, y0 + 1), pt(x + 0.3, y0 + 1), pt(x + 0.3, y0 + 0.7),
                    pt(x, y0 + 0.7), pt(x, y0 + 1)]);
      } else {
        var segs = GLYPHS[ch] || '';
        for (var k = 0; k < segs.length; k++) {
          var sg = SEG[segs.charAt(k)];
          lines.push([pt(x + sg[0][0] * GLYPH_W, y0 + sg[0][1]),
                      pt(x + sg[1][0] * GLYPH_W, y0 + sg[1][1])]);
        }
      }
      x += charAdvance(ch);
    }
    return lines.map(function (c) {
      return ee.Feature(ee.Geometry.LineString(c, 'EPSG:4326', false));
    });
  };
  // Adds a label layer: black digits with a white halo for readability.
  var addLabels = function (features, name) {
    if (!features.length) { return; }
    var fc = ee.FeatureCollection(features);
    Map.addLayer(fc.style({color: 'ffffff', width: 3}), {}, name + ' (halo)');
    Map.addLayer(fc.style({color: '000000', width: 1.4}), {}, name);
  };

  // Coordinate grid (graticule) as straight lines in lon/lat, with degree labels.
  var graticule = function (b, step, scale) {
    var lines = [];
    var labels = [];
    var lon, lat;
    for (lon = Math.ceil(b[0] / step) * step; lon <= b[2] + 1e-9; lon += step) {
      lines.push(ee.Feature(ee.Geometry.LineString([[lon, b[1]], [lon, b[3]]], 'EPSG:4326', false)));
      labels = labels.concat(segLabel(lon.toFixed(2) + '°E', lon, b[1], 12, scale,
                                      'center', 'top'));
    }
    for (lat = Math.ceil(b[1] / step) * step; lat <= b[3] + 1e-9; lat += step) {
      lines.push(ee.Feature(ee.Geometry.LineString([[b[0], lat], [b[2], lat]], 'EPSG:4326', false)));
      labels = labels.concat(segLabel(Math.abs(lat).toFixed(2) + '°S', b[0], lat, 12, scale,
                                      'right', 'center'));
    }
    return {lines: ee.FeatureCollection(lines), labels: labels};
  };

  // --- fixed map widgets -----------------------------------------------------
  Map.setControlVisibility({all: false, zoomControl: true});
  Map.setOptions('ROADMAP');

  var titleLabel = ui.Label('', {fontWeight: 'bold', fontSize: '18px', margin: '2px 6px'});
  var subtitleLabel = ui.Label('', {fontSize: '12px', margin: '0 6px 2px 6px', color: '444444'});
  Map.add(ui.Panel([titleLabel, subtitleLabel], null, {position: 'top-center', padding: '4px'}));

  Map.add(ui.Panel([
    ui.Label('▲', {fontSize: '28px', margin: '0', padding: '0 0 0 2px'}),
    ui.Label('N', {fontSize: '18px', fontWeight: 'bold', margin: '-6px 0 0 6px'})
  ], null, {position: 'top-right', padding: '4px 10px'}));

  var scalePanel = ui.Panel(null, null, {position: 'bottom-right', padding: '6px 10px'});
  var drawScaleBar = function (mpp) {
    scalePanel.clear();
    var km = niceKm(mpp * 220 / 1000);
    var seg = Math.max(4, Math.round(km * 1000 / mpp / 4));
    var labelStyle = {margin: '0', padding: '0', fontSize: '11px', width: (2 * seg) + 'px'};
    scalePanel.add(ui.Panel([
      ui.Label('0', labelStyle),
      ui.Label(String(km / 2), labelStyle),
      ui.Label(km + ' km', {margin: '0', padding: '0', fontSize: '11px'})
    ], ui.Panel.Layout.flow('horizontal'), {margin: '0', padding: '0'}));
    var bar = ui.Panel(null, ui.Panel.Layout.flow('horizontal'), {margin: '0', padding: '0'});
    for (var i = 0; i < 4; i++) {
      bar.add(ui.Label('', {width: seg + 'px', padding: '3px 0', margin: '0',
        backgroundColor: i % 2 === 0 ? 'black' : 'white', border: '1px solid black'}));
    }
    scalePanel.add(bar);
  };
  Map.add(scalePanel);
  Map.onChangeZoom(function () { drawScaleBar(Map.getScale()); });

  var legendPanel = ui.Panel(null, null, {position: 'bottom-left', padding: '8px 10px',
                                          maxHeight: '520px'});
  Map.add(legendPanel);
  var legendBox = function (fill, border, label) {
    return ui.Panel([
      ui.Label('', {backgroundColor: fill, border: '2px solid ' + border, padding: '7px',
                    margin: '2px 6px 2px 0'}),
      ui.Label(label, {margin: '3px 0', fontSize: '12px'})
    ], ui.Panel.Layout.flow('horizontal'));
  };
  var legendLine = function (colour, width, label) {
    return ui.Panel([
      ui.Label('', {backgroundColor: colour, padding: width + 'px 9px', margin: '8px 6px 2px 0'}),
      ui.Label(label, {margin: '3px 0', fontSize: '12px'})
    ], ui.Panel.Layout.flow('horizontal'));
  };
  var sourceNote = function () {
    return ui.Label(
      'Coordinate system: WGS 84 geographic (EPSG:4326), shown in Web Mercator; ' +
      'areas are geodesic (WGS 84 ellipsoid). Source: National Bureau of Statistics (NBS) ' +
      'Tanzania, 2022 PHC administrative units. Map: ' + AUTHOR + ', ' + new Date().getFullYear() + '.',
      {fontSize: '10px', color: '555555', maxWidth: '260px', margin: '6px 0 0 0'});
  };

  // --- data needed on the client (extents and ward list) ----------------------
  var boundsOf = function (geom) { return ee.List(geom.bounds(1).coordinates().get(0)); };
  var withCentroid = function (f) {
    var c = f.geometry().centroid(1).coordinates();
    return f.set({CX: c.get(0), CY: c.get(1)});
  };
  var clientData = ee.Dictionary({
    all: boundsOf(studyArea),
    Kondoa: boundsOf(districtsA.filter(ee.Filter.eq('DISTRICT', 'Kondoa')).geometry()),
    Bahi: boundsOf(districtsA.filter(ee.Filter.eq('DISTRICT', 'Bahi')).geometry()),
    wards: wardsA.map(withCentroid).reduceColumns(ee.Reducer.toList(7),
      ['DISTRICT', 'WARD_NO', 'WARD', 'AREA_KM2', 'COUNCIL', 'CX', 'CY']).get('list'),
    districtXY: districtsA.map(withCentroid).reduceColumns(ee.Reducer.toList(3),
      ['DISTRICT', 'CX', 'CY']).get('list')
  });

  var context = tzWards.filterBounds(studyArea.buffer(40000))
    .filter(ee.Filter.inList('dist_name', DISTRICT_NAMES).not());
  var white = ee.Image.constant(1).visualize({palette: ['ffffff']});

  clientData.evaluate(function (data) {
    var bbox = function (ring, margin) {
      var xs = ring.map(function (p) { return p[0]; });
      var ys = ring.map(function (p) { return p[1]; });
      var w = Math.min.apply(null, xs), e = Math.max.apply(null, xs);
      var s = Math.min.apply(null, ys), n = Math.max.apply(null, ys);
      var mx = (e - w) * margin, my = (n - s) * margin;
      return [w - mx, s - my, e + mx, n + my];
    };
    var VIEWS = {
      'District map': {bounds: bbox(data.all, 0.06), zoom: 8, step: 0.5, district: null},
      'Kondoa ward map': {bounds: bbox(data.Kondoa, 0.06), zoom: 9, step: 0.25, district: 'Kondoa'},
      'Bahi ward map': {bounds: bbox(data.Bahi, 0.06), zoom: 9, step: 0.25, district: 'Bahi'}
    };

    var showView = function (name, keepZoom) {
      var v = VIEWS[name];
      var b = v.bounds;
      var lat = (b[1] + b[3]) / 2;
      var zoom = keepZoom ? Map.getZoom() : v.zoom;
      if (!keepZoom) { Map.setCenter((b[0] + b[2]) / 2, lat, zoom); }
      var scale = zoomScale(zoom, lat);

      Map.layers().reset();
      Map.addLayer(white, {}, 'Background');
      Map.addLayer(context.style({color: 'bbbbbb', width: 0.6, fillColor: 'f2f2f2'}), {},
        'Neighbouring wards');
      legendPanel.clear();
      legendPanel.add(ui.Label('Legend', {fontWeight: 'bold', fontSize: '14px', margin: '0 0 4px 0'}));

      if (!v.district) {
        // ---------- district-level map ----------
        DISTRICT_NAMES.forEach(function (d) {
          Map.addLayer(wardsA.filter(ee.Filter.eq('DISTRICT', d))
            .style({color: '666666', width: 0.6, fillColor: COLOURS[d] + '88'}), {}, d + ' wards');
        });
        Map.addLayer(districtsA.style({color: '000000', width: 2.5, fillColor: '00000000'}), {},
          'District boundaries');
        titleLabel.setValue('Kondoa and Bahi Districts, Dodoma Region, Tanzania');
        subtitleLabel.setValue('District-level map with ward boundaries');
        DISTRICT_NAMES.forEach(function (d) {
          legendPanel.add(legendBox('#' + COLOURS[d] + '88', '#666666', d + ' District'));
        });
        legendPanel.add(legendBox('#f2f2f2', '#bbbbbb', 'Neighbouring districts'));
        legendPanel.add(legendLine('#000000', 2, 'District boundary'));
        legendPanel.add(legendLine('#666666', 1, 'Ward boundary'));
      } else {
        // ---------- ward-level map ----------
        var d = v.district;
        var wd = wardsA.filter(ee.Filter.eq('DISTRICT', d));
        var rows = data.wards.filter(function (r) { return r[0] === d; })
                             .sort(function (a, c) { return a[1] - c[1]; });
        var areas = rows.map(function (r) { return r[3]; });
        var vmin = Math.floor(Math.min.apply(null, areas));
        var vmax = Math.ceil(Math.max.apply(null, areas));
        var vis = {min: vmin, max: vmax, palette: AREA_PALETTE};

        Map.addLayer(ee.Image().float().paint(wd, 'AREA_KM2').clip(wd.geometry()), vis,
          'Ward area (km2)');
        Map.addLayer(wd.style({color: '444444', width: 0.8, fillColor: '00000000'}), {},
          'Ward boundaries');
        var councils = ee.List(wd.aggregate_array('COUNCIL')).distinct();
        var councilPolys = ee.FeatureCollection(councils.map(function (c) {
          return ee.Feature(wd.filter(ee.Filter.eq('COUNCIL', c)).geometry().dissolve(1));
        }));
        Map.addLayer(councilPolys.style({color: '6a3d9a', width: 2, fillColor: '00000000'}), {},
          'Council boundaries');
        Map.addLayer(districtsA.filter(ee.Filter.eq('DISTRICT', d))
          .style({color: '000000', width: 2.5, fillColor: '00000000'}), {}, 'District boundary');
        var numberLines = [];
        rows.forEach(function (r) {
          numberLines = numberLines.concat(segLabel(String(r[1]), r[5], r[6], 13, scale,
                                                    'center', 'center'));
        });
        addLabels(numberLines, 'Ward numbers');
        titleLabel.setValue(d + ' District: wards and ward area');
        subtitleLabel.setValue('Ward-level map, Dodoma Region, Tanzania');

        // colour ramp for ward area
        var ramp = ee.Image.pixelLonLat().select('longitude')
          .multiply((vmax - vmin) / 100).add(vmin).visualize(vis);
        legendPanel.add(ui.Label('Ward area (km²)', {fontSize: '12px', margin: '0'}));
        legendPanel.add(ui.Thumbnail({image: ramp,
          params: {bbox: '0,0,100,8', dimensions: '200x12'}, style: {margin: '2px 0'}}));
        legendPanel.add(ui.Panel([
          ui.Label(String(vmin), {margin: '0', fontSize: '11px', width: '100px'}),
          ui.Label(String(vmax), {margin: '0', fontSize: '11px', textAlign: 'right', width: '100px'})
        ], ui.Panel.Layout.flow('horizontal')));
        legendPanel.add(legendLine('#000000', 2, 'District boundary'));
        legendPanel.add(legendLine('#6a3d9a', 2, 'Council boundary'));
        legendPanel.add(legendLine('#444444', 1, 'Ward boundary'));
        legendPanel.add(ui.Label('Ward key (no. name, km²)',
          {fontWeight: 'bold', fontSize: '12px', margin: '6px 0 2px 0'}));
        var half = Math.ceil(rows.length / 2);
        var column = function (part) {
          return ui.Panel(part.map(function (r) {
            return ui.Label(r[1] + '  ' + r[2] + ' (' + r[3].toFixed(0) + ')',
                            {fontSize: '11px', margin: '0 8px 0 0'});
          }));
        };
        legendPanel.add(ui.Panel([column(rows.slice(0, half)), column(rows.slice(half))],
          ui.Panel.Layout.flow('horizontal')));
      }

      var grid = graticule(v.bounds, v.step, scale);
      Map.addLayer(grid.lines.style({color: '999999', width: 0.6, lineType: 'dashed'}), {},
        'Coordinate grid');
      addLabels(grid.labels, 'Grid labels');
      legendPanel.add(sourceNote());
      drawScaleBar(scale);
    };

    var selector = ui.Select({items: Object.keys(VIEWS), value: 'District map',
      onChange: function (name) { showView(name, false); }});
    var redraw = ui.Button({label: 'Redraw labels for this zoom',
      onClick: function () { showView(selector.getValue(), true); }});
    Map.add(ui.Panel([selector, redraw], ui.Panel.Layout.flow('horizontal'),
      {position: 'top-left', padding: '0'}));
    showView('District map', false);
    print('STEP 7 - Choose a map from the drop-down list (top left). After zooming, click ' +
          '"Redraw labels for this zoom". Screenshot the map for the report.');
  });
}

// ============================ STEP 8: EXPORT ================================
if (STEP >= 8) {
  // 1) Ward table (areas + terrain + land cover at 10 m) and district table -> Google Drive
  Export.table.toDrive({
    collection: characterise(wardsA, 10), description: 'T1_1_ward_areas_characteristics_gee',
    folder: DRIVE_FOLDER, fileFormat: 'CSV',
    selectors: ['DISTRICT', 'COUNCIL', 'COUNCIL_SW', 'DIVISION', 'WARD_NO', 'WARD', 'WARD_CODE',
      'AREA_KM2', 'PCT_OF_DIST', 'PERIM_KM', 'elevation_mean', 'elevation_min', 'elevation_max',
      'slope_mean', 'CROP_FRAC', 'TREE_FRAC', 'SHRUB_FRAC', 'GRASS_FRAC', 'BUILT_FRAC', 'BARE_FRAC']
  });
  Export.table.toDrive({
    collection: characterise(districtsA, 10), description: 'T1_2_district_summary_gee',
    folder: DRIVE_FOLDER, fileFormat: 'CSV',
    selectors: ['DISTRICT', 'N_WARDS', 'N_COUNCILS', 'N_DIVISIONS', 'AREA_KM2', 'PERIM_KM',
      'elevation_mean', 'elevation_min', 'elevation_max', 'slope_mean', 'CROP_FRAC', 'TREE_FRAC',
      'SHRUB_FRAC', 'GRASS_FRAC', 'BUILT_FRAC', 'BARE_FRAC']
  });
  Export.table.toDrive({
    collection: extents, description: 'T1_3_district_extent_gee', folder: DRIVE_FOLDER,
    fileFormat: 'CSV',
    selectors: ['DISTRICT', 'LON_MIN', 'LON_MAX', 'LAT_MIN', 'LAT_MAX', 'CENTROID_LON', 'CENTROID_LAT']
  });
  // 2) Study-area wards as an asset: the input of scripts 02a-02d (Section 1.2)
  Export.table.toAsset({
    collection: wardsA.select(['DISTRICT', 'COUNCIL', 'COUNCIL_SW', 'DIVISION', 'WARD_NO', 'WARD',
                               'WARD_CODE', 'AREA_KM2', 'PERIM_KM', 'PCT_OF_DIST']),
    description: 'study_area_wards', assetId: OUTPUT_ASSET
  });
  // 3) Shapefile, if you also want to make the maps in QGIS
  Export.table.toDrive({
    collection: wardsA.select(['DISTRICT', 'COUNCIL', 'WARD_NO', 'WARD', 'AREA_KM2']),
    description: 'study_area_wards_shp', folder: DRIVE_FOLDER, fileFormat: 'SHP'
  });
  print('STEP 8 - Open the Tasks tab and click RUN on the 5 export tasks.');
}
