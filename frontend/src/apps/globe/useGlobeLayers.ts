import { useEffect, useRef, useState } from "react";
import { fetchGraphLayer, type GraphLayerSource } from "../../api/graphs";
import { decodeLayer, type GlobeLayer } from "./layers";

export const layerSourceKey = (source: GraphLayerSource) => `${source.graphId}:${source.nodeId}`;

export type LayerState = { layer?: GlobeLayer; error?: string; warnings?: string[] };

/** Loads the visible Globe layers, each once until the source list is refreshed. Hidden ones keep what they loaded. */
export function useGlobeLayers(sources: GraphLayerSource[], visible: string[]): Record<string, LayerState> {
  const [states, setStates] = useState<Record<string, LayerState>>({});
  const requests = useRef(new Map<string, AbortController>());

  // A refreshed source list may carry new data.
  useEffect(() => {
    const running = requests.current;
    return () => { for (const request of running.values()) request.abort(); running.clear(); };
  }, [sources]);

  useEffect(() => {
    for (const source of sources) {
      const key = layerSourceKey(source);
      if (!visible.includes(key) || requests.current.has(key)) continue;
      const controller = new AbortController();
      requests.current.set(key, controller);
      fetchGraphLayer(source.graphId, source.nodeId, controller.signal).then((data) => {
        if (controller.signal.aborted) return;
        setStates((previous) => ({ ...previous, [key]: { layer: decodeLayer(data), warnings: data.warnings } }));
      }).catch((error: unknown) => {
        if (controller.signal.aborted) return;
        // Showing it again tries again.
        requests.current.delete(key);
        setStates((previous) => ({ ...previous, [key]: { ...previous[key], error: error instanceof Error ? error.message : "Unable to load this layer." } }));
      });
    }
  }, [sources, visible]);

  return states;
}
