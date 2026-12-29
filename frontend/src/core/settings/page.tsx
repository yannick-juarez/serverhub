import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import SmoothScrollbar from "smooth-scrollbar";
import ScrollArea from "../../ui/ScrollArea";
import { FaServer } from "react-icons/fa";
import { HiOutlineCog6Tooth } from "react-icons/hi2";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import AppToolbar from "../../ui/AppToolbar";
import Button from "../../ui/Button";
import { useAccount } from "../account/context";
import { useEnvironments } from "../environments/context";
import SearchBar from "../../ui/SearchBar";
import { getSettingsSections } from "./registry";
import { useSettingsAccess } from "./useSettingsAccess";
import type { SettingsParameter, SettingsSectionDefinition, SettingsSectionGroup } from "./types";

const GROUP_LABELS: Record<SettingsSectionGroup, string> = {
  system: "System",
  apps: "Apps",
};

type SectionMatch = { section: SettingsSectionDefinition; parameters: SettingsParameter[] };

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Every word of the query must appear; a section matches on its own text or through one of its parameters. */
function matchSections(sections: SettingsSectionDefinition[], search: string): SectionMatch[] {
  const words = normalize(search).split(/\s+/).filter(Boolean);
  if (!words.length) return sections.map((section) => ({ section, parameters: [] }));
  const matches = (text: string) => words.every((word) => normalize(text).includes(word));
  return sections.flatMap((section) => {
    const parameters = (section.parameters ?? []).filter((parameter) =>
      matches(`${section.label} ${parameter.label} ${parameter.find ?? ""} ${parameter.keywords ?? ""}`));
    return matches(`${section.label} ${section.description} ${section.key}`) || parameters.length
      ? [{ section, parameters }] : [];
  });
}

/** Text written directly in an element (not in its children), what a field shows when empty, and its aria-label. */
function ownTexts(element: Element): string[] {
  const direct = Array.from(element.childNodes)
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent ?? "")
    .join("");
  return [direct, element.getAttribute("placeholder") ?? "", element.getAttribute("aria-label") ?? ""]
    .map((text) => normalize(text.trim()));
}

const HIGHLIGHT = ["ring-2", "ring-amber-300/80", "ring-offset-2", "ring-offset-black", "rounded-md"];

/** Sections load their data first: look for the parameter for a few seconds, then scroll to it and flash it. */
function useFindParameter(container: RefObject<HTMLElement | null>, sectionKey: string | undefined) {
  const [params, setParams] = useSearchParams();
  const find = params.get("find");
  useEffect(() => {
    if (!find) return;
    const wanted = normalize(find.trim());
    let timer = 0;
    let attempts = 0;
    const clear = () => setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("find");
      return next;
    }, { replace: true });
    const look = () => {
      const root = container.current;
      const target = root && Array.from(root.querySelectorAll("*")).find((element) => ownTexts(element).includes(wanted));
      if (target instanceof HTMLElement) {
        // The content scrolls in a ScrollArea (smooth-scrollbar): native scrollIntoView does not move it.
        const area = target.closest<HTMLElement>(".ui-scroll-area");
        const scrollbar = area ? SmoothScrollbar.get(area) : undefined;
        if (scrollbar) scrollbar.scrollIntoView(target, { offsetTop: Math.max(0, scrollbar.size.container.height / 2 - target.offsetHeight / 2) });
        else target.scrollIntoView({ block: "center", behavior: "smooth" });
        target.classList.add(...HIGHLIGHT);
        window.setTimeout(() => target.classList.remove(...HIGHLIGHT), 2200);
        clear();
      } else if (++attempts < 30) {
        timer = window.setTimeout(look, 100);
      } else {
        clear();
      }
    };
    look();
    return () => window.clearTimeout(timer);
  }, [find, sectionKey, container, setParams]);
}

function groupSectionsByType<T extends { section: SettingsSectionDefinition }>(items: T[]) {
  const grouped: Record<SettingsSectionGroup, T[]> = {
    system: [],
    apps: [],
  };

  for (const item of items) {
    const group = item.section.group ?? "system";
    grouped[group].push(item);
  }

  return grouped;
}

export default function SettingsPage() {
  const { section } = useParams<{ section?: string }>();
  const navigate = useNavigate();
  const { isAppEnabled } = useEnvironments();
  const { account } = useAccount();
  const access = useSettingsAccess();
  const sections = useMemo(() => getSettingsSections(access), [access]);
  const [search, setSearch] = useState("");
  const contentRef = useRef<HTMLElement>(null);
  useFindParameter(contentRef, section);

  const activeSection = useMemo(() => {
    if (!section) return sections[0] ?? null;
    return sections.find((item) => item.key === section) ?? null;
  }, [section, sections]);

  const filteredSections = useMemo(() => matchSections(sections, search), [search, sections]);

  const groupedFilteredSections = useMemo(
    () => groupSectionsByType(filteredSections),
    [filteredSections],
  );
  const groupedAllSections = useMemo(() => groupSectionsByType(sections.map((item) => ({ section: item }))), [sections]);

  useEffect(() => {
    // Which sections exist depends on the account: a link to one of them waits for it.
    if (!sections.length || !account) return;
    if (!activeSection) {
      navigate(`/settings/${sections[0].key}`, { replace: true });
    }
  }, [account, activeSection, navigate, sections]);

  const toolbar = (
    <AppToolbar title="Settings" className="relative z-50 pt-1.5">
      <SearchBar label="Search settings" placeholder="Search settings and categories..." className="min-w-[200px] flex-1"
        value={search} onChange={(event) => setSearch(event.target.value)} />
      {isAppEnabled("monitoring") && (
        <Button onClick={() => navigate("/settings/monitoring")} title="Open Monitoring">
          <FaServer aria-hidden="true" className="h-4 w-4" /> Monitoring
        </Button>
      )}
    </AppToolbar>
  );

  if (!sections.length) {
    return (
      <div className="flex h-full w-full flex-col bg-black text-white">
        {toolbar}
        <div className="p-6 text-sm text-gray-300">No settings sections are available.</div>
      </div>
    );
  }

  const ActiveSectionComponent = activeSection?.component;

  return (
    <div className="h-full w-full bg-black text-white">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -left-20 -top-28 h-80 w-80 rounded-full bg-cyan-500/10 blur-3xl" />
        <div className="absolute right-0 top-12 h-80 w-80 rounded-full bg-amber-500/10 blur-3xl" />
        <div className="absolute bottom-0 left-1/4 h-80 w-80 rounded-full bg-lime-500/10 blur-3xl" />
        <div className="absolute left-1/2 top-1/4 transform h-80 w-80 rounded-full bg-purple-500/5 blur-3xl" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(255,255,255,0.06),_transparent_25%)]" />
      </div>
      
      <div className="flex h-full flex-col overflow-hidden">
        {toolbar}
        <div className="flex min-h-0 w-full flex-1 flex-col">
          {/* Narrow screens scroll as one page; from lg on, the navigation and the content scroll on their own. */}
          <ScrollArea label="Settings page" inertia={false} className="z-50 flex-1 bg-black/5 lg:overflow-hidden"
            contentClassName="grid min-h-full grid-cols-1 gap-1 lg:h-full lg:grid-cols-[fit-content(16rem)_minmax(0,1fr)]">
              <aside className="min-w-0 h-full self-stretch border-r border-white/15 p-2 lg:flex lg:min-h-0 lg:min-w-[11rem] lg:max-w-[16rem] lg:flex-col">
                <ScrollArea label="Settings sections" inertia={false} className="lg:flex-1">
                <nav className="space-y-3 pb-1">
                  {(["system", "apps"] as SettingsSectionGroup[]).map((group) => {
                    const list = groupedFilteredSections[group];
                    const hasAnyInGroup = groupedAllSections[group].length > 0;

                    return (
                      <div key={group}>
                        <p className="mb-1 px-2 text-[11px] uppercase tracking-wide text-gray-500">{GROUP_LABELS[group]}</p>
                        <ScrollArea label={GROUP_LABELS[group]} inertia={false} hideScrollbar role="presentation" focusable={false} className="lg:overflow-visible" contentClassName="flex gap-1 px-1 lg:flex-col">
                          {list.map(({ section: item, parameters }) => {
                            const isActive = activeSection?.key === item.key;
                            const ItemIcon = item.icon ?? HiOutlineCog6Tooth;
                            const itemColor = item.color;
                            return (
                              <div key={item.key} className="flex min-w-[165px] flex-col lg:min-w-0">
                              <button
                                className={`min-w-[165px] rounded-md border px-2 py-1.5 text-left transition lg:min-w-0 ${
                                  isActive
                                    ? "border-white/10 bg-white/5 text-white"
                                    : "border-transparent text-gray-300 hover:bg-white/5 hover:text-white"
                                }`}
                                onClick={() => navigate(`/settings/${item.key}`)}
                                aria-current={isActive ? "page" : undefined}
                              >
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
                                      isActive
                                        ? itemColor
                                          ? `${itemColor.background} text-white`
                                          : "bg-white/15 text-white"
                                        : itemColor
                                          ? `${itemColor.idle.background} text-white/90`
                                          : "bg-white/5 text-gray-300"
                                    }`}
                                  >
                                    <ItemIcon className="h-3.5 w-3.5" />
                                  </span>
                                  <p className="text-sm font-medium leading-tight lg:truncate" title={item.label}>{item.label}</p>
                                </div>
                              </button>
                              {parameters.length > 0 && (
                                <ul aria-label={`${item.label} settings matching the search`} className="mb-1 ml-5 mt-0.5 space-y-0.5 border-l border-white/10 pl-2">
                                  {parameters.map((parameter) => (
                                    <li key={parameter.label}>
                                      <button
                                        type="button"
                                        className="w-full truncate rounded px-2 py-1 text-left text-xs text-gray-400 transition hover:bg-white/5 hover:text-white"
                                        title={parameter.label}
                                        onClick={() => navigate(`/settings/${item.key}?find=${encodeURIComponent(parameter.find ?? parameter.label)}`)}
                                      >
                                        {parameter.label}
                                      </button>
                                    </li>
                                  ))}
                                </ul>
                              )}
                              </div>
                            );
                          })}
                          {!list.length && group === "apps" ? (
                            <div className="rounded-md border border-white/10 bg-white/5 px-2 py-2 text-xs text-gray-400">
                              {hasAnyInGroup
                                ? search.trim()
                                  ? "No app settings match your search."
                                  : "No app settings available."
                                : "No app settings available."}
                            </div>
                          ) : null}
                        </ScrollArea>
                      </div>
                    );
                  })}

                  {!filteredSections.length ? (
                    <div className="rounded-md border border-white/10 bg-white/5 px-2 py-2 text-xs text-gray-400">
                      No matching settings.
                    </div>
                  ) : null}
                </nav>
                </ScrollArea>
              </aside>

              {/* Only the section content scrolls, in the UI library's ScrollArea; the toolbar and the navigation stay. */}
              <ScrollArea key={activeSection?.key} label={activeSection ? `${activeSection.label} settings` : "Settings"}
                className="min-h-0 bg-black/30 lg:h-full" contentClassName="min-h-full">
                <section ref={contentRef} className="p-5">
                  {ActiveSectionComponent ? <ActiveSectionComponent /> : null}
                </section>
              </ScrollArea>
          </ScrollArea>
        </div>
      </div>
    </div>
  );
}
