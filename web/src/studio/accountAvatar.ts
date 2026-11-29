const maxAvatarBytes = 256 * 1024;
const imageTypes = new Set(["image/gif", "image/jpeg", "image/png", "image/webp"]);
const avatarFields = new Set(["avatarUrl", "avatarURL", "avatar_url"]);

function avatarURL(raw: string): URL {
  if (raw.length > 2048) throw new Error("Invalid account avatar URL");
  const url = new URL(raw);
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443") ||
    !host.includes(".") ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.startsWith("[") ||
    /^\d+(?:\.\d+){3}$/.test(host)
  ) throw new Error("Invalid account avatar URL");
  return url;
}

function matchesAccountAvatar(value: unknown, accountURL: URL): boolean {
  if (typeof value !== "string") return false;
  let candidate: URL;
  try {
    candidate = new URL(value);
  } catch {
    return false;
  }
  if (candidate.origin !== accountURL.origin || candidate.pathname !== accountURL.pathname || candidate.username || candidate.password)
    return false;
  for (const [key, expected] of accountURL.searchParams)
    if (!candidate.searchParams.getAll(key).includes(expected)) return false;
  return true;
}

function containsURL(value: unknown, accountURL: URL): boolean {
  if (Array.isArray(value)) return value.some((item) => containsURL(item, accountURL));
  return value !== null && typeof value === "object" &&
    Object.entries(value).some(([key, item]) => avatarFields.has(key)
      ? matchesAccountAvatar(item, accountURL)
      : containsURL(item, accountURL));
}

function replaceURL(value: unknown, accountURL: URL, dataURL: string): unknown {
  if (Array.isArray(value)) return value.map((item) => replaceURL(item, accountURL, dataURL));
  if (value !== null && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
      avatarFields.has(key) && matchesAccountAvatar(item, accountURL)
        ? dataURL
        : replaceURL(item, accountURL, dataURL),
    ]));
  return value;
}

export async function fetchAccountAvatar(raw: string, signal: AbortSignal): Promise<string> {
  const url = avatarURL(raw);
  const response = await fetch(url, {
    mode: "cors",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
  });
  if (!response.ok) throw new Error("Account avatar unavailable");
  const mime = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() || "";
  if (!imageTypes.has(mime)) throw new Error("Unsupported account avatar image");
  const length = Number(response.headers.get("content-length"));
  if (length > maxAvatarBytes) throw new Error("Account avatar too large");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > maxAvatarBytes) throw new Error("Account avatar too large");
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 16384)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  return `data:${mime};base64,${btoa(binary)}`;
}

// Fetch only the URL in the selected plugin connection. Query responses may add
// cache parameters, but generated widget code cannot choose the network URL.
export async function localizeAccountAvatar<T extends { data: unknown }>(
  result: T,
  accountAvatarURL: string | undefined,
  signal: AbortSignal,
): Promise<T> {
  if (!accountAvatarURL) return result;
  try {
    const accountURL = avatarURL(accountAvatarURL);
    if (!containsURL(result.data, accountURL)) return result;
    const dataURL = await fetchAccountAvatar(accountAvatarURL, signal);
    return { ...result, data: replaceURL(result.data, accountURL, dataURL) };
  } catch (error) {
    if (signal.aborted) throw error;
    return result;
  }
}
