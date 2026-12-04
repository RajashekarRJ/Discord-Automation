import type { WorkspaceSettings } from "@/types";

export const draftFolders = ["General", "Support", "Resources", "Community", "Safety", "Events"];
export const defaultSettings: WorkspaceSettings = {
  workspaceName: "OrbitSentry", orgType: "Community Team", defaultPage: "Overview Dashboard", timeZone: "UTC", language: "English",
  scanInterval: "1 minute", concurrentJobs: "8", includeKeywords: [], excludeKeywords: [], autoIndex: true,
  notifications: { scanComplete: true, critical: true, opportunity: true, syncFailed: true, desktop: false },
  retentionMessages: "24 hours", retentionAnalytics: "24 hours", aiProvider: "OpenRouter", aiTone: "Professional", aiLength: "Medium", aiLanguage: "English",
  useContext: true, followUps: true, theme: "light", density: "comfortable", reducedMotion: false, scamThreshold: 70, userThreshold: 60,
};
