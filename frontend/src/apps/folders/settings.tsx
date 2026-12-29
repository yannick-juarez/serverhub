import { useEffect, useState } from "react";
import { getPreferences, patchPreferences } from "../../api/settings";
import { app } from "./app";
import type { SettingsSectionDefinition } from "../../core/settings/types";
import { useToaster } from "../../ui/toaster-context";

const FileBrowserSettingsSection = () => {
  const toaster = useToaster();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewMaxMb, setPreviewMaxMb] = useState("150");
  const [savingPreview, setSavingPreview] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        setLoading(true);
        setError(null);
        const prefs = await getPreferences();
        const maxMbRaw = prefs.filesPreviewMaxMb;
        const maxMb = typeof maxMbRaw === "number" ? maxMbRaw : Number(maxMbRaw);
        setPreviewMaxMb(Number.isFinite(maxMb) && maxMb > 0 ? String(Math.floor(maxMb)) : "150");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to load preferences");
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, []);

  const savePreviewMaxMb = async () => {
    const parsed = Number(previewMaxMb);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      toaster.error("Enter a valid positive number.");
      return;
    }

    try {
      setSavingPreview(true);
      const data = await patchPreferences({ filesPreviewMaxMb: Math.floor(parsed) });
      const next = typeof data.filesPreviewMaxMb === "number"
        ? data.filesPreviewMaxMb
        : Math.floor(parsed);
      setPreviewMaxMb(String(next));
      toaster.success("Preview size limit updated");
    } catch (err) {
      toaster.error(err instanceof Error ? err.message : "Unable to save preview limit");
    } finally {
      setSavingPreview(false);
    }
  };

  if (loading) {
    return <div className="rounded-xl border border-white/10 bg-black/30 p-4 text-sm text-gray-300">Loading file browser settings...</div>;
  }

  return (
    <>
      <h2 className="text-lg font-semibold">File Browser</h2>
      <p className="mt-1 text-xs text-gray-400">
        Files opens the Assets of the environment and the FTP, FTPS and SFTP servers added in Sources.
      </p>

      {error ? <div className="mt-3 rounded-lg border border-red-300/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</div> : null}

      <div className="mt-5 border-t border-white/10 pt-4">
        <h3 className="text-sm font-semibold text-gray-200">Preview Limit</h3>
        <p className="mt-1 text-xs text-gray-400">
          Maximum file size allowed for in-app preview (text/image/pdf) in MB.
        </p>
        <div className="mt-3 flex flex-col gap-2 md:flex-row md:items-center">
          <input
            className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-gray-100 outline-none"
            value={previewMaxMb}
            onChange={(event) => setPreviewMaxMb(event.target.value)}
            placeholder="150"
            inputMode="numeric"
          />
          <button
            className="rounded-lg bg-white/90 px-4 py-2 text-sm font-semibold text-black transition hover:bg-white disabled:opacity-60"
            onClick={() => {
              void savePreviewMaxMb();
            }}
            disabled={savingPreview}
          >
            {savingPreview ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </>
  );
};

export const settingsSection: SettingsSectionDefinition = {
  available: ({ isPlatformAdmin }) => isPlatformAdmin,
  parameters: [
    { label: "Preview limit", find: "Preview Limit", keywords: "size mb preview max" },
  ],
  key: "file-browser",
  label: "File Browser",
  description: "Preview size limit",
  component: FileBrowserSettingsSection,
  color: app.color,
  order: 20,
};
