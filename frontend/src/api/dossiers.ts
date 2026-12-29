// Dossiers are static folders (repository `samples/`) served under /dossiers by Vite, not backend API calls.
export const DOSSIERS_BASE_PATH = "/dossiers";

export type VerificationStatus = "verified" | "unverified" | "disputed" | "false" | (string & {});

export type Verification = {
    status: VerificationStatus;
    evidence?: unknown[];
};

export type DossierAttribute = {
    key: string;
    label: string;
    valueType: "string" | "integer" | "number" | "entity" | (string & {});
    value: string | number | boolean | null;
    status?: VerificationStatus;
};

export type DossierEntity = {
    id: string;
    type: "person" | "vehicle" | "organization" | "place" | (string & {});
    subtype?: string;
    label: string;
    imageResourceId?: string;
    identification?: Verification;
    attributes?: DossierAttribute[];
};

export type TimeSelector = { type: "time"; startMs: number; endMs?: number };

export type DossierEvidence = {
    resourceId: string;
    selector?: TimeSelector;
};

export type DossierEvent = {
    id: string;
    type: string;
    label: string;
    time?: {
        value: string;
        precision?: "second" | "minute" | "hour" | "day" | (string & {});
        status?: VerificationStatus;
    };
    entityIds?: string[];
    evidence?: DossierEvidence[];
};

export type TimeAnchor = {
    offsetMs: number;
    eventId: string;
    status?: VerificationStatus;
    uncertaintyMs?: number | null;
};

export type AudioParticipant = {
    id: string;
    entityId: string;
    role?: string;
    contextRole?: string;
    attribution?: Verification;
};

export type TranscriptSegment = {
    speakerId?: string;
    text: string;
    startMs?: number;
    endMs?: number;
};

export type DossierResource = {
    id: string;
    type: "image" | "audio" | "video" | "dataset" | (string & {});
    label?: string;
    coverResourceId?: string;
    file: { path: string; mediaType: string };
    subjectEntityIds?: string[];
    participants?: AudioParticipant[];
    markers?: { id: string; label: string; offsetMs: number }[];
    timeAnchors?: TimeAnchor[];
    transcript?: { language?: string; segments: TranscriptSegment[] };
};

export type DossierGroupItem = { type: "group" | "resource" | "entity"; id: string };

export type DossierGroup = {
    id: string;
    label: string;
    items: DossierGroupItem[];
};

export type Dossier = {
    schemaVersion: string;
    id: string;
    title: string;
    eventType?: "casuality event" | (string & {});
    /** pilotDeaths is included in deaths, not added to it. */
    casualties?: { deaths: number; pilotDeaths?: number };
    coverResourceId?: string;
    rootGroupIds: string[];
    entities: DossierEntity[];
    events: DossierEvent[];
    resources: DossierResource[];
    groups: DossierGroup[];
};

export function dossierBaseUrl(dossierId: string): string {
    return `${DOSSIERS_BASE_PATH}/${encodeURIComponent(dossierId)}`;
}

export function dossierFileUrl(dossierId: string, path: string): string {
    return `${dossierBaseUrl(dossierId)}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

async function fetchStatic(url: string, signal?: AbortSignal): Promise<Response> {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status} - ${url}`);
    return response;
}

export async function getDossier(dossierId: string, signal?: AbortSignal): Promise<Dossier> {
    const response = await fetchStatic(`${dossierBaseUrl(dossierId)}/content.json`, signal);
    const type = response.headers.get("content-type") ?? "";
    // The SPA fallback answers unknown paths with index.html.
    if (!type.includes("json")) throw new Error(`Case "${dossierId}" not found.`);
    return response.json() as Promise<Dossier>;
}

export async function getDossierText(dossierId: string, path: string, signal?: AbortSignal): Promise<string> {
    return (await fetchStatic(dossierFileUrl(dossierId, path), signal)).text();
}
