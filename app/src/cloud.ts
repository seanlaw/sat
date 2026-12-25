// The database, Cloud Firestore, through its plain web interface. See firestore.rules for who may do what.
import { idToken, type Account } from "./account";
import { FIREBASE } from "./firebase";

/** The account is not on the list of approved ones. */
export class NotApproved extends Error {}
/** The document changed since it was read. */
export class Conflict extends Error {}

export interface Document {
  id: string;
  fields: Record<string, string>;
  /** When it last changed, for noticing that another device saved in between. */
  version: string;
}

interface RawDocument {
  name: string;
  fields?: Record<string, { stringValue: string }>;
  updateTime: string;
}

const parse = (raw: RawDocument): Document => ({
  id: decodeURIComponent(raw.name.split("/").pop()!),
  fields: Object.fromEntries(Object.entries(raw.fields ?? {}).map(([k, v]) => [k, v.stringValue])),
  version: raw.updateTime,
});

async function request(account: Account, path: string, init: RequestInit = {}) {
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE.projectId}/databases/(default)/documents/${path}`;
  const reply = await fetch(url, { ...init, headers: { Authorization: `Bearer ${await idToken(account)}` } });
  if (reply.ok) return reply.json();
  if (reply.status === 404) return null;
  if (reply.status === 403) throw new NotApproved();
  const status = (await reply.json().catch(() => null))?.error?.status;
  if (reply.status === 409 || status === "FAILED_PRECONDITION") throw new Conflict();
  throw new Error(`The database answered ${reply.status}`);
}

export async function read(account: Account, path: string): Promise<Document | null> {
  const raw = await request(account, path);
  return raw && parse(raw);
}

export async function list(account: Account, collection: string): Promise<Document[]> {
  const all: Document[] = [];
  let page = "";
  do {
    const reply = await request(account, `${collection}?pageSize=100${page && `&pageToken=${encodeURIComponent(page)}`}`);
    all.push(...((reply?.documents ?? []) as RawDocument[]).map(parse));
    page = reply?.nextPageToken ?? "";
  } while (page);
  return all;
}

/** Replaces a document. With a version (null: it should not exist yet), only if nobody else changed it. */
export async function write(account: Account, path: string, fields: Record<string, string>, version?: string | null) {
  const condition =
    version === undefined
      ? ""
      : version === null
        ? "?currentDocument.exists=false"
        : `?currentDocument.updateTime=${encodeURIComponent(version)}`;
  const body = { fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { stringValue: v }])) };
  const raw = await request(account, path + condition, { method: "PATCH", body: JSON.stringify(body) });
  if (!raw) throw new Conflict(); // deleted in between
  return parse(raw);
}

export const remove = (account: Account, path: string) => request(account, path, { method: "DELETE" });
