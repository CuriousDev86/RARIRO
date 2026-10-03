import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";

export default function RootLayout() {
  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: "#0c1117" },
          headerTintColor: "#e8eef4",
          contentStyle: { backgroundColor: "#0c1117" },
        }}
      />
    </>
  );
}
