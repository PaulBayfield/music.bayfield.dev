// Music's rows in the shared settings pages: the name (a nickname: Spotify's sign-in doesn't own it),
// time zone and week start (they change the numbers) on Profile; clock, durations and the
// statistics' ranking on Preferences.

import { useMemo, useState } from "react";
import { api, Row, Select, useToast } from "@paulbayfield/ui";
import { useApp } from "../../lib/app";
import { useSettings } from "../../lib/settings";
import { useSaveSettings } from "./save";

/** The name, editable: it's how others see you (shared links, affinity). */
export function NameRow() {
  const { t } = useSettings();
  const { me, reloadMe } = useApp();
  const toast = useToast();
  const [name, setName] = useState(me.username);
  const [busy, setBusy] = useState(false);
  return (
    <Row label={t("nameLabel")} hint={t("nameHint")}>
      <form
        className="inline-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await api("/rename", { method: "PUT", body: { newName: name.trim() } });
            reloadMe();
            toast(t("saved"));
          } catch (err) {
            toast((err as Error).message, "error");
          } finally {
            setBusy(false);
          }
        }}
      >
        <input className="text-field" value={name} minLength={2} maxLength={64} onChange={(e) => setName(e.target.value)} />
        <button className="primary-button" disabled={busy || name.trim() === me.username || name.trim().length < 2}>
          {t("save")}
        </button>
      </form>
    </Row>
  );
}

export function ProfileRows() {
  const { t } = useSettings();
  const { me, reloadMe, server } = useApp();
  const { save } = useSaveSettings(reloadMe);
  const zones = useMemo(() => {
    try {
      return Intl.supportedValuesOf("timeZone");
    } catch {
      return [me.timezone];
    }
  }, [me.timezone]);
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <section className="settings-rows">
      <Row label={t("timezone")} hint={t("timezoneHint")}>
        <select value={me.settings.timezone ?? ""} onChange={(e) => void save({ timezone: e.target.value || null }, { stats: true })}>
          <option value="">{t("serverDefault", { zone: (server?.defaultTimezone ?? me.timezone).replace(/_/g, " ") })}</option>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z.replace(/_/g, " ")}
              {z === browserZone ? " ✓" : ""}
            </option>
          ))}
        </select>
      </Row>
      <Row label={t("weekStart")}>
        <select value={me.weekStart} onChange={(e) => void save({ weekStart: Number(e.target.value) }, { stats: true })}>
          <option value={1}>{t("monday")}</option>
          <option value={0}>{t("sunday")}</option>
        </select>
      </Row>
    </section>
  );
}

export function MusicPreferences() {
  const { t, settings, update } = useSettings();
  const { me, reloadMe, guest } = useApp();
  const { save } = useSaveSettings(reloadMe);
  return (
    <>
      <section className="settings-rows">
        <Row label={t("durationFormat")}>
          <Select
            value={settings.durationStyle}
            onChange={(durationStyle) => update({ durationStyle })}
            options={[
              ["long", t("durationLong")],
              ["short", t("durationShort")],
              ["decimal", t("durationDecimal")],
            ]}
          />
        </Row>
        <Row label={t("timeFormat")}>
          <Select
            value={settings.timeFormat}
            onChange={(timeFormat) => update({ timeFormat })}
            options={[
              ["auto", t("automatic")],
              ["24h", "24h"],
              ["12h", "12h"],
            ]}
          />
        </Row>
      </section>
      {!guest && (
        <section className="settings-rows">
          <h3>{t("statsSection")}</h3>
          <Row label={t("rankBy")} hint={t("rankByHint")}>
            <select value={me.settings.metricUsed} onChange={(e) => void save({ metricUsed: e.target.value }, { stats: true })}>
              <option value="number">{t("rankByPlays")}</option>
              <option value="duration">{t("rankByTime")}</option>
            </select>
          </Row>
          <Row label={t("elementsPerPeriod")} hint={t("elementsPerPeriodHint")}>
            <select value={me.settings.nbElements} onChange={(e) => void save({ nbElements: Number(e.target.value) }, { stats: true })}>
              {[5, 10, 15, 20, 30, 50].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Row>
        </section>
      )}
    </>
  );
}
