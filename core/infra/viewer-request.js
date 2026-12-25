// CloudFront viewer-request function (cloudfront-js-2.0) for the domain (skieratlas.com): every site's files
// in one bucket under its path: the home page at /, an atlas at /<atlas>/, a region at /<atlas>/<region>/.
// (A region's /api also runs it, for step 5; its /photo and /fc go to the Lambda without it.)
// 1. Other names (REDIRECTS: domain.config.ts redirects) answer with a
//    permanent redirect to the same path on the domain, placed under the name's path if it has one
//    (coloradoskiatlas.com/img/og.jpg -> skieratlas.com/colorado/img/og.jpg), so old links keep working.
// 2. A region merged into another (MOVED: atlas.config.ts moved, as old path -> new path) redirects to the
//    same page there (/utah/cottonwoods/forecast?r=alta -> /utah/central/forecast?r=alta). Its sw.js is
//    /retired-sw.js instead, which takes the old region's offline copy off phones that saved it.
// 3. / is the home page, or with one atlas (HOME) a temporary redirect to it.
// 4. An atlas's or region's root without its slash (/colorado, /colorado/north: one or two parts, no
//    extension) gets one, so the page's relative links resolve under it. Pages are one level further down
//    and have no extension in their addresses (/colorado/north/resorts -> resorts.html); one with a slash
//    added (/colorado/north/resorts/) redirects to it without.
// 5. A region's /api/* (this function runs there too): the query parameters the API reads (API_KEYS) go
//    into the path as one last segment, _q<hex of "key=value&...">, sorted, and every other parameter is
//    dropped. CloudFront's cache then keys on the path alone (a managed cache policy, which can't name
//    query parameters), so a made-up parameter can't skip the cache, and the Lambda reads the segment back
//    (core/infra/lambda-handler.mjs). Hex keeps the path to the characters the Lambda accepts.
// Nothing here lists the regions, so any number of them is served without changing it.
var CANONICAL = '__CANONICAL_HOST__';
var REDIRECTS = __REDIRECTS__;
var HOME = '__HOME__';
var MOVED = __MOVED__;
function query(request) {
  var qs = [];
  for (var key in request.querystring) {
    var p = request.querystring[key];
    var values = p.multiValue ? p.multiValue : [p];
    for (var i = 0; i < values.length; i++) qs.push(values[i].value === '' ? key : key + '=' + values[i].value);
  }
  return qs.length ? '?' + qs.join('&') : '';
}
var API_KEYS = ['asOf', 'day', 'lat', 'lon', 'r'];
function hex(text) {
  var out = '';
  for (var i = 0; i < text.length; i++) out += ('0' + text.charCodeAt(i).toString(16)).slice(-2);
  return out;
}
function foldQuery(request) {
  var pairs = [];
  for (var i = 0; i < API_KEYS.length; i++) {
    var p = request.querystring[API_KEYS[i]];
    if (!p) continue;
    var v = p.multiValue ? p.multiValue[0].value : p.value;
    try { v = encodeURIComponent(decodeURIComponent(v)); } catch (e) { v = encodeURIComponent(v); }
    pairs.push(API_KEYS[i] + '=' + v);
  }
  request.querystring = {};
  if (pairs.length) request.uri = request.uri + '/_q' + hex(pairs.join('&'));
  return request;
}
function redirect(code, location) {
  return { statusCode: code, statusDescription: code === 301 ? 'Moved Permanently' : 'Found', headers: { location: { value: location } } };
}
function handler(event) {
  var request = event.request;
  var host = request.headers.host ? request.headers.host.value : CANONICAL;
  var uri = request.uri;
  if (host !== CANONICAL) {
    var base = REDIRECTS[host] || '';
    var under = base && uri !== base && uri.indexOf(base + '/') !== 0 ? base + uri : uri;
    return redirect(301, 'https://' + CANONICAL + under + query(request));
  }
  for (var from in MOVED) {
    if (uri !== from && uri.indexOf(from + '/') !== 0) continue;
    if (uri === from + '/sw.js') { request.uri = '/retired-sw.js'; return request; }
    return redirect(302, 'https://' + CANONICAL + MOVED[from] + uri.slice(from.length) + query(request));
  }
  if (/^\/[^/]+\/[^/]+\/api\//.test(uri)) return foldQuery(request);
  if (uri === '/') {
    if (HOME) return redirect(302, 'https://' + CANONICAL + HOME + '/' + query(request));
    request.uri = '/index.html';
    return request;
  }
  var last = uri.lastIndexOf('/');
  var noExtension = uri.lastIndexOf('.') <= last;
  // always to this host: a relative Location built from the path (//example.com) would leave the site
  if (noExtension && uri.charAt(uri.length - 1) !== '/' && uri.split('/').length <= 3) return redirect(301, 'https://' + CANONICAL + uri + '/' + query(request));
  // a page's address with a slash added (/colorado/north/resorts/): no page is a folder that deep
  if (uri.charAt(uri.length - 1) === '/' && uri.split('/').length >= 5) return redirect(301, 'https://' + CANONICAL + uri.slice(0, -1) + query(request));
  if (uri.charAt(uri.length - 1) === '/') request.uri = uri + 'index.html';
  else if (noExtension) request.uri = uri + '.html';
  return request;
}
