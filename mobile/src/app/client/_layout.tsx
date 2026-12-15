import { RoleTabs, type TabDefinition } from "@/features/workspace/RoleTabs";

const TABS: TabDefinition[] = [
  { name: "index", title: "Home", kicker: "Client workspace", icon: "home" },
  { name: "jobs", title: "Tasks", kicker: "Your task posts", icon: "work" },
  { name: "talent", title: "Talent", kicker: "Find freelancers", icon: "talent" },
  { name: "messages", title: "Messages", kicker: "Inbox", icon: "messages", messages: true },
  { name: "more", title: "More", kicker: "Account", icon: "more" },
];

/** Contracts, payments and company: a stack opened from Home, with no tab button. */
const HIDDEN = ["manage"];

export default function ClientLayout() {
  return <RoleTabs role="client" tabs={TABS} hidden={HIDDEN} />;
}
