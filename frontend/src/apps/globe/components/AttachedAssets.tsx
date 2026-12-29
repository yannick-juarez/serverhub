import { memo, useEffect, useMemo, useState } from "react";
import { Entity } from "resium";
import { Cartesian2, Cartesian3, Color, ColorBlendMode, HeightReference } from "cesium";
import { assetHref, rowMatches, type AssetBinding } from "../../../api/assets";
import { positionAt } from "../orbits";
import { ATTACHED_LIMIT, sourceMatches, type Drawn, type OrbitAttachment } from "../attachments";
import type { OrbitItem } from "./OrbitObjects";

const LABEL_BACKGROUND = Color.fromCssColorString("rgba(0,0,0,0.6)");
/** A model on the night side is lit from behind and turns black on a dark globe: an outline and a light tint keep it readable. */
const MODEL_OUTLINE = Color.WHITE.withAlpha(0.85);

type Row = Record<string, unknown>;
type Attachment = { id: string; drawn: Drawn; name: string } & ({ orbit: OrbitItem["row"] } | { latitude: number; longitude: number; altitude: number });



/** Natural sizes of images, so a billboard keeps the image's proportions at the width chosen in the binding. */
function useImageSizes(urls: string[]): Record<string, { width: number; height: number }> {
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const key = urls.join("\n");
  useEffect(() => {
    let cancelled = false;
    for (const url of key ? key.split("\n") : []) {
      const image = new Image();
      image.onload = () => { if (!cancelled) setSizes((current) => current[url] ? current : { ...current, [url]: { width: image.naturalWidth || 1, height: image.naturalHeight || 1 } }); };
      image.src = url;
    }
    return () => { cancelled = true; };
  }, [key]);
  return sizes;
}

/**
 * 3D models and images of Assets joined to data (Files → Assets → Join to data, or Attach 3D model in Graph): drawn on each object in orbit, or
 * each location, that passes the where clause. Objects in orbit follow the timeline (SGP4), like their points.
 */
export default memo(function AttachedAssets({ bindings, orbits, locations, visibleLocationSources, date, showLabels }: {
  bindings: AssetBinding[];
  /** What to draw on the objects in orbit (`orbitAttachments`). */
  orbits: OrbitAttachment[];
  /** Location rows by source key (graphId:nodeId). */
  locations: Record<string, Row[]>;
  visibleLocationSources: string[];
  date: Date;
  showLabels: boolean;
}) {
  const usable = useMemo(() => bindings.filter((binding) => !binding.missing && binding.url && (binding.kind === "model" || binding.kind === "image")), [bindings]);

  const attachments = useMemo(() => {
    // Objects in orbit are limited on their own; locations (up to the same number) come on top.
    const result: Attachment[] = orbits.map(({ item, drawn }) => ({ id: `${drawn.id}|${item.id}`, drawn, name: item.row.name, orbit: item.row }));
    for (const binding of usable) {
      if (binding.target !== "locations") continue;
      const drawn: Drawn = { ...binding, name: binding.asset, max: ATTACHED_LIMIT, href: assetHref({ url: binding.url! }) };
      for (const sourceKey of visibleLocationSources) {
        if (!sourceMatches(binding, sourceKey)) continue;
        (locations[sourceKey] ?? []).forEach((row, index) => {
          const latitude = Number(row.latitude), longitude = Number(row.longitude);
          if (result.length - orbits.length >= ATTACHED_LIMIT || !Number.isFinite(latitude) || !Number.isFinite(longitude) || !rowMatches(row, binding)) return;
          result.push({ id: `${binding.id}|${sourceKey}|${String(row.key ?? index)}`, drawn, name: String(row.label ?? ""), latitude, longitude,
            altitude: Number.isFinite(Number(row.altitude)) ? Number(row.altitude) : 0 });
        });
      }
    }
    return result;
  }, [usable, orbits, locations, visibleLocationSources]);

  const imageSizes = useImageSizes(useMemo(() => [...new Set(attachments.filter((item) => item.drawn.kind === "image").map((item) => item.drawn.href))], [attachments]));

  return <>
    {attachments.map((attachment) => {
      const { drawn } = attachment;
      let position: Cartesian3 | undefined;
      if ("orbit" in attachment) {
        const point = positionAt(attachment.orbit, date);
        position = point ? new Cartesian3(point.x, point.y, point.z) : undefined;
      } else {
        position = Cartesian3.fromDegrees(attachment.longitude, attachment.latitude, attachment.altitude);
      }
      if (!position) return null;
      const onGround = !("orbit" in attachment) && attachment.altitude === 0;
      const natural = imageSizes[drawn.href];
      return <Entity key={attachment.id} id={`asset-${attachment.id}`} name={attachment.name} position={position}
        model={drawn.kind === "model" ? {
          uri: drawn.href, minimumPixelSize: drawn.size, scale: drawn.scale, maximumScale: 20000,
          silhouetteColor: MODEL_OUTLINE, silhouetteSize: 1.5, color: Color.WHITE, colorBlendMode: ColorBlendMode.MIX, colorBlendAmount: 0.35,
          heightReference: onGround ? HeightReference.CLAMP_TO_GROUND : HeightReference.NONE,
        } : undefined}
        billboard={drawn.kind === "image" ? {
          image: drawn.href, width: drawn.size, height: natural ? Math.round(drawn.size * natural.height / natural.width) : drawn.size,
          heightReference: onGround ? HeightReference.CLAMP_TO_GROUND : HeightReference.NONE,
        } : undefined}
        label={showLabels && drawn.kind === "model" ? {
          text: attachment.name, font: "11px sans-serif", fillColor: Color.WHITE, showBackground: true, backgroundColor: LABEL_BACKGROUND,
          pixelOffset: new Cartesian2(14, -14),
        } : undefined}
      />;
    })}
  </>;
});
