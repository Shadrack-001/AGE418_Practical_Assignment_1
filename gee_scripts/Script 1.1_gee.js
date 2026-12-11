// AGE 418 - Assignment 1: Study Area Characterization (Kondoa & Bahi, Dodoma)
// Run mode: 1..8
var RUN_STAGE = 8;

var CFG = {
  nationalWardsAsset: 'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES',
  exportedWardsAsset: 'projects/ultra-reflector-516009-c6/assets/en-1714652282-TANZANIA_2022PHC_WARD_SHAPEFILES',
  driveFolder: 'AGE418_Assignment1',
  cartographer: 'S. M. Mwakifwamba',
  regionName: 'Dodoma',
  targetDistricts: ['Kondoa', 'Bahi'],
  keepKondoaTown: true,
  districtFill: {Kondoa: '1b9e77', Bahi: 'd95f02'},
  areaRamp: ['ffffcc', 'c2e699', '78c679', '31a354', '006837']
};

// ---------------- 1. DATASET LOADING ----------------
var nationalFc = ee.FeatureCollection(CFG.nationalWardsAsset);
print('Total wards nationwide:', nationalFc.size());
print('Available fields:', nationalFc.first().propertyNames());
print('Sample ward feature:', nationalFc.first());

Map.setOptions('HYBRID');
Map.setCenter(35, -6.3, 6);
Map.addLayer(
  nationalFc.style({color: 'ffffff', width: 0.3, fillColor: '00000000'}),
  {},
  'All TZ Wards (2022 PHC)'
);

// ---------------- 2. REGIONAL SUBSET ----------------
if (RUN_STAGE >= 2) {
  print('Distinct regions:', nationalFc.aggregate_array('reg_name').distinct().sort());

  var dodomaFc = nationalFc.filter(ee.Filter.eq('reg_name', CFG.regionName));
  print('Wards in ' + CFG.regionName + ':', dodomaFc.size());
  print('District ward counts (' + CFG.regionName + '):', dodomaFc.aggregate_histogram('dist_name'));
  print('Council ward counts (' + CFG.regionName + '):', dodomaFc.aggregate_histogram('counc_name'));

  Map.centerObject(dodomaFc, 8);
  Map.addLayer(
    dodomaFc.style({color: 'ffff00', width: 1, fillColor: 'ffff0022'}),
    {},
    CFG.regionName + ' Wards'
  );
}

// ---------------- 3. STUDY AREA EXTRACTION ----------------
if (RUN_STAGE >= 3) {
  var rawStudyFc = nationalFc.filter(ee.Filter.and(
    ee.Filter.eq('reg_name', CFG.regionName),
    ee.Filter.inList('dist_name', CFG.targetDistricts)
  ));

  if (!CFG.keepKondoaTown) {
    rawStudyFc = rawStudyFc.filter(ee.Filter.stringContains('counc_name', 'Mji').not());
  }

  print('Selected study wards:', rawStudyFc.size());
  print('Wards per district:', rawStudyFc.aggregate_histogram('dist_name'));
  print('Wards per council:', rawStudyFc.aggregate_histogram('counc_name'));

  CFG.targetDistricts.forEach(function (dist) {
    var sub = rawStudyFc.filter(ee.Filter.eq('dist_name', dist));
    print(dist + ' divisions (tarafa):', sub.aggregate_histogram('div_name'));
  });
  print('Sorted ward names:', rawStudyFc.aggregate_array('ward_name').sort());

  Map.centerObject(rawStudyFc, 8);
  CFG.targetDistricts.forEach(function (dist) {
    Map.addLayer(
      rawStudyFc.filter(ee.Filter.eq('dist_name', dist))
        .style({color: '000000', width: 1, fillColor: CFG.districtFill[dist] + '99'}),
      {},
      dist + ' Wards'
    );
  });
}

// ---------------- 4. SCHEMA NORMALIZATION & DISSOLVE ----------------
if (RUN_STAGE >= 4) {
  var translateCouncil = function (distStr, swahiliCouncil) {
    var lower = swahiliCouncil.toLowerCase();
    var suffix = ee.String(
      ee.Algorithms.If(lower.index('mji').gte(0), ' Town Council',
      ee.Algorithms.If(lower.index('jiji').gte(0), ' City Council',
      ee.Algorithms.If(lower.index('manispaa').gte(0), ' Municipal Council',
                       ' District Council')))
    );
    return distStr.cat(suffix);
  };

  var standardizedWards = rawStudyFc.map(function (feat) {
    var dName = ee.String(feat.get('dist_name'));
    var swCouncil = ee.String(feat.get('counc_name'));
    var enCouncil = translateCouncil(dName, swCouncil);
    return ee.Feature(feat.geometry(), {
      DISTRICT: dName,
      COUNCIL: enCouncil,
      COUNCIL_SW: swCouncil,
      DIVISION: feat.get('div_name'),
      WARD: feat.get('ward_name'),
      WARD_CODE: feat.get('ward_code'),
      SORT_KEY: enCouncil.cat('|').cat(ee.String(feat.get('ward_name')))
    });
  });

  var indexedWards = ee.FeatureCollection(CFG.targetDistricts.map(function (dist) {
    var ordered = standardizedWards.filter(ee.Filter.eq('DISTRICT', dist)).sort('SORT_KEY');
    var n = ordered.size();
    var items = ordered.toList(n);
    return ee.FeatureCollection(ee.List.sequence(0, n.subtract(1)).map(function (idx) {
      return ee.Feature(items.get(idx)).set('WARD_NO', ee.Number(idx).add(1));
    }));
  })).flatten();

  var mergedDistricts = ee.FeatureCollection(CFG.targetDistricts.map(function (dist) {
    var dWards = indexedWards.filter(ee.Filter.eq('DISTRICT', dist));
    return ee.Feature(dWards.geometry().dissolve(1), {
      DISTRICT: dist,
      N_WARDS: dWards.size(),
      N_COUNCILS: dWards.aggregate_count_distinct('COUNCIL'),
      N_DIVISIONS: dWards.aggregate_count_distinct('DIVISION')
    });
  }));

  var extentTable = mergedDistricts.map(function (dFeat) {
    var coords = ee.List(dFeat.geometry().bounds(1).coordinates().get(0));
    var xVals = coords.map(function (pt) { return ee.List(pt).get(0); });
    var yVals = coords.map(function (pt) { return ee.List(pt).get(1); });
    var centerPt = dFeat.geometry().centroid(1).coordinates();
    return ee.Feature(null, {
      DISTRICT: dFeat.get('DISTRICT'),
      LON_MIN: xVals.reduce(ee.Reducer.min()),
      LON_MAX: xVals.reduce(ee.Reducer.max()),
      LAT_MIN: yVals.reduce(ee.Reducer.min()),
      LAT_MAX: yVals.reduce(ee.Reducer.max()),
      CENTROID_LON: centerPt.get(0),
      CENTROID_LAT: centerPt.get(1)
    });
  });

  print('Sample standardized ward:', indexedWards.first());
  print('District summary counts:',
    mergedDistricts.select(['DISTRICT', 'N_WARDS', 'N_COUNCILS', 'N_DIVISIONS'], null, false));
  print('Bounding boxes & centroids:', extentTable);

  Map.addLayer(
    mergedDistricts.style({color: 'ff0000', width: 3, fillColor: '00000000'}),
    {},
    'Dissolved District Outlines'
  );
}

// ---------------- 5. GEODESIC AREA & PERIMETER ----------------
if (RUN_STAGE >= 5) {
  var attachGeodesicMetrics = function (feat) {
    var geom = feat.geometry();
    return feat.set({
      AREA_KM2: geom.area({maxError: 1}).divide(1e6),
      PERIM_KM: geom.perimeter({maxError: 1}).divide(1e3)
    });
  };

  var districtsWithArea = mergedDistricts.map(attachGeodesicMetrics);
  var wardsWithAreaBase = indexedWards.map(attachGeodesicMetrics);

  var areaLookup = ee.Dictionary.fromLists(
    CFG.targetDistricts,
    CFG.targetDistricts.map(function (dist) {
      return districtsWithArea.filter(ee.Filter.eq('DISTRICT', dist)).first().get('AREA_KM2');
    })
  );

  var wardsWithArea = wardsWithAreaBase.map(function (feat) {
    var distArea = ee.Number(areaLookup.get(feat.get('DISTRICT')));
    var sharePct = ee.Number(feat.get('AREA_KM2')).divide(distArea).multiply(100);
    return feat.set('PCT_OF_DIST', sharePct);
  });

  print('District areas & perimeters:',
    districtsWithArea.select(['DISTRICT', 'N_WARDS', 'AREA_KM2', 'PERIM_KM'], null, false));
  print('Combined study area (km2):', districtsWithArea.aggregate_sum('AREA_KM2'));
  print('Area grouped by council (km2):', ee.List(wardsWithArea.reduceColumns({
    reducer: ee.Reducer.sum().group({groupField: 1, groupName: 'COUNCIL'}),
    selectors: ['AREA_KM2', 'COUNCIL']
  }).get('groups')));

  CFG.targetDistricts.forEach(function (dist) {
    var dFc = wardsWithArea.filter(ee.Filter.eq('DISTRICT', dist));
    print(dist + ' ward area stats (km2):', dFc.aggregate_stats('AREA_KM2'));
    print(dist + ' max ward:',
      ee.Feature(dFc.sort('AREA_KM2', false).first()).toDictionary(['WARD', 'AREA_KM2']));
    print(dist + ' min ward:',
      ee.Feature(dFc.sort('AREA_KM2').first()).toDictionary(['WARD', 'AREA_KM2']));

    print(
      ui.Chart.feature.byFeature(dFc.sort('AREA_KM2', false), 'WARD', ['AREA_KM2'])
        .setChartType('ColumnChart')
        .setOptions({
          title: dist + ' District: ward area (km²)',
          legend: {position: 'none'},
          colors: ['#' + CFG.districtFill[dist]],
          hAxis: {slantedText: true, slantedTextAngle: 60},
          vAxis: {title: 'km²'}
        })
    );
  });

  print(
    ui.Chart.feature.byFeature(districtsWithArea, 'DISTRICT', ['AREA_KM2'])
      .setChartType('PieChart')
      .setOptions({
        title: 'Share of the study area by district',
        colors: ['#' + CFG.districtFill.Kondoa, '#' + CFG.districtFill.Bahi]
      })
  );

  print('Full ward area table:',
    wardsWithArea.select(['DISTRICT', 'COUNCIL', 'WARD_NO', 'WARD', 'AREA_KM2', 'PCT_OF_DIST'], null, false)
      .sort('WARD_NO').sort('DISTRICT'));

  var wardAreaRaster = ee.Image().float().paint(wardsWithArea, 'AREA_KM2');
  Map.addLayer(wardAreaRaster, {min: 50, max: 600, palette: CFG.areaRamp}, 'Ward area (km2)', false);
}

// ---------------- 6. TERRAIN & LAND COVER PROFILES ----------------
if (RUN_STAGE >= 6) {
  var studyGeom = districtsWithArea.geometry();
  var srtmElev = ee.Image('USGS/SRTMGL1_003').select('elevation');
  var terrainSlope = ee.Terrain.slope(srtmElev).rename('slope');
  var wcMap = ee.ImageCollection('ESA/WorldCover/v200').first().select('Map');

  var coverFractions = ee.Image.cat([
    wcMap.eq(40).rename('CROP_FRAC'),
    wcMap.eq(10).rename('TREE_FRAC'),
    wcMap.eq(20).rename('SHRUB_FRAC'),
    wcMap.eq(30).rename('GRASS_FRAC'),
    wcMap.eq(50).rename('BUILT_FRAC'),
    wcMap.eq(60).rename('BARE_FRAC')
  ]);

  var elevSlopeReducer = ee.Reducer.mean()
    .combine({reducer2: ee.Reducer.minMax(), sharedInputs: true});

  var extractBiophysicalStats = function (fc, landCoverScale) {
    var withTerrain = srtmElev.addBands(terrainSlope).reduceRegions({
      collection: fc,
      reducer: elevSlopeReducer,
      scale: 30,
      tileScale: 4
    });
    return coverFractions.reduceRegions({
      collection: withTerrain,
      reducer: ee.Reducer.mean(),
      scale: landCoverScale,
      tileScale: 8
    });
  };

  print('District biophysical summary (30 m):',
    extractBiophysicalStats(districtsWithArea, 30).select([
      'DISTRICT', 'elevation_mean', 'elevation_min', 'elevation_max',
      'slope_mean', 'CROP_FRAC', 'TREE_FRAC', 'SHRUB_FRAC', 'GRASS_FRAC', 'BUILT_FRAC'
    ], null, false));

  Map.addLayer(
    srtmElev.clip(studyGeom),
    {min: 800, max: 2100, palette: ['1a9641', 'a6d96a', 'ffffbf', 'fdae61', 'd7191c']},
    'Elevation (SRTM, m)',
    false
  );
  Map.addLayer(wcMap.clip(studyGeom), {bands: ['Map']}, 'ESA WorldCover 2021', false);
  Map.addLayer(
    wcMap.eq(40).selfMask().clip(studyGeom),
    {palette: ['f096ff']},
    'Cropland (WorldCover class 40)',
    false
  );
}

// ---------------- 7. CARTOGRAPHIC LAYOUTS ----------------
if (RUN_STAGE >= 7) {
  var metersPerPixel = function (z, latDeg) {
    return 156543.03392 * Math.cos(latDeg * Math.PI / 180) / Math.pow(2, z);
  };

  var roundScaleKm = function (rawKm) {
    var exp10 = Math.pow(10, Math.floor(Math.log(rawKm) / Math.LN10));
    var norm = rawKm / exp10;
    var factor = norm >= 5 ? 5 : (norm >= 2 ? 2 : 1);
    return factor * exp10;
  };

  var BAR_SEGMENTS = {
    a: [[0, 1], [1, 1]],
    b: [[1, 1], [1, 0.5]],
    c: [[1, 0.5], [1, 0]],
    d: [[0, 0], [1, 0]],
    e: [[0, 0], [0, 0.5]],
    f: [[0, 0.5], [0, 1]],
    g: [[0, 0.5], [1, 0.5]]
  };

  var CHAR_MAP = {
    '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc',
    '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg',
    'E': 'afged', 'S': 'afgcd', '-': 'g'
  };

  var charWidthFactor = function (ch) {
    if (ch === '.') { return 0.5; }
    if (ch === '°') { return 0.7; }
    return 1.2;
  };

  var renderVectorText = function (text, anchorLon, anchorLat, pxHeight, mpp, hAlign, vAlign) {
    var degH = pxHeight * mpp / 111320;
    var lonScale = 1 / Math.cos(anchorLat * Math.PI / 180);
    var span = 0;
    for (var i = 0; i < text.length; i++) {
      span += charWidthFactor(text.charAt(i));
    }

    var cursorX = hAlign === 'left' ? 0.3 : (hAlign === 'right' ? -span - 0.3 : -span / 2);
    var baseY = vAlign === 'top' ? -1.4 : (vAlign === 'bottom' ? 0.4 : -0.5);
    var toCoord = function (dx, dy) {
      return [anchorLon + dx * degH * lonScale, anchorLat + dy * degH];
    };

    var strokes = [];
    for (var j = 0; j < text.length; j++) {
      var glyph = text.charAt(j);
      if (glyph === '.') {
        strokes.push([toCoord(cursorX + 0.1, baseY), toCoord(cursorX + 0.22, baseY)]);
      } else if (glyph === '°') {
        strokes.push([
          toCoord(cursorX, baseY + 1), toCoord(cursorX + 0.3, baseY + 1),
          toCoord(cursorX + 0.3, baseY + 0.7), toCoord(cursorX, baseY + 0.7),
          toCoord(cursorX, baseY + 1)
        ]);
      } else {
        var mask = CHAR_MAP[glyph] || '';
        for (var k = 0; k < mask.length; k++) {
          var seg = BAR_SEGMENTS[mask.charAt(k)];
          strokes.push([
            toCoord(cursorX + seg[0][0] * 0.6, baseY + seg[0][1]),
            toCoord(cursorX + seg[1][0] * 0.6, baseY + seg[1][1])
          ]);
        }
      }
      cursorX += charWidthFactor(glyph);
    }

    return strokes.map(function (pts) {
      return ee.Feature(ee.Geometry.LineString(pts, 'EPSG:4326', false));
    });
  };

  var plotHaloLabels = function (labelFeats, layerTitle) {
    if (!labelFeats.length) { return; }
    var fc = ee.FeatureCollection(labelFeats);
    Map.addLayer(fc.style({color: 'ffffff', width: 3}), {}, layerTitle + ' (halo)');
    Map.addLayer(fc.style({color: '000000', width: 1.4}), {}, layerTitle);
  };

  var buildGraticule = function (box, intervalDeg, mpp) {
    var gridLines = [];
    var gridLabels = [];
    var x, y;

    for (x = Math.ceil(box[0] / intervalDeg) * intervalDeg; x <= box[2] + 1e-9; x += intervalDeg) {
      gridLines.push(ee.Feature(ee.Geometry.LineString([[x, box[1]], [x, box[3]]], 'EPSG:4326', false)));
      gridLabels = gridLabels.concat(
        renderVectorText(x.toFixed(2) + '°E', x, box[1], 12, mpp, 'center', 'top')
      );
    }

    for (y = Math.ceil(box[1] / intervalDeg) * intervalDeg; y <= box[3] + 1e-9; y += intervalDeg) {
      gridLines.push(ee.Feature(ee.Geometry.LineString([[box[0], y], [box[2], y]], 'EPSG:4326', false)));
      gridLabels = gridLabels.concat(
        renderVectorText(Math.abs(y).toFixed(2) + '°S', box[0], y, 12, mpp, 'right', 'center')
      );
    }

    return {lines: ee.FeatureCollection(gridLines), labels: gridLabels};
  };

  Map.setControlVisibility({all: false, zoomControl: true});
  Map.setOptions('ROADMAP');

  var mapHeading = ui.Label('', {fontWeight: 'bold', fontSize: '18px', margin: '2px 6px'});
  var mapSubheading = ui.Label('', {fontSize: '12px', margin: '0 6px 2px 6px', color: '444444'});
  Map.add(ui.Panel([mapHeading, mapSubheading], null, {position: 'top-center', padding: '4px'}));

  Map.add(ui.Panel([
    ui.Label('▲', {fontSize: '28px', margin: '0', padding: '0 0 0 2px'}),
    ui.Label('N', {fontSize: '18px', fontWeight: 'bold', margin: '-6px 0 0 6px'})
  ], null, {position: 'top-right', padding: '4px 10px'}));

  var scaleBox = ui.Panel(null, null, {position: 'bottom-right', padding: '6px 10px'});
  var refreshScaleBar = function (mpp) {
    scaleBox.clear();
    var barKm = roundScaleKm(mpp * 220 / 1000);
    var segPx = Math.max(4, Math.round(barKm * 1000 / mpp / 4));
    var tickStyle = {margin: '0', padding: '0', fontSize: '11px', width: (2 * segPx) + 'px'};
    scaleBox.add(ui.Panel([
      ui.Label('0', tickStyle),
      ui.Label(String(barKm / 2), tickStyle),
      ui.Label(barKm + ' km', {margin: '0', padding: '0', fontSize: '11px'})
    ], ui.Panel.Layout.flow('horizontal'), {margin: '0', padding: '0'}));

    var strip = ui.Panel(null, ui.Panel.Layout.flow('horizontal'), {margin: '0', padding: '0'});
    for (var s = 0; s < 4; s++) {
      strip.add(ui.Label('', {
        width: segPx + 'px',
        padding: '3px 0',
        margin: '0',
        backgroundColor: s % 2 === 0 ? 'black' : 'white',
        border: '1px solid black'
      }));
    }
    scaleBox.add(strip);
  };
  Map.add(scaleBox);
  Map.onChangeZoom(function () { refreshScaleBar(Map.getScale()); });

  var legendBox = ui.Panel(null, null, {position: 'bottom-left', padding: '8px 10px', maxHeight: '520px'});
  Map.add(legendBox);

  var makePatchItem = function (fillHex, strokeHex, text) {
    return ui.Panel([
      ui.Label('', {
        backgroundColor: fillHex,
        border: '2px solid ' + strokeHex,
        padding: '7px',
        margin: '2px 6px 2px 0'
      }),
      ui.Label(text, {margin: '3px 0', fontSize: '12px'})
    ], ui.Panel.Layout.flow('horizontal'));
  };

  var makeLineItem = function (strokeHex, thickness, text) {
    return ui.Panel([
      ui.Label('', {
        backgroundColor: strokeHex,
        padding: thickness + 'px 9px',
        margin: '8px 6px 2px 0'
      }),
      ui.Label(text, {margin: '3px 0', fontSize: '12px'})
    ], ui.Panel.Layout.flow('horizontal'));
  };

  var makeAttribution = function () {
    return ui.Label(
      'Coordinate system: WGS 84 geographic (EPSG:4326), shown in Web Mercator; ' +
      'areas are geodesic (WGS 84 ellipsoid). Source: National Bureau of Statistics (NBS) ' +
      'Tanzania, 2022 PHC administrative units. Map: ' + CFG.cartographer + ', ' + new Date().getFullYear() + '.',
      {fontSize: '10px', color: '555555', maxWidth: '260px', margin: '6px 0 0 0'}
    );
  };

  var ringFromGeom = function (g) { return ee.List(g.bounds(1).coordinates().get(0)); };
  var appendCentroid = function (feat) {
    var xy = feat.geometry().centroid(1).coordinates();
    return feat.set({CX: xy.get(0), CY: xy.get(1)});
  };

  var payload = ee.Dictionary({
    all: ringFromGeom(studyGeom),
    Kondoa: ringFromGeom(districtsWithArea.filter(ee.Filter.eq('DISTRICT', 'Kondoa')).geometry()),
    Bahi: ringFromGeom(districtsWithArea.filter(ee.Filter.eq('DISTRICT', 'Bahi')).geometry()),
    wards: wardsWithArea.map(appendCentroid).reduceColumns(
      ee.Reducer.toList(7),
      ['DISTRICT', 'WARD_NO', 'WARD', 'AREA_KM2', 'COUNCIL', 'CX', 'CY']
    ).get('list'),
    districtXY: districtsWithArea.map(appendCentroid).reduceColumns(
      ee.Reducer.toList(3),
      ['DISTRICT', 'CX', 'CY']
    ).get('list')
  });

  var adjacentWards = nationalFc.filterBounds(studyGeom.buffer(40000))
    .filter(ee.Filter.inList('dist_name', CFG.targetDistricts).not());
  var blankCanvas = ee.Image.constant(1).visualize({palette: ['ffffff']});

  payload.evaluate(function (info) {
    var expandRing = function (ring, padFrac) {
      var lons = ring.map(function (pt) { return pt[0]; });
      var lats = ring.map(function (pt) { return pt[1]; });
      var west = Math.min.apply(null, lons);
      var east = Math.max.apply(null, lons);
      var south = Math.min.apply(null, lats);
      var north = Math.max.apply(null, lats);
      var padX = (east - west) * padFrac;
      var padY = (north - south) * padFrac;
      return [west - padX, south - padY, east + padX, north + padY];
    };

    var PRESETS = {
      'District map': {bounds: expandRing(info.all, 0.06), zoom: 8, step: 0.5, district: null},
      'Kondoa ward map': {bounds: expandRing(info.Kondoa, 0.06), zoom: 9, step: 0.25, district: 'Kondoa'},
      'Bahi ward map': {bounds: expandRing(info.Bahi, 0.06), zoom: 9, step: 0.25, district: 'Bahi'}
    };

    var renderPreset = function (presetKey, lockZoom) {
      var cfg = PRESETS[presetKey];
      var b = cfg.bounds;
      var midLat = (b[1] + b[3]) / 2;
      var z = lockZoom ? Map.getZoom() : cfg.zoom;
      if (!lockZoom) { Map.setCenter((b[0] + b[2]) / 2, midLat, z); }
      var mpp = metersPerPixel(z, midLat);

      Map.layers().reset();
      Map.addLayer(blankCanvas, {}, 'Background');
      Map.addLayer(
        adjacentWards.style({color: 'bbbbbb', width: 0.6, fillColor: 'f2f2f2'}),
        {},
        'Neighbouring wards'
      );

      legendBox.clear();
      legendBox.add(ui.Label('Legend', {fontWeight: 'bold', fontSize: '14px', margin: '0 0 4px 0'}));

      if (!cfg.district) {
        CFG.targetDistricts.forEach(function (d) {
          Map.addLayer(
            wardsWithArea.filter(ee.Filter.eq('DISTRICT', d))
              .style({color: '666666', width: 0.6, fillColor: CFG.districtFill[d] + '88'}),
            {},
            d + ' wards'
          );
        });
        Map.addLayer(
          districtsWithArea.style({color: '000000', width: 2.5, fillColor: '00000000'}),
          {},
          'District boundaries'
        );
        mapHeading.setValue('Kondoa and Bahi Districts, Dodoma Region, Tanzania');
        mapSubheading.setValue('District-level map with ward boundaries');

        CFG.targetDistricts.forEach(function (d) {
          legendBox.add(makePatchItem('#' + CFG.districtFill[d] + '88', '#666666', d + ' District'));
        });
        legendBox.add(makePatchItem('#f2f2f2', '#bbbbbb', 'Neighbouring districts'));
        legendBox.add(makeLineItem('#000000', 2, 'District boundary'));
        legendBox.add(makeLineItem('#666666', 1, 'Ward boundary'));
      } else {
        var target = cfg.district;
        var wardSub = wardsWithArea.filter(ee.Filter.eq('DISTRICT', target));
        var sortedRows = info.wards
          .filter(function (row) { return row[0] === target; })
          .sort(function (a, bRow) { return a[1] - bRow[1]; });

        var areaSeries = sortedRows.map(function (row) { return row[3]; });
        var minVal = Math.floor(Math.min.apply(null, areaSeries));
        var maxVal = Math.ceil(Math.max.apply(null, areaSeries));
        var areaVis = {min: minVal, max: maxVal, palette: CFG.areaRamp};

        Map.addLayer(
          ee.Image().float().paint(wardSub, 'AREA_KM2').clip(wardSub.geometry()),
          areaVis,
          'Ward area (km2)'
        );
        Map.addLayer(
          wardSub.style({color: '444444', width: 0.8, fillColor: '00000000'}),
          {},
          'Ward boundaries'
        );

        var uniqueCouncils = ee.List(wardSub.aggregate_array('COUNCIL')).distinct();
        var councilBoundaries = ee.FeatureCollection(uniqueCouncils.map(function (cName) {
          return ee.Feature(wardSub.filter(ee.Filter.eq('COUNCIL', cName)).geometry().dissolve(1));
        }));
        Map.addLayer(
          councilBoundaries.style({color: '6a3d9a', width: 2, fillColor: '00000000'}),
          {},
          'Council boundaries'
        );
        Map.addLayer(
          districtsWithArea.filter(ee.Filter.eq('DISTRICT', target))
            .style({color: '000000', width: 2.5, fillColor: '00000000'}),
          {},
          'District boundary'
        );

        var numStrokes = [];
        sortedRows.forEach(function (row) {
          numStrokes = numStrokes.concat(
            renderVectorText(String(row[1]), row[5], row[6], 13, mpp, 'center', 'center')
          );
        });
        plotHaloLabels(numStrokes, 'Ward numbers');

        mapHeading.setValue(target + ' District: wards and ward area');
        mapSubheading.setValue('Ward-level map, Dodoma Region, Tanzania');

        var colorbarImg = ee.Image.pixelLonLat().select('longitude')
          .multiply((maxVal - minVal) / 100).add(minVal).visualize(areaVis);
        legendBox.add(ui.Label('Ward area (km²)', {fontSize: '12px', margin: '0'}));
        legendBox.add(ui.Thumbnail({
          image: colorbarImg,
          params: {bbox: '0,0,100,8', dimensions: '200x12'},
          style: {margin: '2px 0'}
        }));
        legendBox.add(ui.Panel([
          ui.Label(String(minVal), {margin: '0', fontSize: '11px', width: '100px'}),
          ui.Label(String(maxVal), {margin: '0', fontSize: '11px', textAlign: 'right', width: '100px'})
        ], ui.Panel.Layout.flow('horizontal')));

        legendBox.add(makeLineItem('#000000', 2, 'District boundary'));
        legendBox.add(makeLineItem('#6a3d9a', 2, 'Council boundary'));
        legendBox.add(makeLineItem('#444444', 1, 'Ward boundary'));
        legendBox.add(ui.Label('Ward key (no. name, km²)', {
          fontWeight: 'bold', fontSize: '12px', margin: '6px 0 2px 0'
        }));

        var splitIdx = Math.ceil(sortedRows.length / 2);
        var buildKeyCol = function (sliceRows) {
          return ui.Panel(sliceRows.map(function (row) {
            return ui.Label(
              row[1] + '  ' + row[2] + ' (' + row[3].toFixed(0) + ')',
              {fontSize: '11px', margin: '0 8px 0 0'}
            );
          }));
        };
        legendBox.add(ui.Panel(
          [buildKeyCol(sortedRows.slice(0, splitIdx)), buildKeyCol(sortedRows.slice(splitIdx))],
          ui.Panel.Layout.flow('horizontal')
        ));
      }

      var grat = buildGraticule(b, cfg.step, mpp);
      Map.addLayer(
        grat.lines.style({color: '999999', width: 0.6, lineType: 'dashed'}),
        {},
        'Coordinate grid'
      );
      plotHaloLabels(grat.labels, 'Grid labels');
      legendBox.add(makeAttribution());
      refreshScaleBar(mpp);
    };

    var viewDropdown = ui.Select({
      items: Object.keys(PRESETS),
      value: 'District map',
      onChange: function (selected) { renderPreset(selected, false); }
    });
    var refreshBtn = ui.Button({
      label: 'Redraw labels for this zoom',
      onClick: function () { renderPreset(viewDropdown.getValue(), true); }
    });
    Map.add(ui.Panel(
      [viewDropdown, refreshBtn],
      ui.Panel.Layout.flow('horizontal'),
      {position: 'top-left', padding: '0'}
    ));

    renderPreset('District map', false);
    print('Select a preset from top-left, adjust zoom, click "Redraw labels for this zoom", and capture.');
  });
}

// ---------------- 8. EXPORTS (DRIVE & ASSET) ----------------
if (RUN_STAGE >= 8) {
  Export.table.toDrive({
    collection: extractBiophysicalStats(wardsWithArea, 10),
    description: 'T1_1_ward_areas_characteristics_gee',
    folder: CFG.driveFolder,
    fileFormat: 'CSV',
    selectors: [
      'DISTRICT', 'COUNCIL', 'COUNCIL_SW', 'DIVISION', 'WARD_NO', 'WARD', 'WARD_CODE',
      'AREA_KM2', 'PCT_OF_DIST', 'PERIM_KM', 'elevation_mean', 'elevation_min', 'elevation_max',
      'slope_mean', 'CROP_FRAC', 'TREE_FRAC', 'SHRUB_FRAC', 'GRASS_FRAC', 'BUILT_FRAC', 'BARE_FRAC'
    ]
  });

  Export.table.toDrive({
    collection: extractBiophysicalStats(districtsWithArea, 10),
    description: 'T1_2_district_summary_gee',
    folder: CFG.driveFolder,
    fileFormat: 'CSV',
    selectors: [
      'DISTRICT', 'N_WARDS', 'N_COUNCILS', 'N_DIVISIONS', 'AREA_KM2', 'PERIM_KM',
      'elevation_mean', 'elevation_min', 'elevation_max', 'slope_mean', 'CROP_FRAC', 'TREE_FRAC',
      'SHRUB_FRAC', 'GRASS_FRAC', 'BUILT_FRAC', 'BARE_FRAC'
    ]
  });

  Export.table.toDrive({
    collection: extentTable,
    description: 'T1_3_district_extent_gee',
    folder: CFG.driveFolder,
    fileFormat: 'CSV',
    selectors: ['DISTRICT', 'LON_MIN', 'LON_MAX', 'LAT_MIN', 'LAT_MAX', 'CENTROID_LON', 'CENTROID_LAT']
  });

  Export.table.toAsset({
    collection: wardsWithArea.select([
      'DISTRICT', 'COUNCIL', 'COUNCIL_SW', 'DIVISION', 'WARD_NO', 'WARD',
      'WARD_CODE', 'AREA_KM2', 'PERIM_KM', 'PCT_OF_DIST'
    ]),
    description: 'study_area_wards',
    assetId: CFG.exportedWardsAsset
  });

  Export.table.toDrive({
    collection: wardsWithArea.select(['DISTRICT', 'COUNCIL', 'WARD_NO', 'WARD', 'AREA_KM2']),
    description: 'study_area_wards_shp',
    folder: CFG.driveFolder,
    fileFormat: 'SHP'
  });

  print('Exports queued in Tasks tab (5 tasks total).');
}
