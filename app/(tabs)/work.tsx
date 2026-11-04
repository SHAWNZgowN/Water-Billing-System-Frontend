import { View } from "react-native";
import { Text } from "@/components/ui/text";

// Placeholder for the worklist: assignment list -> stop list -> stop detail.
export default function Work() {
  return (
    <View className="flex-1 items-center justify-center gap-2 bg-background p-6">
      <Text className="text-2xl font-semibold text-foreground">Work</Text>
      <Text className="text-center text-sm text-muted">
        Placeholder for assignments and route stops. Worklist data arrives in a
        later issue.
      </Text>
    </View>
  );
}
