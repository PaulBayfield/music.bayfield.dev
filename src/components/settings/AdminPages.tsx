import { invalidate, useApi, ConfirmDialog, Dropdown, useToast, MoreHorizontal, PageHeader, Row, Switch } from "@paulbayfield/ui";
import { useState } from "react";
import { api, type AdminUser, type GlobalPreferences } from "../../lib/api";
import { useApp } from "../../lib/app";
import { useSettings } from "../../lib/settings";

export function UsersPage() {
  const { t, f } = useSettings();
  const { me } = useApp();
  const toast = useToast();
  const users = useApi<AdminUser[]>("/app/admin/users");
  const prefs = useApi<GlobalPreferences>("/global/preferences");
  const [deleting, setDeleting] = useState<AdminUser | null>(null);
  const reload = () => {
    invalidate("/app/admin/users");
    users.reload();
  };
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      reload();
      toast(t("saved"));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const setPref = (patch: Partial<GlobalPreferences>) =>
    run(async () => {
      await api("/global/preferences", { body: patch });
      invalidate("/global/");
      prefs.reload();
    });

  return (
    <>
      <PageHeader title={t("users")} hint={t("usersHint")} />
      <section className="settings-rows">
        <Row label={t("allowRegistrations")} hint={t("allowRegistrationsHint")}>
          <Switch checked={prefs.data?.allowRegistrations ?? true} disabled={!prefs.data} onChange={(on) => void setPref({ allowRegistrations: on })} />
        </Row>
        <Row label={t("allowAffinity")} hint={t("allowAffinityHint")}>
          <Switch checked={prefs.data?.allowAffinity ?? true} disabled={!prefs.data} onChange={(on) => void setPref({ allowAffinity: on })} />
        </Row>
      </section>
      <section>
        <div className="settings-list">
          {(users.data ?? []).map((u) => (
            <div key={u.id} className="settings-list-row">
              <div className="settings-list-main">
                <span>
                  {u.username}
                  {u.id === me.id && <span className="badge">{t("you")}</span>}
                  {u.isAdmin && <span className="badge good">{t("admin")}</span>}
                  {!u.collecting && <span className="badge" title={t("notCollectingHint")}>{t("notCollecting")}</span>}
                </span>
                <span className="small muted">
                  {t("playsN", { n: f.number(u.plays) })}
                  {u.lastPlayAt && ` · ${t("lastPlay", { when: f.relative(u.lastPlayAt) })}`}
                  {` · ${u.lastSeenAt ? t("lastSeen", { when: f.relative(u.lastSeenAt) }) : t("neverSeen")}`}
                </span>
                {u.pollError && <span className="small error-text">{u.pollError}</span>}
              </div>
              {u.id !== me.id && (
                <Dropdown button={(_, toggle) => <button className="icon-button small" aria-label={t("more")} onClick={toggle}><MoreHorizontal size={14} /></button>}>
                  {(close) => (
                    <>
                      <button
                        onClick={() => {
                          close();
                          void run(() => api(`/admin/${u.id}`, { method: "PUT", body: { status: !u.isAdmin } }));
                        }}
                      >
                        {u.isAdmin ? t("removeAdmin") : t("makeAdmin")}
                      </button>
                      <button
                        onClick={() => {
                          close();
                          void run(() => api(`/app/admin/users/${u.id}/sign-out`, { method: "POST" }));
                        }}
                      >
                        {t("signOutEverywhere")}
                      </button>
                      <div className="menu-separator" />
                      <button
                        className="danger"
                        onClick={() => {
                          close();
                          setDeleting(u);
                        }}
                      >
                        {t("deleteUser")}
                      </button>
                    </>
                  )}
                </Dropdown>
              )}
            </div>
          ))}
        </div>
      </section>
      {deleting && (
        <ConfirmDialog
          title={t("deleteUser")}
          text={t("deleteUserConfirm", { name: deleting.username })}
          word={deleting.username}
          action={t("delete")}
          onConfirm={async () => {
            await api(`/account/${deleting.id}`, { method: "DELETE" });
            reload();
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}
