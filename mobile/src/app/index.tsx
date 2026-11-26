import { View } from "react-native";

import { useTheme } from "@/theme/ThemeProvider";

// Entry route. The root layout's gate immediately replaces it with the screen
// the member's account state allows (sign-in, role choice, workspace, …).
export default function Index() {
  const { colors } = useTheme();
  return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
}
