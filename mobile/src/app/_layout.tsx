import { Pressable, Text } from "react-native";
import { router, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";

export default function RootLayout() {
  return (
    <>
      <StatusBar style="dark" />
      <Stack>
        <Stack.Screen
          name="index"
          options={{
            title: "Flyr",
            headerRight: () => (
              <Pressable onPress={() => router.push("/history")} hitSlop={8}>
                <Text style={{ color: "#1a73e8", fontSize: 16 }}>History</Text>
              </Pressable>
            ),
          }}
        />
        <Stack.Screen name="review" options={{ title: "Review event" }} />
        <Stack.Screen name="history" options={{ title: "History" }} />
        <Stack.Screen name="auth" options={{ headerShown: false, animation: "none" }} />
      </Stack>
    </>
  );
}
