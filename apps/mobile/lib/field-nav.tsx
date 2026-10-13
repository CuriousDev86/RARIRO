import { Link, useFocusEffect } from "expo-router";
import { useCallback, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, ui } from "./ui";
import { supabase } from "./supabase";

export const FIELD_TABS = [
  { href: "/home", label: "Trips", a11y: "Your trips" },
  { href: "/backlog", label: "Unsent", a11y: "Unsent reports" },
  { href: "/history", label: "Past", a11y: "Past jobs" },
  { href: "/more", label: "More", a11y: "More" },
] as const;

export type FieldNavCurrent =
  | (typeof FIELD_TABS)[number]["href"]
  | "/notices"
  | "/custom"
  | "/profile";

const MORE_PAGES = ["/more", "/notices", "/custom", "/profile"] as const;

function activeTab(current: FieldNavCurrent): (typeof FIELD_TABS)[number]["href"] {
  if (current === "/home" || current === "/backlog" || current === "/history") return current;
  return "/more";
}

function FieldTabBar({ current }: { current: FieldNavCurrent }) {
  const insets = useSafeAreaInsets();
  const selected = activeTab(current);
  const [unread, setUnread] = useState(0);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void (async () => {
        const { data: session } = await supabase.auth.getSession();
        if (!session.session) return;
        const { count } = await supabase
          .from("notices")
          .select("id", { count: "exact", head: true })
          .eq("user_id", session.session.user.id)
          .is("read_at", null);
        if (!cancelled) setUnread(count ?? 0);
      })();
      return () => {
        cancelled = true;
      };
    }, []),
  );

  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      {FIELD_TABS.map((tab) => {
        const on = tab.href === selected;
        const showBadge = tab.href === "/more" && unread > 0;
        return (
          <Link key={tab.href} href={tab.href} replace asChild>
            <Pressable
              style={styles.tab}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel={showBadge ? `${tab.a11y}, ${unread} unread` : tab.a11y}
              accessibilityState={{ selected: on }}
            >
              <View>
                <Text style={[styles.tabLabel, on ? styles.tabOn : null]}>{tab.label}</Text>
                {showBadge ? <View style={styles.badge} /> : null}
              </View>
            </Pressable>
          </Link>
        );
      })}
    </View>
  );
}

export function FieldShell({ current, children }: { current: FieldNavCurrent; children: ReactNode }) {
  return (
    <View style={styles.shell}>
      <View style={styles.body}>{children}</View>
      <FieldTabBar current={current} />
    </View>
  );
}

export function MoreLinks({ current }: { current: (typeof MORE_PAGES)[number] }) {
  const links = [
    { href: "/notices" as const, label: "Notices" },
    { href: "/custom" as const, label: "Extra report" },
    { href: "/profile" as const, label: "Your details" },
  ].filter((page) => page.href !== current);
  return (
    <View style={{ marginTop: 12 }}>
      {links.map((page) => (
        <Link key={page.href} href={page.href} replace asChild>
          <Pressable style={ui.navItem} hitSlop={8}>
            <Text style={ui.navItemText}>{page.label}</Text>
          </Pressable>
        </Link>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: colors.bg },
  body: { flex: 1 },
  bar: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: colors.line,
    backgroundColor: colors.panel,
    paddingTop: 8,
  },
  tab: {
    flex: 1,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  tabLabel: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "600",
  },
  tabOn: { color: colors.accent },
  badge: {
    position: "absolute",
    top: -2,
    right: -8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
});
