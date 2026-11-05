import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth/AuthProvider";

// Placeholder for the worklist: assignment list -> stop list -> stop detail.
export default function Work() {
  const { signOut } = useAuth();
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-background p-6">
      <Text className="text-2xl font-semibold text-foreground">Work</Text>
      <Text className="text-center text-sm text-muted">
        Placeholder for assignments and route stops. Worklist data arrives in a
        later issue.
      </Text>
      <Button variant="outline" onPress={signOut}>
        <Text>Log out</Text>
      </Button>
    </View>
  );
}
