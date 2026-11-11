import { ActivityIndicator, Image, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { ReadingImageResult } from "@/lib/readings/useReadingImage";

/** Full-screen meter photo fetched with the signed-in reader's token. */
export function ImageViewer({
  readingId,
  result,
  onClose,
}: {
  readingId: number;
  result: ReadingImageResult;
  onClose: () => void;
}) {
  return (
    <View className="flex-1 bg-black">
      <View className="min-h-14 flex-row items-center gap-2 border-b border-white/15 px-3">
        <Button accessibilityLabel="Close meter photo" variant="ghost" onPress={onClose}>
          <Text className="text-white">Close</Text>
        </Button>
        <View className="gap-0.5">
          <Text className="font-semibold text-white">Meter photo</Text>
          <Text className="text-sm text-white/70">Reading {readingId}</Text>
        </View>
      </View>

      <View className="flex-1 items-center justify-center p-4">
        {result.status === "loading" ? (
          <View className="items-center gap-2">
            <ActivityIndicator accessibilityLabel="Loading meter photo" color="#ffffff" />
            <Text className="text-white/70">Loading meter photo{"\u2026"}</Text>
          </View>
        ) : result.status === "error" || !result.uri ? (
          <View className="items-center gap-3">
            <Text accessibilityRole="alert" className="text-center text-red-300">
              {result.error ?? "Couldn't load the meter photo."}
            </Text>
            {result.canRetry ? (
              <Button accessibilityLabel="Try again" variant="outline" onPress={result.retry}>
                <Text>Try again</Text>
              </Button>
            ) : null}
          </View>
        ) : (
          <Image
            accessibilityLabel="Meter photo"
            className="h-full w-full"
            resizeMode="contain"
            source={{ uri: result.uri }}
          />
        )}
      </View>

      <View className="min-h-10 justify-center border-t border-white/15 px-4">
        <Text className="text-sm text-white/70">
          Fetched with your sign-in; not a public link.
        </Text>
      </View>
    </View>
  );
}
