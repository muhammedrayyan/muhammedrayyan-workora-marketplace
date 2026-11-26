import { RoleTabs, type TabDefinition } from "@/features/workspace/RoleTabs";

const TABS: TabDefinition[] = [
  { name: "index", title: "Home", kicker: "Freelancer workspace", icon: "home" },
  { name: "find-work", title: "Find work", kicker: "Jobs", icon: "search" },
  { name: "proposals", title: "Proposals", kicker: "Your applications", icon: "proposals" },
  { name: "messages", title: "Messages", kicker: "Inbox", icon: "messages", messages: true },
  { name: "more", title: "More", kicker: "Account", icon: "more" },
];

export default function FreelancerLayout() {
  return <RoleTabs role="freelancer" tabs={TABS} />;
}
