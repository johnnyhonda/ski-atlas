// Pulumi Automation API plumbing: a CLI pinned to the SDK version, installed into .pulumi/ and isolated
// from any other Pulumi login (PULUMI_HOME=.pulumi, token from .env). The domain's stack and each old
// per-region stack keep the Pulumi projects they were created with, so their resources carry on.
import { spawnSync } from "node:child_process";
import { LocalWorkspace, PulumiCommand, type PulumiFn, type Stack } from "@pulumi/pulumi/automation/index.js";
import { pulumiDir } from "./env.ts";

let command: Promise<PulumiCommand> | undefined;

export function pulumiCommand(): Promise<PulumiCommand> {
    command ??= PulumiCommand.install({ root: pulumiDir });
    return command;
}

/** The stack, with its AWS region and, when given, a tag the default AWS provider puts on every resource it makes */
export async function selectStack(target: { project: string; stackName: string }, region: string, program: PulumiFn,
    defaultTag?: { key: string; value: string }): Promise<Stack> {
    if (!process.env.PULUMI_ACCESS_TOKEN) throw new Error("PULUMI_ACCESS_TOKEN missing: add it to .env at the repo root");
    const stack = await LocalWorkspace.createOrSelectStack(
        { projectName: target.project, stackName: target.stackName, program },
        {
            pulumiCommand: await pulumiCommand(),
            pulumiHome: pulumiDir,
            projectSettings: { name: target.project, runtime: "nodejs" },
            envVars: { PULUMI_SKIP_UPDATE_CHECK: "true" },
        },
    );
    await stack.setConfig("aws:region", { value: region });
    if (defaultTag) await stack.setConfig(`aws:defaultTags.tags.${defaultTag.key}`, { value: defaultTag.value }, true);
    return stack;
}

export const streamOutput = { onOutput: (out: string) => process.stdout.write(out), color: "always" as const };

/** yarn pulumi <args>: the pinned CLI, for state surgery (run inside the site's project folder) */
export async function runPulumi(args: string[]) {
    const cli = await pulumiCommand();
    const result = spawnSync(cli.command, args, {
        stdio: "inherit",
        env: { ...process.env, PULUMI_HOME: pulumiDir, PULUMI_SKIP_UPDATE_CHECK: "true" },
    });
    process.exitCode = result.status ?? 1;
}
