import type { IconType } from "react-icons";
import { BiSolidMessageDetail } from "react-icons/bi";
import { FaGlobe, FaServer } from "react-icons/fa";
import { HiArchiveBox, HiCalendar, HiShoppingBag, HiUserGroup, HiViewColumns } from "react-icons/hi2";
import { LuTable2 } from "react-icons/lu";
import { RiNodeTree } from "react-icons/ri";
import type { Text } from "./lang";

/** The apps, with the icon and colour they have in the dock. */
export const APPS = {
  inventory: { name: { en: "Inventory", fr: "Inventaire" }, Icon: HiArchiveBox, color: "#10b981" },
  planning: { name: "Planning", Icon: HiCalendar, color: "#ef4444" },
  messages: { name: "Messages", Icon: BiSolidMessageDetail, color: "#0ea5e9" },
  table: { name: "Table", Icon: LuTable2, color: "#eab308" },
  graph: { name: "Graph", Icon: RiNodeTree, color: "#8b5cf6" },
  orders: { name: { en: "Orders", fr: "Commandes" }, Icon: HiShoppingBag, color: "#ec4899" },
  globe: { name: "Globe", Icon: FaGlobe, color: "#06b6d4" },
  contacts: { name: "Contacts", Icon: HiUserGroup, color: "#b45309" },
  monitoring: { name: "Monitoring", Icon: FaServer, color: "#22c55e" },
  tasks: { name: { en: "Tasks", fr: "Tâches" }, Icon: HiViewColumns, color: "#f97316" },
} satisfies Record<string, { name: string | Text; Icon: IconType; color: string }>;
