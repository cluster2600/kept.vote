import { bindings, defineConfig, defineWorker, exports } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "kept-vote-scout",
    entrypoint: "./src/index.ts",
    compatibilityDate: "2026-10-21",
    compatibilityFlags: ["nodejs_compat"],
    observability: { enabled: true },
    // kept.vote's own address; the account's shared workers.dev subdomain is off.
    domains: ["scout.kept.vote"],
    workersDev: false,
    exports: {
      // One profile per run; a run starts every hour and exits at once when
      // another is still working or the day's AI budget is spent.
      ScoutWorkflow: exports.workflow({
        name: "kept-vote-scout",
        schedules: "7 * * * *",
        concurrency: { limit: 1 },
        defaultRetention: { successRetention: "30 days", errorRetention: "30 days" },
      }),
      // Profile translation with the budget the scout leaves (src/translate.ts).
      TranslateWorkflow: exports.workflow({
        name: "kept-vote-translate",
        schedules: "37 * * * *",
        concurrency: { limit: 1 },
        defaultRetention: { successRetention: "7 days", errorRetention: "30 days" },
      }),
    },
    env: {
      AI: bindings.ai(),
      // Shares the harvest database: reads allowed_domains and targets, adds
      // the new profile's sources as targets, keeps its own scout_* tables.
      DB: bindings.d1({ name: "kept-vote-harvest", id: "e1281546-1dc0-4213-88b5-391c53e05972" }),
      // The site's database (read only): which politicians are already published.
      SITE_DB: bindings.d1({ name: "kept-vote", id: "8fe5630a-bcda-47d5-a644-5af00d85c81c" }),
      // Pages are read only through the harvest (allowlist, robots.txt, Kitesurf).
      HARVEST: bindings.worker({ worker: "kept-vote-kitesurf", exportName: "Harvester" }),
      // Fine-grained GitHub token: this repository only, Contents read/write.
      GITHUB_TOKEN: bindings.secretsStoreSecret({
        storeId: "786afc6b3adb482ab24681b14eb1deff",
        secretName: "kept-vote-scout-github-token",
      }),
      // Workers Builds deploy hook of kept-vote: POSTed after each commit so the
      // site rebuilds (scripts/ci_site_build.sh) even without a push webhook.
      SITE_DEPLOY_HOOK: bindings.secretsStoreSecret({
        storeId: "786afc6b3adb482ab24681b14eb1deff",
        secretName: "kept-vote-site-deploy-hook",
      }),
      MODEL: { type: "text", value: "@cf/openai/gpt-oss-120b" },
      // Workers AI includes 10,000 neurons a day at no cost; one profile uses ~3.5-6.5k.
      DAILY_NEURONS: { type: "text", value: "9500" },
      REPO: { type: "text", value: "cluster2600/kept.vote" },
      USER_AGENT: { type: "text", value: "kept-vote-scout/1.0 (+https://kept.vote/en#methodology)" },
    },
  }),
});
