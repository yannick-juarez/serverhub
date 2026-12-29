import type { Environment, EnvironmentRole, PermissionGroup } from "../../api/environments";
import Select from "../../ui/Select";
import { isWithin } from "./permissions";

/** What someone gets in an environment: administrator, or one group. */
export type Access = { role: EnvironmentRole; groupId: string | null };
export type AccessGroup = Pick<PermissionGroup, "id" | "name" | "description" | "color" | "isDefault" | "permissions">;

export const isAdminAccess = (access: Access): boolean => access.role === "admin";

/** Without a group of their own (or with one that was deleted), people are in the default one. */
export const groupOfAccess = (groups: AccessGroup[], { groupId }: Access): AccessGroup | undefined =>
  groups.find((group) => group.id === groupId) ?? groups.find((group) => group.isDefault);

export const accessLabel = (groups: AccessGroup[], access: Access): string =>
  isAdminAccess(access) ? "Administrator" : groupOfAccess(groups, access)?.name ?? "Member";

/** Groups the user may give: administrators any, others only what they have themselves. */
export const grantable = (environment: Pick<Environment, "canManage" | "permissions">, group: AccessGroup): boolean =>
  environment.canManage || isWithin(group.permissions, environment.permissions);

export default function AccessSelect({ label, value, groups, environment, onChange, disabled, size, className }: {
  label: string; value: Access; groups: AccessGroup[];
  /** Where it is given; absent while creating one, whose creator can give anything. */
  environment?: Pick<Environment, "canManage" | "permissions">;
  onChange: (access: Access) => void; disabled?: boolean; size?: "sm" | "md"; className?: string;
}) {
  return (
    <Select label={label} size={size} className={className} disabled={disabled} align="end"
      value={isAdminAccess(value) ? "admin" : `group:${groupOfAccess(groups, value)?.id ?? ""}`}
      onChange={(next) => onChange(next === "admin" ? { role: "admin", groupId: null } : { role: "member", groupId: next.slice("group:".length) })}
      options={[
        ...groups.map((group) => ({
          value: `group:${group.id}`, label: group.name, description: group.description || undefined, color: group.color, disabled: environment ? !grantable(environment, group) : false,
        })),
        { value: "admin", label: "Administrator", description: "Every app and setting", disabled: environment ? !environment.canManage : false },
      ]} />
  );
}
