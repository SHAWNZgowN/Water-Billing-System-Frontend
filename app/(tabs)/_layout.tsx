import { Tabs } from "expo-router";

// Tab shell matches the prototype: Work, History and Sync tabs visible; Login
// and the later capture/image-viewer routes sit outside the tab bar.
export default function TabsLayout() {
  return (
    <Tabs>
      <Tabs.Screen name="work" options={{ title: "Work" }} />
      <Tabs.Screen name="history" options={{ title: "History" }} />
      <Tabs.Screen name="sync" options={{ title: "Sync" }} />
    </Tabs>
  );
}
