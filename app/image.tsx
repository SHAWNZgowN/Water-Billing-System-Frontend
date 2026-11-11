import { useLocalSearchParams, useRouter } from "expo-router";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { ImageViewer } from "@/components/readings/ImageViewer";
import { useReadingImage } from "@/lib/readings/useReadingImage";

// Full-screen image viewer route outside the tab bar; the reading arrives as route state.
export default function ImageViewerRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<{ reading_id?: string }>();
  const readingId = Number(params.reading_id);

  if (!Number.isInteger(readingId) || readingId <= 0) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-black p-4">
        <Text accessibilityRole="alert" className="text-center text-red-300">
          This meter photo isn&apos;t available.
        </Text>
        <Button
          accessibilityLabel="Close meter photo"
          variant="outline"
          onPress={() => router.back()}
        >
          <Text>Close</Text>
        </Button>
      </View>
    );
  }

  return <ReadingImage readingId={readingId} onClose={() => router.back()} />;
}

function ReadingImage({ readingId, onClose }: { readingId: number; onClose: () => void }) {
  const result = useReadingImage(readingId);
  return <ImageViewer readingId={readingId} result={result} onClose={onClose} />;
}
