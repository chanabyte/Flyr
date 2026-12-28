import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { checkConflicts, type Conflict } from "@/lib/api";
import type { CalendarEvent } from "@/lib/types";

const MAX_SHOWN = 3;

/**
 * Asks the server which existing calendar events overlap `event`'s times,
 * waiting until the times stop changing for 500ms. Any error (offline, signed
 * out, ...) just means no warning: this check must never get in the way.
 */
export function useConflicts(event: CalendarEvent | null, enabled: boolean): Conflict[] {
  // Only re-check when the times change, not when the title or location do
  const key = event && enabled ? JSON.stringify([event.start, event.end]) : null;
  // Remember which times the result is for, so a stale result is never shown
  const [result, setResult] = useState<{ key: string; conflicts: Conflict[] } | null>(null);

  useEffect(() => {
    if (!key) return;
    const [start, end] = JSON.parse(key);
    let current = true;
    const timer = setTimeout(() => {
      checkConflicts(start, end)
        .then((conflicts) => current && setResult({ key, conflicts }))
        .catch(() => {});
    }, 500);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key]);

  return result && result.key === key ? result.conflicts : [];
}

/**
 * Small amber warning under the date pickers, e.g. "Overlaps: Team meeting 7:00–8:00 PM".
 * `eventDay` is the reviewed event's start; conflicts on other days also show their date.
 */
export function ConflictNotice({ conflicts, eventDay }: { conflicts: Conflict[]; eventDay: Date }) {
  if (conflicts.length === 0) return null;
  const shown = conflicts.slice(0, MAX_SHOWN);
  const more = conflicts.length - shown.length;
  return (
    <View style={styles.box} accessibilityRole="alert">
      <Text style={styles.title}>Overlaps:</Text>
      {shown.map((c, i) => (
        <Text key={i} style={styles.text} numberOfLines={2}>
          {c.summary} <Text style={styles.time}>{describeTime(c, eventDay)}</Text>
        </Text>
      ))}
      {more > 0 && <Text style={styles.text}>+{more} more</Text>}
    </View>
  );
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const day = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** "7:00–8:00 PM", "Sat, Nov 14, 7:00–8:00 PM", "Sat, Nov 14, 11:00 PM–Sun, Nov 15, 1:00 AM" or "(all day)" */
function describeTime(c: Conflict, eventDay: Date): string {
  if (c.allDay) return "(all day)";
  const start = new Date(c.start);
  const end = new Date(c.end);
  if (!sameDay(start, end)) return `${day(start)}, ${time(start)}–${day(end)}, ${time(end)}`;
  const [s, e] = [time(start), time(end)];
  // "7:00 PM–8:00 PM" -> "7:00–8:00 PM" when both share the same AM/PM suffix
  const suffix = /\s?[AP]M$/i.exec(s)?.[0];
  const range = suffix && e.endsWith(suffix) ? `${s.slice(0, -suffix.length)}–${e}` : `${s}–${e}`;
  return sameDay(start, eventDay) ? range : `${day(start)}, ${range}`;
}

const styles = StyleSheet.create({
  box: { gap: 2, padding: 12, borderRadius: 10, backgroundColor: "#fef7e0" },
  title: { fontSize: 14, fontWeight: "600", color: "#b06000" },
  text: { fontSize: 14, color: "#b06000" },
  time: { fontWeight: "600" },
});
