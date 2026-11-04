import "../global.css";
import { View } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useColorScheme } from "nativewind";
import { PortalHost } from "@rn-primitives/portal";

export default function RootLayout() {
  const { colorScheme } = useColorScheme();
  return (
    <View className={colorScheme === "dark" ? "dark flex-1" : "flex-1"}>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" options={{ title: "Login" }} />
        <Stack.Screen name="(tabs)" />
      </Stack>
      <StatusBar />
      <PortalHost />
    </View>
  );
}
