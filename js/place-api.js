export function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException("The place search was cancelled.", "AbortError");
  }
}

function wait(milliseconds, signal) {
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timeoutId);
      reject(new DOMException("The place search was cancelled.", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function createRateLimitedRequest(minimumGapMs) {
  let queue = Promise.resolve();
  let lastStartedAt = 0;

  return function schedule(task, signal) {
    const run = async () => {
      const delay = Math.max(0, minimumGapMs - (Date.now() - lastStartedAt));
      if (delay) {
        await wait(delay, signal);
      }
      throwIfAborted(signal);
      lastStartedAt = Date.now();
      return task();
    };
    const request = queue.then(run, run);
    queue = request.then(() => undefined, () => undefined);
    return request;
  };
}

export async function fetchSourceJson(url, {
  serviceName,
  signal,
  timeoutMs = 20000,
  maxAttempts = 2,
  headers = {},
} = {}) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    throwIfAborted(signal);
    const controller = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const forwardAbort = () => controller.abort();
    signal?.addEventListener("abort", forwardAbort, { once: true });

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers,
        referrerPolicy: "origin",
      });
      if (!response.ok) {
        const error = new Error(`${serviceName} request failed (HTTP ${response.status}).`);
        error.retryable = [408, 429, 500, 502, 503, 504].includes(response.status);
        const retryAfter = Number(response.headers.get("retry-after"));
        error.retryAfterMs = Number.isFinite(retryAfter) ? retryAfter * 1000 : 0;
        throw error;
      }

      const contentType = response.headers.get("content-type") || "";
      if (!/^application\/(?:json|[\w.-]+\+json)(?:\s*;|$)/i.test(contentType)) {
        throw new Error(`${serviceName} returned an unexpected response type.`);
      }
      let data;
      try {
        data = await response.json();
      } catch {
        throw new Error(`${serviceName} returned invalid JSON.`);
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error(`${serviceName} returned an unexpected response format.`);
      }
      if (data.error) {
        const message = typeof data.error.info === "string"
          ? data.error.info
          : typeof data.error.message === "string"
            ? data.error.message
            : "The API reported an error.";
        const error = new Error(`${serviceName}: ${message}`);
        error.retryable = ["ratelimited", "maxlag", "readonly"].includes(data.error.code);
        throw error;
      }
      return data;
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      if (timedOut) {
        error.retryable = true;
      } else if (error.name === "AbortError") {
        throw error;
      }
      const finalAttempt = attempt === maxAttempts - 1;
      const retryable = error.retryable || timedOut || error instanceof TypeError;
      if (finalAttempt || !retryable) {
        if (timedOut) {
          throw new Error(`${serviceName} request timed out.`);
        }
        throw error;
      }
      await wait(Math.max(error.retryAfterMs || 0, 500 * (2 ** attempt)), signal);
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener("abort", forwardAbort);
    }
  }
  throw new Error(`${serviceName} request failed.`);
}
