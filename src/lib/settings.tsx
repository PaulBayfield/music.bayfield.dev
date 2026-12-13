// Device preferences, kept in localStorage: the shared ones (theme, language, layout) from
// @paulbayfield/ui, plus Music's own (the clock, how durations are shown).

import { createSettings, type BaseSettings } from "@paulbayfield/ui";
import { strings, type StringKey } from "./i18n";
import { musicFormats, type DurationStyle } from "./formats";

export type { Theme } from "@paulbayfield/ui";

export interface Settings extends BaseSettings {
  timeFormat: "auto" | "24h" | "12h";
  durationStyle: DurationStyle;
}

const store = createSettings<Settings, StringKey, ReturnType<typeof musicFormats>>({
  app: "music",
  // The recently played panel starts open.
  defaults: { timeFormat: "auto", durationStyle: "long", panel: true },
  strings,
  formats: musicFormats,
});

export const SettingsProvider = store.SettingsProvider;
export const useSettings = store.useSettings;
