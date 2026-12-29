import type { ReactNode } from "react";
import type { Environment } from "../../api/environments";
import EnvironmentMark from "../environments/EnvironmentMark";

/** Top of a section that changes the active environment: what it is for, and which environment it changes. */
export default function EnvironmentSectionHeader({ title, description, environment, action, children }: {
  title: string; description: string; environment: Environment | null; action?: ReactNode;
  /** Between the title and the environment. */
  children?: ReactNode;
}) {
  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="mt-1 text-xs text-gray-400">{description} To change another environment, switch to it from the top bar.</p>
        </div>
        {action}
      </div>
      {children}
      {environment ? (
        <div className="mb-4 mt-6 flex items-center gap-3">
          <EnvironmentMark environment={environment} size="md" />
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold">{environment.name}</h3>
            <p className="text-xs text-gray-400">
              {environment.visibility === "public" ? "Public" : "Private"} · {environment.memberCount} member{environment.memberCount === 1 ? "" : "s"} · {environment.role === "admin" ? "Administrator" : environment.role === "member" ? environment.group?.name ?? "Member" : "Platform admin"}
            </p>
          </div>
        </div>
      ) : null}
    </>
  );
}
