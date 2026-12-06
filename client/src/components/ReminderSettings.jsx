import { useState, useEffect } from "react";
import axios from "axios";
import { pushSupported, currentSubscription, enablePush, disablePush, saveLeadMinutes } from "../lib/push";

function leadLabel(minutes) {
  return minutes === 0 ? "At start" : `${minutes} min`;
}

function ReminderSettings({ api, offline, onClose }) {
  const [settings, setSettings] = useState(null); // { lead_minutes, lead_choices, public_key }
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const supported = pushSupported();
  const blocked = supported && Notification.permission === "denied";

  useEffect(() => {
    axios.get(`${api}/push/settings`)
      .then((res) => setSettings(res.data))
      .catch(() => setError("Couldn't load your reminder settings."));
    currentSubscription().then((sub) => setSubscribed(!!sub)).catch(() => {});
  }, [api]);

  // Close on Escape
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const run = async (action, success) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      if (success) setMessage(success);
    } catch (err) {
      if (err.permission === "denied") setError("Notifications are blocked. Allow them for this site in your browser settings, then try again.");
      else if (err.permission) setError("Reminders need permission to show notifications.");
      else if (err.offline) setError("You're offline. Connect to the internet and try again.");
      else setError(err.response?.data?.error || "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const turnOn = () => run(async () => {
    await enablePush(api, settings.public_key);
    setSubscribed(true);
  }, "Reminders are on for this device.");

  const turnOff = () => run(async () => {
    await disablePush(api);
    setSubscribed(false);
  }, "Reminders are off for this device.");

  const changeLead = (minutes) => run(async () => {
    await saveLeadMinutes(api, minutes);
    setSettings((s) => ({ ...s, lead_minutes: minutes }));
  });

  const sendTest = () => run(async () => {
    await axios.post(`${api}/push/test`);
  }, "Test reminder sent. It should appear in a few seconds.");

  return (
    <div className="delete-dialog-overlay" onClick={onClose}>
      <div className="delete-dialog reminder-dialog" role="dialog" aria-labelledby="reminder-title" onClick={(e) => e.stopPropagation()}>
        <div className="reminder-header">
          <h2 id="reminder-title" className="reminder-title">Reminders</h2>
          <button className="block-action-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <p className="reminder-text">
          Get a notification before each block of your saved schedule. Breaks and finished
          blocks are skipped, and you can mute any block with its bell.
        </p>

        {!supported ? (
          <p className="reminder-note">
            This browser can't show notifications. On Android, open the app in Chrome
            (or install it to your home screen).
          </p>
        ) : !settings ? (
          !error && <p className="reminder-note">Loading…</p>
        ) : (
          <>
            <div className="reminder-row">
              <span className={`reminder-status ${subscribed ? "on" : ""}`}>
                {subscribed ? "On for this device" : "Off for this device"}
              </span>
              {subscribed ? (
                <button className="action-btn" onClick={turnOff} disabled={busy || offline}>Turn off</button>
              ) : (
                <button className="action-btn primary" onClick={turnOn} disabled={busy || offline || blocked || !settings.public_key}>
                  Turn on
                </button>
              )}
            </div>

            {blocked && !subscribed && (
              <p className="reminder-note">
                Notifications are blocked for this site. Allow them in your browser's site settings to turn reminders on.
              </p>
            )}

            <div className="reminder-field">
              <span className="reminder-label">Remind me</span>
              <div className="reminder-choices" role="radiogroup" aria-label="How long before a block">
                {settings.lead_choices.map((m) => (
                  <button
                    key={m}
                    role="radio"
                    aria-checked={settings.lead_minutes === m}
                    className={`reminder-choice ${settings.lead_minutes === m ? "selected" : ""}`}
                    onClick={() => changeLead(m)}
                    disabled={busy || offline}
                  >
                    {leadLabel(m)}
                  </button>
                ))}
              </div>
              <span className="reminder-hint">
                {settings.lead_minutes === 0 ? "when each block starts" : "before each block starts"}
              </span>
            </div>

            {subscribed && (
              <button className="action-btn reminder-test" onClick={sendTest} disabled={busy || offline}>
                Send a test reminder
              </button>
            )}
          </>
        )}

        {message && <p className="reminder-message">{message}</p>}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}

export default ReminderSettings;
