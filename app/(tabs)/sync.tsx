import { View } from "react-native";
import { Text } from "@/components/ui/text";

// Placeholder for the submission queue and synchronization states.
export default function Sync() {
  return (
    <View className="flex-1 items-center justify-center gap-2 bg-background p-6">
      <Text className="text-2xl font-semibold text-foreground">Sync</Text>
      <Text className="text-center text-sm text-muted">
        Placeholder for the offline submission queue, retry actions and sync
        states.
      </Text>
    </View>
  );
}
