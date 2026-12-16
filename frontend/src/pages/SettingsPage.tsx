import type React from "react";
import { useId } from "react";
import { Link } from "react-router";
import { ArrowLeft, Info } from "lucide-react";
import NeedsInstall from "../components/common/ui/NeedsInstall";
import PageLayout from "../components/layout/PageLayout";
import { useFeature } from "../settings/useFeatures";
import { buildInfo } from "../utils/buildInfo";
import AllCachesSettings from "./settings/AllCachesSettings";
import BrowserStorageSettings from "./settings/BrowserStorageSettings";
import FeatureSettings from "./settings/FeatureSettings";
import VerboseSettings from "./settings/VerboseSettings";
import IoMonitorSettings from "./settings/IoMonitorSettings";
import NotificationSettings from "./settings/NotificationSettings";
import RunDefaultsSettings from "./settings/RunDefaultsSettings";

/** Global Settings: notifications, the limits and profile every run uses, the cache, features, browser storage. */
const SettingsPage: React.FC = () => {
  const headingId = useId();
  const notificationsOn = useFeature("notifications");
  const glossaryOn = useFeature("glossary");
  return (
    <PageLayout>
      <main aria-labelledby={headingId} className="mx-auto max-w-3xl space-y-6 p-8">
        <div>
          <Link to="/" className="inline-flex items-center gap-1 text-sm text-nextflow-green underline underline-offset-2">
            <ArrowLeft size={16} aria-hidden />
            Workflows
          </Link>
          <h1 id={headingId} className="mt-4 text-3xl font-bold text-text">
            Global Settings
          </h1>
          <p className="mt-1 text-sm text-text-light">
            For all workflows. In its Execution Settings, a workflow can choose another run
            profile and lower limits of its own, but never higher limits than these.
          </p>
        </div>

        {notificationsOn && <NotificationSettings />}
        <RunDefaultsSettings />
        <NeedsInstall>
          <AllCachesSettings />
        </NeedsInstall>
        <FeatureSettings />
        <VerboseSettings />
        <NeedsInstall>
          <IoMonitorSettings />
        </NeedsInstall>
        <BrowserStorageSettings />

        <section aria-label="About" className="rounded-lg border border-panel-border p-5 text-sm text-text-light">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-text">
            <Info className="h-5 w-5" aria-hidden />
            About
          </h2>
          <p className="mt-1">
            N-WAVE {buildInfo.version} ({buildInfo.displayBuildDate}).{" "}
            {glossaryOn && (
              <Link to="/help" className="text-nextflow-green underline underline-offset-2">
                Help
              </Link>
            )}
          </p>
        </section>
      </main>
    </PageLayout>
  );
};

export default SettingsPage;
