export type DetectionModel = 'lite_mobilenet_v2' | 'mobilenet_v1' | 'mobilenet_v2';

export type DetectionSettings = {
  model: DetectionModel;
  threshold: number;
  classes: string[];
};

export const DEFAULT_DETECTION_CLASSES = ['person', 'cat', 'dog', 'car'] as const;

export const DETECTION_CLASS_GROUPS = [
  { label: 'People', classes: ['person'] },
  { label: 'Vehicles', classes: ['bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat'] },
  { label: 'Street', classes: ['traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench'] },
  { label: 'Animals', classes: ['bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe'] },
  { label: 'Accessories', classes: ['backpack', 'umbrella', 'handbag', 'tie', 'suitcase'] },
  { label: 'Sports', classes: ['frisbee', 'skis', 'snowboard', 'sports ball', 'kite', 'baseball bat', 'baseball glove', 'skateboard', 'surfboard', 'tennis racket'] },
  { label: 'Tableware', classes: ['bottle', 'wine glass', 'cup', 'fork', 'knife', 'spoon', 'bowl'] },
  { label: 'Food', classes: ['banana', 'apple', 'sandwich', 'orange', 'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake'] },
  { label: 'Furniture', classes: ['chair', 'couch', 'potted plant', 'bed', 'dining table', 'toilet'] },
  { label: 'Electronics', classes: ['tv', 'laptop', 'mouse', 'remote', 'keyboard', 'cell phone'] },
  { label: 'Appliances', classes: ['microwave', 'oven', 'toaster', 'sink', 'refrigerator'] },
  { label: 'Other', classes: ['book', 'clock', 'vase', 'scissors', 'teddy bear', 'hair drier', 'toothbrush'] },
] as const;

export const DETECTION_CLASSES: readonly string[] = DETECTION_CLASS_GROUPS.flatMap((group) => group.classes);

export function filterDetectionClassGroups(query: string): Array<{ label: string; classes: readonly string[] }> {
  const needle = query.trim().toLocaleLowerCase();
  return DETECTION_CLASS_GROUPS.map((group) => ({
    label: group.label,
    classes: group.label.toLocaleLowerCase().includes(needle)
      ? group.classes
      : group.classes.filter((item) => item.toLocaleLowerCase().includes(needle)),
  })).filter((group) => group.classes.length);
}
