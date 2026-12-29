import MultiSelect from "../../../ui/MultiSelect";
import type { WorkspaceMember } from "../types";

export default function MemberPicker({ members, selected, onChange, label = "Add members" }: {
  members: WorkspaceMember[];
  selected: string[];
  onChange: (ids: string[]) => void;
  label?: string;
}) {
  return <MultiSelect label={label} showLabel searchable searchPlaceholder="Search environment members" className="w-full"
    placeholder={members.length ? "Choose members…" : "No other member available"} disabled={!members.length}
    options={members.map((member) => ({ value: member.id, label: member.name, description: `@${member.username}`, keywords: member.username }))}
    value={selected} onChange={onChange} />;
}
