import { useState, type ReactNode } from "react";
import { HiOutlineArrowPath, HiOutlineCheck, HiOutlineInboxStack, HiOutlinePlus, HiOutlineRocketLaunch, HiOutlineSquares2X2, HiOutlineTrash } from "react-icons/hi2";
import Input from "../../components/Input";
import { ToastContainer } from "../../components/ToastContainer";
import { useToaster } from "../../ui/toaster-context";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import { useToast } from "../../hooks/useToast";
import Alert from "../../ui/Alert";
import Badge from "../../ui/Badge";
import Button from "../../ui/Button";
import Checkbox from "../../ui/Checkbox";
import ColorPicker, { type ColorOption } from "../../ui/ColorPicker";
import CollapsibleSection from "../../ui/CollapsibleSection";
import ConfirmDialog from "../../ui/ConfirmDialog";
import { ContextMenuArea, ContextMenuButton, type ContextMenuItems } from "../../ui/ContextMenu";
import { LuBookUser, LuCopy, LuDownload, LuPencil, LuPlugZap, LuStar, LuTrash2, LuWorkflow } from "react-icons/lu";
import Modal from "../../ui/Modal";
import EmptyState from "../../ui/EmptyState";
import IconButton from "../../ui/IconButton";
import InlineConfirm from "../../ui/InlineConfirm";
import PanelWindow from "../../ui/PanelWindow";
import SegmentedControl from "../../ui/SegmentedControl";
import ViewModeControl, { type ViewMode as ListGridViewMode } from "../../ui/ViewModeControl";
import ScrollArea from "../../ui/ScrollArea";
import ShortcutKey from "../../ui/ShortcutKey";
import FilePicker, { type FilePickerItem } from "../../ui/FilePicker";
import LoadingView from "../../ui/LoadingView";
import Skeleton from "../../ui/Skeleton";
import { app as graphApp } from "../graph/app";
import Pill from "../../ui/Pill";
import ProgressBar from "../../ui/ProgressBar";
import Toggle from "../../ui/Toggle";
import AddressField, { type AddressValue } from "../../ui/AddressField";
import DateField from "../../ui/DateField";
import PasswordField from "../../ui/PasswordField";
import PhoneField from "../../ui/PhoneField";
import SearchBar from "../../ui/SearchBar";
import Publisher from "../../ui/Publisher";
import { UserCell, UserDetails, UserRow } from "../../ui/Users";
import { DatePickerDemos, PickerDemos, StatTileDemos } from "./PickerDemos";
import { SectionTitle, Subtitle, Title } from "../../ui/Typography";

const sections = [
  { id: "typography", label: "Typography" },
  { id: "buttons", label: "Buttons" },
  { id: "fields", label: "Form fields" },
  { id: "users", label: "Users & profiles" },
  { id: "controls", label: "Toggles & choices" },
  { id: "pickers", label: "Dropdowns & pickers" },
  { id: "date-pickers", label: "Date pickers" },
  { id: "stat-tiles", label: "Stat tiles & trends" },
  { id: "menus", label: "Context menus" },
  { id: "file-picker", label: "File picker" },
  { id: "dialogs", label: "Confirms" },
  { id: "alerts", label: "Alerts & toasts" },
  { id: "toaster", label: "Toaster" },
  { id: "states", label: "Empty, loading & progress" },
  { id: "feedback", label: "Badges & colors" },
  { id: "surfaces", label: "Panels" },
  { id: "scroll-area", label: "Scroll area" },
];

type ViewMode = "list" | "grid" | "timeline";
type ConfirmKind = "publish" | "delete" | null;

const colorOptions: ColorOption<"neutral" | "rose" | "blue">[] = [
  { value: "neutral", label: "Neutral", swatch: "bg-gray-400" },
  { value: "rose", label: "Rose", swatch: "bg-rose-500" },
  { value: "blue", label: "Blue", swatch: "bg-blue-400" },
];

const demoFiles: FilePickerItem[] = [
  { id: "personal", name: "Personal", section: "books", icon: <LuBookUser />, color: "#3b82f6", meta: 128, detail: "Default address book" },
  { id: "work", name: "Work", section: "books", icon: <LuBookUser />, color: "#10b981", meta: 54 },
  { id: "crm", name: "CRM leads", section: "books", icon: <LuBookUser />, color: "#f59e0b", meta: 902, detail: "Imported from the sales export" },
  { id: "graph-clients", name: "Clients by city", section: "graphs", icon: <LuWorkflow />, color: "#a78bfa", detail: "Computed live by the graph · read-only" },
];

const wait = (duration: number) => new Promise((resolve) => window.setTimeout(resolve, duration));

type ShowcaseProps = {
  id: string;
  title: string;
  description: string;
  code: string;
  children: ReactNode;
};

function Showcase({ id, title, description, code, children }: ShowcaseProps) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6 rounded-xl border border-white/10 bg-black/40">
      <header className="border-b border-white/10 p-5">
        <h2 id={`${id}-title`} className="text-lg font-semibold text-white">{title}</h2>
        <Subtitle className="mt-1">{description}</Subtitle>
      </header>
      <div className="space-y-6 p-5">{children}</div>
      <details className="border-t border-white/10">
        <summary className="cursor-pointer rounded-b-xl px-5 py-3 text-xs font-medium text-gray-300 focus-visible:outline focus-visible:outline-emerald-300">
          Usage / TSX
        </summary>
        <pre className="overflow-x-auto border-t border-white/10 bg-black/30 p-5 text-xs leading-relaxed text-emerald-200">
          <code>{code}</code>
        </pre>
      </details>
    </section>
  );
}

export default function UiLibraryPage() {
  const [search, setSearch] = useState("");
  const [secret, setSecret] = useState("");
  useDocumentTitle("UI LIBRARY - SERVERHUB");
  const [message, setMessage] = useState("Try a button. All examples are local and do not change your data.");
  const [pickedFiles, setPickedFiles] = useState<string[]>(["personal"]);
  const [menuMessage, setMenuMessage] = useState("Right click the card, or use its ⋯ button.");
  const menuItems: ContextMenuItems = [
    { type: "label", label: "Production DB" },
    { label: "Test connection", icon: <LuPlugZap />, tone: "accent", onSelect: () => setMenuMessage("Test connection: a simulated check passed.") },
    { label: "Edit", icon: <LuPencil />, hint: "E", onSelect: () => setMenuMessage("Edit: would open the editor.") },
    { label: "Duplicate", icon: <LuCopy />, onSelect: () => setMenuMessage("Duplicate: nothing is copied in this preview.") },
    { label: "Mark as favourite", icon: <LuStar />, tone: "warning", onSelect: () => setMenuMessage("Favourite: marked in this preview only.") },
    { label: "Export", icon: <LuDownload />, tone: "success", disabled: true, title: "Not available in this preview", onSelect: () => undefined },
    { type: "separator" },
    { label: "Remove", icon: <LuTrash2 />, tone: "danger", onSelect: () => setMenuMessage("Remove: pair it with a confirm before deleting anything.") },
  ];
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [birthday, setBirthday] = useState("");
  const [color, setColor] = useState<"neutral" | "rose" | "blue">("rose");
  const [address, setAddress] = useState<AddressValue>({ street: "", postalCode: "", city: "", country: "" });
  const [profileSelected, setProfileSelected] = useState(false);
  const [profileChecked, setProfileChecked] = useState(false);
  const [compact, setCompact] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [notifications, setNotifications] = useState(true);
  const [autoBackup, setAutoBackup] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [listGridView, setListGridView] = useState<ListGridViewMode>("list");
  const [confirmKind, setConfirmKind] = useState<ConfirmKind>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [compactModalOpen, setCompactModalOpen] = useState(false);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [progress, setProgress] = useState(42);
  const { toasts, showToast, removeToast } = useToast();
  const toaster = useToaster();

  const closeConfirm = () => {
    if (!confirmLoading) {
      setConfirmKind(null);
    }
  };

  const confirmAction = async () => {
    const isDelete = confirmKind === "delete";
    setConfirmLoading(true);
    await wait(700);
    setConfirmLoading(false);
    setConfirmKind(null);
    showToast({
      title: isDelete ? "Delete preview complete" : "Changes published",
      subtitle: isDelete ? "No workspace was deleted. This is only a demo." : "Your preview changes are now live.",
      type: isDelete ? "warning" : "success",
      duration: 3500,
    });
  };

  return (
    <div className="relative h-full w-full overflow-auto bg-black text-white">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-96 overflow-hidden">
        <div className="absolute -left-20 -top-20 h-72 w-72 rounded-full bg-violet-500/15 blur-3xl" />
        <div className="absolute right-0 top-16 h-64 w-64 rounded-full bg-emerald-500/10 blur-3xl" />
      </div>
      <main className="relative mx-auto w-full max-w-7xl p-5 lg:p-8">
        <header className="mb-6 border-b border-white/10 pb-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Title>UI Library</Title>
            <Badge tone="success">Reusable components</Badge>
          </div>
          <Subtitle className="mt-2 max-w-2xl">
            A shared visual language for our apps. Explore typography, actions and surfaces inspired by Applications, Tasks and Database.
          </Subtitle>
        </header>

        <div className="grid items-start gap-6 lg:grid-cols-[180px_minmax(0,1fr)]">
          <nav aria-label="UI library sections" className="flex flex-wrap gap-2 lg:sticky lg:top-6 lg:flex-col">
            {sections.map((section, index) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-gray-300 transition hover:border-violet-300/30 hover:bg-violet-500/10 hover:text-white focus-visible:outline focus-visible:outline-violet-300"
              >
                <span className="mr-2 font-mono text-gray-500">{String(index + 1).padStart(2, "0")}</span>
                {section.label}
              </a>
            ))}
          </nav>

          <div className="min-w-0 space-y-6">
            <Showcase
              id="typography"
              title="Typography"
              description="Inter, clear hierarchy and muted supporting text. Use one h1 per page and the as prop for section headings."
              code={`import { Title, SectionTitle, Subtitle } from "../../ui/Typography";\n\n<Title>Page title</Title>\n<SectionTitle as="h2">Section title</SectionTitle>\n<Subtitle>Supporting description for your page.</Subtitle>`}
            >
              <div>
                <p className="mb-2 text-xs uppercase tracking-widest text-gray-500">Title / 24-30px / semibold</p>
                <Title as="h3">Everything in its right place.</Title>
              </div>
              <div>
                <p className="mb-2 text-xs uppercase tracking-widest text-gray-500">SectionTitle / 16px / semibold</p>
                <SectionTitle as="h3">Recent files</SectionTitle>
              </div>
              <div>
                <p className="mb-2 text-xs uppercase tracking-widest text-gray-500">Subtitle / 14px / regular</p>
                <Subtitle>Give your content context with a short, readable description.</Subtitle>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-sm text-gray-200">Body text for everyday content.</p>
                  <p className="mt-2 text-xs text-gray-400">Caption, metadata and helpful hints.</p>
                </div>
                <code className="self-center break-words rounded-lg border border-white/10 bg-white/5 p-3 text-xs text-violet-200">
                  font-family: Inter, sans-serif
                </code>
              </div>
            </Showcase>

            <Showcase
              id="buttons"
              title="Buttons"
              description="Primary uses black text on white with green icons. Secondary is for alternatives, destructive for removal. Use ShortcutKey for every shortcut hint in buttons and menus: it follows Settings > Display (always, never, or while holding Alt). Implement the shortcut separately and expose it with aria-keyshortcuts."
              code={`import Button from "../../ui/Button";\nimport ShortcutKey from "../../ui/ShortcutKey";\n\n<Button onClick={save} aria-keyshortcuts="Enter">Save <ShortcutKey>Enter</ShortcutKey></Button>\n<Button variant="secondary" onClick={cancel} aria-keyshortcuts="Escape">Cancel <ShortcutKey>Esc</ShortcutKey></Button>\n<Button variant="destructive" onClick={remove}>Delete</Button>\n<Button size="sm">Compact action</Button>\n<Button disabled>Unavailable</Button>\n<Button loading aria-label="Saving changes">Saving...</Button>`}
            >
              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={() => setMessage("Primary action: changes saved in this preview.")}>
                  <HiOutlineCheck aria-hidden="true" className="h-4 w-4" /> Save changes
                </Button>
                <Button variant="secondary" onClick={() => setMessage("Secondary action: preview cancelled.")}>Cancel</Button>
                <Button variant="destructive" onClick={() => setMessage("Destructive action preview. No data was deleted.")}>
                  <HiOutlineTrash aria-hidden="true" className="h-4 w-4" /> Delete
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="secondary" onClick={() => setMessage("Shortcut hint preview; no keyboard handler is attached.")}>Cancel <ShortcutKey>Esc</ShortcutKey></Button>
                <Button onClick={() => setMessage("Shortcut hint preview; no keyboard handler is attached.")}>Save <ShortcutKey>Enter</ShortcutKey></Button>
                <Button size="sm" onClick={() => setMessage("Compact action: a preview item was added.")}>
                  <HiOutlinePlus aria-hidden="true" className="h-4 w-4" /> Add item
                </Button>
                <Button disabled>Disabled</Button>
                <Button variant="secondary" loading aria-label="Saving changes">Saving...</Button>
                <IconButton
                  icon={<HiOutlineSquares2X2 />}
                  aria-label="Compact layout"
                  title="Compact layout"
                  aria-pressed={compact}
                  active={compact}
                  onClick={() => setCompact((previous) => !previous)}
                  activeClassName="border-violet-300/60 bg-violet-300/30 text-violet-100"
                  inactiveClassName="border-white/10 bg-white/5 text-gray-300 hover:bg-white/10"
                  className="focus-visible:outline focus-visible:outline-violet-300"
                />
                <span className="text-xs text-gray-400">{compact ? "Compact layout selected" : "Default layout selected"}</span>
              </div>
              <p role="status" className="rounded-lg border border-white/10 bg-white/5 px-4 py-3 text-xs text-gray-300">{message}</p>
            </Showcase>

            <Showcase
              id="fields"
              title="Form fields"
              description="Shared inputs and search bars, a labeled color picker, international phone formatting, a birthday calendar, and structured addresses with Photon search."
              code={`import Input from "../../components/Input";\nimport ColorPicker from "../../ui/ColorPicker";\n\n<label htmlFor="project-name">Project name</label>\n<Input id="project-name" value={name} onChange={(event) => setName(event.target.value)} />\n\n<ColorPicker\n  value={color}\n  onChange={setColor}\n  options={[\n                  { value: "neutral", label: "Neutral", swatch: "bg-gray-400" },\n    { value: "rose", label: "Rose", swatch: "bg-rose-500" },\n  ]}\n/>`}
            >
              <div className="space-y-2">
                <SearchBar label="Search preview" placeholder="Search contacts..." value={search} onChange={(event) => setSearch(event.target.value)} />
                <p className="text-xs text-gray-400">SearchBar places the magnifying glass inside the empty field; it disappears while typing.</p>
                <pre className="text-xs text-emerald-200"><code>{`import SearchBar from "../../ui/SearchBar";\n<SearchBar label="Search contacts" value={query} onChange={(event) => setQuery(event.target.value)} />`}</code></pre>
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
                  <label htmlFor="ui-project-name" className="block text-xs font-medium text-gray-200">Project name</label>
                  <Input id="ui-project-name" placeholder="My workspace" value={name} onChange={(event) => setName(event.target.value)} aria-describedby="ui-project-help" />
                  <p id="ui-project-help" className="break-words text-xs text-gray-400">{name ? `Preview: ${name}` : "Choose a descriptive name."}</p>
                </div>
                <div className="space-y-2">
                  <label htmlFor="ui-readonly" className="block text-xs font-medium text-gray-200">Disabled field</label>
                  <Input id="ui-readonly" value="Managed by your administrator" disabled aria-describedby="ui-disabled-help" />
                  <p id="ui-disabled-help" className="text-xs text-gray-400">Not editable in this state.</p>
                </div>
              </div>
              <div className="space-y-2">
                <label htmlFor="ui-password" className="block text-xs font-medium text-gray-200">Password</label>
                <PasswordField id="ui-password" placeholder="••••••••" autoComplete="new-password" value={secret} onChange={(event) => setSecret(event.target.value)} />
                <p className="text-xs text-gray-400">PasswordField hides the value behind an eye toggle. <code>className</code> styles the wrapper (margins, grid), <code>inputClassName</code> the input, <code>noun</code> names the toggle (&quot;Show API key&quot;).</p>
                <pre className="text-xs text-emerald-200"><code>{`import PasswordField from "../../ui/PasswordField";\n<PasswordField value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />`}</code></pre>
              </div>
              <div className="grid items-start gap-5 sm:grid-cols-2">
                <PhoneField value={phone} onChange={setPhone} />
                <DateField value={birthday} onChange={setBirthday} />
              </div>
              <AddressField value={address} onChange={setAddress} />
              <div className="rounded-lg border border-white/10 bg-white/5 p-4">
                <ColorPicker value={color} options={colorOptions} onChange={setColor} />
                <p className="mt-2 text-xs text-gray-400">Selected: {color}</p>
              </div>
            </Showcase>

            <Showcase
              id="users"
              title="Users & profiles"
              description="Neutral, compact profile rows with small square avatars and restrained detail surfaces. Optional checked/onCheckedChange props add an independent selection checkbox. Pass a photo data URL to display an image. Publisher signs what is offered to the whole platform: a person, or Polarstar with its blue Official check (official prop), kept for what Polarstar makes. This preview never creates an account or contact."
              code={`import { UserCell, UserRow, UserDetails } from "../../ui/Users";\nimport Publisher from "../../ui/Publisher";\nimport PhoneField from "../../ui/PhoneField";\nimport DateField from "../../ui/DateField";\nimport AddressField from "../../ui/AddressField";\n\n<UserRow name="Demo profile" kind="person" selected={selected} onClick={select}\n  checked={checked} onCheckedChange={setChecked} />\n<UserDetails name="Demo company" kind="company" tags={["Partner"]}>...</UserDetails>\n<Publisher official />\n<Publisher name="Demo profile" photo={photo} />\n<PhoneField value={phone} onChange={setPhone} />\n<DateField value={birthday} onChange={setBirthday} />\n<AddressField value={address} onChange={setAddress} />`}
            >
              <UserCell name="Demo profile" subtitle="Compact identity cell" />
              <UserRow name="Demo profile" kind="person" subtitle="Click to display / check to select" favorite selected={profileSelected}
                checked={profileChecked} onCheckedChange={setProfileChecked} onClick={() => setProfileSelected((value) => !value)} />
              <div className="flex flex-wrap gap-6"><Publisher official /><Publisher name="Demo profile" /></div>
              <UserDetails name="Demo company" kind="company" subtitle="Organisation profile" tags={["Partner", "Business"]}>
                <p className="text-sm text-gray-400">Compose details with coordinates, addresses, notes and relationships.</p>
              </UserDetails>
            </Showcase>

            <Showcase
              id="controls"
              title="Toggles & choices"
              description="Use toggles for immediate on/off settings, checkboxes for consent or multi-select, and segmented controls for a single choice among a few options. ViewModeControl provides the compact list/grid switch. Set hideLabel to hide a legend visually. Opt in with keyboardShortcuts on only one control per page or dialog: physical keys 1-6 select options by position, including on AZERTY without Shift. Typing and open dialogs block background shortcuts. Hints follow Settings > Display."
              code={`import Toggle from "../../ui/Toggle";\nimport Checkbox from "../../ui/Checkbox";\nimport SegmentedControl from "../../ui/SegmentedControl";\nimport ViewModeControl from "../../ui/ViewModeControl";\n\n<Toggle\n  label="Email notifications"\n  description="Receive alerts when a task fails."\n  checked={enabled}\n  onChange={setEnabled}\n/>\n\n<Checkbox\n  label="I understand the impact"\n  checked={accepted}\n  onChange={(event) => setAccepted(event.target.checked)}\n/>\n\n<ViewModeControl value={view} onChange={setView} />\n\n<SegmentedControl\n  label="View"\n  value={view}\n  onChange={setView}\n  options={[\n    { value: "list", label: "List" },\n    { value: "grid", label: "Grid" },\n  ]}\n/>`}
            >
              <div className="grid gap-6 lg:grid-cols-2">
                <div className="space-y-4 rounded-lg border border-white/10 bg-white/5 p-4">
                  <Toggle
                    label="Email notifications"
                    description="Receive an alert when a scheduled task fails."
                    checked={notifications}
                    onChange={setNotifications}
                  />
                  <div className="h-px bg-white/10" />
                  <Toggle
                    label="Automatic backups"
                    description="Create a daily backup at 02:00."
                    checked={autoBackup}
                    onChange={setAutoBackup}
                  />
                  <div className="h-px bg-white/10" />
                  <Toggle label="Maintenance mode" description="Managed by an administrator." checked={false} onChange={() => undefined} disabled />
                </div>
                <div className="space-y-5 rounded-lg border border-white/10 bg-white/5 p-4">
                  <Checkbox
                    label="I understand this action affects all users"
                    description="Required before applying workspace-wide changes."
                    checked={acceptedTerms}
                    onChange={(event) => setAcceptedTerms(event.target.checked)}
                  />
                  <SegmentedControl
                    label="Display mode"
                    value={viewMode}
                    onChange={setViewMode}
                    options={[
                      { value: "list", label: "List" },
                      { value: "grid", label: "Grid" },
                      { value: "timeline", label: "Timeline" },
                    ]}
                  />
                  <ViewModeControl value={listGridView} onChange={setListGridView} />
                  <p className="text-xs text-gray-400">
                    Notifications {notifications ? "on" : "off"} · backups {autoBackup ? "on" : "off"} · {viewMode} view
                  </p>
                </div>
              </div>
            </Showcase>

            <Showcase
              id="pickers"
              title="Dropdowns & pickers"
              description="Replace native selects. Select picks one option, MultiSelect several (filters), OptionList is the same filterable list inline (columns to keep, settings). Options take a color dot, an icon, a description, a count, a group and keywords; a filter field appears from 8 options. Keyboard: arrows, Home/End, PageUp/PageDown, Enter; in multi-select Alt+Enter keeps only the active row and Shift+click selects a span. Popovers follow their anchor, stack (a select inside a date picker) and stay inside modals."
              code={`import Select from "../../ui/Select";\nimport MultiSelect from "../../ui/MultiSelect";\nimport OptionList, { type PickerOption } from "../../ui/OptionList";\n\nconst statuses: PickerOption<Status>[] = [\n  { value: "pending", label: "Pending", color: "#fbbf24", count: 12 },\n  { value: "shipped", label: "Shipped", color: "#a78bfa", count: 54 },\n];\n\n<Select label="Priority" showLabel value={priority} options={priorities}\n  onChange={setPriority} onClear={() => setPriority(null)} />\n\n<MultiSelect label="Status" prefix="Status" placeholder="All"\n  value={chosen} onChange={setChosen} options={statuses} />\n\n<OptionList multiple label="Columns" options={columns} value={kept}\n  onChange={setKept} monospace listClassName="max-h-56" />`}
            >
              <PickerDemos />
            </Showcase>

            <Showcase
              id="date-pickers"
              title="Date pickers"
              description="DatePicker opens a real calendar for one day, or a day and a time with withTime; values are local strings (YYYY-MM-DD or YYYY-MM-DDTHH:mm). DateRangePicker offers quick ranges, any Last N minutes / hours / days / weeks / months / years, and two calendars for custom spans (with times when withTime). DateTitlePicker turns the title of a calendar view into a button that chooses the day, week or month shown. Relative choices stay relative; null is all time. Read instants with resolveDateRange or rangeToISO, labels with describeDateRange."
              code={`import DatePicker, { DateRangePicker, DateTitlePicker } from "../../ui/DatePicker";\nimport { rangeToISO, type DateRange } from "../../ui/dateRange";\n\n<DatePicker label="Due date" value={day} onChange={setDay} />\n<DatePicker label="Meeting" withTime value={at} onChange={setAt} min="2026-01-01" />\n<DateTitlePicker label="Choose a month" period="month" title="December 2026" value={day} onChange={setDay} />\n\nconst [range, setRange] = useState<DateRange | null>({ type: "relative", amount: 30, unit: "day" });\n<DateRangePicker label="Period" value={range} onChange={setRange} />\n<DateRangePicker label="Window" withTime clearable value={range} onChange={setRange}\n  presets={[{ label: "Last hour", value: { type: "relative", amount: 1, unit: "hour" } }]} />\n\nconst { from, to } = rangeToISO(range); // ISO strings, left out when open`}
            >
              <DatePickerDemos />
            </Showcase>

            <Showcase
              id="stat-tiles"
              title="Stat tiles & trends"
              description="StatTile shows a headline figure with a detail line and an optional trend; make it a button with onClick (a filter, a link) and mark an applied filter with active. Sparkline draws a line, or bars with bars for short series; labels name each point in the hover readout. Monitoring and Orders use both."
              code={`import StatTile from "../../ui/StatTile";\nimport Sparkline from "../../ui/Sparkline";\n\n<StatTile label="Orders" value="412" detail="Average €93.25"\n  trend={<Sparkline values={perDay} labels={days} bars label="Orders" format={(v) => \`\${v} orders\`} />} />\n\n<StatTile label="To ship" value="17" active={filtered} onClick={toggle} />`}
            >
              <StatTileDemos />
            </Showcase>

            <Showcase
              id="file-picker"
              title="File picker"
              description="The file an app has open, at the centre of the top status bar: coloured icon, name and a large dropdown to switch to another one (Recent, All, then the app's sections), with search, arrow keys, per-file actions and footer actions. With multiple, ⌘/Ctrl-click shows several files together. ⌘/Ctrl+O opens it (off in this preview)."
              code={`import type { FilePickerProps } from "../../ui/FilePicker";\nimport { useAppHeader } from "../../components/Header/appHeader";\n\nconst picker = useMemo((): FilePickerProps => ({\n  label: "Address books", multiple: true, recentKey: "contacts_recent_books",\n  sections: [{ id: "books", label: "Address books", icon: <LuBookUser /> }, { id: "graphs", label: "Graphs" }],\n  items: books.map((book) => ({ id: book.id, name: book.name, section: "books", icon: <LuBookUser />, color: book.color, meta: book.count,\n    actions: [{ label: "Edit", icon: <LuPencil />, onSelect: () => edit(book) }] })),\n  selected, onSelect: (id, { additive }) => additive ? toggle(id) : only(id),\n  actions: [{ label: "New address book", icon: <HiOutlinePlus />, onSelect: create }],\n}), [books, selected]);\n\n// In the top status bar:\nuseAppHeader(useMemo(() => ({ menus, picker }), [menus, picker]));\n// Anywhere else:\n<FilePicker {...picker} />`}
            >
              <div className="flex max-w-md items-center justify-center rounded-lg border border-white/10 bg-black/35 px-3 py-2 text-xs">
                <FilePicker label="Address books" multiple shortcut={false} items={demoFiles} selected={pickedFiles}
                  sections={[{ id: "books", label: "Address books", icon: <LuBookUser /> }, { id: "graphs", label: "Graphs", icon: <LuWorkflow /> }]}
                  onSelect={(id, { additive }) => setPickedFiles((previous) => !additive ? [id]
                    : previous.includes(id) ? (previous.length > 1 ? previous.filter((item) => item !== id) : previous) : [...previous, id])}
                  actions={[{ label: "New address book", icon: <HiOutlinePlus />, onSelect: () => setMessage("New address book: nothing is created in this preview.") }]} />
              </div>
              <p role="status" className="rounded-lg border border-white/10 bg-white/5 px-4 py-3 text-xs text-gray-300">
                Shown: {pickedFiles.map((id) => demoFiles.find((file) => file.id === id)?.name).join(", ")}
              </p>
            </Showcase>

            <Showcase
              id="menus"
              title="Context menus"
              description="Secondary actions of a card or row: right click anywhere on it (or the context-menu key), or its ⋯ button. Items take an icon, a tone (default, accent, success, warning, danger), a hint, a disabled state with a tooltip, separators and section labels. Falsy items are skipped, so permissions read inline."
              code={`import { ContextMenuArea, ContextMenuButton, type ContextMenuItems } from "../../ui/ContextMenu";\n\nconst items: ContextMenuItems = [\n  { label: "Test connection", icon: <LuPlugZap />, tone: "accent", onSelect: test },\n  { label: "Edit", icon: <LuPencil />, hint: "E", onSelect: edit },\n  canManage && { type: "separator" },\n  canManage && { label: "Remove", icon: <LuTrash2 />, tone: "danger", onSelect: remove },\n];\n\n<ContextMenuArea items={items} label="Production DB actions" className="flex items-center gap-3 rounded-lg border p-3">\n  <span className="flex-1">Production DB</span>\n  <ContextMenuButton items={items} label="Production DB actions" />\n</ContextMenuArea>\n\n// Custom trigger: const { openAt, openFrom, menu } = useContextMenu("Actions"); (from ui/useContextMenu)`}
            >
              <ContextMenuArea items={menuItems} label="Production DB actions"
                className="flex max-w-md items-center gap-3 rounded-lg border border-white/10 bg-black/35 px-3 py-2.5 transition hover:border-white/20">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-sky-500/15 text-xs font-semibold text-sky-300">PG</div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">Production DB</p>
                  <p className="truncate text-xs text-gray-400">db.internal:5432 / app</p>
                </div>
                <ContextMenuButton items={menuItems} label="Production DB actions" />
              </ContextMenuArea>
              <p role="status" className="rounded-lg border border-white/10 bg-white/5 px-4 py-3 text-xs text-gray-300">{menuMessage}</p>
            </Showcase>

            <Showcase
              id="dialogs"
              title="Confirms"
              description="Use inline confirms for quick, reversible decisions in rows or toolbars. Use a dialog when the action needs more context. Escape cancels both."
              code={`import InlineConfirm from "../../ui/InlineConfirm";\nimport ConfirmDialog from "../../ui/ConfirmDialog";\n\n<InlineConfirm\n  label="Delete"\n  confirmLabel="Delete file"\n  onConfirm={deleteFile}\n/>\n\n<Button variant="destructive" onClick={() => setOpen(true)}>Delete</Button>\n\n<ConfirmDialog\n  open={open}\n  tone="danger"\n  title="Delete workspace?"\n  description="This action cannot be undone."\n  confirmLabel="Delete workspace"\n  loading={deleting}\n  onCancel={() => setOpen(false)}\n  onConfirm={deleteWorkspace}\n/>`}
            >
              <div>
                <p className="mb-3 text-xs font-medium text-gray-200">Inline confirm</p>
                <div className="flex flex-wrap items-center gap-3">
                  <InlineConfirm
                    label={<><HiOutlineTrash aria-hidden="true" className="h-4 w-4" /> Delete file</>}
                    confirmLabel="Delete"
                    onConfirm={async () => {
                      await wait(600);
                      showToast({ title: "File delete preview", subtitle: "No file was deleted.", type: "warning", duration: 3000 });
                    }}
                  />
                  <InlineConfirm
                    label="Revoke access"
                    confirmLabel="Revoke"
                    size="sm"
                    onConfirm={() => {
                      showToast({ title: "Access revoke preview", subtitle: "No permissions were changed.", type: "info", duration: 3000 });
                    }}
                  />
                  <InlineConfirm
                    label={<><HiOutlineArrowPath aria-hidden="true" className="h-4 w-4" /> Reset settings</>}
                    confirmLabel="Reset"
                    variant="primary"
                    onConfirm={() => {
                      showToast({ title: "Settings reset preview", subtitle: "Your settings were not changed.", type: "success", duration: 3000 });
                    }}
                  />
                </div>
              </div>
              <div className="h-px bg-white/10" />
              <p className="-mb-3 text-xs font-medium text-gray-200">Dialog confirm</p>
              <div className="flex flex-wrap gap-3">
                <Button variant="secondary" onClick={() => setModalOpen(true)}>Open content modal</Button>
                <Modal open={modalOpen} title="Content modal" onClose={() => setModalOpen(false)}>
                  <p className="text-sm text-gray-400">A shared opaque surface for import and comparison flows. Focus stays inside; Escape closes and restores focus. Set busy while saving to prevent dismissal.</p>
                  <Button onClick={() => setModalOpen(false)}>Close modal</Button>
                </Modal>
                <Button variant="secondary" onClick={() => setCompactModalOpen(true)}>Open compact modal</Button>
                <Modal open={compactModalOpen} title="Compact action modal" size="sm" onClose={() => setCompactModalOpen(false)}>
                  <p className="text-sm text-neutral-400">Use size="sm" for short forms such as Folders actions: a compact black surface, trapped focus and Escape to close. Set compact for tighter internal spacing. The default size="lg" keeps wide content flows unchanged.</p>
                  <Button onClick={() => setCompactModalOpen(false)}>Close modal</Button>
                </Modal>
                <Button onClick={() => setConfirmKind("publish")}>
                  <HiOutlineRocketLaunch aria-hidden="true" className="h-4 w-4" /> Publish changes
                </Button>
                <Button variant="destructive" onClick={() => setConfirmKind("delete")}>
                  <HiOutlineTrash aria-hidden="true" className="h-4 w-4" /> Delete workspace
                </Button>
              </div>
              <Alert tone="info" title="Safe demo">Confirming only simulates the action and shows a toast. No data is changed.</Alert>
            </Showcase>

            <Showcase
              id="alerts"
              title="Alerts & toasts"
              description="Alerts stay in the page for contextual feedback. Toasts are temporary confirmations after an action."
              code={`import Alert from "../../ui/Alert";\nimport { useToast } from "../../hooks/useToast";\nimport { ToastContainer } from "../../components/ToastContainer";
import { useToaster } from "../../ui/toaster-context";\n\n<Alert tone="warning" title="Disk almost full">\n  Free some space to keep backups running.\n</Alert>\n\nconst { toasts, showToast, removeToast } = useToast();\nshowToast({ title: "Saved", subtitle: "Changes saved", type: "success" });\n<ToastContainer toasts={toasts} onRemove={removeToast} />`}
            >
              <div className="grid gap-3">
                <Alert tone="info" title="Update available">ServerHub 2.4 includes performance improvements.</Alert>
                <Alert tone="success" title="Backup completed">The latest snapshot was created 2 minutes ago.</Alert>
                <Alert tone="warning" title="Disk almost full" action={<Button size="sm" variant="secondary" onClick={() => showToast({ title: "Storage review", subtitle: "This preview does not open storage settings.", type: "info", duration: 3000 })}>Review</Button>}>
                  Free some space to keep backups running.
                </Alert>
                <Alert tone="danger" title="Connection failed">The database could not be reached. Check credentials and try again.</Alert>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => showToast({ title: "Changes saved", subtitle: "Your settings are up to date.", type: "success", duration: 3500 })}>
                  <HiOutlineCheck aria-hidden="true" className="h-4 w-4" /> Success toast
                </Button>
                <Button size="sm" variant="secondary" onClick={() => showToast({ title: "Sync in progress", subtitle: "We will let you know when it is done.", type: "info", duration: 3500 })}>
                  Info toast
                </Button>
                <Button size="sm" variant="destructive" onClick={() => showToast({ title: "Upload failed", subtitle: "The file exceeds the allowed size.", type: "error", duration: 3500 })}>
                  Error toast
                </Button>
              </div>
            </Showcase>

            <Showcase
              id="toaster"
              title="Toaster"
              description="Platform-wide status pills, top center of the screen. Mounted once at the root: call useToaster() from any app. A loading toast can turn into success or error in place."
              code={`import { useToaster } from "../../ui/toaster-context";\n\nconst toaster = useToaster();\ntoaster.success("Changes saved");\ntoaster.error("Upload failed", { description: "The file is too large." });\n\n// Same id = replaced in place\nconst id = toaster.loading("Measuring /var");\ntoaster.update(id, { status: "success", title: "Measured" });\n\n// Or let it follow a promise\nawait toaster.promise(save(), { loading: "Saving…", success: "Saved", error: (e) => String(e) });`}
            >
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => {
                  const id = toaster.loading("Measuring /var/log");
                  window.setTimeout(() => toaster.update(id, { status: "success", title: "/var/log measured · 1.2 GB" }), 1800);
                }}>Loading → success</Button>
                <Button size="sm" variant="secondary" onClick={() => void toaster.promise(wait(1500).then(() => { throw new Error("The server did not answer."); }), { loading: "Connecting…", success: "Connected" }).catch(() => undefined)}>
                  Loading → error
                </Button>
                <Button size="sm" variant="secondary" onClick={() => toaster.success("Changes saved")}>Success</Button>
                <Button size="sm" variant="secondary" onClick={() => toaster.warning("Disk almost full", { description: "92% used on /" })}>Warning</Button>
                <Button size="sm" variant="secondary" onClick={() => toaster.error("Upload failed", { description: "The file exceeds the allowed size." })}>Error</Button>
                <Button size="sm" variant="secondary" onClick={() => toaster.info("3 items moved", { action: { label: "Undo", onClick: () => toaster.success("Move undone") } })}>Info with action</Button>
              </div>
            </Showcase>

            <Showcase
              id="states"
              title="Empty, loading & progress"
              description="Explain empty screens with a clear next action, use the loading view when a whole page or panel waits, skeletons for rows inside a page already shown, and a progress bar for measurable work."
              code={`import EmptyState from "../../ui/EmptyState";\nimport LoadingView from "../../ui/LoadingView";\nimport Skeleton from "../../ui/Skeleton";\nimport ProgressBar from "../../ui/ProgressBar";\n\n<ProgressBar label="Reading file..." value={loaded} max={total} detail="128 contacts" />\n\n<EmptyState\n  icon={<HiOutlineInboxStack />}\n  title="No tasks yet"\n  description="Create a task to automate recurring work."\n  action={<Button>Create task</Button>}\n/>\n\n<div aria-busy="true">\n  <Skeleton className="h-4 w-1/2" />\n</div>`}
            >
              <div className="grid gap-4 lg:grid-cols-2">
                <EmptyState
                  icon={<HiOutlineInboxStack className="h-5 w-5" />}
                  title="No scheduled tasks"
                  description="Create your first task to automate backups, cleanups or reports."
                  action={
                    <Button size="sm" onClick={() => showToast({ title: "Create task", subtitle: "This preview does not create a task.", type: "info", duration: 3000 })}>
                      <HiOutlinePlus aria-hidden="true" className="h-4 w-4" /> Create task
                    </Button>
                  }
                />
                <div className="rounded-lg border border-white/10 bg-white/5 p-4">
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <p className="text-xs font-medium text-gray-200">Loading preview</p>
                    <Button size="sm" variant="secondary" onClick={() => setShowSkeleton((previous) => !previous)}>
                      <HiOutlineArrowPath aria-hidden="true" className="h-4 w-4" /> {showSkeleton ? "Show content" : "Show loading"}
                    </Button>
                  </div>
                  {showSkeleton ? (
                    <div aria-busy="true" aria-label="Loading tasks" className="space-y-3">
                      {[0, 1, 2].map((item) => (
                        <div key={item} className="flex items-center gap-3">
                          <Skeleton className="h-8 w-8 rounded-lg" />
                          <div className="flex-1 space-y-2">
                            <Skeleton className="h-3 w-2/3" />
                            <Skeleton className="h-2.5 w-1/3" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <ul className="space-y-3">
                      {["Nightly backup", "Clean temporary files", "Weekly usage report"].map((task) => (
                        <li key={task} className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs">
                          {task}
                          <Badge tone="success">Active</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
              <div className="h-80 overflow-hidden rounded-lg border border-white/10 bg-black">
                <LoadingView app={graphApp} title="VIP customers" step="Running the graph…" showElapsed />
              </div>
              <div className="space-y-4 rounded-lg border border-white/10 bg-white/5 p-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-medium text-gray-200">Progress</p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setProgress(0)}>Reset</Button>
                    <Button size="sm" variant="secondary" onClick={() => setProgress((previous) => Math.min(previous + 17, 100))}>
                      <HiOutlinePlus aria-hidden="true" className="h-4 w-4" /> Advance
                    </Button>
                  </div>
                </div>
                <ProgressBar label="Reading file..." value={progress} detail={`${progress}% / ${Math.round(progress * 3.2)} contacts`} />
                <ProgressBar label="Compact upload" size="sm" value={progress} />
                <ProgressBar label="Unknown duration" size="sm" tone="neutral" value={null} />
              </div>
            </Showcase>

            <Showcase
              id="feedback"
              title="Badges & colors"
              description="Neutral surfaces with semantic accents. Always pair status colors with a text label."
              code={`import Badge from "../../ui/Badge";\n\n<Badge>Draft</Badge>\n<Badge tone="success">Active</Badge>\n<Badge tone="warning">Pending</Badge>\n<Badge tone="danger">Failed</Badge>\n\nimport Pill from "../../ui/Pill";\n\n<Pill tone="sky" progress={0.5}>In progress</Pill>\n<Pill color={label.color}>{label.name}</Pill>`}
            >
              <div className="flex flex-wrap gap-3">
                <Badge>Draft</Badge>
                <Badge tone="success">Active</Badge>
                <Badge tone="warning">Pending</Badge>
                <Badge tone="danger">Failed</Badge>
              </div>
              <div className="flex flex-wrap gap-2">
                <Pill progress={0}>To do</Pill>
                <Pill tone="sky" progress={0.5}>In progress</Pill>
                <Pill tone="emerald" progress={1}>Done</Pill>
                <Pill color="#a855f7">Your own label</Pill>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { name: "Neutral", token: "gray-400", color: "bg-gray-400" },
                  { name: "Success", token: "emerald-500", color: "bg-emerald-500" },
                  { name: "Warning", token: "amber-400", color: "bg-amber-400" },
                  { name: "Danger", token: "red-400", color: "bg-red-400" },
                ].map((swatch) => (
                  <div key={swatch.name} className="overflow-hidden rounded-lg border border-white/10">
                    <div aria-hidden="true" className={`h-12 ${swatch.color}`} />
                    <div className="p-3">
                      <p className="text-xs font-medium">{swatch.name}</p>
                      <code className="text-[10px] text-gray-400">{swatch.token}</code>
                    </div>
                  </div>
                ))}
              </div>
            </Showcase>

            <Showcase
              id="surfaces"
              title="Panels"
              description="Existing collapsible sections and panel windows, as used in the platform's apps."
              code={`import CollapsibleSection from "../../ui/CollapsibleSection";\nimport PanelWindow from "../../ui/PanelWindow";\n\n<CollapsibleSection title="Advanced settings" bodyClassName="p-4">\n  Panel content\n</CollapsibleSection>\n{open && (\n  <PanelWindow\n    title="Details"\n    onClose={() => setOpen(false)}\n    collapsible\n    className="rounded-lg border border-white/10 bg-white/5"\n    headerClassName="gap-2 px-4 py-3"\n    bodyClassName="p-4"\n  >\n    Panel content\n  </PanelWindow>\n)}`}
            >
              <CollapsibleSection title="Advanced settings" bodyClassName="border-t border-white/10 p-4">
                <Subtitle>Expand or collapse this section to keep secondary content out of the way.</Subtitle>
              </CollapsibleSection>
              {panelOpen ? (
                <PanelWindow
                  title="Preview panel"
                  onClose={() => setPanelOpen(false)}
                  collapsible
                  className="rounded-lg border border-white/10 bg-white/5"
                  headerClassName="gap-2 px-4 py-3"
                  bodyClassName="p-4"
                  headerRight={<Badge tone="success">Live preview</Badge>}
                >
                  <Subtitle>A reusable window with a title, optional actions, collapse control and close button.</Subtitle>
                </PanelWindow>
              ) : (
                <Button variant="secondary" onClick={() => setPanelOpen(true)}>Reopen preview panel</Button>
              )}
            </Showcase>

            <Showcase
              id="scroll-area"
              title="Scroll area"
              description="A compact internal scrollbar for constrained panels. Set hideScrollbar to hide the scrollbar, or initialScrollTop to set the starting vertical offset in pixels."
              code={`import ScrollArea from "../../ui/ScrollArea";\n\n<ScrollArea label="Recent activity" className="h-40" contentClassName="space-y-2 p-3">\n  {items.map((item) => <div key={item.id}>{item.name}</div>)}\n</ScrollArea>\n\n<ScrollArea label="Application dock" className="h-40" hideScrollbar>\n  {items.map((item) => <div key={item.id}>{item.name}</div>)}\n</ScrollArea>`}
            >
              <ScrollArea label="Recent activity preview" className="h-40 rounded-lg border border-white/10 bg-black/20" contentClassName="space-y-2 p-3">
                {Array.from({ length: 10 }, (_, index) => (
                  <div key={index} className="rounded-md border border-white/10 bg-white/5 px-3 py-2 text-xs text-gray-300">
                    Activity item {index + 1}
                  </div>
                ))}
              </ScrollArea>
            </Showcase>
          </div>
        </div>
      </main>
      <ConfirmDialog
        open={confirmKind !== null}
        tone={confirmKind === "delete" ? "danger" : "default"}
        title={confirmKind === "delete" ? "Delete workspace?" : "Publish changes?"}
        description={
          confirmKind === "delete"
            ? "This will permanently remove the workspace and its settings. In this preview, nothing will be deleted."
            : "Your changes will become visible to everyone in this workspace."
        }
        confirmLabel={confirmKind === "delete" ? "Delete workspace" : "Publish"}
        loading={confirmLoading}
        onCancel={closeConfirm}
        onConfirm={() => void confirmAction()}
      />
      <ToastContainer toasts={toasts} onRemove={removeToast} />
    </div>
  );
}
