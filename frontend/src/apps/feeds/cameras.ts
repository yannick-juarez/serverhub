export const WEBCAM_ID = 'local:webcam';
export const isLocalCameraId = (id: string) => id === WEBCAM_ID || id.startsWith('local:camera:');

export function cameraItems(devices: Pick<MediaDeviceInfo, 'deviceId' | 'label'>[]) {
  if (!devices.length) return [];
  return [
    { id: WEBCAM_ID, deviceId: undefined as string | undefined, name: 'Default camera' },
    ...devices.filter((device) => device.deviceId).map((device, index) => ({
      id: `local:camera:${device.deviceId}`,
      deviceId: device.deviceId,
      name: device.label || `Camera ${index + 1}`,
    })),
  ];
}
