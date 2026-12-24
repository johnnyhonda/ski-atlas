// CloudFront viewer-request function (cloudfront-js-2.0) for the S3 site.
// 1. The site's other and earlier addresses (config legacyDomains) answer with a permanent redirect
//    to the same path on __CANONICAL_HOST__, so links shared before a move keep working. (/api, /photo
//    and sw.js go to a region's Lambda without this function, so they answer on either name.)
// 2. Page addresses have no extension (/resorts, /forecast?r=<resort id>).
var CANONICAL = '__CANONICAL_HOST__';
function handler(event) {
  var request = event.request;
  var host = request.headers.host ? request.headers.host.value : CANONICAL;
  if (host !== CANONICAL) {
    var qs = [];
    for (var key in request.querystring) {
      var p = request.querystring[key];
      var values = p.multiValue ? p.multiValue : [p];
      for (var i = 0; i < values.length; i++) qs.push(values[i].value === '' ? key : key + '=' + values[i].value);
    }
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: { location: { value: 'https://' + CANONICAL + request.uri + (qs.length ? '?' + qs.join('&') : '') } },
    };
  }
  var uri = request.uri;
  if (uri.charAt(uri.length - 1) === '/') {
    request.uri = uri + 'index.html';
  } else if (uri.lastIndexOf('.') <= uri.lastIndexOf('/')) {
    request.uri = uri + '.html';
  }
  return request;
}
