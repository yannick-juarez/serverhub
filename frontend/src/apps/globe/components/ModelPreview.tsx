import { createElement } from 'react';
import '@google/model-viewer/dist/model-viewer-module.min.js';

export default function ModelPreview({ src, alt, className }: { src: string; alt: string; className?: string }) {
  return createElement('model-viewer', {
    src, alt, className, exposure: '0.8', 'shadow-intensity': '0.6',
    'camera-controls': true, 'disable-zoom': true, 'interaction-prompt': 'none',
    'auto-rotate': true, 'rotation-per-second': '5deg',
  });
}
