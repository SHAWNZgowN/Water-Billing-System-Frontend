import { View } from "react-native";
import { Text } from "@/components/ui/text";

// Placeholder for reading history: reading list -> reading detail -> image viewer.
export default function History() {
  return (
    <View className="flex-1 items-center justify-center gap-2 bg-background p-6">
      <Text className="text-2xl font-semibold text-foreground">History</Text>
      <Text className="text-center text-sm text-muted">
        Placeholder for submitted-reading history and review status.
      </Text>
    </View>
  );
}
