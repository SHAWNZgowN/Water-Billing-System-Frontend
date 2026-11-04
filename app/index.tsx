import { View } from "react-native";
import { router } from "expo-router";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";

// Placeholder route for #/login (prototype route map). Auth wiring arrives
// with the authentication ticket; assets/images/logo.svg is reserved for the
// login hero.
export default function Login() {
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-background px-6">
      <Text className="text-3xl font-bold text-foreground">Water Billing</Text>
      <Text className="text-xl text-primary">Login</Text>
      <Text className="text-center text-sm text-muted">
        Placeholder. Sign-in, JWT handling and the login hero design arrive in a
        later issue.
      </Text>
      <Button onPress={() => router.replace("/(tabs)")}>
        <Text>Continue</Text>
      </Button>
    </View>
  );
}
