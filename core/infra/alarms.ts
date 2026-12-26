// Alarms that tell the owner something is wrong, by the account's existing SNS email topic
// (domain.config.ts aws.alarmTopic; the address is in AWS, not the repo). Four standard alarms on free
// metrics: with the account's billing alarm that's five of CloudWatch's ten free ones, and SNS's first
// 1,000 emails a month are free. Thresholds from the first days' traffic (2026-12-24 to 26): up to 5 Lambda
// errors a day and no throttles; 6,600-24,000 requests a day; 5xx rates up to 9.5% in a quiet 15 minutes.
import * as aws from "@pulumi/aws";
import * as pulumi from "@pulumi/pulumi";

export interface AlarmTargets {
    /** prefix for the alarms' names: the Lambda's name (skieratlas-api) */
    name: string;
    fnName: pulumi.Input<string>;
    distributionId: pulumi.Input<string>;
    topic: string;
    /** the CloudFront plan's monthly requests (1M on Free) */
    planRequests: number;
}

export function alarms({ name, fnName, distributionId, topic, planRequests }: AlarmTargets) {
    const notify = { alarmActions: [topic], okActions: [topic], treatMissingData: "notBreaching" };
    const lambda = (metricName: string) => ({ namespace: "AWS/Lambda", metricName, dimensions: { FunctionName: fnName } });
    const cloudfront = (metricName: string) => ({ namespace: "AWS/CloudFront", metricName, dimensions: { DistributionId: distributionId, Region: "Global" } });

    // A data file's remake fails when a source is down: a few a day is normal, ten in an hour isn't
    new aws.cloudwatch.MetricAlarm("alarm-lambda-errors", {
        name: `${name}-lambda-errors`,
        alarmDescription: "The Lambda failed 10 or more times in an hour (yarn logs)",
        ...lambda("Errors"), statistic: "Sum", period: 3600, evaluationPeriods: 1,
        comparisonOperator: "GreaterThanOrEqualToThreshold", threshold: 10, ...notify,
    });
    // At the concurrency cap (aws.maxConcurrency) requests are refused: pages fall back to the sources
    new aws.cloudwatch.MetricAlarm("alarm-lambda-throttles", {
        name: `${name}-lambda-throttles`,
        alarmDescription: "The Lambda hit its concurrency cap: requests were refused",
        ...lambda("Throttles"), statistic: "Sum", period: 300, evaluationPeriods: 1,
        comparisonOperator: "GreaterThanThreshold", threshold: 0, ...notify,
    });
    // Visitors getting server errors: over 5% of 15 minutes' requests, counted only when there were at
    // least 200 (a quiet night's few requests make the rate jump)
    new aws.cloudwatch.MetricAlarm("alarm-cloudfront-5xx", {
        name: `${name}-cloudfront-5xx`,
        alarmDescription: "Over 5% of requests got a server error for 15 minutes",
        comparisonOperator: "GreaterThanThreshold", threshold: 5, evaluationPeriods: 1, ...notify,
        metricQueries: [
            { id: "rate", returnData: false, metric: { ...cloudfront("5xxErrorRate"), stat: "Average", period: 900 } },
            { id: "requests", returnData: false, metric: { ...cloudfront("Requests"), stat: "Sum", period: 900 } },
            { id: "busy", expression: "IF(requests >= 200, rate, 0)", label: "5xx rate when busy", returnData: true },
        ],
    });
    // The plan's allowance: a day at twice its daily share would use the month in about two weeks
    const daily = Math.round((planRequests / 30) * 2);
    new aws.cloudwatch.MetricAlarm("alarm-plan-requests", {
        name: `${name}-plan-requests`,
        alarmDescription: `Over ${daily.toLocaleString("en-US")} requests in a day, twice the CloudFront plan's daily share (yarn usage)`,
        ...cloudfront("Requests"), statistic: "Sum", period: 86400, evaluationPeriods: 1,
        comparisonOperator: "GreaterThanThreshold", threshold: daily, ...notify,
    });
}
