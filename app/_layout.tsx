import "../global.css";
import { ActivityIndicator, View } from "react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { router, Stack, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useColorScheme } from "nativewind";
import { PortalHost } from "@rn-primitives/portal";
import { useEffect } from "react";
import { AuthProvider, useAuth } from "@/lib/auth/AuthProvider";
import { SubmissionSyncProvider } from "@/lib/sync/SyncProvider";

// Single-attempt queries: ApiClient already replays once on token refresh;
// user-facing retries go through the hooks' refresh().
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <SubmissionSyncProvider>
          <RootNavigator />
        </SubmissionSyncProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

function RootNavigator() {
  const { colorScheme } = useColorScheme();
  const { status } = useAuth();
  const segments = useSegments();
  const onLogin =
    segments[0] !== "(tabs)" && segments[0] !== "capture" && segments[0] !== "image";

  useEffect(() => {
    if (status === "loading") return;
    if (status === "signed-in" && onLogin) router.replace("/(tabs)/work");
    if (status === "signed-out" && !onLogin) router.replace("/");
  }, [onLogin, status]);

  return (
    <View className={colorScheme === "dark" ? "dark flex-1" : "flex-1"}>
      {status === "loading" ? (
        <View className="flex-1 items-center justify-center bg-background">
          <ActivityIndicator accessibilityLabel="Restoring session" />
        </View>
      ) : (
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="index" options={{ title: "Login" }} />
          <Stack.Screen name="(tabs)" />
        </Stack>
      )}
      <StatusBar />
      <PortalHost />
    </View>
  );
}
