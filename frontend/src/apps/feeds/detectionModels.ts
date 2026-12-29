import type { DetectionModel } from './detection';

type ModelPhase = 'checking' | 'available' | 'downloading' | 'saving' | 'downloaded' | 'error';
export type ModelStatus = { phase: ModelPhase; progress?: number; bytes?: number; error?: string };
export const MODELS: Record<DetectionModel, { name: string; prefix: string; estimatedBytes: number }> = {
  lite_mobilenet_v2: { name: 'COCO-SSD Lite MobileNet v2', prefix: 'ssdlite_mobilenet_v2', estimatedBytes: 18_561_843 },
  mobilenet_v1: { name: 'COCO-SSD MobileNet v1', prefix: 'ssd_mobilenet_v1', estimatedBytes: 27_615_787 },
  mobilenet_v2: { name: 'COCO-SSD MobileNet v2', prefix: 'ssd_mobilenet_v2', estimatedBytes: 67_771_262 },
};
const keys = Object.keys(MODELS) as DetectionModel[];
const storageUrl = (model: DetectionModel) => `indexeddb://serverhub-feed-detection-${model}`;
const sourceUrl = (model: DetectionModel) => `https://storage.googleapis.com/tfjs-models/savedmodel/${MODELS[model].prefix}/model.json`;
let statuses: Record<DetectionModel, ModelStatus> = {
  lite_mobilenet_v2: { phase: 'checking' },
  mobilenet_v1: { phase: 'checking' },
  mobilenet_v2: { phase: 'checking' },
};
const listeners = new Set<() => void>();
const downloads = new Map<DetectionModel, Promise<void>>();
let checking: Promise<void> | undefined;

function update(model: DetectionModel, status: ModelStatus) {
  statuses = { ...statuses, [model]: status };
  listeners.forEach((listener) => listener());
}

export const getModelStatuses = () => statuses;
export function subscribeModelStatuses(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const formatModelSize = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function checkModels(): Promise<void> {
  if (checking) return checking;
  checking = (async () => {
    try {
      if (!globalThis.indexedDB) throw new Error('Browser model storage is unavailable.');
      const tf = await import('@tensorflow/tfjs');
      const saved = await tf.io.listModels();
      for (const model of keys) {
        if (downloads.has(model)) continue;
        const info = saved[storageUrl(model)];
        update(model, info
          ? { phase: 'downloaded', bytes: (info.modelTopologyBytes ?? 0) + (info.weightDataBytes ?? 0) }
          : { phase: 'available' });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to inspect browser model storage.';
      for (const model of keys) if (!downloads.has(model)) update(model, { phase: 'error', error: message });
      throw error;
    }
  })().finally(() => { checking = undefined; });
  return checking;
}

export async function downloadModel(model: DetectionModel): Promise<void> {
  const pending = downloads.get(model);
  if (pending) return pending;
  const download = (async () => {
    try {
      if (!globalThis.indexedDB) throw new Error('Browser model storage is unavailable.');
      update(model, { phase: 'downloading', progress: 0 });
      const tf = await import('@tensorflow/tfjs');
      await tf.ready();
      const graph = await tf.loadGraphModel(sourceUrl(model), {
        onProgress: (progress) => update(model, { phase: 'downloading', progress }),
      });
      try {
        update(model, { phase: 'saving' });
        const result = await graph.save(storageUrl(model));
        const info = result.modelArtifactsInfo;
        update(model, { phase: 'downloaded', bytes: (info.modelTopologyBytes ?? 0) + (info.weightDataBytes ?? 0) });
      } finally {
        graph.dispose();
      }
    } catch (error) {
      update(model, { phase: 'error', error: error instanceof Error ? error.message : 'Unable to download the model.' });
      throw error;
    }
  })();
  downloads.set(model, download);
  try { await download; } finally { downloads.delete(model); }
}

export async function loadDetectionModel(model: DetectionModel) {
  const pending = downloads.get(model);
  if (pending) await pending;
  else {
    await checkModels();
    if (statuses[model].phase !== 'downloaded') await downloadModel(model);
  }
  const tf = await import('@tensorflow/tfjs');
  await tf.ready();
  const cocoSsd = await import('@tensorflow-models/coco-ssd');
  return cocoSsd.load({ base: model, modelUrl: storageUrl(model) });
}

export async function removeDetectionModel(model: DetectionModel): Promise<void> {
  try {
    const tf = await import('@tensorflow/tfjs');
    await tf.io.removeModel(storageUrl(model));
    update(model, { phase: 'available' });
  } catch (error) {
    update(model, { phase: 'error', error: error instanceof Error ? error.message : 'Unable to remove the model.' });
    throw error;
  }
}
