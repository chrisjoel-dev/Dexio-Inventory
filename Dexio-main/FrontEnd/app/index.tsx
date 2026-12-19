// app/index.tsx
import { getSession } from "@/services/session";
import { router } from "expo-router";
import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";

export default function RootIndex() {
  useEffect(() => {
    (async () => {
      try {
        await getSession();
        router.replace("/(tabs)/Home");
      } catch {
        router.replace("/(auth)/login");
      }
    })();
  }, []);

  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <ActivityIndicator />
    </View>
  );
}
