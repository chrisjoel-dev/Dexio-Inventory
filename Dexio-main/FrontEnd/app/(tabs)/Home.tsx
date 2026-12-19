import { Feather, FontAwesome } from "@expo/vector-icons";
import { useFocusEffect } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";

import { apiFetchInventoryList, apiGetMyHousehold, InventoryListItem } from "@/services/api";
import { getSession, updateSession } from "@/services/session";
import { BookmarkService, SavedRecipe } from "@/services/bookmarkservice";

// Utility to grab up to N random items from an array
function pickRandom<T>(arr: T[], max: number): T[] {
  if (arr.length <= max) return arr;
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, max);
}

type ExpiringDisplayItem = {
  id: string;
  name: string;
  image: string | null;
  nextExpiry: Date | null;
  expiryDateLabel: string;
  status: "expired" | "warning" | "ok" | "missing";
};

// Map each expiry status to a highlight color for the UI badges.
const STATUS_COLORS: Record<ExpiringDisplayItem["status"], string> = {
  expired: "#f26659",
  warning: "#f2a65a",
  ok: "#2a8f78",
  missing: "#9fb8ad",
};

const DAY_IN_MS = 24 * 60 * 60 * 1000;

// Normalize dates to midnight to simplify comparisons.
function startOfDay(date: Date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

// Build human-readable messages and status flags for each expiry date.
function getExpiryDetails(expiry: Date | null, todayStart: Date) {
  if (!expiry) {
    return {
      displayLabel: "No expiration date",
      status: "missing" as const,
    };
  }

  const expiryStart = startOfDay(expiry);
  const diffDays = Math.floor(
    (expiryStart.getTime() - todayStart.getTime()) / DAY_IN_MS,
  );

  let status: ExpiringDisplayItem["status"] = "ok";
  if (diffDays < 0) {
    status = "expired";
  } else if (diffDays <= 3) {
    status = "warning";
  }

  const dateLabel = expiryStart.toLocaleDateString();
  let relativeLabel: string;

  if (diffDays < 0) {
    const absDays = Math.abs(diffDays);
    const unit = absDays === 1 ? "day" : "days";
    relativeLabel = `Expired ${absDays} ${unit} ago`;
  } else if (diffDays === 0) {
    relativeLabel = "Expires today";
  } else {
    const unit = diffDays === 1 ? "day" : "days";
    relativeLabel = `Expires in ${diffDays} ${unit}`;
  }

  return {
    displayLabel: `${relativeLabel} (${dateLabel})`,
    status,
  };
}

// Prepare inventory records for the UI by cleaning fields and sorting by urgency.
function normalizeExpiringItems(
  items: InventoryListItem[],
): ExpiringDisplayItem[] {
  const todayStart = startOfDay(new Date());

  const normalized = items.map((item) => {
    const baseName = item.productId?.name?.trim();
    const name = baseName && baseName.length > 0 ? baseName : "Unnamed item";

    const imageValue = item.productId?.image?.trim();
    const image = imageValue && imageValue.length > 0 ? imageValue : null;

    const validDates = (item.expiryDates ?? [])
      .map((value) => (value ? new Date(value) : null))
      .filter((date): date is Date => !!date && !Number.isNaN(date.getTime()));

    const nextExpiry = validDates.length
      ? new Date(Math.min(...validDates.map((date) => date.getTime())))
      : null;

    const { displayLabel, status } = getExpiryDetails(
      nextExpiry,
      todayStart,
    );

    return {
      id: item._id,
      name,
      image,
      nextExpiry,
      expiryDateLabel: displayLabel,
      status,
    };
  });

  return normalized.sort((a, b) => {
    if (a.nextExpiry && b.nextExpiry) {
      return a.nextExpiry.getTime() - b.nextExpiry.getTime();
    }
    if (a.nextExpiry) return -1;
    if (b.nextExpiry) return 1;
    return a.name.localeCompare(b.name);
  });
}

export default function HomeScreen() {
  const [userName, setUserName] = useState<string>("");
  const [expiringItems, setExpiringItems] = useState<ExpiringDisplayItem[]>([]);
  const [loadingExpiries, setLoadingExpiries] = useState<boolean>(true);
  const [expiriesError, setExpiriesError] = useState<string | null>(null);
  const [savedRecipes, setSavedRecipes] = useState<SavedRecipe[]>([]);
  const [loadingRecipes, setLoadingRecipes] = useState<boolean>(true);
  const [recipesError, setRecipesError] = useState<string | null>(null);
  const [isContentModalVisible, setIsContentModalVisible] = useState(false);
  const [selectedContent, setSelectedContent] = useState("");
  const [contentTitle, setContentTitle] = useState("");
  const [refreshNonce, setRefreshNonce] = useState(0);

  useFocusEffect(
    useCallback(() => {
      setRefreshNonce(Date.now());
    }, [])
  );

  useEffect(() => {
    let isActive = true;

    async function load() {
      setLoadingExpiries(true);
      setLoadingRecipes(true);
      setExpiriesError(null);
      setRecipesError(null);

      try {
        const session = await getSession();
        if (!isActive) return;
        setUserName(session.name ?? "");
        let currentHouseholdId = session.householdId || "";

        try {
          const summaryRes = await apiGetMyHousehold();
          if (!isActive) return;
          if (summaryRes.ok) {
            const nextId = summaryRes.data.household?.householdId ?? "";
            if (nextId && nextId !== currentHouseholdId) {
              await updateSession({ householdId: nextId });
              currentHouseholdId = nextId;
            } else if (!nextId && currentHouseholdId) {
              await updateSession({ householdId: "" });
              currentHouseholdId = "";
            }
          }
        } catch {
          // If household sync fails, continue with the session's householdId.
        }

        if (!isActive) return;

        if (!currentHouseholdId) {
          setExpiringItems([]);
        } else {
          const response = await apiFetchInventoryList(currentHouseholdId);
          if (!isActive) return;
          if (!response.ok) {
            setExpiriesError(response.error);
            setExpiringItems([]);
            if (response.status === 403 || response.status === 404) {
              await updateSession({ householdId: "" });
            }
          } else {
            setExpiringItems(normalizeExpiringItems(response.data.items));
          }
        }

        const list = await BookmarkService.getSavedRecipes();
        if (!isActive) return;
        setSavedRecipes(pickRandom(list, 6));
      } catch (error: any) {
        if (!isActive) return;
        setExpiringItems([]);
        setExpiriesError(error?.message || "Unable to load data");
        setSavedRecipes([]);
        setRecipesError(error?.message || "Unable to load recipes");
      } finally {
        if (isActive) {
          setLoadingExpiries(false);
          setLoadingRecipes(false);
        }
      }
    }

    load();

    return () => {
      isActive = false;
    };
  }, [refreshNonce]);

  const greetingName = userName.trim().length > 0 ? userName.trim() : "there";

  const expiredItems = expiringItems.filter((item) => item.status === "expired");
  const upcomingExpiringItems = expiringItems.filter(
    (item) => item.status !== "expired" && item.nextExpiry !== null,
  );
  const visibleExpiringItems = upcomingExpiringItems.slice(0, 6);

  const showContentModal = (content: string) => {
    setSelectedContent(content);
    setContentTitle(content.split("\n").find((ln) => ln.trim()) || "Recipe");
    setIsContentModalVisible(true);
  };

  const getPreviewText = (r: SavedRecipe) => {
    try {
      const lines = (r.content || "").split("\n").map((l) => l.trim());
      const nonEmpty = lines.filter((l) => l.length > 0);
      // Skip the first line if it equals the title
      const startIdx = nonEmpty.length > 0 && nonEmpty[0] === r.title ? 1 : 0;
      const first = nonEmpty[startIdx] || "";
      return first.replace(/^[#>*\-\d\.\)\s]+/, "");
    } catch {
      return "";
    }
  };

  const handleExpiredPress = () => {
    const expiredNames = expiredItems.map((item) => "- " + item.name).join("\n");
    Alert.alert(
      expiredItems.length === 1 ? "Expired item" : "Expired items",
      expiredNames,
    );
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <LinearGradient
        colors={["#0a5a51", "#2a8f78", "#6bd5a1"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.hero}
      >
        <Text style={styles.heroGreeting}>Hi {greetingName}</Text>
        <Text style={styles.heroMessage}>
          Let&apos;s see what needs your attention in the kitchen today.
        </Text>
      </LinearGradient>

      {/* Expiring items section: shows pantry products that need attention soon. */}
      <View style={styles.section}>
        <View style={styles.sectionBadge}>
          <Text style={styles.sectionBadgeText}>
            Items that are about to expire
          </Text>
        </View>

        {loadingExpiries ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="small" color="#2a8f78" />
          </View>
        ) : expiriesError ? (
          <Text style={styles.emptyState}>
            Could not load expiring items: {expiriesError}
          </Text>
        ) : visibleExpiringItems.length === 0 ? (
          <Text style={styles.emptyState}>
            All caught up, nothing is expiring soon.
          </Text>
        ) : (
          <View>
            <View style={styles.cardGrid}>
              {visibleExpiringItems.map((item) => {
                const statusColor = STATUS_COLORS[item.status];
                return (
                  <View
                    key={item.id}
                    style={[styles.expiryCard, { borderColor: statusColor }]}
                  >
                    {item.image ? (
                      <View style={styles.productImageWrap}>
                        <Image
                          source={{ uri: item.image }}
                          style={styles.productImage}
                        />
                      </View>
                    ) : null}

                    <View style={styles.expiryHeader}>
                      <Text style={styles.expiryName} numberOfLines={2}>
                        {item.name}
                      </Text>
                      <View
                        style={[
                          styles.statusDot,
                          { backgroundColor: statusColor },
                        ]}
                      />
                    </View>
                    <View style={styles.dateRow}>
                      <Feather
                        name="calendar"
                        size={16}
                        color={statusColor}
                        style={styles.dateIcon}
                      />
                      <Text style={[styles.expiryDate, { color: statusColor }]}>
                        {item.expiryDateLabel}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        )}
        {!loadingExpiries && !expiriesError && expiredItems.length > 0 ? (
          <TouchableOpacity
            style={styles.expiredNoticeButton}
            onPress={handleExpiredPress}
          >
            <Text style={styles.expiredNoticeText}>
              {expiredItems.length === 1
                ? "1 Expired item. Tap to see which one."
                : `${expiredItems.length} Expired items. Tap to see which ones.`}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Saved recipes: show up to 6, each as a featured-style card */}
      <View style={styles.section}>
        <View style={styles.sectionBadge}>
          <Text style={styles.sectionBadgeText}>Saved Recipes</Text>
        </View>
        {loadingRecipes ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="small" color="#2a8f78" />
          </View>
        ) : recipesError ? (
          <Text style={styles.emptyState}>Could not load recipes: {recipesError}</Text>
        ) : savedRecipes.length === 0 ? (
          <Text style={styles.emptyState}>You have no saved recipes yet.</Text>
        ) : (
          <View>
            {savedRecipes.map((item) => (
              <TouchableOpacity
                key={item.id}
                style={styles.featuredCard}
                onPress={() => showContentModal(item.content)}
                activeOpacity={0.9}
              >
                <LinearGradient
                  colors={["#e6fbf3", "#f6fffa"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.featuredInner}
                >
                  <View style={styles.featuredIconWrap}>
                    <View style={styles.iconCircle}>
                      <FontAwesome name="cutlery" size={18} color="#0f5b4a" />
                    </View>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.featuredTitle} numberOfLines={2}>
                      {item.title}
                    </Text>
                    <Text style={styles.featuredPreview} numberOfLines={2}>
                      {getPreviewText(item)}
                    </Text>
                  </View>
                  <Feather name="chevron-right" size={20} color="#0f5b4a" />
                </LinearGradient>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>

      {/* Modal to view selected recipe content */}
      <Modal
        visible={isContentModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
      >
        <View style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle} numberOfLines={1}>
              {contentTitle}
            </Text>
            <TouchableOpacity
              style={styles.modalCloseButton}
              onPress={() => setIsContentModalVisible(false)}
            >
              <Feather name="x" size={22} color="#666" />
            </TouchableOpacity>
          </View>
          <ScrollView style={styles.modalContent}>
            <Text style={styles.modalText}>{selectedContent}</Text>
          </ScrollView>
        </View>
      </Modal>

    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingBottom: 32,
    paddingTop: 24,
    backgroundColor: "#f1fbf5",
  },
  hero: {
    paddingVertical: 32,
    paddingHorizontal: 24,
    borderRadius: 28,
    marginBottom: 32,
    shadowColor: "#0a5a51",
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.2,
    shadowRadius: 24,
    elevation: 10,
  },
  heroGreeting: {
    fontSize: 32,
    fontWeight: "800",
    color: "#ffffff",
    marginBottom: 12,
  },
  heroMessage: {
    fontSize: 16,
    color: "#d8f7ea",
    lineHeight: 22,
  },
  section: {
    marginBottom: 40,
  },
  sectionBadge: {
    alignSelf: "center",
    backgroundColor: "#d6f5e6",
    borderRadius: 24,
    paddingHorizontal: 24,
    paddingVertical: 10,
    marginBottom: 24,
  },
  sectionBadgeText: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0f5b4a",
  },
  loadingWrap: {
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 24,
  },
  emptyState: {
    textAlign: "center",
    color: "#4c6b61",
    fontSize: 15,
    fontWeight: "500",
  },
  expiredNoticeButton: {
    marginTop: 12,
    alignSelf: "center",
  },
  expiredNoticeText: {
    color: "#f26659",
    fontSize: 14,
    fontWeight: "700",
    textAlign: "center",
    textDecorationLine: "underline",
  },
  cardGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  expiryCard: {
    width: "48%",
    minWidth: 160,
    backgroundColor: "#ffffff",
    borderRadius: 20,
    paddingVertical: 20,
    paddingHorizontal: 22,
    borderWidth: 1,
    borderColor: "#c9e9da",
    shadowColor: "#0a5a51",
    shadowOpacity: 0.08,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
    alignItems: "flex-start",
    marginBottom: 18,
  },
  expiryHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  expiryName: {
    flex: 1,
    fontSize: 18,
    fontWeight: "700",
    color: "#0f4339",
    marginRight: 12,
  },
  statusDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#2a8f78",
  },
  dateRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  dateIcon: {
    marginRight: 10,
  },
  expiryDate: {
    fontSize: 15,
    fontWeight: "600",
    color: "#145348",
  },
  productImageWrap: {
    width: 72,
    height: 72,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#b7e4d3",
    backgroundColor: "#e9f7ef",
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
    marginBottom: 16,
    alignSelf: "flex-start",
  },
  productImage: {
    width: "100%",
    height: "100%",
    resizeMode: "cover",
  },
  cardRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
  },
  card: {
    width: "30%",
    minWidth: 110,
    aspectRatio: 1,
    backgroundColor: "#ffffff",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#b7e4d3",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 18,
    shadowColor: "#0a5a51",
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  cardSpacing: {
    marginRight: 18,
  },
  cardLabel: {
    color: "#0f4339",
    fontSize: 14,
    fontWeight: "600",
  },
  
  featuredCard: {
    backgroundColor: "#ffffff",
    borderRadius: 22,
    overflow: "hidden",
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "#c9e9da",
    shadowColor: "#0a5a51",
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  featuredInner: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 18,
    paddingHorizontal: 16,
    gap: 12,
  },
  featuredIconWrap: {
    paddingRight: 6,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#e6f6ef",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#c9e9da",
  },
  featuredTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: "#0f4339",
    marginBottom: 4,
  },
  featuredPreview: {
    fontSize: 13,
    color: "#4c6b61",
  },
  modalContainer: {
    flex: 1,
    backgroundColor: "#f1fbf5",
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: "#c9e9da",
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#0f4339",
    flex: 1,
    marginRight: 12,
  },
  modalCloseButton: {
    padding: 6,
    borderRadius: 12,
  },
  modalContent: {
    flex: 1,
    padding: 20,
  },
  modalText: {
    fontSize: 16,
    lineHeight: 24,
    color: "#0f4339",
  },
});

