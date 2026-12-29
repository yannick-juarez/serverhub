import { Cartesian3, Cartographic, JulianDate, type PositionProperty } from "cesium";
import { LuX } from "react-icons/lu";
import { FaLock } from "react-icons/fa6";
import { MdFilterCenterFocus } from "react-icons/md";
import { LuEye, LuEyeOff, LuOrbit } from "react-icons/lu";
import type { Attitude } from "../attitude";
import AttitudePreview from "./AttitudePreview";
import CollapsibleSection from "../../../ui/CollapsibleSection";
import IconButton from "../../../ui/IconButton";

type FocusAltitudeConfig = {
  mode: "add" | "multiply";
  value: number;
};

type Telemetry = {
  coordinates: string;
  altitude: string;
  speed: string;
  attitude: Attitude | null;
};

type ObjectDetailsPanelProps = {
  name: string;
  subtitle?: string;
  /** Removes the object from Tracked objects (catalogue objects only). */
  onRemove?: () => void;
  modelUri?: string;
  previewAlt?: string;
  /** Degrees the model is turned by, when its nose is not where glTF expects it. */
  modelHeading?: number;
  position: PositionProperty;
  focusAltitude: FocusAltitudeConfig;
  timelineTime: JulianDate;
  telemetry?: Telemetry;
  isExpanded: boolean;
  isLocked: boolean;
  isVisible: boolean;
  isOrbitVisible: boolean;
  showOrbits: boolean;
  onToggleVisibility: () => void;
  onToggleOrbit: () => void;
  onToggleExpanded: () => void;
  onToggleLock: () => void;
  onFocus: (destination: Cartesian3) => void;
};

const ObjectDetailsPanel = ({
  name,
  subtitle,
  onRemove,
  modelUri,
  previewAlt,
  modelHeading = 0,
  position,
  focusAltitude,
  timelineTime,
  telemetry,
  isExpanded,
  isLocked,
  isVisible,
  isOrbitVisible,
  showOrbits,
  onToggleVisibility,
  onToggleOrbit,
  onToggleExpanded,
  onToggleLock,
  onFocus,
}: ObjectDetailsPanelProps) => {
  return (
    <CollapsibleSection
      title={name}
      isOpen={isExpanded}
      onToggle={onToggleExpanded}
      className="bg-black/30 p-2 text-xs"
      headerClassName="px-1"
      bodyClassName="pt-1"
      headerRight={
        <div className="flex items-center gap-2">
          <button
            className="rounded-lg border border-white/10 bg-white/5 h-6 w-6 p-0 text-[10px] uppercase tracking-[0.2em] text-gray-300 transition hover:bg-white/10 flex items-center justify-center"
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              const point = position.getValue(
                JulianDate.addSeconds(timelineTime, 3, new JulianDate())
              );
              if (!point) {
                return;
              }
              const cartographic = Cartographic.fromCartesian(point);
              const targetHeight =
                focusAltitude.mode === "add"
                  ? cartographic.height + focusAltitude.value
                  : cartographic.height * focusAltitude.value;
              const offsetPoint = Cartesian3.fromRadians(
                cartographic.longitude,
                cartographic.latitude,
                targetHeight
              );
              onFocus(offsetPoint);
            }}
          >
            <MdFilterCenterFocus className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label={`Follow ${name}`}
            aria-pressed={isLocked}
            disabled={!isVisible}
            className={`rounded-lg border h-6 w-6 p-0 text-[10px] uppercase tracking-[0.2em] transition flex items-center justify-center disabled:opacity-40 ${
              isLocked
                ? "border-sky-400/60 bg-sky-400/20 text-sky-200"
                : "border-white/10 bg-white/5 text-gray-300 hover:bg-white/10"
            }`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleLock();
            }}
          >
            <FaLock className="h-3 w-3" />
          </button>
          {onRemove && <button
            type="button"
            aria-label={`Stop tracking ${name}`}
            title="Stop tracking"
            className="flex h-6 w-6 items-center justify-center rounded-lg border border-white/10 bg-white/5 p-0 text-gray-300 transition hover:bg-red-500/15 hover:text-red-200"
            onClick={(event) => { event.stopPropagation(); onRemove(); }}
          >
            <LuX className="h-3.5 w-3.5" />
          </button>}
        </div>
      }
    >
      {subtitle && <p className="px-1 text-[11px] text-gray-400">{subtitle}</p>}
      <div className="flex items-center gap-2 py-2">
        <IconButton
          icon={isVisible ? <LuEye /> : <LuEyeOff />}
          active={isVisible}
          activeClassName="border-rose-300/50 bg-rose-300/20 text-rose-100"
          inactiveClassName="border-white/10 bg-white/5 text-gray-400 hover:bg-white/10"
          aria-label={`Object visibility: ${name}`}
          aria-pressed={isVisible}
          title={`${isVisible ? "Hide" : "Show"} object, point and label`}
          onClick={onToggleVisibility}
        />
        <IconButton
          icon={
            <span className="relative inline-flex items-center justify-center">
              <LuOrbit className="h-4 w-4" />
              {!isOrbitVisible && <svg aria-hidden="true" viewBox="0 0 16 16" className="absolute inset-0 h-4 w-4"><path d="M2 2L14 14" stroke="currentColor" strokeWidth="2" /></svg>}
            </span>
          }
          active={isOrbitVisible}
          activeClassName="border-violet-300/50 bg-violet-300/20 text-violet-100"
          inactiveClassName="border-white/10 bg-white/5 text-gray-400 hover:bg-white/10"
          aria-label={`Orbit / trajectory: ${name}`}
          aria-pressed={isOrbitVisible}
          title={`${isOrbitVisible ? "Hide" : "Show"} orbit / trajectory${!showOrbits ? " (globally hidden)" : ""}`}
          onClick={onToggleOrbit}
        />
      </div>
      {!showOrbits && <p className="pb-2 text-xs text-white/50">Trajectories are hidden by the toolbar control.</p>}
      {modelUri ? (
        <div className="overflow-hidden rounded-md border border-white/10 bg-black/50 mt-1">
          <AttitudePreview
            className="h-48 w-full"
            src={modelUri}
            alt={previewAlt ?? name}
            modelHeading={modelHeading}
            attitude={telemetry?.attitude ?? null}
          />
        </div>
      ) : null}
      <div className="mt-2 rounded-md border border-white/10 bg-black/5 px-3 py-2">
        <table className="w-full text-[11px] text-gray-200">
          <tbody className="space-y-1">
            <tr>
              <td className="text-gray-400 pr-3">Coordinates:</td>
              <td className="tracking-wide font-mono">
                {telemetry?.coordinates ?? "--"}
              </td>
            </tr>
            <tr>
              <td className="text-gray-400 pr-3">Altitude:</td>
              <td className="tracking-wide font-mono">
                {telemetry?.altitude ?? "--"}
              </td>
            </tr>
            <tr>
              <td className="text-gray-400 pr-3">Speed:</td>
              <td className="tracking-wide font-mono">
                {telemetry?.speed ?? "--"}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </CollapsibleSection>
  );
};

export default ObjectDetailsPanel;
