import { useEffect, useState } from "react";
import { getDossierText, type DossierEvent } from "../../api/dossiers";
import { Panel, Text, VStack } from "../../components/UI";

type Sample = { time: number; altitude?: number; speed?: number; lat?: number; lon?: number };

const CHART_WIDTH = 480;
const PROFILE_HEIGHT = 110;
const TRACK_HEIGHT = 200;

function parseCsvLine(line: string): string[] {
    const cells: string[] = [];
    let cell = "";
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
        const character = line[index];
        if (quoted) {
            if (character === "\"" && line[index + 1] === "\"") {
                cell += "\"";
                index += 1;
            } else if (character === "\"") {
                quoted = false;
            } else {
                cell += character;
            }
        } else if (character === "\"") {
            quoted = true;
        } else if (character === ",") {
            cells.push(cell);
            cell = "";
        } else {
            cell += character;
        }
    }
    cells.push(cell);
    return cells;
}

function parseTime(value: string | undefined): number | undefined {
    if (!value) return undefined;
    if (/^\d+(\.\d+)?$/.test(value)) {
        const numeric = Number(value);
        return numeric > 1e11 ? numeric : numeric * 1000;
    }
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? undefined : parsed;
}

function parseNumber(value: string | undefined): number | undefined {
    if (value === undefined || value.trim() === "") return undefined;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : undefined;
}

/** Recognises common flight-tracking column names (Flightradar24, ADS-B exports). */
function parseSamples(csv: string): Sample[] {
    const lines = csv.split(/\r?\n/).filter((line) => line.trim());
    const header = parseCsvLine(lines[0] ?? "").map((name) => name.trim().toLowerCase());
    const column = (...names: string[]) => names.map((name) => header.indexOf(name)).find((index) => index >= 0) ?? -1;
    const timeColumns = [column("utc"), column("timestamp"), column("time")].filter((index) => index >= 0);
    const altitude = column("altitude", "alt", "baro_altitude");
    const speed = column("speed", "ground_speed", "groundspeed", "velocity");
    const position = column("position");
    const latitude = column("latitude", "lat");
    const longitude = column("longitude", "lon", "lng");

    return lines.slice(1).flatMap((line) => {
        const cells = parseCsvLine(line);
        const time = timeColumns.map((index) => parseTime(cells[index])).find((value) => value !== undefined);
        if (time === undefined) return [];
        const [lat, lon] = position >= 0
            ? (cells[position] ?? "").split(",").map((value) => parseNumber(value))
            : [parseNumber(cells[latitude]), parseNumber(cells[longitude])];
        return [{ time, altitude: parseNumber(cells[altitude]), speed: parseNumber(cells[speed]), lat, lon }];
    });
}

const formatUtc = (time: number) => new Date(time).toISOString().slice(11, 19);

function polyline(points: [number, number][]): string {
    return points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
}

function ProfileChart({ samples, events }: { samples: Sample[]; events: DossierEvent[] }) {
    const start = samples[0].time;
    const span = Math.max(1, samples[samples.length - 1].time - start);
    const x = (time: number) => ((time - start) / span) * CHART_WIDTH;
    const series = (pick: (sample: Sample) => number | undefined) => {
        const values = samples.flatMap((sample) => {
            const value = pick(sample);
            return value === undefined ? [] : [[sample.time, value] as const];
        });
        const max = Math.max(1, ...values.map(([, value]) => value));
        return polyline(values.map(([time, value]) => [x(time), PROFILE_HEIGHT - 4 - (value / max) * (PROFILE_HEIGHT - 12)]));
    };
    const markers = events.flatMap((event) => {
        const time = event.time ? Date.parse(event.time.value) : Number.NaN;
        return time >= start && time <= start + span ? [{ event, position: x(time) }] : [];
    });

    return (
        <svg viewBox={`0 0 ${CHART_WIDTH} ${PROFILE_HEIGHT}`} width={CHART_WIDTH} height={PROFILE_HEIGHT} role="img" aria-label="Profil altitude et vitesse" className="block bg-black/60">
            {[0.25, 0.5, 0.75].map((ratio) => (
                <line key={ratio} x1={0} x2={CHART_WIDTH} y1={PROFILE_HEIGHT * ratio} y2={PROFILE_HEIGHT * ratio} stroke="rgba(255,255,255,0.08)" />
            ))}
            <polyline points={series((sample) => sample.altitude)} fill="none" stroke="white" strokeWidth={1.5} />
            <polyline points={series((sample) => sample.speed)} fill="none" stroke="rgb(253,224,71)" strokeWidth={1} strokeOpacity={0.8} />
            {markers.map(({ event, position }) => (
                <g key={event.id}>
                    <line x1={position} x2={position} y1={0} y2={PROFILE_HEIGHT} stroke="rgb(239,68,68)" strokeDasharray={event.time?.status === "verified" ? undefined : "3 3"} />
                    <text x={Math.min(position + 4, CHART_WIDTH - 80)} y={12} fill="rgb(239,68,68)" fontSize={10}>{event.label.toUpperCase()}</text>
                </g>
            ))}
        </svg>
    );
}

function TrackChart({ samples }: { samples: Sample[] }) {
    const located = samples.filter((sample): sample is Sample & { lat: number; lon: number } => sample.lat !== undefined && sample.lon !== undefined);
    if (located.length < 2) return null;
    const lats = located.map((sample) => sample.lat);
    const lons = located.map((sample) => sample.lon);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const cosLat = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
    const scale = Math.min(
        (CHART_WIDTH - 24) / Math.max(1e-6, (maxLon - minLon) * cosLat),
        (TRACK_HEIGHT - 24) / Math.max(1e-6, maxLat - minLat),
    );
    const project = (sample: { lat: number; lon: number }): [number, number] => [
        12 + (sample.lon - minLon) * cosLat * scale,
        TRACK_HEIGHT - 12 - (sample.lat - minLat) * scale,
    ];
    const [startX, startY] = project(located[0]);
    const [endX, endY] = project(located[located.length - 1]);

    return (
        <svg viewBox={`0 0 ${CHART_WIDTH} ${TRACK_HEIGHT}`} width={CHART_WIDTH} height={TRACK_HEIGHT} role="img" aria-label="Trace au sol" className="block bg-black/60">
            <polyline points={polyline(located.map(project))} fill="none" stroke="rgb(96,165,250)" strokeWidth={1.5} />
            <circle cx={startX} cy={startY} r={4} fill="white" />
            <circle cx={endX} cy={endY} r={5} fill="none" stroke="rgb(239,68,68)" strokeWidth={2} />
            <circle cx={endX} cy={endY} r={2} fill="rgb(239,68,68)" />
        </svg>
    );
}

type DatasetPanelProps = {
    dossierId: string;
    path: string;
    title: string;
    events: DossierEvent[];
    footer: string;
};

export default function DatasetPanel({ dossierId, path, title, events, footer }: DatasetPanelProps) {
    const [state, setState] = useState<{ samples?: Sample[]; error?: string }>({});

    useEffect(() => {
        const controller = new AbortController();
        getDossierText(dossierId, path, controller.signal)
            .then((csv) => setState({ samples: parseSamples(csv) }))
            .catch((error: unknown) => {
                if (!controller.signal.aborted) setState({ error: error instanceof Error ? error.message : String(error) });
            });
        return () => controller.abort();
    }, [dossierId, path]);

    const samples = state.samples;
    const last = samples?.[samples.length - 1];
    const max = (pick: (sample: Sample) => number | undefined) => Math.max(...(samples ?? []).map((sample) => pick(sample) ?? 0));

    return (
        <Panel
            title={{ label: { text: title, loading: !samples && !state.error } }}
            subtitle={{ label: { text: "DATASET" }, value: { text: path.toUpperCase(), intent: "secondary" } }}
            footer={footer}
            content={
                <div className="bg-black/30 backdrop-blur-sm" style={{ width: CHART_WIDTH }}>
                    {state.error && <Text element={{ label: { text: "DATA UNAVAILABLE", intent: "danger" }, value: { text: state.error, intent: "secondary" } }} />}
                    {samples && samples.length > 0 && last && (
                        <>
                            <VStack>
                                <Text element={{ label: { text: "POINTS:" }, value: { text: String(samples.length), intent: "secondary" } }} />
                                <Text element={{ label: { text: "WINDOW:" }, value: { text: `${formatUtc(samples[0].time)} → ${formatUtc(last.time)} UTC`, intent: "secondary" } }} />
                                <Text element={{ label: { text: "MAX ALTITUDE:" }, value: { text: String(max((sample) => sample.altitude)) } }} />
                                <Text element={{ label: { text: "MAX SPEED:", intent: "warning" }, value: { text: String(max((sample) => sample.speed)), intent: "warning" } }} />
                                {last.lat !== undefined && last.lon !== undefined && (
                                    <Text element={{ label: { text: "LAST POSITION:", status: "danger" }, value: { text: `${last.lat.toFixed(5)}, ${last.lon.toFixed(5)}`, intent: "danger" } }} />
                                )}
                            </VStack>
                            <div className="flex justify-between bg-white/10 px-2 py-0.5 text-xs uppercase text-white/60">
                                <span>Altitude <span className="text-white">━</span> · Speed <span className="text-yellow-300">━</span></span>
                                <span className="text-red-500">┆ events</span>
                            </div>
                            <ProfileChart samples={samples} events={events} />
                            <div className="bg-white/10 px-2 py-0.5 text-xs uppercase text-white/60">Ground track</div>
                            <TrackChart samples={samples} />
                        </>
                    )}
                    {samples?.length === 0 && <Text element={{ label: { text: "NO TIME SERIES DETECTED", intent: "warning" } }} />}
                </div>
            }
        />
    );
}
