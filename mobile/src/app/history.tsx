import { useCallback, useState } from "react";
import { Alert, FlatList, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { router, Stack, useFocusEffect } from "expo-router";
import { Button } from "@/components/Button";
import { deviceTimeZone } from "@/lib/api";
import { toForm } from "@/lib/event";
import { eventStore } from "@/lib/eventStore";
import { history, type HistoryEntry } from "@/lib/history";

export default function HistoryScreen() {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);

  const reload = useCallback(() => {
    history.list().then(setEntries).catch(() => setEntries([]));
  }, []);
  // Reload every time the screen is shown, e.g. after adding an event on the review screen
  useFocusEffect(reload);

  function open(entry: HistoryEntry) {
    eventStore.set({ event: entry.event, rawText: entry.rawText, ocrConfidence: entry.ocrConfidence }, entry.id);
    router.push("/review");
  }

  function confirmDelete(entry: HistoryEntry) {
    Alert.alert("Delete this scan?", entry.event.summary, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => history.remove(entry.id).finally(reload),
      },
    ]);
  }

  function confirmClear() {
    Alert.alert("Clear all history?", "This removes every saved scan from this phone. Events already in your calendar stay there.", [
      { text: "Cancel", style: "cancel" },
      { text: "Clear all", style: "destructive", onPress: () => history.clear().finally(reload) },
    ]);
  }

  async function openLink(url: string) {
    try {
      await Linking.openURL(url);
    } catch (err) {
      Alert.alert("Couldn't open Google Calendar", err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () =>
            entries && entries.length > 0 ? (
              <Pressable onPress={confirmClear} hitSlop={8}>
                <Text style={styles.headerAction}>Clear all</Text>
              </Pressable>
            ) : null,
        }}
      />
      {entries && entries.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>No scans yet</Text>
          <Text style={styles.emptyText}>Flyers you scan show up here, so you can add them again later.</Text>
          <Button title="Scan a flyer" onPress={() => router.back()} />
        </View>
      ) : (
        <FlatList
          style={styles.list}
          contentContainerStyle={styles.listContent}
          data={entries ?? []}
          keyExtractor={(e) => e.id}
          ListFooterComponent={
            entries && entries.length > 0 ? <Text style={styles.hint}>Long-press a scan to delete it.</Text> : undefined
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => open(item)}
              onLongPress={() => confirmDelete(item)}
              style={({ pressed }) => [styles.card, pressed && { opacity: 0.6 }]}
            >
              <View style={styles.titleRow}>
                <Text style={styles.title} numberOfLines={2}>
                  {item.event.summary || "Untitled event"}
                </Text>
                {item.addedLink && (
                  <Pressable onPress={() => openLink(item.addedLink!)} hitSlop={8} style={styles.badge}>
                    <Text style={styles.badgeText}>Added ↗</Text>
                  </Pressable>
                )}
              </View>
              <Text style={styles.when}>{formatWhen(item)}</Text>
              {!!item.event.location && (
                <Text style={styles.location} numberOfLines={1}>
                  {item.event.location}
                </Text>
              )}
              <Text style={styles.scanned}>Scanned {formatScanned(item.scannedAt)}</Text>
            </Pressable>
          )}
        />
      )}
    </>
  );
}

const dayFmt: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };
const timeFmt: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** "Sat, Nov 14 · 7:00 PM – 10:00 PM", "Fri, Nov 20 (all day)", "Fri, Nov 20 – Sun, Nov 22" */
function formatWhen(entry: HistoryEntry): string {
  try {
    const f = toForm(entry.event, deviceTimeZone());
    if (isNaN(f.start.getTime())) return "Date unknown";
    const startDay = f.start.toLocaleDateString(undefined, dayFmt);
    if (f.allDay) {
      return sameDay(f.start, f.end) ? `${startDay} (all day)` : `${startDay} – ${f.end.toLocaleDateString(undefined, dayFmt)}`;
    }
    const startTime = f.start.toLocaleTimeString(undefined, timeFmt);
    if (isNaN(f.end.getTime())) return `${startDay} · ${startTime}`;
    const endTime = f.end.toLocaleTimeString(undefined, timeFmt);
    return sameDay(f.start, f.end)
      ? `${startDay} · ${startTime} – ${endTime}`
      : `${startDay} ${startTime} – ${f.end.toLocaleDateString(undefined, dayFmt)} ${endTime}`;
  } catch {
    return "Date unknown";
  }
}

function formatScanned(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return sameDay(d, new Date())
    ? `today, ${d.toLocaleTimeString(undefined, timeFmt)}`
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: "#fff" },
  listContent: { padding: 20, gap: 12 },
  card: { gap: 4, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: "#dadce0", backgroundColor: "#fff" },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  title: { flex: 1, fontSize: 16, fontWeight: "600", color: "#202124" },
  badge: { backgroundColor: "#e6f4ea", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  badgeText: { color: "#137333", fontSize: 12, fontWeight: "600" },
  when: { fontSize: 14, color: "#3c4043" },
  location: { fontSize: 14, color: "#5f6368" },
  scanned: { fontSize: 12, color: "#80868b", marginTop: 2 },
  hint: { textAlign: "center", color: "#80868b", fontSize: 12, marginTop: 4 },
  headerAction: { color: "#1a73e8", fontSize: 16 },
  empty: { flex: 1, padding: 20, gap: 12, justifyContent: "center", backgroundColor: "#fff" },
  emptyTitle: { fontSize: 20, fontWeight: "600", textAlign: "center" },
  emptyText: { color: "#5f6368", textAlign: "center", marginBottom: 8 },
});
