// How much of the CloudFront plan's allowance the site uses, for the owner only: nothing here is served.
//   - usageDashboard: a CloudWatch dashboard in the stack (skieratlas-usage, in the AWS console): daily
//     requests and data against the allowance's daily share, a running total, errors, the firewall and the
//     Lambda. The first three dashboards in an account are free; the metrics are CloudFront's free ones.
//   - yarn usage: this month's exact totals so far (dashboards can't restart a total each month), the
//     share of the allowance, and where the month is heading. Free CloudWatch calls (GetMetricStatistics).
// Both need the owner's AWS login.
import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";
import { CloudFrontClient, ListDistributionsCommand } from "@aws-sdk/client-cloudfront";
import { CloudWatchClient, GetMetricStatisticsCommand, type Dimension } from "@aws-sdk/client-cloudwatch";
import type { DomainConfig } from "../config.ts";

// The Free flat-rate plan's monthly allowance (README "Flat-rate plan"): past it AWS may slow delivery,
// with no charge
export const PLAN = { requests: 1_000_000, gb: 100 };
const DAILY = { requests: Math.round(PLAN.requests / 30), gb: +(PLAN.gb / 30).toFixed(2) };
export const DASHBOARD = "skieratlas-usage";

/** The dashboard (CloudFront's metrics are in us-east-1, as the Global region) */
export function usageDashboard(o: { region: string; distributionId: pulumi.Input<string>; webAcl: string; fnName: pulumi.Input<string> }) {
    return new aws.cloudwatch.Dashboard("usage-dashboard", {
        dashboardName: DASHBOARD,
        dashboardBody: pulumi.all([o.distributionId, o.fnName]).apply(([dist, fn]) => {
            const cf = (metric: string, extra: object = {}) => ["AWS/CloudFront", metric, "DistributionId", dist, "Region", "Global", extra];
            const day = 86400;
            const chart = (title: string, metrics: unknown[], x: number, y: number, w: number, more: object = {}) => ({
                type: "metric", x, y, width: w, height: 6,
                properties: { title, region: o.region, view: "timeSeries", stacked: false, metrics, ...more },
            });
            const line = (value: number, label: string) => ({ horizontal: [{ value, label, color: "#d62728" }] });
            return JSON.stringify({
                start: "-P30D",
                widgets: [
                    { type: "text", x: 0, y: 0, width: 24, height: 3, properties: { markdown: [
                        `## Skier Atlas: CloudFront Free plan usage`,
                        `The plan allows **${PLAN.requests.toLocaleString("en-US")} requests and ${PLAN.gb} GB a month**; past that AWS may slow the site down (no charge). ` +
                        `Bars under the red line (the allowance's daily share) keep the month inside it. The running totals start at the left edge of the time range, ` +
                        `not at the start of the month: for this month's exact totals and where it's heading, run \`yarn usage\`.`,
                    ].join("\n\n") } },
                    chart("Requests per day", [cf("Requests", { stat: "Sum", period: day, label: "Requests" })], 0, 3, 12,
                        { view: "bar", annotations: line(DAILY.requests, "daily share of the allowance"), yAxis: { left: { min: 0 } } }),
                    chart("Requests, running total", [
                        cf("Requests", { stat: "Sum", period: day, id: "r", visible: false }),
                        [{ expression: "RUNNING_SUM(r)", label: "Running total", id: "total" }],
                    ], 12, 3, 12, { annotations: line(PLAN.requests, "monthly allowance"), yAxis: { left: { min: 0 } } }),
                    chart("Data out per day (GB)", [
                        cf("BytesDownloaded", { stat: "Sum", period: day, id: "b", visible: false }),
                        [{ expression: "b / 1000000000", label: "GB", id: "gb" }],
                    ], 0, 9, 12, { view: "bar", annotations: line(DAILY.gb, "daily share of the allowance"), yAxis: { left: { min: 0 } } }),
                    chart("Data out, running total (GB)", [
                        cf("BytesDownloaded", { stat: "Sum", period: day, id: "b2", visible: false }),
                        [{ expression: "RUNNING_SUM(b2) / 1000000000", label: "Running total", id: "gbt" }],
                    ], 12, 9, 12, { annotations: line(PLAN.gb, "monthly allowance"), yAxis: { left: { min: 0 } } }),
                    chart("Requests per hour", [cf("Requests", { stat: "Sum", period: 3600, label: "Requests" })], 0, 15, 24, { yAxis: { left: { min: 0 } } }),
                    chart("Error rate (%)", [
                        cf("4xxErrorRate", { stat: "Average", period: 3600, label: "4xx" }),
                        cf("5xxErrorRate", { stat: "Average", period: 3600, label: "5xx" }),
                    ], 0, 21, 8, { yAxis: { left: { min: 0 } } }),
                    chart("Firewall", [
                        ["AWS/WAFV2", "AllowedRequests", "WebACL", o.webAcl, "Rule", "ALL", { stat: "Sum", period: 3600, label: "Allowed" }],
                        ["AWS/WAFV2", "BlockedRequests", "WebACL", o.webAcl, "Rule", "ALL", { stat: "Sum", period: 3600, label: "Blocked" }],
                    ], 8, 21, 8, { yAxis: { left: { min: 0 } } }),
                    chart("Lambda (data files and API)", [
                        ["AWS/Lambda", "Invocations", "FunctionName", fn, { stat: "Sum", period: 3600, label: "Runs" }],
                        ["AWS/Lambda", "Errors", "FunctionName", fn, { stat: "Sum", period: 3600, label: "Errors" }],
                        ["AWS/Lambda", "Throttles", "FunctionName", fn, { stat: "Sum", period: 3600, label: "Throttled" }],
                    ], 16, 21, 8, { yAxis: { left: { min: 0 } } }),
                ],
            });
        }),
    });
}

// ---------- yarn usage ----------

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });
const pct = (n: number) => `${fmt(n * 100, 1)}%`;

async function daily(cw: CloudWatchClient, namespace: string, metric: string, dims: Dimension[], start: Date, end: Date) {
    const r = await cw.send(new GetMetricStatisticsCommand({ Namespace: namespace, MetricName: metric, Dimensions: dims, StartTime: start, EndTime: end, Period: 86400, Statistics: ["Sum"] }));
    return new Map((r.Datapoints ?? []).map(p => [p.Timestamp!.toISOString().slice(0, 10), p.Sum ?? 0]));
}

/** This month so far (UTC, as AWS counts), against the plan */
export async function printUsage(domain: DomainConfig) {
    const region = "us-east-1";   // CloudFront's metrics live here whatever the stack's region
    const list = await new CloudFrontClient({ region }).send(new ListDistributionsCommand({}));
    const dist = list.DistributionList?.Items?.find(d => d.Aliases?.Items?.includes(domain.domain));
    if (!dist) throw new Error(`No distribution answers ${domain.domain}`);
    const cw = new CloudWatchClient({ region });
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const elapsed = (now.getTime() - start.getTime()) / 864e5;
    const cf: Dimension[] = [{ Name: "DistributionId", Value: dist.Id }, { Name: "Region", Value: "Global" }];
    const waf: Dimension[] = [{ Name: "WebACL", Value: `${domain.aws.project}-web-acl` }, { Name: "Rule", Value: "ALL" }];
    const fn: Dimension[] = [{ Name: "FunctionName", Value: domain.aws.functionName }];
    const [req, bytes, blocked, runs, errors] = await Promise.all([
        daily(cw, "AWS/CloudFront", "Requests", cf, start, now),
        daily(cw, "AWS/CloudFront", "BytesDownloaded", cf, start, now),
        daily(cw, "AWS/WAFV2", "BlockedRequests", waf, start, now),
        daily(cw, "AWS/Lambda", "Invocations", fn, start, now),
        daily(cw, "AWS/Lambda", "Errors", fn, start, now),
    ]);
    const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
    const requests = sum(req), gb = sum(bytes) / 1e9;
    // where the month is heading: the last 7 whole days' pace for the days left (on the 1st, today's so far,
    // scaled to a day)
    const today = now.toISOString().slice(0, 10);
    const recent = [...req.keys()].filter(k => k < today).sort().slice(-7);
    const sinceMidnight = Math.max((now.getTime() - Date.parse(today)) / 864e5, 1 / 24);
    const pace = (m: Map<string, number>) => recent.length ? recent.reduce((a, k) => a + (m.get(k) ?? 0), 0) / recent.length : (m.get(today) ?? 0) / sinceMidnight;
    const left = days - elapsed;
    const heading = { requests: requests + pace(req) * left, gb: gb + pace(bytes) / 1e9 * left };
    const month = start.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

    console.log(`${domain.domain}: CloudFront Free plan, ${fmt(PLAN.requests)} requests and ${PLAN.gb} GB a month`);
    console.log(`${month} so far (UTC): day ${fmt(elapsed, 1)} of ${days}\n`);
    const row = (label: string, used: string, share: number, head: string, headShare: number) =>
        console.log(`  ${label.padEnd(9)} ${used.padStart(12)}  ${pct(share).padStart(6)} of the allowance   heading for ${head} (${pct(headShare)})`);
    row("Requests", fmt(requests), requests / PLAN.requests, fmt(heading.requests), heading.requests / PLAN.requests);
    row("Data", `${fmt(gb, 2)} GB`, gb / PLAN.gb, `${fmt(heading.gb, 1)} GB`, heading.gb / PLAN.gb);
    const worst = Math.max(heading.requests / PLAN.requests, heading.gb / PLAN.gb);
    console.log(`\n  ${worst < 0.8 ? "On course to stay inside the allowance." : worst < 1 ? "Close: heading for over 80% of the allowance." : "Heading past the allowance: AWS may slow the site down before the month ends."}`);
    console.log(`  Firewall blocked ${fmt(sum(blocked))} requests; the Lambda ran ${fmt(sum(runs))} times (${fmt(sum(errors))} errors).\n`);
    console.log("  Day (UTC)      Requests        GB");
    for (const k of [...req.keys()].sort().slice(-10)) console.log(`  ${k}  ${fmt(req.get(k) ?? 0).padStart(10)}  ${fmt((bytes.get(k) ?? 0) / 1e9, 2).padStart(8)}`);
    console.log(`\n  Charts: https://${region}.console.aws.amazon.com/cloudwatch/home?region=${region}#dashboards/dashboard/${DASHBOARD}`);
}
