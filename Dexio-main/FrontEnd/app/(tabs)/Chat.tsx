// app/(tabs)/Chat.tsx
import { FontAwesome } from "@expo/vector-icons";
import { useBottomTabBarHeight } from "@react-navigation/bottom-tabs";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react-native";
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  Image,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import RecipeCard from "@/app/RecipeCard";
import {
  apiFetchInventoryForOpenAI,
  apiGetUserProfile,
  apiService,
} from "@/services/api";
import { getSession } from "@/services/session";
import RecipeBookModal from "../recipebookmodal";

interface Message {
  type: "user" | "bot" | "typing";
  text: string;
  contentType?: "chat" | "recipe" | "diet";
}

const detectContentType = (prompt: string): "chat" | "recipe" | "diet" => {
  const lower = prompt.toLowerCase();
  if (
    lower.includes("receta") ||
    lower.includes("recipe") ||
    lower.includes("cocinar") ||
    lower.includes("cook") ||
    lower.includes("preparar") ||
    lower.includes("dish") ||
    lower.includes("plato")
  )
    return "recipe";
  if (
    lower.includes("plan de dieta") ||
    lower.includes("diet plan") ||
    lower.includes("meal plan") ||
    lower.includes("régimen") ||
    lower.includes("nutrition plan")
  )
    return "diet";
  return "chat";
};

// Extended detection with more Spanish/English phrases
const detectContentTypeV2 = (prompt: string): "chat" | "recipe" | "diet" => {
  const lower = prompt.toLowerCase();
  if (
    lower.includes("receta") ||
    lower.includes("recipe") ||
    lower.includes("cocinar") ||
    lower.includes("cook") ||
    lower.includes("preparar") ||
    lower.includes("dish") ||
    lower.includes("plato")
  )
    return "recipe";
  if (
    lower.includes("plan de dieta") ||
    lower.includes("plan alimenticio") ||
    lower.includes("plan nutricional") ||
    lower.includes("menu semanal") ||
    lower.includes("menú semanal") ||
    lower.includes("plan semanal") ||
    lower.includes("régimen") ||
    lower.includes("regimen") ||
    lower.includes("dieta") ||
    lower.includes("diet plan") ||
    lower.includes("meal plan") ||
    lower.includes("nutrition plan")
  )
    return "diet";
  return "chat";
};

// ===== Word cap config =====
const MAX_WORDS = 100;
const countWords = (s: string) =>
  s.trim() ? s.trim().split(/\s+/).filter(Boolean).length : 0;

export default function ChatScreen() {
  const insets = useSafeAreaInsets();
  const tabBarH = useBottomTabBarHeight();

  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [userName, setUserName] = useState<string>("");
  const [isChatActive, setIsChatActive] = useState(false);

  const [isRecipeBookVisible, setIsRecipeBookVisible] = useState(false);

  const [isContentModalVisible, setIsContentModalVisible] = useState(false);
  const [selectedContent, setSelectedContent] = useState("");
  const [contentTitle, setContentTitle] = useState("");

  const listRef = useRef<FlatList<Message>>(null);
  const animatedHeight = useRef(new Animated.Value(180)).current;
  const keyboardOffset = useRef(new Animated.Value(0)).current;
  const basePadding = useRef(new Animated.Value(tabBarH + insets.bottom + 2));
  const combinedPadding = useRef(
    Animated.add(basePadding.current, keyboardOffset)
  ).current;

  const placeholders = useMemo(
    () => [
      require("@/assets/images/spicyy.gif"),
      require("@/assets/images/sleep.gif"),
      require("@/assets/images/robot.gif"),
      require("@/assets/images/ready.gif"),
    ],
    []
  );
  const [placeholderIndex, setPlaceholderIndex] = useState(0);

  // ===== Word counter derived state =====
  const wordCount = countWords(input);

  useEffect(() => {
    (async () => {
      const session = await getSession();
      setUserName(session.name ?? "User");
    })();
    setPlaceholderIndex(Math.floor(Math.random() * placeholders.length));
  }, [placeholders.length]);

  useEffect(() => {
    Animated.timing(animatedHeight, {
      toValue: isChatActive ? 70 : 180,
      duration: 400,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [animatedHeight, isChatActive]);

  useEffect(() => {
    basePadding.current.setValue(tabBarH + insets.bottom + 2);
  }, [tabBarH, insets.bottom]);

  const animateKeyboard = useCallback(
    (toValue: number, duration: number = 220) => {
      Animated.timing(keyboardOffset, {
        toValue,
        duration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
    },
    [keyboardOffset]
  );

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const handleShow = (event: KeyboardEvent) => {
      const keyboardHeight = Math.max(
        (event?.endCoordinates?.height ?? 0) - insets.bottom,
        0
      );
      const duration = event?.duration ?? (Platform.OS === "ios" ? 250 : 160);
      animateKeyboard(keyboardHeight, duration);
    };

    const handleHide = (event?: KeyboardEvent) => {
      const duration = event?.duration ?? (Platform.OS === "ios" ? 250 : 160);
      animateKeyboard(0, duration);
    };

    const showSubscription = Keyboard.addListener(showEvent, handleShow);
    const hideSubscription = Keyboard.addListener(hideEvent, handleHide);

    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, [animateKeyboard, insets.bottom]);
  const listData = useMemo(() => {
    const base = [...messages];
    if (isLoading) {
      base.push({ type: "typing", text: "Assistant is thinking..." });
    }
    return base.reverse();
  }, [isLoading, messages]);

  const showContentModal = (content: string) => {
    setSelectedContent(content);
    setContentTitle(content.split("\n").find((ln) => ln.trim()) || "Recipe");
    setIsContentModalVisible(true);
  };

  // ---- Input onChange with cap to 100 words ----
  const handleChangeInput = (txt: string) => {
    const parts = txt.trim().length ? txt.split(/\s+/) : [];
    if (parts.length > MAX_WORDS) {
      const capped = parts.slice(0, MAX_WORDS).join(" ");
      setInput(capped);
      return;
    }
    const prevWords = countWords(input);
    if (parts.length === MAX_WORDS && prevWords === MAX_WORDS && txt.length > input.length) {
      return;
    }
    setInput(txt);
  };

  const handleSend = async () => {
    const raw = input.trim();
    if (!raw) return;

    if (!isChatActive) setIsChatActive(true);

    const userMessage: Message = { type: "user", text: raw, contentType: "chat" };
    setInput("");
    setIsLoading(true);
    setMessages((prev) => [...prev, userMessage]);

    try {
      const { householdId } = await getSession();
      const inventoryData = await apiFetchInventoryForOpenAI(householdId);

      const context = inventoryData.ok
        ? `Current user inventory: ${JSON.stringify(inventoryData.data.items)}`
        : "Inventory could not be obtained.";

      // Fetch onboarding/preferences and build a concise context string
      const profileRes = await apiGetUserProfile().catch(() => null);
      const form = profileRes && (profileRes as any).ok
        ? (profileRes as any).data.onboarding
        : null;
      const dbUser = profileRes && (profileRes as any).ok
        ? (profileRes as any).data.user
        : null;

      const sections: string[] = [];
      if (form) {
        const diets = Array.isArray(form.dietStyles) ? form.dietStyles : [];
        const allergies = Array.isArray(form.allergies) ? form.allergies : [];
        const appliances = Array.isArray(form.appliances) ? form.appliances : [];

        if (diets.length || form.dietOther) {
          sections.push(
            `Diets: ${[...diets, ...(form.dietOther ? [form.dietOther] : [])].join(", ")}`
          );
        }
        if (allergies.length || form.allergyOther) {
          sections.push(
            `Alergies/avoid: ${[
              ...allergies,
              ...(form.allergyOther ? [form.allergyOther] : []),
            ].join(", ")}`
          );
        }
        if (form.goal) sections.push(`Health goal: ${form.goal}`);
        if (form.activity) sections.push(`Activity: ${form.activity}`);
        if (form.avoidIngredients)
          sections.push(`Avoid Ingredients: ${form.avoidIngredients}`);
        if (form.measurement) sections.push(`Measurement: ${form.measurement}`);
        if (appliances.length || form.applianceOther) {
          sections.push(
            `Appliances: ${[
              ...appliances,
              ...(form.applianceOther ? [form.applianceOther] : []),
            ].join(", ")}`
          );
        }
      }

      const prefsContext = sections.length
        ? `USER_PREFERENCES: ${sections.join("; ")}. Cumple estrictamente con alergias y restricciones.`
        : "USER_PREFERENCES: no disponibles";

      // Build forbidden ingredients strictly from DB values (no synonyms)
      const forbiddenSet = new Set<string>();
      const allergiesArr: string[] = Array.isArray((form as any)?.allergies)
        ? ((form as any).allergies as string[])
        : [];
      for (const a of allergiesArr) {
        const v = (a || "").toString().trim().toLowerCase();
        if (v) forbiddenSet.add(v);
      }
      const avoidRaw = (form as any)?.avoidIngredients ?? (dbUser as any)?.avoidIngredients;
      if (typeof avoidRaw === "string" && avoidRaw.trim()) {
        avoidRaw
          .split(/[,;\n]/)
          .map((s: string) => s.trim())
          .filter(Boolean)
          .forEach((s: string) => forbiddenSet.add(s.toLowerCase()));
      }
      const forbiddenList = Array.from(forbiddenSet);

      const expectedType = detectContentTypeV2(raw);
      const result = await apiService.sendMessage(
        raw,
        [
          { role: "assistant", content: `CONTEXT: ${context}` },
          { role: "assistant", content: prefsContext },
          ...(forbiddenList.length
            ? [
                {
                  role: "assistant" as const,
                  content:
                    `FORBIDDEN_INGREDIENTS: ${forbiddenList.join(", ")}. ` +
                    `STRICT: true. Never include these in Ingredients. If a typical meal includes any, replace with safe alternatives and list them under Substitutions.`,
                },
              ]
            : []),
        ],
        expectedType
      );

      const botMessage: Message = {
        type: "bot",
        text: result.success
          ? result.response ?? "No response"
          : result.error ?? "Unknown error",
        contentType: expectedType,
      };

      setMessages((prev) => [...prev, botMessage]);

      // If the user asked for a diet plan, show it immediately in the modal
      if (expectedType === "diet" && result.success && botMessage.text.trim()) {
        showContentModal(botMessage.text);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        { type: "bot", text: "Error sending message.", contentType: "chat" },
      ]);
    } finally {
      setIsLoading(false);
      requestAnimationFrame(() =>
        listRef.current?.scrollToOffset({ offset: 0, animated: true })
      );
    }
  };

  const renderMessageItem = ({ item }: { item: Message }) => {
    if (item.type === "user") {
      return (
        <View style={[styles.messageBubble, styles.userBubble]}>
          <Text style={[styles.messageText, styles.userMessageText]}>{item.text}</Text>
        </View>
      );
    }
    if (item.type === "typing") {
      return (
        <View style={styles.typingBubble}>
          <ActivityIndicator size="small" color="#0f5b4a" />
          <Text style={styles.typingText}>{item.text}</Text>
        </View>
      );
    }
    if (item.contentType === "recipe" || item.contentType === "diet") {
      return (
        <RecipeCard
          content={item.text}
          type={item.contentType}
          onShowContent={showContentModal}
        />
      );
    }
    return (
      <View style={[styles.messageBubble, styles.botBubble]}>
        <Text style={[styles.messageText, styles.botMessageText]}>{item.text}</Text>
      </View>
    );
  };

  const content = (
    <Animated.View
      style={[
        styles.container,
        {
          paddingTop: insets.top,
          paddingBottom: combinedPadding,
        },
      ]}
    >
      {/* Header */}
      <Animated.View style={[styles.hero, { height: animatedHeight }]}>
        <LinearGradient
          colors={["#0a5a51", "#2a8f78", "#6bd5a1"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.heroHeader}>
          <Pressable
            style={[styles.iconButton, { opacity: 0.85 }]}
            onPress={() => setIsRecipeBookVisible(true)}
          >
            <FontAwesome name="book" size={20} color="#fff" />
          </Pressable>
        </View>

        {!isChatActive && (
          <>
            <Text style={styles.heroGreeting}>
              Hello {userName.charAt(0).toUpperCase() + userName.slice(1)}
            </Text>
            <Text style={styles.heroMessage}>
              Ask me about recipes, diet plans, or your kitchen inventory.
            </Text>
          </>
        )}
      </Animated.View>

      {/* Chat body */}
      {messages.length === 0 && !isLoading ? (
        <View style={styles.emptyState}>
          <Image
            source={placeholders[placeholderIndex]}
            style={styles.placeholderImage}
            resizeMode="contain"
          />
        </View>
      ) : (
        <FlatList
          ref={listRef}
          style={{ flex: 1 }}
          data={listData}
          inverted
          renderItem={renderMessageItem}
          keyExtractor={(_, i) => String(i)}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={true}
          maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
          contentContainerStyle={[styles.listContent, { flexGrow: 1 }]}
          scrollEventThrottle={16}
          removeClippedSubviews={false}
          pointerEvents="auto"
        />
      )}


      {/* Input bar */}
      <View style={styles.composerWrapper}>
        <View style={styles.searchContainer}>
          <TextInput
            placeholder="Write a message..."
            value={input}
            onChangeText={handleChangeInput}
            style={styles.searchInput}
            onSubmitEditing={handleSend}
            returnKeyType="send"
            placeholderTextColor="#7aa698"
            multiline
          />
          {/* Word counter */}
          <Text
            style={[
              styles.wordCounter,
              wordCount >= MAX_WORDS ? styles.wordCounterMax : undefined,
            ]}
          >
            {wordCount}/{MAX_WORDS}
          </Text>
          <Pressable style={styles.sendButton} onPress={handleSend}>
            <FontAwesome name="send" size={20} color="#0f5b4a" />
          </Pressable>
        </View>
      </View>

      {/* Modals */}
      <RecipeBookModal
        visible={isRecipeBookVisible}
        onClose={() => setIsRecipeBookVisible(false)}
        onSelectRecipe={(r) => showContentModal(r.content)}
      />

      {/* Recipe modal */}
      <Modal
        visible={isContentModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setIsContentModalVisible(false)}
      >
        <View style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={1}>
              {contentTitle}
            </Text>
            <Pressable
              style={styles.modalCloseButton}
              onPress={() => setIsContentModalVisible(false)}
            >
              <FontAwesome name="times" size={24} color="#666" />
            </Pressable>
          </View>

          <FlatList
            data={selectedContent.split("\n")}
            keyExtractor={(_, i) => `ln-${i}`}
            renderItem={({ item }) => <Text style={styles.modalText}>{item}</Text>}
            contentContainerStyle={{ padding: 20 }}
          />
        </View>
      </Modal>
    </Animated.View>
  );

  return content;
}

/* ---------------- styles ---------------- */
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f1fbf5", paddingHorizontal: 20 },
  hero: { borderRadius: 28, overflow: "hidden", marginBottom: 16 },
  heroHeader: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingTop: 14,
  },
  iconButton: { padding: 10, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.2)" },
  heroGreeting: {
    fontSize: 28,
    fontWeight: "800",
    color: "#ffffff",
    marginTop: 12,
    marginLeft: 20,
  },
  heroMessage: {
    fontSize: 16,
    color: "#d8f7ea",
    lineHeight: 22,
    marginLeft: 20,
    marginTop: 4,
  },
  emptyState: { flex: 1, justifyContent: "center", alignItems: "center" },
  placeholderImage: { width: 200, height: 200, opacity: 0.9 },
  listContent: { paddingVertical: 14 },
  messageBubble: {
    paddingHorizontal: 22,
    paddingVertical: 16,
    borderRadius: 22,
    maxWidth: "92%",
    marginBottom: 10,
  },
  userBubble: { alignSelf: "flex-end", backgroundColor: "#2a8f78" },
  botBubble: {
    alignSelf: "flex-start",
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#c9e9da",
  },
  messageText: { fontSize: 15, lineHeight: 22 },
  userMessageText: { color: "#ffffff" },
  botMessageText: { color: "#0f4339" },
  composerWrapper: { paddingTop: 6, backgroundColor: "#f1fbf5" },
  searchContainer: {
    flexDirection: "row",
    backgroundColor: "#ffffff",
    borderRadius: 30,
    alignItems: "center",
    paddingLeft: 18,
    borderWidth: 1,
    borderColor: "#c9e9da",
    minHeight: 56,
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
    color: "#0f4339",
    textAlignVertical: "center",
    paddingVertical: 10,
    paddingRight: 8,
    maxHeight: 120,
  },
  wordCounter: { fontSize: 12, marginRight: 8, color: "#4c6b61" },
  wordCounterMax: { fontWeight: "700", color: "#b00020" },
  sendButton: { paddingHorizontal: 16, paddingVertical: 12 },
  modalContainer: { flex: 1, backgroundColor: "#f1fbf5" },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: "#c9e9da",
  },
  modalTitle: { fontSize: 18, fontWeight: "600", color: "#0f4339", flex: 1 },
  modalCloseButton: { padding: 4 },
  modalText: { fontSize: 16, lineHeight: 24, color: "#0f4339", marginBottom: 8 },
  typingBubble: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#c9e9da",
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingVertical: 14,
    marginBottom: 10,
    maxWidth: "75%",
  },
  typingText: { marginLeft: 8, color: "#4c6b61", fontSize: 14 },
});



