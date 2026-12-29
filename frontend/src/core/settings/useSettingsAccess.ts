import { useMemo } from "react";
import { useAccount } from "../account/context";
import { useEnvironments } from "../environments/context";
import type { SettingsAccess } from "./types";

export function useSettingsAccess(): SettingsAccess {
  const { account } = useAccount();
  const { appAccess } = useEnvironments();
  const isPlatformAdmin = account?.isAdmin ?? false;
  return useMemo(() => ({ isPlatformAdmin, appAccess }), [isPlatformAdmin, appAccess]);
}
