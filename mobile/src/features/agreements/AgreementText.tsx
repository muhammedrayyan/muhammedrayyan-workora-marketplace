import { View } from "react-native";

import { agreementBlocks } from "@/features/freelancer/agreement";
import { useTheme } from "@/theme/ThemeProvider";
import { Text } from "@/ui";

/** Agreement text as headings, numbered clauses, bullets and paragraphs (plain <Text>, never markup). */
export function AgreementText({ body }: { body: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 8, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: 12, padding: 12, backgroundColor: colors.bgElev }}>
      {agreementBlocks(body).map((block, index) =>
        block.kind === "heading" ? (
          <Text key={index} variant={block.level === 1 ? "title" : "heading"} accessibilityRole="header">
            {block.text}
          </Text>
        ) : block.kind === "clause" ? (
          <Text key={index}>
            <Text variant="bodyStrong" tone="accent">{`${block.number} `}</Text>
            {block.text}
          </Text>
        ) : block.kind === "bullet" ? (
          <Text key={index} tone="secondary">{`•  ${block.text}`}</Text>
        ) : (
          <Text key={index}>{block.text}</Text>
        ),
      )}
    </View>
  );
}
