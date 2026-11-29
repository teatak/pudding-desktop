import { remoteAuthorization, remoteModels as modelMetadata, remotePairingClaim } from "@/contracts/api";
import { z } from "zod";
import { REMOTE_PROTOCOL, remotePath } from "./protocol";
export const remoteConfig = z.object({
  desktopID: z.string(), mode: z.enum(["lan", "relay"]), protocol: z.number().int().positive(),
  compatibleProtocols: z.array(z.number().int().positive()).nonempty().optional(),
  authorizationPolicy: z.number().int().nonnegative().optional(),
}).refine(value => !value.compatibleProtocols || value.compatibleProtocols.includes(value.protocol), "Invalid protocol declaration");
export const remoteIdentity = remoteAuthorization;
export const remoteModels = modelMetadata;
export class RemoteProtocolError extends Error {
  constructor(public desktopProtocol: number, public pageProtocol = REMOTE_PROTOCOL) { super("remote_protocol_mismatch"); }
}
export function validateRemoteCompatibility(payload: unknown) {
  const config = remoteConfig.parse(payload);
  // Existing protocol-3 gateways did not advertise a compatibility list.
  // Their declared major remains authoritative; newer gateways may explicitly
  // preserve this client contract while advancing their own major.
  if (!(config.compatibleProtocols || [config.protocol]).includes(REMOTE_PROTOCOL)) throw new RemoteProtocolError(config.protocol);
  return config;
}
export class RemoteError extends Error { constructor(public status: number, message: string) { super(message); } }
export async function remoteRequest<T>(desktopID: string, path: string, schema: z.ZodType<T>, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(remotePath(desktopID, `/remote${path}`), {
    credentials: "same-origin", signal,
    ...(body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new RemoteError(response.status, typeof payload.detail === "string" ? payload.detail : typeof payload.error === "string" ? payload.error : response.statusText);
  }
  const payload = await response.json();
  if (path === "/config") validateRemoteCompatibility(payload);
  return schema.parse(payload);
}
export function requestPairing(desktopID: string, code: string, deviceName: string) {
  return remoteRequest(desktopID, "/pairings/request", remotePairingClaim.pick({ device: true }), { code, deviceName });
}
export function logoutRemote(desktopID: string) { return remoteRequest(desktopID, "/logout", z.object({ status: z.literal("signed_out") }), {}); }
