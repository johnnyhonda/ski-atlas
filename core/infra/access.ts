// Who may release, as code: its own Pulumi stack, run only on the owner's machine (`yarn access preview|deploy`
// with the AWS profile and .env token), never by a release, so a release can't widen its own access.
//   - the private, versioned bucket of image originals (assets.json, core/infra/assets.ts)
//   - the account's audit trail and its two security alarms (accountTrail, below)
//   - Ski Atlas's own budget and cost anomaly monitor, by its cost tag (billing, below)
//   - the key to the owner's usage page (/admin/), in SSM
//   - the IAM role a release assumes, trusted only for GitHub's OIDC token from this repository (by its
//     numeric ids) in the production environment
//   - Pulumi Cloud's trust of the same token, for a short-lived personal access token (no stored token)
//   - the repository's rules: the production environment accepts runs from main only; release tags can't be
//     moved or deleted; main can't be force-pushed or deleted; Actions may
//     run only GitHub's own actions and the two named here, pinned to a commit; workflows' token is
//     read-only unless a workflow asks for more; a first-time outside contributor's run waits for approval
// Only people with write access can run a workflow by hand, and the owner is the only one: everyone else
// works from a fork, whose runs get no credentials.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { BudgetsClient, DescribeNotificationsForBudgetCommand, DescribeSubscribersForNotificationCommand } from "@aws-sdk/client-budgets";
import { CostExplorerClient, ListCostAllocationTagsCommand } from "@aws-sdk/client-cost-explorer";
import { ChangeTagsForResourceCommand, Route53Client } from "@aws-sdk/client-route-53";
import * as aws from "@pulumi/aws";
import * as github from "@pulumi/github";
import * as pulumi from "@pulumi/pulumi";
import * as pulumiservice from "@pulumi/pulumiservice";
import type { DomainConfig } from "../config.ts";
import { loadAll } from "../build/site.ts";
import { budgetName, budgetSteps, privateBucket } from "./common.ts";
import { accountOf } from "./env.ts";
import { selectStack, streamOutput } from "./pulumi.ts";

const GITHUB_OIDC = "token.actions.githubusercontent.com";
// a repository's admin role, for rulesets' bypass list (the owner)
const ADMIN_ROLE = 5;
// the actions a workflow may use besides GitHub's own (actions/*)
const ALLOWED_ACTIONS = ["aws-actions/configure-aws-credentials@*", "pulumi/auth-actions@*"];

function accessProgram(domain: DomainConfig, pulumiLogin: string, githubToken: string, tagKnown: boolean) {
    return async () => {
        const { release, aws: a } = domain;
        const tags = { [a.costTag.key]: a.costTag.value };
        const [owner, repository] = release.github.split("/");
        const subject = `${release.subjectPrefix}:environment:${release.environment}`;

        // Image originals: private, versioned (an old original stays recoverable for a year)
        const assets = privateBucket("assets-bucket", release.assetsBucket, true, { tags });
        new aws.s3.BucketVersioning("assets-bucket-versioning", { bucket: assets.id, versioningConfiguration: { status: "Enabled" } });
        new aws.s3.BucketLifecycleConfiguration("assets-bucket-lifecycle", {
            bucket: assets.id,
            rules: [{ id: "old-versions", status: "Enabled", filter: {}, noncurrentVersionExpiration: { noncurrentDays: 365 } }],
        });

        // The release role. GitHub's OIDC provider is the account's (other sites use it too), so it's looked
        // up, not managed here.
        const provider = await aws.iam.getOpenIdConnectProvider({ url: `https://${GITHUB_OIDC}` });
        const role = new aws.iam.Role("release-role", {
            name: release.role,
            description: `Releases of ${release.github}: GitHub Actions, ${release.environment} environment only`,
            maxSessionDuration: 7200,   // a CloudFront change can take a while
            tags,
            assumeRolePolicy: JSON.stringify({
                Version: "2012-10-17",
                Statement: [{
                    Effect: "Allow",
                    Principal: { Federated: provider.arn },
                    Action: "sts:AssumeRoleWithWebIdentity",
                    Condition: { StringEquals: { [`${GITHUB_OIDC}:aud`]: "sts.amazonaws.com", [`${GITHUB_OIDC}:sub`]: subject } },
                }],
            }),
        });
        // What a release may touch: the domain stack's own resources, by name, in every service it uses, and
        // nothing of the other sites sharing this account. Reading is allowed broadly (Pulumi reads what it
        // manages; listing is how it finds things). Names: the stack's project (colorado-bc-atlas-*, which
        // CloudFront's functions, origin access controls and web ACL carry) and its function's prefix
        // (skieratlas-*: the Lambda, its role, log group, schedule, dashboard, alarms, the data and assets
        // buckets); the distributions by id, from the domain stack's outputs.
        // A new kind of AWS resource in the domain stack needs its actions added here, then `yarn access deploy`.
        const acct = accountOf(domain), region = a.region;
        const brand = a.functionName.split("-")[0];         // skieratlas
        const project = a.project;                           // colorado-bc-atlas
        const domainStack = new pulumi.StackReference(`${pulumiLogin}/${a.project}/${a.stackName}`);
        const distributions = pulumi.all([domainStack.getOutput("distributionId"), domainStack.getOutput("redirectDistributionId")])
            .apply(ids => ids.filter(Boolean).map(id => `arn:aws:cloudfront::${acct}:distribution/${id}`));
        const zones = Object.values(a.zones).map(z => `arn:aws:route53:::hostedzone/${z}`);
        const read = ["s3:ListAllMyBuckets", "s3:GetBucketLocation", "lambda:List*", "lambda:GetAccountSettings", "logs:Describe*",
            "events:List*", "events:Describe*", "cloudwatch:Describe*", "cloudwatch:Get*", "cloudwatch:List*", "cloudfront:Get*",
            "cloudfront:List*", "cloudfront:Describe*", "wafv2:Get*", "wafv2:List*", "wafv2:Describe*", "wafv2:CheckCapacity",
            "acm:Describe*", "acm:List*", "acm:Get*", "route53:List*", "route53:Get*", "iam:Get*", "iam:List*"];
        new aws.iam.RolePolicy("release-deploy", {
            role: role.name,
            policy: distributions.apply(dists => JSON.stringify({
                Version: "2012-10-17",
                Statement: [
                    { Sid: "Read", Effect: "Allow", Action: read, Resource: "*" },
                    { Sid: "Buckets", Effect: "Allow", Action: "s3:*",
                        Resource: [brand, project].flatMap(p => [`arn:aws:s3:::${p}-*`, `arn:aws:s3:::${p}-*/*`]) },
                    { Sid: "Lambda", Effect: "Allow", Action: "lambda:*",
                        Resource: [`arn:aws:lambda:${region}:${acct}:function:${brand}-*`, `arn:aws:lambda:${region}:${acct}:function:${brand}-*:*`] },
                    { Sid: "Logs", Effect: "Allow", Action: "logs:*",
                        Resource: [`arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/${brand}-*`, `arn:aws:logs:${region}:${acct}:log-group:/aws/lambda/${brand}-*:*`] },
                    { Sid: "Schedule", Effect: "Allow", Action: "events:*", Resource: `arn:aws:events:${region}:${acct}:rule/${brand}-*` },
                    { Sid: "DashboardAndAlarms", Effect: "Allow", Action: "cloudwatch:*",
                        Resource: [`arn:aws:cloudwatch::${acct}:dashboard/${brand}-*`, `arn:aws:cloudwatch:${region}:${acct}:alarm:${brand}-*`] },
                    // the distributions themselves only by id; making a new one (and tagging it) is allowed
                    { Sid: "Distributions", Effect: "Allow", Action: "cloudfront:*", Resource: dists },
                    { Sid: "NewDistributions", Effect: "Allow", Action: ["cloudfront:CreateDistribution", "cloudfront:CreateDistributionWithTags", "cloudfront:TagResource", "cloudfront:UntagResource"], Resource: "*" },
                    { Sid: "EdgeFunctions", Effect: "Allow", Action: "cloudfront:*", Resource: `arn:aws:cloudfront::${acct}:function/${project}-*` },
                    // origin access controls are named but addressed by id; one in use can't be deleted
                    { Sid: "OriginAccess", Effect: "Allow", Action: ["cloudfront:CreateOriginAccessControl", "cloudfront:UpdateOriginAccessControl", "cloudfront:DeleteOriginAccessControl"],
                        Resource: `arn:aws:cloudfront::${acct}:origin-access-control/*` },
                    { Sid: "Firewall", Effect: "Allow", Action: "wafv2:*",
                        Resource: [`arn:aws:wafv2:${region}:${acct}:global/webacl/${project}-*/*`, `arn:aws:wafv2:${region}:*:global/managedruleset/*/*`] },
                    // certificates are addressed by id; one in use (every other site's) can't be deleted
                    { Sid: "Certificates", Effect: "Allow", Action: ["acm:RequestCertificate", "acm:DeleteCertificate", "acm:AddTagsToCertificate", "acm:RemoveTagsFromCertificate", "acm:UpdateCertificateOptions"],
                        Resource: `arn:aws:acm:${region}:${acct}:certificate/*` },
                    { Sid: "Dns", Effect: "Allow", Action: ["route53:ChangeResourceRecordSets", "route53:ChangeTagsForResource"], Resource: zones },
                    { Sid: "DnsChanges", Effect: "Allow", Action: "route53:GetChange", Resource: "arn:aws:route53:::change/*" },
                    // IAM only for the domain stack's own roles and policies, never this role or another site's
                    { Sid: "OwnRoles", Effect: "Allow",
                        Action: ["iam:CreateRole", "iam:DeleteRole", "iam:UpdateRole", "iam:UpdateAssumeRolePolicy", "iam:TagRole", "iam:UntagRole",
                            "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:AttachRolePolicy", "iam:DetachRolePolicy", "iam:PassRole"],
                        Resource: `arn:aws:iam::${acct}:role/${brand}-*` },
                    { Sid: "OwnPolicies", Effect: "Allow",
                        Action: ["iam:CreatePolicy", "iam:DeletePolicy", "iam:CreatePolicyVersion", "iam:DeletePolicyVersion", "iam:TagPolicy", "iam:UntagPolicy"],
                        Resource: `arn:aws:iam::${acct}:policy/${brand}-*` },
                ],
            })),
        });

        // Pulumi Cloud: the same token, from the same place, buys a personal access token for the stack's owner;
        // so does each of release.pulumiAlsoTrusts (Pulumi Cloud keeps one issuer per address, and this is it)
        new pulumiservice.OidcIssuer("github-issuer", {
            organization: pulumiLogin,
            name: `github-${repository}`,
            url: `https://${GITHUB_OIDC}`,
            maxExpirationSeconds: 7200,
            policies: [subject, ...(release.pulumiAlsoTrusts ?? [])].map(sub => ({
                decision: "allow", tokenType: "personal", userLogin: pulumiLogin,
                rules: { aud: `urn:pulumi:org:${pulumiLogin}`, sub },
            })),
        });

        // The repository's rules
        const gh = new github.Provider("github", { owner, token: pulumi.secret(githubToken) });
        const opts = { provider: gh };
        const env = new github.RepositoryEnvironment("release-environment", {
            repository, environment: release.environment, canAdminsBypass: false,
            deploymentBranchPolicy: { customBranchPolicies: true, protectedBranches: false },
        }, opts);
        new github.RepositoryEnvironmentDeploymentPolicy("release-environment-branch", {
            repository, environment: env.environment, branchPattern: release.branch,
        }, opts);
        // not credentials: what the release workflow assumes and signs in as, kept out of the open repo. Secrets
        // only so GitHub masks them in the public run logs (a variable is printed: the role ARN carries the
        // account id)
        new github.ActionsEnvironmentSecret("release-role-arn", { repository, environment: env.environment, secretName: "AWS_ROLE_ARN", value: role.arn }, opts);
        new github.ActionsEnvironmentSecret("release-pulumi-org", { repository, environment: env.environment, secretName: "PULUMI_ORG", value: pulumiLogin }, opts);
        new github.RepositoryRuleset("main-ruleset", {
            repository, name: "main", target: "branch", enforcement: "active",
            conditions: { refName: { includes: ["~DEFAULT_BRANCH"], excludes: [] } },
            rules: { deletion: true, nonFastForward: true },
            bypassActors: [{ actorType: "RepositoryRole", actorId: ADMIN_ROLE, bypassMode: "always" }],
        }, opts);
        new github.RepositoryRuleset("release-tags-ruleset", {
            repository, name: "release tags", target: "tag", enforcement: "active",
            conditions: { refName: { includes: ["refs/tags/v*"], excludes: [] } },
            // a release tag, once made, is never moved or deleted. Making one isn't restricted: only people with
            // write access (the owner) can push at all, and the release workflow makes them; GitHub doesn't
            // let a personal repository's ruleset exempt the Actions app, which creation rules would need
            rules: { update: true, deletion: true },
            bypassActors: [{ actorType: "RepositoryRole", actorId: ADMIN_ROLE, bypassMode: "always" }],
        }, opts);
        new github.ActionsRepositoryPermissions("actions-permissions", {
            repository, enabled: true, allowedActions: "selected", shaPinningRequired: true,
            allowedActionsConfig: { githubOwnedAllowed: true, verifiedAllowed: false, patternsAlloweds: ALLOWED_ACTIONS },
        }, opts);
        new github.WorkflowRepositoryPermissions("workflow-permissions", {
            repository, defaultWorkflowPermissions: "read", canApprovePullRequestReviews: false,
        }, opts);

        const trail = accountTrail(domain);
        const budget = await billing(domain, tagKnown);

        // The key to the owner's usage page (core/infra/admin.mjs): made once, at random, and changed only by
        // `yarn admin-link --rotate`, so Pulumi leaves its value alone. SSM's standard parameters are free,
        // and SecureString uses AWS's own key for SSM (free). The Lambda reads it; nobody else can.
        new aws.ssm.Parameter("admin-key", {
            name: a.adminKeyParam,
            description: "The key to the Ski Atlas usage page: yarn admin-link prints its address",
            type: "SecureString",
            value: pulumi.secret(randomBytes(32).toString("base64url")),
            tags,
        }, { ignoreChanges: ["value"] });

        return { roleArn: role.arn, assetsBucket: assets.bucket, trail, budget };
    };
}

// The account's audit trail: every management action (who changed what, from where) kept two years in S3,
// beyond CloudTrail's free 90-day history, and sent to CloudWatch Logs for two alarms by the alarms' email
// topic: an access key created, and the root user used. It covers the whole account (the other sites too),
// so it's here, run from the owner's machine, and named account-*, outside the release role's reach.
// One region (global services such as IAM and sign-in are recorded there): the first trail's management
// events are free; S3 and log ingestion are cents a month; the two alarms and their two metrics are within
// CloudWatch's free ten.
function accountTrail(domain: DomainConfig) {
    const { region, alarmTopic } = domain.aws, acct = accountOf(domain);
    const name = "account-trail";
    const trailArn = `arn:aws:cloudtrail:${region}:${acct}:trail/${name}`;
    const bucket = privateBucket("trail-bucket", `account-cloudtrail-${acct}`);
    new aws.s3.BucketLifecycleConfiguration("trail-bucket-lifecycle", {
        bucket: bucket.id,
        rules: [{ id: "two-years", status: "Enabled", filter: {}, expiration: { days: 730 } }],
    });
    const policy = new aws.s3.BucketPolicy("trail-bucket-policy", {
        bucket: bucket.id,
        policy: pulumi.jsonStringify({
            Version: "2012-10-17",
            Statement: [
                { Sid: "TrailAclCheck", Effect: "Allow", Principal: { Service: "cloudtrail.amazonaws.com" }, Action: "s3:GetBucketAcl",
                    Resource: bucket.arn, Condition: { StringEquals: { "aws:SourceArn": trailArn } } },
                { Sid: "TrailWrite", Effect: "Allow", Principal: { Service: "cloudtrail.amazonaws.com" }, Action: "s3:PutObject",
                    Resource: pulumi.interpolate`${bucket.arn}/AWSLogs/${acct}/*`,
                    Condition: { StringEquals: { "s3:x-amz-acl": "bucket-owner-full-control", "aws:SourceArn": trailArn } } },
            ],
        }),
    });
    const logs = new aws.cloudwatch.LogGroup("trail-logs", { name: "/account/cloudtrail", retentionInDays: 30 });
    const toLogs = new aws.iam.Role("trail-logs-role", {
        name: "account-cloudtrail-to-logs",
        assumeRolePolicy: aws.iam.assumeRolePolicyForPrincipal({ Service: "cloudtrail.amazonaws.com" }),
    });
    new aws.iam.RolePolicy("trail-logs-write", {
        role: toLogs.id,
        policy: pulumi.jsonStringify({
            Version: "2012-10-17",
            Statement: [{ Effect: "Allow", Action: ["logs:CreateLogStream", "logs:PutLogEvents"], Resource: pulumi.interpolate`${logs.arn}:*` }],
        }),
    });
    const trail = new aws.cloudtrail.Trail("account-trail", {
        name,
        s3BucketName: bucket.bucket,
        includeGlobalServiceEvents: true,
        isMultiRegionTrail: false,
        enableLogFileValidation: true,
        cloudWatchLogsGroupArn: pulumi.interpolate`${logs.arn}:*`,
        cloudWatchLogsRoleArn: toLogs.arn,
    }, { dependsOn: [policy] });

    // CIS AWS Foundations' filters for the same two events
    const alarms: [string, string, string][] = [
        ["access-key-created", "An IAM access key was created", '{ ($.eventSource = "iam.amazonaws.com") && ($.eventName = "CreateAccessKey") }'],
        ["root-used", "The account's root user was used", '{ $.userIdentity.type = "Root" && $.userIdentity.invokedBy NOT EXISTS && $.eventType != "AwsServiceEvent" }'],
    ];
    for (const [id, description, pattern] of alarms) {
        new aws.cloudwatch.LogMetricFilter(`trail-${id}`, {
            name: `account-${id}`, logGroupName: logs.name, pattern,
            metricTransformation: { name: id, namespace: "Account/Security", value: "1", defaultValue: "0" },
        });
        new aws.cloudwatch.MetricAlarm(`trail-${id}-alarm`, {
            name: `account-${id}`,
            alarmDescription: `${description} (CloudTrail: the account-trail, or the console's event history)`,
            namespace: "Account/Security", metricName: id, statistic: "Sum", period: 300, evaluationPeriods: 1,
            comparisonOperator: "GreaterThanOrEqualToThreshold", threshold: 1, treatMissingData: "notBreaching",
            alarmActions: [alarmTopic],
        });
    }
    return trail.arn;
}

// Ski Atlas's own costs, apart from the other sites in the account. Every Ski Atlas resource carries the cost
// tag (aws.costTag: the domain stack's default AWS tags, the assets bucket and release role here, and the
// Route 53 zones, tagged in runAccess), so whatever a later release adds is counted too. Billing sorts costs
// by a tag once it's activated, and a tag can be activated only after billing has seen it on a resource (up
// to a day after it's first put on one), so until then the activation and the anomaly monitor wait for the
// next `yarn access deploy`. The budgets email the owner's address, taken from the account's own budget
// (account-monthly), so none is in the repo. Budgets without actions and anomaly detection are free.
// Not counted: the domain's registration (Route 53 Domains, a yearly charge billing doesn't tag), and
// CloudFront's flat-rate plan, which is $0.
async function billing(domain: DomainConfig, tagKnown: boolean) {
    const { costTag, budgetLadder: rungs } = domain.aws, accountId = accountOf(domain);
    const to = pulumi.secret(await accountBudgetEmails(accountId));
    const budgets = BUDGET_LADDERS.flatMap(ladder => budgetLadder(ladder, rungs, costTag, accountId, to));
    if (tagKnown) {
        new aws.costexplorer.CostAllocationTag("app-cost-tag", { tagKey: costTag.key, status: "Active" });
        // spend unusual for Ski Atlas: a daily email when the day's anomalies add up to $1 or more
        const monitor = new aws.costexplorer.AnomalyMonitor("app-anomaly-monitor", {
            name: costTag.value,
            monitorType: "CUSTOM",
            monitorSpecification: JSON.stringify({ Tags: { Key: costTag.key, Values: [costTag.value], MatchOptions: ["EQUALS"] } }),
        // AWS gives the specification back rewritten (user:<key>, null fields), which Pulumi would read as a
        // change and replace the monitor, losing its history: set once, at creation
        }, { ignoreChanges: ["monitorSpecification"] });
        new aws.costexplorer.AnomalySubscription("app-anomaly-email", {
            name: costTag.value,
            frequency: "DAILY",
            monitorArnLists: [monitor.arn],
            subscribers: to.apply(list => list.map(address => ({ type: "EMAIL", address }))),
            thresholdExpression: { dimension: { key: "ANOMALY_TOTAL_IMPACT_ABSOLUTE", matchOptions: ["GREATER_THAN_OR_EQUAL"], values: ["1"] } },
        });
    }
    return pulumi.all(budgets.map(b => b.name));
}

// Two ladders of budget emails, every step from the first to the top (aws.budgetLadder): one email as the
// month's Ski Atlas spending passes each step, and one as the month's forecast does, which comes earlier,
// while there's still time to act. Each email goes once a month, when its step is passed. A budget holds
// five steps here (AWS's documentation gives its limit as five notifications in one place and ten in
// another), so a ladder is as many budgets as it needs, named by their range (skieratlas-spent-5-25).
// Budgets without actions are free.
const BUDGET_LADDERS = [
    { id: "spent", type: "ACTUAL" },
    { id: "forecast", type: "FORECASTED" },
] as const;

/** The budgets of one ladder: an email at every stepUsd up to upToUsd, on Ski Atlas's tag only */
function budgetLadder(ladder: (typeof BUDGET_LADDERS)[number], rungs: { stepUsd: number; upToUsd: number },
    tag: { key: string; value: string }, accountId: string, to: pulumi.Output<string[]>) {
    return budgetSteps(rungs).map(part => {
        const name = budgetName(tag.value, ladder.id, part);
        return new aws.budgets.Budget(`app-budget-${name.slice(tag.value.length + 1)}`, {
            accountId,
            name,
            budgetType: "COST",
            timeUnit: "MONTHLY",
            limitAmount: String(part[part.length - 1]),
            limitUnit: "USD",
            costFilters: [{ name: "TagKeyValue", values: ["user:" + tag.key + "$" + tag.value] }],
            notifications: part.map(usd => ({
                notificationType: ladder.type, threshold: usd, thresholdType: "ABSOLUTE_VALUE",
                comparisonOperator: "GREATER_THAN", subscriberEmailAddresses: to,
            })),
        });
    });
}

/** The email addresses the account's own budget (account-monthly) notifies, never printed */
async function accountBudgetEmails(AccountId: string): Promise<string[]> {
    const budgets = new BudgetsClient({ region: "us-east-1" });
    const BudgetName = "account-monthly";
    const { Notifications = [] } = await budgets.send(new DescribeNotificationsForBudgetCommand({ AccountId, BudgetName }));
    const emails = new Set<string>();
    for (const Notification of Notifications) {
        const { Subscribers = [] } = await budgets.send(new DescribeSubscribersForNotificationCommand({ AccountId, BudgetName, Notification }));
        for (const s of Subscribers) if (s.SubscriptionType === "EMAIL" && s.Address) emails.add(s.Address);
    }
    if (!emails.size) throw new Error(`the ${BudgetName} budget has no email subscribers to copy`);
    return [...emails];
}

/** Whether billing has seen the cost tag yet, so that it can be activated */
async function costTagKnown(key: string): Promise<boolean> {
    const r = await new CostExplorerClient({ region: "us-east-1" }).send(new ListCostAllocationTagsCommand({ TagKeys: [key] }));
    return (r.CostAllocationTags ?? []).length > 0;
}

/** The domain's Route 53 zones aren't in a stack (they predate it), so they get the cost tag here */
async function tagZones(domain: DomainConfig) {
    const r53 = new Route53Client({ region: "us-east-1" });
    const { key, value } = domain.aws.costTag;
    for (const zone of Object.values(domain.aws.zones)) {
        await r53.send(new ChangeTagsForResourceCommand({ ResourceType: "hostedzone", ResourceId: zone, AddTags: [{ Key: key, Value: value }] }));
    }
}

/** The Pulumi Cloud user the .env token belongs to: personal accounts' organization is the user */
async function pulumiUser(): Promise<string> {
    const r = await fetch("https://api.pulumi.com/api/user", {
        headers: { Authorization: `token ${process.env.PULUMI_ACCESS_TOKEN}`, Accept: "application/vnd.pulumi+8" },
    });
    if (!r.ok) throw new Error(`Pulumi Cloud: ${r.status} asking who the token belongs to`);
    return (await r.json()).githubLogin;
}

/** The GitHub CLI's token for the repository's owner (gh auth login), never printed */
function githubToken(owner: string): string {
    try {
        return execFileSync("gh", ["auth", "token", "--user", owner], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
        throw new Error(`no GitHub CLI login for ${owner}: gh auth login`);
    }
}

export async function runAccess([sub]: string[]) {
    if (process.env.CI) throw new Error("yarn access runs only on the owner's machine");
    if (sub !== "preview" && sub !== "deploy") throw new Error("usage: yarn access <preview|deploy>");
    const { domain } = await loadAll();
    const owner = domain.release.github.split("/")[0];
    const tagKnown = await costTagKnown(domain.aws.costTag.key);
    const program = accessProgram(domain, await pulumiUser(), githubToken(owner), tagKnown);
    const stack = await selectStack({ project: "skieratlas-access", stackName: "prod" }, domain.aws.region, program);
    if (sub === "preview") {
        await stack.preview({ ...streamOutput, diff: true });
        return;
    }
    const result = await stack.up(streamOutput);
    await tagZones(domain);
    // Not in the GitHub provider: runs from a first-time outside contributor's pull request wait for approval
    execFileSync("gh", ["api", "-X", "PUT", `repos/${domain.release.github}/actions/permissions/fork-pr-contributor-approval`, "-f", "approval_policy=all_external_contributors"], {
        stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, GH_TOKEN: githubToken(owner) },
    });
    console.log(`Release role ${result.outputs.roleArn?.value}, assets bucket ${result.outputs.assetsBucket?.value}, budget ${result.outputs.budget?.value}`);
    if (!tagKnown) console.log(`Billing hasn't seen the ${domain.aws.costTag.key} tag yet (up to a day after it's first on a resource): run yarn access deploy again then, to activate it and start the anomaly monitor`);
}
