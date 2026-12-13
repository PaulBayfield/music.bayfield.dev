// Saves the account's YourSpotify settings (POST /settings), then reloads the account; `stats`
// when the change alters the numbers (time zone, ranking), so every page loads them again.

import { useState } from "react";
import { api, invalidate, useToast } from "@paulbayfield/ui";
import { useSettings } from "../../lib/settings";

export function useSaveSettings(reloadMe: () => void) {
  const { t } = useSettings();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const save = async (patch: Record<string, unknown>, { stats = false, message = t("saved") } = {}) => {
    setBusy(true);
    try {
      await api("/settings", { body: patch });
      if (stats) invalidate();
      reloadMe();
      toast(message);
      return true;
    } catch (e) {
      toast((e as Error).message, "error");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { save, busy };
}
