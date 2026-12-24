#!/usr/bin/env node
// One deploy path for the product site, Community Worker and Loom.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_REPO = "Blockworked/blockworked.com";

const TARGETS = {
  canary: { branch: "dev", label: "Canary" },
  prod: { branch: "master", label: "Production" },
};

const APPS = {
  website: {
    label: "Website",
    dir: "apps/website",
    urls: {
      canary: "https://canary.blockworked.com",
      prod: "https://blockworked.com",
    },
    deploy: {
      canary: { workflow: "website-canary.yml", flag: "WEBSITE_CANARY_ENABLED" },
      prod: { workflow: "website.yml" },
    },
  },
  community: {
    label: "Community",
    dir: "apps/community",
    urls: {
      canary: "https://community.canary.blockworked.com",
      prod: "https://community.blockworked.com",
    },
    deploy: {
      canary: { workflow: "community-canary.yml", flag: "COMMUNITY_CANARY_ENABLED" },
      prod: { workflow: "community-deploy.yml", flag: "COMMUNITY_DEPLOY_ENABLED" },
    },
  },
  loom: {
    label: "Loom",
    dir: "apps/loom",
    urls: {
      canary: "https://loom.canary.blockworked.com",
      prod: "https://loom.blockworked.com",
    },
    deploy: {
      canary: {
        local: true,
        stage: "canary",
        config: "wrangler.canary.toml",
        identity: "wrangler.identity-canary.toml",
        database: "blockloom-projects-canary",
      },
      // Production Community exports the identity RPC itself.
      prod: {
        local: true,
        stage: "production",
        config: "wrangler.production.toml",
        database: "blockloom-projects",
      },
    },
  },
};

const APP_ORDER = ["community", "website", "loom"];
const ALL_APPS = ["website", "community", "loom"];

const OPTIONS = {
  yes: false,
  push: false,
  allowDirty: false,
  skipTests: false,
  help: false,
};

function say(message = "") {
  process.stdout.write(`${message}\n`);
}

function fail(message) {
  process.stderr.write(`deploy: ${message}\n`);
  process.exit(1);
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function execute(command, args, { cwd = ROOT, env = process.env, capture = false, allowFail = false } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.error) {
    if (allowFail) return { ok: false, code: null, stdout: "", stderr: result.error.message };
    throw new Error(`${command}: ${result.error.message}`);
  }
  const out = {
    ok: result.status === 0,
    code: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
  if (!out.ok && !allowFail) {
    if (capture && out.stderr.trim()) process.stderr.write(`${out.stderr.trim()}\n`);
    throw new Error(`Command failed (${result.status}): ${command} ${args.join(" ")}`);
  }
  return out;
}

function capture(command, args, options = {}) {
  return execute(command, args, { ...options, capture: true, allowFail: true });
}

function mustCapture(command, args, options = {}) {
  const result = capture(command, args, options);
  if (!result.ok) {
    const detail = (result.stderr || result.stdout).trim();
    throw new Error(`${command} ${args.join(" ")} failed${detail ? `: ${detail}` : ""}`);
  }
  return result.stdout.trim();
}

function run(command, args, options = {}) {
  execute(command, args, options);
}

function git(args, options = {}) {
  return mustCapture("git", args, options);
}

let cachedRepo;

function repoSlug() {
  if (cachedRepo) return cachedRepo;
  const remote = capture("git", ["remote", "get-url", "origin"], { cwd: ROOT });
  const match = remote.ok
    ? /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?$/.exec(remote.stdout.trim())
    : null;
  cachedRepo = match ? match[1] : DEFAULT_REPO;
  return cachedRepo;
}

function wranglerEnv() {
  const localBin = join(ROOT, "apps/community/node_modules/.bin");
  const path = process.env.PATH ?? "";
  return {
    ...process.env,
    PATH: existsSync(localBin) ? `${localBin}:${path}` : path,
    WRANGLER_SEND_METRICS: "false",
  };
}

function ensureGh() {
  const auth = capture("gh", ["auth", "status"], { cwd: ROOT });
  if (!auth.ok) {
    throw new Error("GitHub CLI is not signed in: run gh auth login, then try again.");
  }
}

function ensureOrigin() {
  const fetched = capture("git", ["fetch", "--quiet", "origin"], { cwd: ROOT });
  if (!fetched.ok) {
    throw new Error("Could not fetch origin: check network access, then try again.");
  }
}

function refExists(ref) {
  return capture("git", ["rev-parse", "--verify", "--quiet", ref], { cwd: ROOT }).ok;
}

function revParse(ref) {
  return mustCapture("git", ["rev-parse", ref], { cwd: ROOT });
}

function shortRev(ref) {
  return refExists(ref) ? mustCapture("git", ["rev-parse", "--short", ref], { cwd: ROOT }) : null;
}

// Left is unique to a, right is unique to b.
function divergence(a, b) {
  const out = mustCapture("git", ["rev-list", "--left-right", "--count", `${a}...${b}`], { cwd: ROOT });
  const [left, right] = out.split(/\s+/).map(Number);
  return { left, right };
}

function changedFiles() {
  const out = capture("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: ROOT });
  if (!out.ok) return [];
  return out.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
}

function appChanges(app) {
  const dir = APPS[app].dir;
  const out = capture("git", ["status", "--porcelain", "--untracked-files=all", "--", dir], { cwd: ROOT });
  if (!out.ok) return [];
  return out.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3).trim());
}

function blockloomCheckout() {
  return resolve(ROOT, "../Blockloom");
}

function blockloomChanges() {
  const checkout = blockloomCheckout();
  if (!existsSync(join(checkout, ".git"))) return [];
  const out = capture("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: checkout });
  if (!out.ok) return [];
  return out.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => `../Blockloom/${line.slice(3).trim()}`);
}

function repoVariables() {
  const result = capture("gh", ["variable", "list", "-R", repoSlug(), "--json", "name,value"], { cwd: ROOT });
  if (!result.ok) {
    throw new Error(
      `Could not read repository variables: ${(result.stderr || result.stdout).trim() || "check gh auth status"}.`,
    );
  }
  return new Map(JSON.parse(result.stdout).map((item) => [item.name, String(item.value)]));
}

function requireFlag(flag) {
  const variables = repoVariables();
  if (variables.get(flag) !== "true") {
    throw new Error(
      `${flag} is not true, so GitHub will skip that deploy job: run gh variable set ${flag} -R ${repoSlug()} --body true, then try again.`,
    );
  }
}

function listRuns(workflow, branch = null, limit = 15) {
  const args = [
    "run",
    "list",
    "-R",
    repoSlug(),
    "--workflow",
    workflow,
    "--limit",
    String(limit),
    "--json",
    "databaseId,headSha,event,status,conclusion,createdAt,url,displayTitle",
  ];
  if (branch) args.push("--branch", branch);
  const result = capture("gh", args, { cwd: ROOT });
  if (!result.ok) {
    throw new Error(
      `Could not read ${workflow} runs: ${(result.stderr || result.stdout).trim() || "check gh auth status"}.`,
    );
  }
  return JSON.parse(result.stdout);
}

function summarizeRun(run) {
  if (!run) return "no runs yet";
  const state = run.status === "completed" ? run.conclusion : run.status;
  const date = (run.createdAt ?? "").slice(0, 10);
  return `${state} ${run.headSha.slice(0, 7)} ${date}`.trim();
}

function parseApps(requested, targetName) {
  const allowed = targetName ? ALL_APPS.filter((app) => Boolean(APPS[app].deploy[targetName])) : ALL_APPS;
  if (requested.length === 0) return [...allowed];
  const selected = [];
  for (const name of requested) {
    if (name === "all") {
      selected.push(...allowed);
      continue;
    }
    if (!APPS[name]) {
      fail(`Unknown app "${name}". Choose: ${ALL_APPS.join(", ")}, or all.`);
    }
    if (targetName && !APPS[name].deploy[targetName]) {
      fail(`${APPS[name].label} has no ${targetName} deploy target.`);
    }
    selected.push(name);
  }
  const unique = [...new Set(selected)];
  return unique.sort((a, b) => APP_ORDER.indexOf(a) - APP_ORDER.indexOf(b));
}

function ensurePackage(dir, manager, installArgs) {
  if (existsSync(join(dir, "node_modules"))) return;
  say(`Installing dependencies in ${dir.slice(ROOT.length + 1)}...`);
  run(manager, installArgs, { cwd: dir });
}

function ensureLoomPrerequisites() {
  const buildScript = join(blockloomCheckout(), "blockloom-gpui/web/build.sh");
  if (!existsSync(buildScript)) {
    throw new Error(
      "Loom builds the browser editor from a sibling Blockloom checkout: keep Blockloom beside blockworked.com.",
    );
  }
  const bindgen = capture("wasm-bindgen", ["--version"], { cwd: ROOT });
  if (!bindgen.ok || bindgen.stdout.trim() !== "wasm-bindgen 0.2.128") {
    throw new Error(
      "Loom needs wasm-bindgen-cli 0.2.128: cargo install wasm-bindgen-cli --version 0.2.128 --locked.",
    );
  }
  const wrangler = capture("wrangler", ["--version"], { cwd: ROOT, env: wranglerEnv() });
  if (!wrangler.ok) {
    throw new Error(
      "Wrangler is not available: run npm --prefix apps/community ci (or install Wrangler 4 globally).",
    );
  }
  const whoami = capture("wrangler", ["whoami"], { cwd: ROOT, env: wranglerEnv() });
  if (!whoami.ok) {
    throw new Error("Wrangler is not signed in: run wrangler login, then try again.");
  }
}

function ensureLoomDependencies() {
  const loomDir = join(ROOT, APPS.loom.dir);
  const communityDir = join(ROOT, APPS.community.dir);
  ensurePackage(communityDir, "npm", ["ci", "--no-audit", "--no-fund"]);
  ensurePackage(loomDir, "npm", ["ci", "--no-audit", "--no-fund"]);
}

function checkApps(apps) {
  for (const app of apps) {
    const dir = join(ROOT, APPS[app].dir);
    say(`\nChecking ${APPS[app].label}...`);
    if (app === "website") {
      ensurePackage(dir, "pnpm", ["install", "--frozen-lockfile"]);
      run("pnpm", ["run", "build"], { cwd: dir });
    } else if (app === "community") {
      ensurePackage(dir, "npm", ["ci", "--no-audit", "--no-fund"]);
      run("npm", ["run", "i18n:check"], { cwd: dir });
      run("npm", ["run", "typecheck"], { cwd: dir });
      run("npm", ["test"], { cwd: dir });
    } else if (app === "loom") {
      ensureLoomDependencies();
      ensureLoomPrerequisites();
      run("npm", ["run", "pretest"], { cwd: join(ROOT, APPS.community.dir) });
      run("npm", ["run", "build"], { cwd: dir });
      run("node", ["scripts/cloudflare.mjs", "canary", "check-assets"], { cwd: dir });
      run("npm", ["test"], { cwd: dir, env: wranglerEnv() });
    }
    say(`${APPS[app].label} checks passed.`);
  }
}

function checkLoomDirty(allowDirty) {
  const changes = [...appChanges("loom"), ...blockloomChanges()];
  if (changes.length === 0) return false;
  if (allowDirty) {
    say("Warning: Loom will include uncommitted changes in:");
    for (const file of changes.slice(0, 12)) say(`  ${file}`);
    if (changes.length > 12) say(`  ...and ${changes.length - 12} more`);
    return true;
  }
  throw new Error(
    `Uncommitted changes affect the Loom build:\n  ${changes.slice(0, 12).join("\n  ")}\nCommit them first, or rerun with --allow-dirty to deploy them as they are.`,
  );
}

function printUsage() {
  say(`Blockworked deploy

Usage:
  ./scripts/deploy.mjs status
  ./scripts/deploy.mjs check [website|community|loom ...]
  ./scripts/deploy.mjs plan <canary|prod> [app ...]
  ./scripts/deploy.mjs deploy <canary|prod> [app ...] [options]

Options:
  --push          Push the local dev/master branch if it is ahead of origin
  -y, --yes       Skip the confirmation prompt
  --allow-dirty   Let a local Loom deploy include uncommitted files
  --skip-tests    Skip Loom unit tests during a local Loom deploy
  -h, --help      Show this help

Examples:
  ./scripts/deploy.mjs status
  ./scripts/deploy.mjs deploy canary website community
  ./scripts/deploy.mjs deploy canary --push
  ./scripts/deploy.mjs deploy prod website community
  ./scripts/deploy.mjs deploy prod loom

Branches:
  canary uses dev
  prod uses master`);
}

function stripOptions(argv) {
  const rest = [];
  for (const arg of argv) {
    if (arg === "-h" || arg === "--help") OPTIONS.help = true;
    else if (arg === "-y" || arg === "--yes") OPTIONS.yes = true;
    else if (arg === "--push") OPTIONS.push = true;
    else if (arg === "--allow-dirty") OPTIONS.allowDirty = true;
    else if (arg === "--skip-tests") OPTIONS.skipTests = true;
    else if (arg.startsWith("-")) fail(`Unknown option "${arg}". Run ./scripts/deploy.mjs --help.`);
    else rest.push(arg);
  }
  return rest;
}

async function confirm(question) {
  if (OPTIONS.yes) return true;
  if (!input.isTTY) {
    throw new Error("Deploy needs confirmation in a non-interactive shell: rerun with --yes.");
  }
  const prompt = createInterface({ input, output });
  try {
    const answer = (await prompt.question(`${question} [y/N] `)).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  } finally {
    prompt.close();
  }
}

async function status() {
  say("Blockworked deploy status");
  let fetched = false;
  try {
    ensureOrigin();
    fetched = true;
  } catch (error) {
    say(`\nGit\n  warning: ${error.message}`);
  }

  const branch = capture("git", ["branch", "--show-current"], { cwd: ROOT }).stdout.trim() || "detached";
  const dirty = changedFiles();
  say("\nGit");
  say(`  branch        ${branch}${dirty.length ? ` (${dirty.length} changed file${dirty.length === 1 ? "" : "s"})` : " (clean)"}`);
  for (const name of ["dev", "master"]) {
    const remote = `origin/${name}`;
    say(`  ${remote.padEnd(13)} ${shortRev(remote) ?? "missing"}${refExists(`refs/heads/${name}`) ? `  local ${shortRev(`refs/heads/${name}`)}` : ""}`);
  }
  if (fetched && refExists("origin/dev") && refExists("origin/master")) {
    const diff = divergence("origin/master", "origin/dev");
    say(`  master vs dev dev has ${diff.right} commit(s) not on master; master has ${diff.left} not on dev`);
  }

  say("\nTools");
  const gh = capture("gh", ["auth", "status"], { cwd: ROOT });
  if (gh.ok) {
    const user = capture("gh", ["api", "user", "--jq", ".login"], { cwd: ROOT });
    say(`  gh            ok${user.ok ? ` (${user.stdout.trim()})` : ""}`);
  } else {
    say("  gh            not signed in (run gh auth login)");
  }
  const wranglerVersion = capture("wrangler", ["--version"], { cwd: ROOT, env: wranglerEnv() });
  if (wranglerVersion.ok) {
    const whoami = capture("wrangler", ["whoami"], { cwd: ROOT, env: wranglerEnv() });
    say(`  wrangler      ${wranglerVersion.stdout.trim().split("\n")[0]}${whoami.ok ? " (signed in)" : " (not signed in)"}`);
  } else {
    say("  wrangler      missing (run npm --prefix apps/community ci)");
  }
  const buildScript = join(blockloomCheckout(), "blockloom-gpui/web/build.sh");
  say(`  blockloom     ${existsSync(buildScript) ? "found beside this repo" : "missing sibling checkout"}`);
  const bindgen = capture("wasm-bindgen", ["--version"], { cwd: ROOT });
  say(`  wasm-bindgen  ${bindgen.ok ? bindgen.stdout.trim() : "missing (need 0.2.128)"}`);

  let variables = null;
  if (gh.ok) {
    try {
      variables = repoVariables();
    } catch (error) {
      say(`  variables     ${error.message}`);
    }
  }
  if (variables) {
    say("\nWorkflow switches");
    for (const flag of ["COMMUNITY_CANARY_ENABLED", "COMMUNITY_DEPLOY_ENABLED", "WEBSITE_CANARY_ENABLED"]) {
      say(`  ${flag.padEnd(24)} ${variables.get(flag) ?? "unset"}`);
    }
  }

  say("\nSites");
  for (const targetName of ["canary", "prod"]) {
    const target = TARGETS[targetName];
    say(`  ${target.label} (${target.branch})`);
    for (const app of ALL_APPS.filter((name) => APPS[name].deploy[targetName])) {
      const deployment = APPS[app].deploy[targetName];
      const url = APPS[app].urls[targetName];
      if (deployment.workflow) {
        let latest = null;
        if (gh.ok) {
          try {
            latest = listRuns(deployment.workflow, null, 1)[0] ?? null;
          } catch {
            latest = null;
          }
        }
        say(`    ${app.padEnd(10)} ${url.padEnd(40)} ${deployment.workflow.padEnd(22)} ${summarizeRun(latest)}`);
      } else {
        say(`    ${app.padEnd(10)} ${url.padEnd(40)} local build + wrangler`);
      }
    }
  }

  say("\nNext");
  say("  ./scripts/deploy.mjs plan canary");
  say("  ./scripts/deploy.mjs deploy canary --push");
  say("  ./scripts/deploy.mjs deploy prod website community");
}

async function plan(targetName, requestedApps) {
  const target = TARGETS[targetName];
  const apps = parseApps(requestedApps, targetName);
  ensureOrigin();
  const remote = `origin/${target.branch}`;
  if (!refExists(remote)) fail(`Branch ${remote} does not exist.`);

  const branch = capture("git", ["branch", "--show-current"], { cwd: ROOT }).stdout.trim() || "detached";
  const currentBranch = branch === target.branch;
  const localRef = `refs/heads/${target.branch}`;
  const hasLocal = refExists(localRef);
  const diff = hasLocal ? divergence(`refs/remotes/${remote}`, localRef) : { left: 0, right: 0 };
  const checkoutDirty = changedFiles();
  say(`${target.label} deploy plan`);
  say(`  branch       ${target.branch} at ${shortRev(remote)} (origin/${target.branch})`);
  if (hasLocal) {
    say(`  local ${target.branch.padEnd(6)} ${shortRev(localRef)} (${diff.left} behind, ${diff.right} ahead of ${remote})`);
  } else {
    say(`  local ${target.branch.padEnd(6)} missing`);
  }
  if (currentBranch) {
    say(`  checkout     ${branch}${checkoutDirty.length ? ` (${checkoutDirty.length} changed file${checkoutDirty.length === 1 ? "" : "s"})` : " (clean)"}`);
  } else {
    say(`  checkout     ${branch} (switch to ${target.branch} before deploying${checkoutDirty.length ? `; ${checkoutDirty.length} uncommitted file${checkoutDirty.length === 1 ? "" : "s"} will not be included` : ""})`);
  }
  if (diff.left > 0) say(`  warning      origin/${target.branch} has commits not in local ${target.branch}`);
  if (diff.right > 0) say(`  warning      local ${target.branch} has ${diff.right} unpushed commit(s)`);

  let variables = null;
  try {
    variables = repoVariables();
  } catch {
    variables = null;
  }

  say("\nSteps");
  for (const app of apps) {
    const deployment = APPS[app].deploy[targetName];
    const url = APPS[app].urls[targetName];
    const dirty = currentBranch ? [...appChanges(app), ...(app === "loom" ? blockloomChanges() : [])] : [];
    if (deployment.workflow) {
      if (dirty.length) {
        say(`  ${app.padEnd(10)} BLOCKED: ${dirty.length} uncommitted file(s) under ${APPS[app].dir}`);
      }
      if (variables && deployment.flag && variables.get(deployment.flag) !== "true") {
        say(`  ${app.padEnd(10)} BLOCKED: ${deployment.flag} is not true`);
      }
      say(`  ${app.padEnd(10)} ${deployment.workflow.padEnd(22)} -> ${url}`);
    } else {
      const note = dirty.length ? " (uncommitted files need --allow-dirty)" : "";
      say(`  ${app.padEnd(10)} local build + wrangler${note}`);
      say(`             -> ${url}`);
    }
  }
  say("\nRun with deploy instead of plan to apply.");
}

async function findNewRun(workflow, branch, predicate, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const runs = listRuns(workflow, branch, 20);
    const found = runs.find(predicate);
    if (found) return found;
    if (Date.now() >= deadline) return null;
    await sleep(2500);
  }
}

async function triggerWorkflow(app, deployment, { branch, headSha, pushed, changed }) {
  const workflow = deployment.workflow;
  if (pushed) {
    const appChanged = changed.some(
      (file) => file.startsWith(`${APPS[app].dir}/`) || file === `.github/workflows/${workflow}`,
    );
    if (appChanged) {
      const run = await findNewRun(
        workflow,
        branch,
        (item) => item.headSha === headSha && (item.event === "push" || item.event === "workflow_dispatch"),
        30000,
      );
      if (run) return run;
      say(`${app}: push run did not appear, dispatching ${workflow}...`);
    }
  } else {
    const active = listRuns(workflow, branch, 20).find(
      (item) => item.headSha === headSha && item.status !== "completed",
    );
    if (active) {
      say(`${app}: reusing active ${workflow} run ${active.databaseId}`);
      return active;
    }
  }

  const before = listRuns(workflow, branch, 10).map((item) => item.databaseId);
  const maxBefore = before.length ? Math.max(...before) : 0;
  run("gh", ["workflow", "run", workflow, "--ref", branch, "-R", repoSlug()], { cwd: ROOT });
  const runResult = await findNewRun(
    workflow,
    branch,
    (item) => item.databaseId > maxBefore && item.headSha === headSha,
  );
  if (!runResult) {
    throw new Error(
      `${workflow} did not start on ${branch} after 90 seconds: check GitHub Actions, then rerun gh run list -R ${repoSlug()} -w ${workflow}.`,
    );
  }
  return runResult;
}

async function watchRun(app, runInfo) {
  let last = "";
  for (;;) {
    const result = capture(
      "gh",
      ["run", "view", String(runInfo.databaseId), "-R", repoSlug(), "--json", "status,conclusion,url,jobs"],
      { cwd: ROOT },
    );
    if (!result.ok) {
      throw new Error(
        `Could not read ${app} workflow run ${runInfo.databaseId}: ${(result.stderr || result.stdout).trim()}`,
      );
    }
    const data = JSON.parse(result.stdout);
    if (data.status === "completed") {
      if (data.conclusion === "success") {
        say(`  ${app}: succeeded (${data.url})`);
        return { ok: true, url: data.url, runId: runInfo.databaseId };
      }
      const failed = (data.jobs ?? []).flatMap((job) =>
        (job.steps ?? [])
          .filter((step) => step.conclusion === "failure")
          .map((step) => `${job.name} / ${step.name}`),
      );
      say(`  ${app}: ${data.conclusion} (${data.url})`);
      for (const step of failed) say(`    failed: ${step}`);
      return { ok: false, url: data.url, runId: runInfo.databaseId, conclusion: data.conclusion };
    }
    const currentJobs = (data.jobs ?? [])
      .filter((job) => job.status !== "completed")
      .map((job) => job.name)
      .join(", ");
    const state = currentJobs ? `${data.status}: ${currentJobs}` : data.status;
    if (state !== last) {
      say(`  ${app}: ${state}`);
      last = state;
    }
    await sleep(5000);
  }
}

function deployLoomLocally(targetName) {
  const { stage, config, identity, database } = APPS.loom.deploy[targetName];
  const label = TARGETS[targetName].label;
  const loomDir = join(ROOT, APPS.loom.dir);
  const communityDir = join(ROOT, APPS.community.dir);
  const env = wranglerEnv();
  const configs = [identity, config].filter(Boolean);
  say(`\nLoom: local ${label.toLowerCase()} deploy`);
  ensureLoomDependencies();
  ensureLoomPrerequisites();
  run("npm", ["run", "build"], { cwd: loomDir, env });
  run("node", ["scripts/cloudflare.mjs", stage, "check-assets"], { cwd: loomDir, env });
  run("node", ["scripts/cloudflare.mjs", stage, "check"], { cwd: loomDir, env });
  if (!OPTIONS.skipTests) {
    run("npm", ["run", "pretest"], { cwd: communityDir, env });
    run("npm", ["test"], { cwd: loomDir, env });
  }
  for (const file of configs) run("wrangler", ["deploy", "--dry-run", "-c", file], { cwd: loomDir, env });
  say("\nLoom: pending D1 migrations");
  run("wrangler", ["d1", "migrations", "list", database, "--remote", "-c", config], { cwd: loomDir, env });
  run("wrangler", ["d1", "migrations", "apply", database, "--remote", "-c", config], {
    cwd: loomDir,
    env: { ...env, CI: "1" },
  });
  for (const file of configs) run("wrangler", ["deploy", "-c", file], { cwd: loomDir, env });
  say(`Loom ${label.toLowerCase()} deployed: ${APPS.loom.urls[targetName]}`);
}

async function deploy(targetName, requestedApps) {
  const target = TARGETS[targetName];
  const apps = parseApps(requestedApps, targetName);
  ensureGh();

  const current = capture("git", ["branch", "--show-current"], { cwd: ROOT }).stdout.trim();
  if (current !== target.branch) {
    fail(
      `Deploying ${targetName} uses branch ${target.branch}; the current branch is ${current || "detached"}: run git switch ${target.branch}.`,
    );
  }

  for (const app of apps) {
    const dirty = appChanges(app);
    const deployment = APPS[app].deploy[targetName];
    if (dirty.length && !deployment.local) {
      throw new Error(
        `Uncommitted changes in ${APPS[app].dir} are not on ${target.branch}:\n  ${dirty.slice(0, 10).join("\n  ")}\nCommit and push them first.`,
      );
    }
    if (deployment.local) {
      checkLoomDirty(OPTIONS.allowDirty);
    }
  }

  ensureOrigin();
  const remoteRef = `refs/remotes/origin/${target.branch}`;
  if (!refExists(remoteRef)) fail(`Branch origin/${target.branch} does not exist.`);

  const remoteBefore = revParse(remoteRef);
  const sync = divergence(remoteRef, "HEAD");
  if (sync.left > 0) {
    throw new Error(
      `origin/${target.branch} has ${sync.left} commit(s) not in the local branch: run git pull --ff-only, then try again.`,
    );
  }

  if (apps.includes("community")) {
    const dir = join(ROOT, APPS.community.dir);
    const stage = targetName === "prod" ? "production" : "canary";
    const revision = capture("gh", [
      "variable", "get", "COMMUNITY_DATA_REVISION", "--env", "community-" + stage, "-R", repoSlug(),
    ]);
    ensurePackage(dir, "npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
    run("node", ["scripts/community-data.mjs", "check", stage], {
      cwd: dir,
      env: { ...process.env, COMMUNITY_DATA_REVISION: revision.ok ? revision.stdout.trim() : "" },
    });
  }

  let pushed = false;
  if (sync.right > 0) {
    if (!OPTIONS.push) {
      throw new Error(
        `Local ${target.branch} has ${sync.right} unpushed commit(s): run git push origin ${target.branch}, or rerun with --push.`,
      );
    }
    say(`Pushing ${sync.right} commit(s) to origin/${target.branch}...`);
    run("git", ["push", "origin", target.branch], { cwd: ROOT });
    ensureOrigin();
    pushed = true;
  }
  const afterPushRemote = revParse(remoteRef);
  const headSha = revParse("HEAD");
  if (afterPushRemote !== headSha) {
    throw new Error(`origin/${target.branch} is not at local HEAD after syncing: fetch and try again.`);
  }

  for (const app of apps) {
    const deployment = APPS[app].deploy[targetName];
    if (deployment.flag) requireFlag(deployment.flag);
  }

  say(`\n${target.label} deploy from ${target.branch} at ${headSha.slice(0, 7)}:`);
  for (const app of apps) {
    const deployment = APPS[app].deploy[targetName];
    const url = APPS[app].urls[targetName];
    if (deployment.workflow) {
      say(`  ${app.padEnd(10)} ${deployment.workflow.padEnd(22)} -> ${url}`);
    } else {
      say(`  ${app.padEnd(10)} local build + wrangler -> ${url}`);
    }
  }
  if (!(await confirm(`Deploy ${apps.join(", ")} to ${targetName}?`))) {
    say("Cancelled.");
    return;
  }

  const changed = pushed
    ? git(["diff", "--name-only", `${remoteBefore}..${headSha}`]).split("\n").filter(Boolean)
    : [];
  const workflowRuns = [];
  for (const app of apps) {
    const deployment = APPS[app].deploy[targetName];
    if (!deployment.workflow) continue;
    const runInfo = await triggerWorkflow(app, deployment, {
      branch: target.branch,
      headSha,
      pushed,
      changed,
    });
    say(`${app}: ${runInfo.url}`);
    workflowRuns.push({ app, deployment, runInfo });
  }

  const results = [];
  for (const entry of workflowRuns) {
    say(`\nWaiting for ${APPS[entry.app].label} (${entry.deployment.workflow})...`);
    results.push(await watchRun(entry.app, entry.runInfo));
  }
  const failed = results.filter((result) => !result.ok);
  if (failed.length) {
    throw new Error(
      `Deployment failed for ${failed.map((result) => workflowRuns.find((entry) => entry.runInfo.databaseId === result.runId).app).join(", ")}. Open the run URL above, or run gh run view ${failed[0].runId} --log-failed -R ${repoSlug()}.`,
    );
  }

  if (apps.includes("loom")) {
    deployLoomLocally(targetName);
  }

  say("\nDone.");
  for (const app of apps) say(`  ${app.padEnd(10)} ${APPS[app].urls[targetName]}`);
}

async function main() {
  const args = stripOptions(process.argv.slice(2));
  const command = args.shift();
  if (OPTIONS.help || !command) {
    if (OPTIONS.help) printUsage();
    else printUsage();
    return;
  }

  if (command === "status") {
    if (args.length) fail("status takes no arguments.");
    await status();
  } else if (command === "check") {
    checkApps(parseApps(args, null));
  } else if (command === "plan") {
    const targetName = args.shift();
    if (!TARGETS[targetName]) fail("Usage: ./scripts/deploy.mjs plan <canary|prod> [app ...]");
    await plan(targetName, args);
  } else if (command === "deploy") {
    const targetName = args.shift();
    if (!TARGETS[targetName]) fail("Usage: ./scripts/deploy.mjs deploy <canary|prod> [app ...]");
    await deploy(targetName, args);
  } else {
    fail(`Unknown command "${command}". Run ./scripts/deploy.mjs --help.`);
  }
}

main().catch((error) => {
  fail(error.message);
});
