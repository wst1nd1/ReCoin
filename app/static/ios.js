"use strict";

const params = new URLSearchParams(location.search);
const tag = (params.get("utm_source") || "").toLowerCase();
const source = /^[a-z0-9_-]{1,40}$/.test(tag) ? tag : "direct";

function visitorId() {
  if (!globalThis.crypto?.randomUUID) return null;
  try {
    const saved = sessionStorage.getItem("recoin-ios-visitor");
    if (saved) return saved;
    const id = crypto.randomUUID();
    sessionStorage.setItem("recoin-ios-visitor", id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

const visitor = visitorId();

function recordVisit() {
  if (!visitor) return;
  fetch("/api/ios/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ visitor, source, event: "visit" }),
    keepalive: true,
  }).catch(() => {});
}

const form = document.getElementById("launch-form");
const submitButton = form.querySelector("button");
const launchStatus = document.getElementById("launch-status");
const launchError = document.getElementById("launch-error");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  submitButton.disabled = true;
  submitButton.textContent = "Joining…";
  launchStatus.hidden = true;
  launchError.hidden = true;
  try {
    const fields = new FormData(form);
    const response = await fetch("/api/ios/waitlist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: fields.get("email"), consent: fields.has("consent"), source }),
    });
    if (response.status === 422) {
      launchError.textContent = "Enter a valid email address and check the consent box.";
      launchError.hidden = false;
      return;
    }
    if (!response.ok) throw new Error("Waitlist request failed");
    form.reset();
    launchStatus.textContent = "You’re on the list. We’ll email you when ReCoin for iPhone is available.";
    launchStatus.hidden = false;
  } catch {
    launchError.textContent = "We couldn’t save your signup. Please try again.";
    launchError.hidden = false;
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Join the waitlist";
  }
});

recordVisit();
