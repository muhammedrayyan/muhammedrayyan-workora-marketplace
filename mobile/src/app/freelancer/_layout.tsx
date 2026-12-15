import { RoleTabs, type TabDefinition } from "@/features/workspace/RoleTabs";

const TABS: TabDefinition[] = [
  { name: "index", title: "Home", kicker: "Freelancer workspace", icon: "home" },
  // Find work and Proposals are folders with their own stack (list → detail); they draw their own header.
  { name: "find-work", title: "Find work", kicker: "Tasks", icon: "search", headerShown: false },
  { name: "proposals", title: "Proposals", kicker: "Your applications", icon: "proposals", headerShown: false },
  { name: "messages", title: "Messages", kicker: "Inbox", icon: "messages", messages: true },
  { name: "more", title: "More", kicker: "Account", icon: "more" },
];

/** Stacks reached from Home / More without a tab button of their own. */
const HIDDEN = ["invitations", "contracts", "earnings", "gosparks"];

export default function FreelancerLayout() {
  return <RoleTabs role="freelancer" tabs={TABS} hidden={HIDDEN} />;
}
