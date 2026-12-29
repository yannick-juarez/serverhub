import type { ReactNode } from "react";
import {
    dossierFileUrl,
    type Dossier,
    type DossierEntity,
    type DossierEvent,
    type DossierResource,
    type VerificationStatus,
} from "../../api/dossiers";
import { AudioPlayer, ImagePlayer, InlineTag, Panel, Text, VideoPlayer, VStack, type AudioAvatar } from "../../components/UI";
import DatasetPanel from "./DatasetPanel";

type Intent = "primary" | "warning" | "success" | "danger" | "disabled" | "info" | "blue" | "secondary";

/** Lookup tables plus a camera callback shared by every generated card. */
export type DossierContext = {
    dossier: Dossier;
    /** Folder name used in file URLs (may differ from dossier.id). */
    folder: string;
    entities: Map<string, DossierEntity>;
    resources: Map<string, DossierResource>;
    events: Map<string, DossierEvent>;
    /** Scene node id for each entity/resource/event id, filled while the tree is built. */
    nodeIds: Map<string, string>;
    focus: (nodeId: string) => void;
};

const UNKNOWN_AVATAR = `data:image/svg+xml;utf8,${encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 80 80'><rect width='80' height='80' fill='#ddd'/>"
    + "<circle cx='40' cy='27' r='14' fill='#888'/>"
    + "<path d='M14 74c0-17 10-28 26-28s26 11 26 28' fill='#888'/></svg>",
)}`;

function statusIntent(status?: VerificationStatus): Intent {
    switch (status) {
        case "verified": return "success";
        case "unverified": return "warning";
        case "disputed":
        case "false": return "danger";
        default: return "secondary";
    }
}

const upper = (text: string) => text.toUpperCase();

function formatOffset(ms: number): string {
    const total = Math.max(0, Math.round(ms / 1000));
    const minutes = Math.floor(total / 60);
    return `${String(minutes).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function formatEventTime(event: DossierEvent): string | undefined {
    if (!event.time) return undefined;
    const date = new Date(event.time.value);
    if (Number.isNaN(date.getTime())) return event.time.value;
    const iso = date.toISOString();
    const lengths: Record<string, number> = { day: 10, hour: 13, minute: 16 };
    const length = lengths[event.time.precision ?? ""] ?? 19;
    return `${iso.slice(0, length).replace("T", " ")} UTC`;
}

function resourceTitle(resource: DossierResource): string {
    return resource.label ?? resource.file.path;
}

function resourceFooter(resource: DossierResource, extra: string[] = []): string {
    return [...extra, `RESOURCE ID: [${upper(resource.id)}]`, `FILE: ${resource.file.path} · ${resource.file.mediaType}`].join("\n");
}

function subjectsLine(resource: DossierResource, context: DossierContext): string[] {
    const labels = (resource.subjectEntityIds ?? []).map((id) => context.entities.get(id)?.label ?? id);
    return labels.length ? [`SUBJECT: ${labels.map(upper).join(", ")}`] : [];
}

function anchorLines(resource: DossierResource, context: DossierContext): string[] {
    return (resource.timeAnchors ?? []).map((anchor) => {
        const event = context.events.get(anchor.eventId);
        const uncertainty = anchor.uncertaintyMs ? ` ±${formatOffset(anchor.uncertaintyMs)}` : "";
        return `T+${formatOffset(anchor.offsetMs)}${uncertainty} → ${upper(event?.label ?? anchor.eventId)} [${upper(anchor.status ?? "unknown")}]`;
    });
}

function FocusLink({ target, context, children }: { target: string; context: DossierContext; children: ReactNode }) {
    const nodeId = context.nodeIds.get(target);
    if (!nodeId) return <>{children}</>;
    return (
        <button
            type="button"
            onClick={() => context.focus(nodeId)}
            className="text-left underline decoration-white/30 underline-offset-2 hover:text-yellow-300 focus-visible:outline focus-visible:outline-white"
        >
            {children}
        </button>
    );
}

export function CoverCard({ context }: { context: DossierContext }) {
    const { dossier } = context;
    const cover = dossier.coverResourceId ? context.resources.get(dossier.coverResourceId) : undefined;
    const counts: [string, number][] = [
        ["ENTITIES", dossier.entities.length],
        ["EVENTS", dossier.events.length],
        ["RESOURCES", dossier.resources.length],
    ];
    const deathToll = dossier.casualties
        ? `${dossier.casualties.deaths} DEAD${dossier.casualties.pilotDeaths !== undefined
            ? ` (INCLUDING ${dossier.casualties.pilotDeaths} PILOT${dossier.casualties.pilotDeaths === 1 ? "" : "S"})`
            : ""}`
        : undefined;
    return (
        <div className="flex items-start gap-2">
            <Panel
                title={{ label: { text: dossier.title, status: "danger" } }}
                subtitle={{ label: { text: "CASE:" }, value: { text: upper(dossier.id), intent: "secondary" } }}
                footer={`SCHEMA VERSION: ${dossier.schemaVersion}\nCONTENT ID: [${upper(dossier.id)}]`}
                content={
                    <div className="w-[504px] bg-black/30 backdrop-blur-sm">
                        {cover && <img src={dossierFileUrl(context.folder, cover.file.path)} alt={resourceTitle(cover)} className="block h-auto w-full" />}
                        <VStack>
                            {deathToll && (
                                <Text element={{
                                    label: { text: "DEATH TOLL:" },
                                    value: { text: deathToll, intent: "danger" },
                                }} />
                            )}
                            {counts.map(([label, value]) => (
                                <Text key={label} element={{ label: { text: `${label}:` }, value: { text: String(value), intent: "secondary" } }} />
                            ))}
                        </VStack>
                    </div>
                }
            />
            {dossier.eventType && (
                <div className="mt-2 shrink-0 whitespace-nowrap">
                    <InlineTag content={{
                        text: upper(dossier.eventType),
                        intent: dossier.eventType === "casuality event" ? "danger" : "secondary",
                    }} />
                </div>
            )}
        </div>
    );
}

export function EntityCard({ entity, context }: { entity: DossierEntity; context: DossierContext }) {
    const image = entity.imageResourceId ? context.resources.get(entity.imageResourceId) : undefined;
    const identification = entity.identification?.status;
    const references = context.dossier.resources.filter((resource) =>
        resource.subjectEntityIds?.includes(entity.id)
        || resource.participants?.some((participant) => participant.entityId === entity.id),
    );
    const attributeValue = (value: string | number | boolean | null, type: string) =>
        type === "entity" && typeof value === "string" ? context.entities.get(value)?.label ?? value : String(value ?? "—");

    return (
        <Panel
            title={{ label: { text: entity.label, status: identification ? statusIntent(identification) : "secondary" } }}
            subtitle={{
                label: { text: upper([entity.type, entity.subtype].filter(Boolean).join(" · ")) },
                value: identification ? { text: `ID ${upper(identification)}`, intent: statusIntent(identification) } : undefined,
            }}
            footer={`ENTITY ID: [${upper(entity.id)}]`}
            content={
                <div className="flex w-[420px] gap-2 bg-black/30 p-2 backdrop-blur-sm">
                    {image
                        ? <img src={dossierFileUrl(context.folder, image.file.path)} alt={entity.label} className="h-32 w-32 shrink-0 object-cover ring-1 ring-white/40" />
                        : <img src={UNKNOWN_AVATAR} alt="" className="h-32 w-32 shrink-0 ring-1 ring-white/40" />}
                    <div className="flex min-w-0 flex-col gap-1 text-sm uppercase">
                        {entity.attributes?.map((attribute) => (
                            <Text key={attribute.key} element={{
                                label: { text: `${attribute.label}:`, intent: "secondary" },
                                value: { text: attributeValue(attribute.value, attribute.valueType), intent: attribute.status ? statusIntent(attribute.status) : "info" },
                            }} />
                        ))}
                        {references.length > 0 && <div className="px-2 text-xs text-white/60">Appears in</div>}
                        {references.map((resource) => (
                            <div key={resource.id} className="px-2 text-xs text-white">
                                <FocusLink target={resource.id} context={context}>{upper(resource.type)} · {resourceTitle(resource)}</FocusLink>
                            </div>
                        ))}
                    </div>
                </div>
            }
        />
    );
}

function ImageCard({ resource, context }: { resource: DossierResource; context: DossierContext }) {
    return (
        <ImagePlayer
            src={dossierFileUrl(context.folder, resource.file.path)}
            alt={resourceTitle(resource)}
            footer={resourceFooter(resource, [upper(resourceTitle(resource)), ...subjectsLine(resource, context)])}
        />
    );
}

function VideoCard({ resource, context }: { resource: DossierResource; context: DossierContext }) {
    return (
        <div className="w-[504px]">
            <VideoPlayer
                src={dossierFileUrl(context.folder, resource.file.path)}
                footer={resourceFooter(resource, [upper(resourceTitle(resource)), ...anchorLines(resource, context), ...subjectsLine(resource, context)])}
            />
        </div>
    );
}

function AudioCard({ resource, context }: { resource: DossierResource; context: DossierContext }) {
    const participants = (resource.participants ?? []).map((participant) => {
        const entity = context.entities.get(participant.entityId);
        const image = entity?.imageResourceId ? context.resources.get(entity.imageResourceId) : undefined;
        return {
            participant,
            entity,
            name: upper(participant.contextRole ?? entity?.label ?? participant.id),
            avatar: {
                src: image ? dossierFileUrl(context.folder, image.file.path) : UNKNOWN_AVATAR,
                alt: entity?.label ?? participant.id,
            } satisfies AudioAvatar,
        };
    });
    const segments = (resource.transcript?.segments ?? []).filter((segment) => segment.text.trim());
    const transcription = segments.reduce<string[]>((turns, segment, index) => {
        const text = segment.text.trim();
        if (index > 0 && segment.speakerId === segments[index - 1].speakerId) {
            turns[turns.length - 1] += ` ${text}`;
        } else {
            turns.push(text);
        }
        return turns;
    }, []);
    const avatars = participants.length >= 2
        ? [participants[0].avatar, participants[1].avatar] as const
        : participants.length === 1 ? [participants[0].avatar] as const : undefined;

    return (
        <div className="flex flex-col items-start">
            <AudioPlayer
                src={dossierFileUrl(context.folder, resource.file.path)}
                title={{ label: { text: resourceTitle(resource) } }}
                subtitle={{
                    label: { text: "SPEAKERS:" },
                    value: { text: participants.map((entry) => entry.name).join(" / ") || "UNKNOWN", intent: "secondary" },
                }}
                avatars={avatars}
                showWaveform
                transcription={transcription.length ? {
                    text: transcription,
                    label: `TRANSCRIPTION · ${upper(resource.transcript?.language ?? "")}`,
                    lang: resource.transcript?.language,
                } : undefined}
                footer={resourceFooter(resource, anchorLines(resource, context))}
            />
        </div>
    );
}

function DatasetCard({ resource, context }: { resource: DossierResource; context: DossierContext }) {
    const cover = resource.coverResourceId ? context.resources.get(resource.coverResourceId) : undefined;
    return (
        <div className="flex flex-col items-start">
            <DatasetPanel
                dossierId={context.folder}
                path={resource.file.path}
                title={resourceTitle(resource)}
                events={context.dossier.events}
                footer={resourceFooter(resource, subjectsLine(resource, context))}
            />
            {cover && (
                <div className="px-2 text-[10px] uppercase text-white/60">
                    Cover: <FocusLink target={cover.id} context={context}>{resourceTitle(cover)}</FocusLink>
                </div>
            )}
        </div>
    );
}

function GenericResourceCard({ resource, context }: { resource: DossierResource; context: DossierContext }) {
    return (
        <Panel
            title={{ label: { text: resourceTitle(resource) } }}
            subtitle={{ label: { text: upper(resource.type) } }}
            footer={resourceFooter(resource)}
            content={
                <VStack>
                    <a href={dossierFileUrl(context.folder, resource.file.path)} target="_blank" rel="noreferrer" className="px-2 text-sm underline">
                        Open file
                    </a>
                </VStack>
            }
        />
    );
}

export function ResourceCard({ resource, context }: { resource: DossierResource; context: DossierContext }) {
    switch (resource.type) {
        case "image": return <ImageCard resource={resource} context={context} />;
        case "video": return <VideoCard resource={resource} context={context} />;
        case "audio": return <AudioCard resource={resource} context={context} />;
        case "dataset": return <DatasetCard resource={resource} context={context} />;
        default: return <GenericResourceCard resource={resource} context={context} />;
    }
}

export function EventCard({ event, context }: { event: DossierEvent; context: DossierContext }) {
    const status = event.time?.status;
    return (
        <Panel
            title={{ label: { text: event.label, status: "danger", intent: "danger" } }}
            subtitle={{ label: { text: "TIME:" }, value: { text: formatEventTime(event) ?? "UNKNOWN", intent: statusIntent(status) } }}
            footer={`EVENT ID: [${upper(event.id)}]\nTYPE: ${upper(event.type)}`}
            content={
                <div className="w-[380px] bg-black/30 backdrop-blur-sm">
                    <VStack>
                        <Text element={{ label: { text: "STATUS:", status: statusIntent(status) }, value: { text: upper(status ?? "unknown"), intent: statusIntent(status) } }} />
                        {event.time?.precision && <Text element={{ label: { text: "PRECISION:" }, value: { text: upper(event.time.precision), intent: "secondary" } }} />}
                    </VStack>
                    {(event.entityIds?.length ?? 0) > 0 && (
                        <>
                            <div className="bg-white/10 px-2 py-0.5 text-xs uppercase text-white/60">Involved</div>
                            <ul className="bg-black/80 py-1 text-sm uppercase">
                                {event.entityIds?.map((id) => (
                                    <li key={id} className="px-2">
                                        <FocusLink target={id} context={context}>{context.entities.get(id)?.label ?? id}</FocusLink>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                    {(event.evidence?.length ?? 0) > 0 && (
                        <>
                            <div className="bg-white/10 px-2 py-0.5 text-xs uppercase text-white/60">Evidence</div>
                            <ul className="bg-black/80 py-1 text-sm uppercase">
                                {event.evidence?.map((evidence, index) => {
                                    const resource = context.resources.get(evidence.resourceId);
                                    return (
                                        <li key={`${evidence.resourceId}-${index}`} className="flex justify-between gap-4 px-2">
                                            <FocusLink target={evidence.resourceId} context={context}>
                                                {resource ? resourceTitle(resource) : evidence.resourceId}
                                            </FocusLink>
                                            {evidence.selector?.type === "time" && (
                                                <span className="text-yellow-300">T+{formatOffset(evidence.selector.startMs)}</span>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </>
                    )}
                </div>
            }
        />
    );
}
