// If the Lambda fails or times out when CloudFront asks again, CloudFront serves the copy it has for up to a
// day more instead of the error (stale-if-error). The pages read each file's own time, so an old file shows
// its age, and past staleH + 1 hours they ask the sources themselves. Only good answers that may be cached.
const STALE_IF_ERROR_S = 86400;
export function withStaleIfError(status, headers) {
  const cc = headers['cache-control'] || '';
  if (status === 200 && /\bpublic\b/.test(cc) && /max-age=[1-9]/.test(cc) && !/stale-if-error/.test(cc)) {
    headers['cache-control'] = `${cc}, stale-if-error=${STALE_IF_ERROR_S}`;
  }
  return headers;
}
