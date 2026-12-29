import { createContext, useContext } from "react";

export type CopilotContextValue = {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
};

export const CopilotContext = createContext<CopilotContextValue>({ open: false, setOpen: () => undefined, toggle: () => undefined });

export const useCopilot = () => useContext(CopilotContext);

/** Shortcut shown next to the dock button. */
export const COPILOT_SHORTCUT_LABEL = "Ctrl+.";
