import { Spinner } from "@paulbayfield/ui";
import { useEffect, useState } from "react";
import { api, type AuthConfig } from "../lib/api";
import { useSettings } from "../lib/settings";
import { SpotifyLogo } from "./SpotifyLogo";

/** Sign-in goes through Spotify, as on YourSpotify: your Spotify account is your account. */
export function SignIn({ error: initialError, onSignedIn }: { error: string | null; onSignedIn: () => void }) {
  const { t } = useSettings();
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [error, setError] = useState<string | null>(initialError);

  useEffect(() => {
    api<AuthConfig>("/auth/config").then(setConfig, (e: Error) => setError(e.message));
  }, []);

  return (
    <div className="signin">
      <div className="signin-card">
        <img className="signin-logo" src="/favicon.svg" alt="" />
        <h1>{t("appName")}</h1>
        <p className="muted">{t("signInTagline")}</p>
        {!config ? (
          !error && <Spinner />
        ) : (
          <>
            {config.spotify && (
              <a className="primary-button large spotify-button" href="/api/oauth/spotify">
                <SpotifyLogo size={18} />
                {t("signInWithSpotify")}
              </a>
            )}
            {config.dev && (
              <button
                className="text-button large"
                onClick={() => {
                  setError(null);
                  api("/auth/dev-login", { method: "POST" }).then(onSignedIn, (e: Error) => setError(e.message));
                }}
              >
                {t("devSignIn")}
              </button>
            )}
          </>
        )}
        {error && <p className="error-text">{error}</p>}
      </div>
    </div>
  );
}
