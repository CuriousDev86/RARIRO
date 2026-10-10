import { Link } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { ui } from "./ui";

const PAGES = [
  { href: "/home", label: "Your trips" },
  { href: "/notices", label: "Notices" },
  { href: "/backlog", label: "Unsent reports" },
  { href: "/custom", label: "Extra report" },
  { href: "/history", label: "Past jobs" },
  { href: "/profile", label: "Your details" },
] as const;

export function FieldNav({ current }: { current: (typeof PAGES)[number]["href"] }) {
  return (
    <View style={{ marginTop: 28 }}>
      <Text style={ui.kicker}>Menu</Text>
      {PAGES.filter((page) => page.href !== current).map((page) => (
        <Link key={page.href} href={page.href} replace asChild>
          <Pressable style={ui.link}>
            <Text style={ui.linkText}>{page.label}</Text>
          </Pressable>
        </Link>
      ))}
    </View>
  );
}
