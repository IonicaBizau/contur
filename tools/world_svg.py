# Converts Natural Earth countries (public domain) into a small SVG world map for Contur (public_html/assets/world.svg):
#   python3 -I tools/world_svg.py ne_110m_admin_0_countries.geojson ne_50m_admin_0_countries.geojson src/countries.json public_html/assets/world.svg
# The GeoJSON files come from https://github.com/nvkelso/natural-earth-vector (geojson/). Not uploaded to the server.
# Equal Earth projection, one <path data-code="XX"> per country, plus label points for every country code the app knows.
import json, math, sys

src110, src50, codes_file, out = sys.argv[1:5]
A1, A2, A3, A4, M = 1.340264, -0.081106, 0.000893, 0.003796, math.sqrt(3) / 2
def project(lon, lat):
    l, p = math.radians(lon), math.radians(lat)
    t = math.asin(M * math.sin(p)); t2 = t * t; t6 = t2 * t2 * t2
    x = 2 * math.sqrt(3) * l * math.cos(t) / (3 * (9 * A4 * t6 * t2 + 7 * A3 * t6 + 3 * A2 * t2 + A1))
    y = t * (A1 + A2 * t2 + t6 * (A3 + A4 * t2))
    return x, y
SCALE = 1000 / (2 * 2.70663)
def xy(lon, lat):
    x, y = project(lon, lat)
    return x * SCALE + 500, -y * SCALE
def code_of(p):
    for key in ('ISO_A2', 'ISO_A2_EH', 'WB_A2'):
        value = str(p.get(key) or '')
        if len(value) == 2 and value.isalpha() and value.isupper():
            return value
    return {'TWN': 'TW', 'KOS': 'XK', 'CYN': 'CY', 'SOL': 'SO'}.get(p.get('ADM0_A3'), '')

paths, points, boxes = {}, {}, {}
for feature in json.load(open(src110))['features']:
    p = feature['properties']; code = code_of(p)
    if not code or p.get('ADM0_A3') == 'ATA':
        continue
    geometry = feature['geometry']
    polygons = geometry['coordinates'] if geometry['type'] == 'MultiPolygon' else [geometry['coordinates']]
    parts = []
    for polygon in polygons:
        for ring in polygon:
            pts, last = [], None
            for lon, lat in ring:
                x, y = xy(lon, lat)
                if last is None or abs(x - last[0]) + abs(y - last[1]) >= 0.6:
                    pts.append((x, y)); last = (x, y)
                    boxes.setdefault(code, [x, y, x, y]); b = boxes[code]
                    b[0], b[1], b[2], b[3] = min(b[0], x), min(b[1], y), max(b[2], x), max(b[3], y)
            if len(pts) >= 3:
                parts.append('M' + 'L'.join('%.1f,%.1f' % q for q in pts) + 'Z')
    if parts:
        paths[code] = paths.get(code, '') + ''.join(parts)
    if p.get('LABEL_X') is not None:
        points[code] = xy(p['LABEL_X'], p['LABEL_Y'])
for feature in json.load(open(src50))['features']:
    p = feature['properties']; code = code_of(p)
    if code and code not in points and p.get('LABEL_X') is not None:
        points[code] = xy(p['LABEL_X'], p['LABEL_Y'])

# Territories Natural Earth draws as part of another country: approximate label points (lat, lon).
for code, (lat, lon) in {'GI': (36.14, -5.35), 'GP': (16.25, -61.58), 'GF': (3.93, -53.13), 'MQ': (14.64, -61.02), 'RE': (-21.12, 55.53), 'YT': (-12.83, 45.17),
        'SJ': (78.0, 16.0), 'BQ': (12.18, -68.24), 'CC': (-12.16, 96.87), 'CX': (-10.49, 105.62), 'TK': (-9.2, -171.85), 'BV': (-54.42, 3.41), 'UM': (19.3, 166.6)}.items():
    points.setdefault(code, xy(lon, lat))
wanted = [c['id'] for c in json.load(open(codes_file))]
y_min = min(b[1] for b in boxes.values()) - 4; y_max = max(b[3] for b in boxes.values()) + 4
# Europe (lon -25…45, lat 34…71): the view most Romanian sole traders need.
corners = [xy(lon, lat) for lon in (-25, 0, 45) for lat in (34, 71)]
europe = (min(c[0] for c in corners), min(c[1] for c in corners), max(c[0] for c in corners) - min(c[0] for c in corners), max(c[1] for c in corners) - min(c[1] for c in corners))
svg = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 %.0f 1000 %.0f" data-world="0 %.0f 1000 %.0f" data-europe="%.0f %.0f %.0f %.0f">' % ((y_min, y_max - y_min, y_min, y_max - y_min) + europe),
       '<!-- Natural Earth 1:110m (public domain), Equal Earth projection. Generated for Contur. -->', '<g class="map-countries">']
for code in sorted(paths):
    svg.append('<path data-code="%s" d="%s"/>' % (code, paths[code]))
svg.append('</g><g class="map-points">')
for code in wanted:
    if code in points and code != 'AQ':
        x, y = points[code]; b = boxes.get(code)
        small = b is None or (b[2] - b[0]) * (b[3] - b[1]) < 60
        svg.append('<circle data-code="%s" cx="%.1f" cy="%.1f" r="0"%s/>' % (code, x, y, ' data-small="1"' if small else ''))
svg.append('</g></svg>')
open(out, 'w').write('\n'.join(svg) + '\n')
missing = [c for c in wanted if c not in points and c != 'AQ']
print('paths', len(paths), 'points', sum(1 for c in wanted if c in points), 'no point:', ' '.join(missing))
