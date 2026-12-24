// CloudFront viewer-request function (cloudfront-js-2.0) for a region's old addresses (north.coloradoskiatlas.com
// and the names before it). The region now lives at __TARGET__/, so every request here is answered by this
// function and nothing is fetched:
// - a page opened in a browser (Sec-Fetch-Dest: document) gets a moving page. Browser storage belongs to one
//   address, so the region's saved tours, recordings, favourites and map settings ("wbca.*" keys) would stay
//   behind: the page sends them along in the new address's #import= (core/web/src/theme.js takes them in)
//   with the theme (?look=), then replaces itself with the same page at the new address.
// - sw.js is a last offline-copy script: an installed app on a phone checks it, gets this one, which drops
//   the old copy and reloads its pages, so they reach the moving page instead of a saved old app.
// - anything else (crawlers, link previews, API calls, files) gets a permanent redirect to the same path.
var TARGET = '__TARGET__';
var KILL = "self.addEventListener('install',function(){self.skipWaiting()});" +
  "self.addEventListener('activate',function(e){e.waitUntil(caches.keys().then(function(ks){return Promise.all(ks.map(function(k){return caches.delete(k)}))})" +
  ".then(function(){return self.registration.unregister()}).then(function(){return self.clients.matchAll({type:'window'})})" +
  ".then(function(cs){cs.forEach(function(c){c.navigate(c.url)})}))});";
function query(request) {
  var qs = [];
  for (var key in request.querystring) {
    var p = request.querystring[key];
    var values = p.multiValue ? p.multiValue : [p];
    for (var i = 0; i < values.length; i++) qs.push(values[i].value === '' ? key : key + '=' + values[i].value);
  }
  return qs.length ? '?' + qs.join('&') : '';
}
function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); }
function movingPage(to) {
  var href = esc(to);
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Moved</title><link rel="canonical" href="' + href + '"><meta name="robots" content="noindex">' +
    '<noscript><meta http-equiv="refresh" content="0;url=' + href + '"></noscript>' +
    '<p style="font:16px/1.5 system-ui,sans-serif;margin:2em;color:#3b2412">Moving to <a href="' + href + '">' + href + '</a>&hellip;</p>' +
    // the address is the visitor's own request: "<" escaped so it can't end the script
    '<script>(async function(){var to=' + JSON.stringify(to).replace(/</g, '\\u003c') + ',items={},n=0,look;' +
    'try{look=(document.cookie.match(/(?:^|;\\s*)nca_look=(dark|paper)/)||[])[1]||localStorage.getItem("nca.look")}catch(e){}' +
    'if(look==="dark"||look==="paper")to+=(to.indexOf("?")<0?"?":"&")+"look="+look;' +
    'try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&k.indexOf("wbca.")===0){items[k]=localStorage.getItem(k);n++}}}catch(e){}' +
    'if(n){try{var json=JSON.stringify({v:1,items:items}),b64=function(u){var s="";for(var j=0;j<u.length;j+=32768)s+=String.fromCharCode.apply(null,u.subarray(j,j+32768));' +
    'return btoa(s).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"")},enc;' +
    'if(window.CompressionStream){var buf=await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();enc="gz."+b64(new Uint8Array(buf))}' +
    'else enc="js."+b64(new TextEncoder().encode(json));to+="#import="+enc}catch(e){}}' +
    'location.replace(to)})();</script></html>';
}
function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri === '/sw.js') {
    return { statusCode: 200, statusDescription: 'OK',
      headers: { 'content-type': { value: 'text/javascript; charset=utf-8' }, 'cache-control': { value: 'no-cache' } },
      body: { encoding: 'text', data: KILL } };
  }
  var to = TARGET + uri + query(request);
  var dest = request.headers['sec-fetch-dest'];
  var page = uri.lastIndexOf('.') <= uri.lastIndexOf('/') || uri.slice(-5) === '.html';
  if (page && dest && dest.value === 'document') {
    return { statusCode: 200, statusDescription: 'OK',
      headers: { 'content-type': { value: 'text/html; charset=utf-8' }, 'cache-control': { value: 'no-store' } },
      body: { encoding: 'text', data: movingPage(to) } };
  }
  return { statusCode: 301, statusDescription: 'Moved Permanently', headers: { location: { value: to } } };
}
