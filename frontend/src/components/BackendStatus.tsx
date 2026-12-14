import { useEffect, useRef, useState } from "react";
import { checkBackendHealth } from "../api";

type BackendState = "checking" | "online" | "unavailable" | "waking";

const REQUEST_TIMEOUT_MS = 9000;
const WAKE_TIMEOUT_MS = 120000;
const RETRY_DELAY_MS = 3500;

async function checkWithTimeout(timeoutMs: number, parentSignal?: AbortSignal): Promise<void> {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort();
  if (parentSignal?.aborted) {
    controller.abort();
  } else {
    parentSignal?.addEventListener("abort", abortFromParent, { once: true });
  }
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    await checkBackendHealth(controller.signal);
  } finally {
    window.clearTimeout(timeout);
    parentSignal?.removeEventListener("abort", abortFromParent);
  }
}

function waitForRetry(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let timer = 0;
    const finish = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    timer = window.setTimeout(finish, delayMs);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}

export default function BackendStatus() {
  const [status, setStatus] = useState<BackendState>("checking");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const wakeControllerRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef(false);

  useEffect(() => {
    let isActive = true;
    const controller = new AbortController();
    isMountedRef.current = true;
    checkWithTimeout(REQUEST_TIMEOUT_MS, controller.signal)
      .then(() => {
        if (isActive) setStatus("online");
      })
      .catch(() => {
        if (isActive) setStatus("unavailable");
      });

    return () => {
      isActive = false;
      isMountedRef.current = false;
      controller.abort();
      wakeControllerRef.current?.abort();
    };
  }, []);

  async function wakeBackend() {
    const controller = new AbortController();
    const startedAt = Date.now();
    wakeControllerRef.current = controller;
    setStatus("waking");
    setElapsedSeconds(0);
    const elapsedTimer = window.setInterval(() => {
      if (isMountedRef.current) {
        setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
      }
    }, 1000);

    try {
      while (Date.now() - startedAt < WAKE_TIMEOUT_MS && !controller.signal.aborted) {
        try {
          await checkWithTimeout(REQUEST_TIMEOUT_MS, controller.signal);
          if (isMountedRef.current) setStatus("online");
          return;
        } catch {
          if (controller.signal.aborted) break;
        }
        await waitForRetry(RETRY_DELAY_MS, controller.signal);
      }
      if (!controller.signal.aborted && isMountedRef.current) {
        setStatus("unavailable");
      }
    } finally {
      window.clearInterval(elapsedTimer);
      if (wakeControllerRef.current === controller) {
        wakeControllerRef.current = null;
      }
    }
  }

  const label = {
    checking: "Checking backend",
    online: "Backend ready",
    unavailable: "Backend unavailable",
    waking: "Waking backend",
  }[status];

  return (
    <div
      className={`backend-indicator backend-${status}`}
      title="This checks Django availability. Routing, geocoding, and forecast providers are checked when used."
    >
      <span className="backend-dot" aria-hidden="true" />
      <span className="backend-label" role="status" aria-live="polite">{label}</span>
      {status === "waking" && <span className="backend-elapsed" aria-hidden="true">{elapsedSeconds}s</span>}
      {(status === "unavailable" || status === "online") && (
        <button
          className="backend-wake"
          type="button"
          aria-label={status === "online" ? "Check backend availability" : "Wake backend"}
          title={status === "online"
            ? "Check the backend again; free-tier services may sleep after inactivity."
            : "Free-tier services may take up to two minutes to wake."}
          onClick={wakeBackend}
        >
          {status === "online" ? "Check" : "Wake backend"}
        </button>
      )}
      {status === "waking" && <span className="backend-wait-note">Waiting for the server…</span>}
    </div>
  );
}
