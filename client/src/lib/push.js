// Browser side of schedule reminders: turning Web Push on/off for this device.
import axios from "axios";

export function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// VAPID public keys are base64url; the Push API wants raw bytes
function keyToBytes(base64url) {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

export async function enablePush(api, publicKey) {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    const err = new Error("permission");
    err.permission = permission;
    throw err;
  }
  const reg = await navigator.serviceWorker.ready;
  const subscription =
    (await reg.pushManager.getSubscription()) ||
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(publicKey) }));
  await axios.post(`${api}/push/subscribe`, { subscription: subscription.toJSON(), timezone: timezone() });
}

export async function disablePush(api) {
  const subscription = await currentSubscription();
  if (!subscription) return;
  await axios.delete(`${api}/push/subscribe`, { data: { endpoint: subscription.endpoint } });
  await subscription.unsubscribe();
}

export function saveLeadMinutes(api, leadMinutes) {
  return axios.put(`${api}/push/settings`, { lead_minutes: leadMinutes, timezone: timezone() });
}
