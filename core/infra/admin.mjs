// The owner's usage page (/admin/, core/build/admin.ts) and the visitor count it shows. Both come to the
// Lambda through CloudFront routes that are never cached (core/infra/domain-site.ts).
//   - /api/checkin/<d|dw|dm|dwm>: a device's first visit of the day (UTC), and whether it's also its first
//     of the week (from Monday) or month. The page decides, from what it keeps in its own localStorage
//     (core/web/src/checkin.js); the request carries nothing else, and nothing about it is kept but three
//     CloudWatch metrics (SkierAtlas/Visitors Daily, Weekly, Monthly), written as an embedded-metric log line.
//     Their sums are the unique devices of a day, week or month.
//   - /api/admin/<key>: everything the page shows, as JSON, for the key in SSM (aws.adminKeyParam, made by
//     the access stack; `yarn admin-link` prints the page's address with it). A wrong key gets a 404.
// AWS calls per page view: about 15 CloudWatch metrics (GetMetricData, $0.01 per 1,000), free listing
// calls, and while open data is on, a few hundred small S3 reads ($0.0004 per 1,000). Nothing runs unless the page is opened.
import { timingSafeEqual } from 'node:crypto';
import { CloudFrontClient, ListDistributionsCommand } from '@aws-sdk/client-cloudfront';
import { CloudWatchClient, DescribeAlarmsCommand, GetMetricDataCommand, ListMetricsCommand } from '@aws-sdk/client-cloudwatch';
import { BudgetsClient, DescribeBudgetCommand } from '@aws-sdk/client-budgets';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

export const VISITORS_NAMESPACE = 'SkierAtlas/Visitors';
// The alarms the page names: the Lambda's and CloudFront's (core/infra/alarms.ts, named after the function)
// and the account trail's (core/infra/access.ts). Other alarms in the account are only counted.
const OWN_ALARMS = [`${process.env.AWS_LAMBDA_FUNCTION_NAME}-`, 'account-'];
const DAY = 86400;
const json = (statusCode, body) => ({ statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) });
const notFound = { statusCode: 404, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' }, body: 'Not found' };

/** A check-in: the three counts as one embedded-metric log line (CloudWatch makes the metrics from it).
 *  Written straight to stdout, without console.log's prefix, which would hide it from CloudWatch. */
export function countVisit(flags, write = s => process.stdout.write(s)) {
  write(JSON.stringify({
    _aws: {
      Timestamp: Date.now(),
      CloudWatchMetrics: [{ Namespace: VISITORS_NAMESPACE, Dimensions: [[]], Metrics: ['Daily', 'Weekly', 'Monthly'].map(Name => ({ Name, Unit: 'Count' })) }],
    },
    Daily: 1, Weekly: flags.includes('w') ? 1 : 0, Monthly: flags.includes('m') ? 1 : 0,
  }) + '\n');
  return { statusCode: 204, headers: { 'cache-control': 'no-store' }, body: '' };
}

// The key, read again at most every five minutes, so a new one (`yarn admin-link --rotate`) takes over soon
let key = { value: null, at: 0 };
async function adminKey() {
  if (Date.now() - key.at < 300_000) return key.value;
  try {
    const r = await new SSMClient({}).send(new GetParameterCommand({ Name: process.env.ADMIN_KEY_PARAM, WithDecryption: true }));
    key = { value: r.Parameter?.Value || null, at: Date.now() };
  } catch (e) {
    if (e.name !== 'ParameterNotFound') throw e;
    key = { value: null, at: Date.now() };
  }
  return key.value;
}
const sameKey = (a, b) => !!a && !!b && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// ---------- dates (UTC) ----------
const dayOf = t => new Date(t).toISOString().slice(0, 10);
/** The Monday that starts a day's week */
export function weekOf(day) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return dayOf(d);
}
/** Daily sums [{ day, value }] added up per week (by its Monday) or month: [{ start, value }], oldest first */
export function sumBy(points, period) {
  const out = new Map();
  for (const { day, value } of points) {
    const k = period === 'week' ? weekOf(day) : day.slice(0, 7);
    out.set(k, (out.get(k) || 0) + value);
  }
  return [...out].sort(([a], [b]) => a.localeCompare(b)).map(([start, value]) => ({ start, value }));
}

// ---------- AWS ----------
const cw = new CloudWatchClient({});

/** Daily values of several metrics since `from`: { id: [{ day, value }] } */
async function daily(queries, from, to = new Date()) {
  const out = Object.fromEntries(queries.map(q => [q.id, []]));
  let NextToken;
  do {
    const r = await cw.send(new GetMetricDataCommand({
      StartTime: from, EndTime: to, NextToken, ScanBy: 'TimestampAscending',
      MetricDataQueries: queries.map(q => ({
        Id: q.id,
        MetricStat: { Metric: { Namespace: q.namespace, MetricName: q.metric, Dimensions: q.dimensions || [] }, Period: DAY, Stat: q.stat || 'Sum' },
      })),
    }));
    for (const res of r.MetricDataResults || []) {
      res.Timestamps.forEach((t, i) => out[res.Id].push({ day: dayOf(t), value: res.Values[i] }));
    }
    NextToken = r.NextToken;
  } while (NextToken);
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.day.localeCompare(b.day));
  return out;
}
const total = points => points.reduce((s, p) => s + p.value, 0);
const peak = points => points.reduce((m, p) => Math.max(m, p.value), 0);

async function distributionId(host) {
  const cf = new CloudFrontClient({});
  let Marker;
  do {
    const r = await cf.send(new ListDistributionsCommand({ Marker }));
    const hit = (r.DistributionList?.Items || []).find(d => d.Aliases?.Items?.includes(host));
    if (hit) return hit.Id;
    Marker = r.DistributionList?.NextMarker;
  } while (Marker);
  return null;
}

async function alarms() {
  const list = [];
  let NextToken;
  do {
    const r = await cw.send(new DescribeAlarmsCommand({ NextToken, MaxRecords: 100 }));
    list.push(...(r.MetricAlarms || []), ...(r.CompositeAlarms || []));
    NextToken = r.NextToken;
  } while (NextToken);
  return list;
}

/** The account's custom metrics (any namespace not AWS's own), the free tier's count */
async function customMetrics() {
  let n = 0, NextToken, pages = 0;
  do {
    const r = await cw.send(new ListMetricsCommand({ NextToken }));
    n += (r.Metrics || []).filter(m => !m.Namespace.startsWith('AWS/')).length;
    NextToken = r.NextToken;
  } while (NextToken && ++pages < 20);
  return n;
}

async function budget(name) {
  try {
    const r = await new BudgetsClient({ region: 'us-east-1' }).send(new DescribeBudgetCommand({ AccountId: process.env.ACCOUNT_ID, BudgetName: name }));
    const s = r.Budget?.CalculatedSpend;
    return { name, actual: +(s?.ActualSpend?.Amount ?? 0), forecast: s?.ForecastedSpend ? +s.ForecastedSpend.Amount : null };
  } catch (e) {
    return { name, error: e.name };
  }
}

// ---------- open data (core/infra/lambda-handler.mjs openDataUsage) ----------
/** One day's parity reports, one per region (null where a region has none), added up */
export function addParity(day, reports, regions) {
  const got = reports.filter(Boolean);
  const compared = got.filter(r => r.values != null);
  const sum = k => compared.reduce((s, r) => s + (r[k] || 0), 0);
  return {
    day, regions, compared: compared.length,
    values: sum('values'), identical: sum('identical'), nullMismatch: sum('nullMismatch'), missingHours: sum('missingHours'),
    run: compared[0]?.run ?? null,
    skipped: got.filter(r => r.skipped).map(r => r.skipped), failed: got.filter(r => r.failed).map(r => r.failed),
  };
}
/** One day's fallback counts, one per region ({ model: { reason: n } }, or null), added up */
export function addFallbacks(day, counts) {
  const byModel = {};
  for (const c of counts) for (const [model, reasons] of Object.entries(c || {})) {
    const m = (byModel[model] ||= {});
    for (const [reason, k] of Object.entries(reasons)) m[reason] = (m[reason] || 0) + k;
  }
  return { day, byModel };
}

const settled = async (p, fallback) => { try { return await p; } catch (e) { console.error('admin:', e.name, e.message); return fallback; } };

/** Everything the page shows */
async function usage(deps) {
  const { openMeteoSpent } = deps;
  const env = process.env;
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const dayOfMonth = now.getUTCDate() - 1 + (now.getUTCHours() * 3600 + now.getUTCMinutes() * 60) / DAY;
  const fn = [{ Name: 'FunctionName', Value: env.AWS_LAMBDA_FUNCTION_NAME }];
  const dist = await settled(distributionId(env.SITE_HOST), null);
  const cf = dist ? [{ Name: 'DistributionId', Value: dist }, { Name: 'Region', Value: 'Global' }] : null;

  const [visitors, month, alarmList, custom, spend, meteo] = await Promise.all([
    // CloudWatch keeps daily sums 455 days
    settled(daily(['Daily', 'Weekly', 'Monthly'].map(m => ({ id: m.toLowerCase(), namespace: VISITORS_NAMESPACE, metric: m })),
      new Date(now.getTime() - 400 * DAY * 1000)), null),
    settled(daily([
      ...(cf ? [{ id: 'requests', namespace: 'AWS/CloudFront', metric: 'Requests', dimensions: cf },
        { id: 'bytes', namespace: 'AWS/CloudFront', metric: 'BytesDownloaded', dimensions: cf }] : []),
      { id: 'invocations', namespace: 'AWS/Lambda', metric: 'Invocations', dimensions: fn },
      { id: 'errors', namespace: 'AWS/Lambda', metric: 'Errors', dimensions: fn },
      { id: 'throttles', namespace: 'AWS/Lambda', metric: 'Throttles', dimensions: fn },
      { id: 'duration', namespace: 'AWS/Lambda', metric: 'Duration', dimensions: fn },
      { id: 'concurrency', namespace: 'AWS/Lambda', metric: 'ConcurrentExecutions', dimensions: fn, stat: 'Maximum' },
    ], monthStart), null),
    settled(alarms(), null),
    settled(customMetrics(), null),
    settled(budget(env.BUDGET_NAME), null),
    settled(openMeteoSpent(), null),
  ]);
  // the open-data ingest (docs/plan-replace-open-meteo.md), only while a part of the forecast uses it
  const openData = deps.openData ? await settled(deps.openData(), { error: true }) : null;

  const projected = v => dayOfMonth > 0.5 ? Math.round(v / dayOfMonth * daysInMonth) : null;
  const gbSeconds = month ? total(month.duration) / 1000 * (+env.MEMORY_MB / 1024) : null;
  const today = dayOf(now);
  return {
    at: now.toISOString(),
    month: { start: dayOf(monthStart), days: daysInMonth, dayOfMonth: +dayOfMonth.toFixed(2) },
    visitors: visitors && {
      today: visitors.daily.find(p => p.day === today)?.value ?? 0,
      days: visitors.daily.slice(-60),
      weeks: sumBy(visitors.weekly, 'week').slice(-26),
      months: sumBy(visitors.monthly, 'month').slice(-13),
    },
    plan: month && cf && {
      requests: { used: total(month.requests), limit: +env.PLAN_REQUESTS, projected: projected(total(month.requests)), days: month.requests },
      gb: { used: +(total(month.bytes) / 1e9).toFixed(3), limit: +env.PLAN_GB, projected: projected(total(month.bytes) / 1e9), days: month.bytes.map(p => ({ day: p.day, value: +(p.value / 1e9).toFixed(4) })) },
    },
    lambda: month && {
      invocations: { used: total(month.invocations), limit: 1_000_000, projected: projected(total(month.invocations)) },
      gbSeconds: { used: Math.round(gbSeconds), limit: 400_000, projected: projected(gbSeconds) },
      concurrency: { peak: peak(month.concurrency), limit: +env.MAX_CONCURRENCY },
      errors: total(month.errors),
      throttles: total(month.throttles),
    },
    openMeteo: meteo && { today: meteo.find(p => p.day === today)?.calls ?? 0, cap: +env.OPEN_METEO_PER_DAY, free: 10_000, days: meteo },
    cloudwatch: {
      // every alarm counts toward the free ten, but only Ski Atlas's own are named (the account holds other sites)
      alarms: alarmList && {
        count: alarmList.length, free: 10,
        list: alarmList.filter(a => OWN_ALARMS.some(p => a.AlarmName.startsWith(p)))
          .map(a => ({ name: a.AlarmName, state: a.StateValue, since: a.StateUpdatedTimestamp })),
      },
      customMetrics: custom == null ? null : { count: custom, free: 10 },
    },
    spend,
    openData,
  };
}

/** /api/admin/<key>: the page's data, or a 404 */
export async function adminRequest(given, deps) {
  const k = await adminKey();
  if (!sameKey(given, k)) return notFound;
  return json(200, await usage(deps));
}
