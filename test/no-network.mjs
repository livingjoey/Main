// Loaded into the hub while it is under test (node --import): the hub may talk to this computer only.
// Weather, Watchtower, push services and Claude are never contacted from a test run.
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  let host = "";
  try {
    host = new URL(typeof input === "string" ? input : input?.url ?? String(input)).hostname;
  } catch {}
  if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return real(input, init);
  return Promise.reject(new Error(`test run: no outside network (${host || "unknown host"})`));
};
