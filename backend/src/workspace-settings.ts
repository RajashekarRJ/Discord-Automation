import { z } from "zod";
import { Schema, model } from "mongoose";
import type { Config } from "./config.js";

const words = z.array(z.string().trim().min(1).max(60)).max(50);
export const workspaceSettingsSchema = z.object({
  workspaceName: z.string().trim().min(1).max(80), orgType: z.enum(["Community Team", "Agency", "Individual"]),
  defaultPage: z.enum(["Overview Dashboard", "Accounts", "Auto Scan", "Scam Watch"]),
  timeZone: z.string().max(80).refine(value => { try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; } }),
  language: z.literal("English"), scanInterval: z.union([z.enum(["1 minute", "5 minutes", "15 minutes", "1 hour"]), z.string().regex(/^\d{2,5} seconds$/).refine(value => Number.parseInt(value) >= 10 && Number.parseInt(value) <= 86400)]), concurrentJobs: z.string().regex(/^(?:[1-9]|[12]\d|3[0-2])$/),
  includeKeywords: words, excludeKeywords: words, autoIndex: z.boolean(),
  notifications: z.object({ scanComplete: z.boolean(), critical: z.boolean(), opportunity: z.boolean(), syncFailed: z.boolean(), desktop: z.boolean() }).strict(),
  retentionMessages: z.literal("24 hours"), retentionAnalytics: z.literal("24 hours"), aiProvider: z.literal("OpenRouter"),
  aiTone: z.enum(["Professional", "Friendly", "Short", "Technical"]), aiLength: z.enum(["Short", "Medium", "Long"]), aiLanguage: z.enum(["English", "Spanish", "French", "German", "Japanese"]),
  useContext: z.boolean(), followUps: z.boolean(), theme: z.enum(["dark", "light", "system"]), density: z.enum(["comfortable", "compact"]), reducedMotion: z.boolean(),
  scamThreshold: z.number().int().min(0).max(100), userThreshold: z.number().int().min(0).max(100),
}).strict();
export type WorkspacePreferences = z.infer<typeof workspaceSettingsSchema>;
export const WorkspacePreference = model("WorkspacePreference", new Schema({ _id: String, value: { type: Schema.Types.Mixed, required: true }, revision: { type: Number, default: 0 } }, { timestamps: true }));
export const intervalSeconds = (value: string) => /^\d{2,5} seconds$/.test(value) ? Number.parseInt(value) : ({ "1 minute": 60, "5 minutes": 300, "15 minutes": 900, "1 hour": 3600 }[value] ?? 60);
export function workspaceDefaults(config: Config): WorkspacePreferences {
  const interval = Object.entries({ "1 minute": 60, "5 minutes": 300, "15 minutes": 900, "1 hour": 3600 }).find(([, seconds]) => seconds === config.SCAN_INTERVAL_SECONDS)?.[0] ?? `${config.SCAN_INTERVAL_SECONDS} seconds`;
  return workspaceSettingsSchema.parse({ workspaceName: "OrbitSentry", orgType: "Community Team", defaultPage: "Overview Dashboard", timeZone: "UTC", language: "English", scanInterval: interval,
    concurrentJobs: String(config.SCAN_ACCOUNT_CONCURRENCY), includeKeywords: [], excludeKeywords: [], autoIndex: config.SCAN_AUTO_ENABLED,
    notifications: { scanComplete: true, critical: true, opportunity: true, syncFailed: true, desktop: false }, retentionMessages: "24 hours", retentionAnalytics: "24 hours", aiProvider: "OpenRouter",
    aiTone: "Professional", aiLength: "Medium", aiLanguage: "English", useContext: true, followUps: true, theme: "light", density: "comfortable", reducedMotion: false, scamThreshold: 70, userThreshold: 60 });
}
export function createWorkspaceSettings(config: Config) {
  let cached: { value: WorkspacePreferences; revision: number; expires: number } | undefined;
  return {
    async get() {
      if (cached && cached.expires > Date.now()) return cached;
      const row = await WorkspacePreference.findById("workspace").lean();
      const value = row ? workspaceSettingsSchema.parse({ ...workspaceDefaults(config), ...row.value }) : workspaceDefaults(config);
      cached = { value, revision: row?.revision ?? 0, expires: Date.now() + 10000 }; return cached;
    },
    async save(value: WorkspacePreferences, revision: number) {
      try {
        const row = await WorkspacePreference.findOneAndUpdate({ _id: "workspace", revision }, { $set: { value }, $inc: { revision: 1 } }, { returnDocument: "after", upsert: revision === 0 }).lean();
        if (!row) return null;
        cached = { value, revision: row.revision, expires: Date.now() + 10000 }; return cached;
      } catch (error) { if ((error as { code?: number }).code === 11000) return null; throw error; }
    },
  };
}
