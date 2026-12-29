import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useParams } from "react-router-dom";
import { getDossier, type Dossier } from "../api/dossiers";
import type { SceneController } from "../components/UI/TreeScene3D";
import { buildDossierTree } from "./viewer/dossierTree";

const TreeScene3D = lazy(() => import("../components/UI/TreeScene3D"));

const DEFAULT_DOSSIER = "crash";
const BACKGROUND: CSSProperties = {
    backgroundColor: "#0b0f17",
    backgroundImage: "none",
};

export default function Viewer() {
    const { dossierId = DEFAULT_DOSSIER } = useParams<{ dossierId: string }>();
    const [state, setState] = useState<{ id: string; dossier?: Dossier; error?: string }>({ id: dossierId });
    const controllerRef = useRef<SceneController | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        setState({ id: dossierId });
        getDossier(dossierId, controller.signal)
            .then((dossier) => setState({ id: dossierId, dossier }))
            .catch((error: unknown) => {
                if (!controller.signal.aborted) setState({ id: dossierId, error: error instanceof Error ? error.message : String(error) });
            });
        return () => controller.abort();
    }, [dossierId]);

    const dossier = state.id === dossierId ? state.dossier : undefined;
    const tree = useMemo(
        () => dossier ? buildDossierTree(dossier, dossierId, (nodeId) => controllerRef.current?.focus(nodeId)) : null,
        [dossier, dossierId],
    );

    return (
        <div className="futura fixed inset-0 z-[60]" style={BACKGROUND}>
            {!dossier && !state.error && <p role="status" className="p-24">Loading case...</p>}
            {state.error && (
                <p role="alert" className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-black/90 px-4 py-2 text-sm uppercase text-red-500">
                    {state.error}
                </p>
            )}
            {tree && (
                <Suspense fallback={<p role="status" className="p-24">Loading 3D scene...</p>}>
                    <TreeScene3D tree={tree} backgroundStyle={BACKGROUND} ariaLabel={`Case ${dossier?.title ?? dossierId}`} controllerRef={controllerRef} />
                </Suspense>
            )}
        </div>
    );
}
