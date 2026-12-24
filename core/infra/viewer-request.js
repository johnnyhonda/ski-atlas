// CloudFront viewer-request function (cloudfront-js-2.0) for the S3 site.
// 1. The site's other and earlier addresses (config legacyDomains) answer with a permanent redirect
//    to the same path on __CANONICAL_HOST__, so links shared before a move keep working. (/api and /photo
//    go to a region's Lambda or saved photos without this function, so they answer on either name.)
// 2. A landing page lives under a path (BASE, e.g. /colorado; empty for a region): the redirect puts the
//    old path below it (coloradoskiatlas.com/img/og.jpg -> skieratlas.com/colorado/img/og.jpg), the
//    domain's own / goes to BASE/ for now (a temporary redirect: one day / may list every atlas), and
//    BASE without its slash gets one, so the page's relative links resolve under it.
// 3. Page addresses have no extension (/resorts, /forecast?r=<resort id>).
var CANONICAL = '__CANONICAL_HOST__';
var BASE = '__BASE_PATH__';
function query(request) {
  var qs = [];
  for (var key in request.querystring) {
    var p = request.querystring[key];
    var values = p.multiValue ? p.multiValue : [p];
    for (var i = 0; i < values.length; i++) qs.push(values[i].value === '' ? key : key + '=' + values[i].value);
  }
  return qs.length ? '?' + qs.join('&') : '';
}
function redirect(code, location) {
  return { statusCode: code, statusDescription: code === 301 ? 'Moved Permanently' : 'Found', headers: { location: { value: location } } };
}
function handler(event) {
  var request = event.request;
  var host = request.headers.host ? request.headers.host.value : CANONICAL;
  var uri = request.uri;
  var under = BASE && uri !== BASE && uri.indexOf(BASE + '/') !== 0 ? BASE + uri : uri;
  if (host !== CANONICAL) return redirect(301, 'https://' + CANONICAL + under + query(request));
  if (BASE && uri === '/') return redirect(302, BASE + '/' + query(request));
  if (BASE && uri === BASE) return redirect(301, BASE + '/' + query(request));
  if (uri.charAt(uri.length - 1) === '/') {
    request.uri = uri + 'index.html';
  } else if (uri.lastIndexOf('.') <= uri.lastIndexOf('/')) {
    request.uri = uri + '.html';
  }
  return request;
}
