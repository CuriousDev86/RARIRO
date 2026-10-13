import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, Text } from "react-native";
import { FieldShell, MoreLinks } from "../lib/field-nav";
import { ui } from "../lib/ui";
import { supabase } from "../lib/supabase";

export default function MoreScreen() {
  const [unread, setUnread] = useState(0);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void (async () => {
        const { data: session } = await supabase.auth.getSession();
        if (!session.session) {
          router.replace("/");
          return;
        }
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
    <FieldShell current="/more">
      <ScrollView style={ui.wrap} contentContainerStyle={{ paddingBottom: 24 }}>
        <Text style={ui.title}>More</Text>
        <Text style={ui.sub}>
          Notices, extra reports, and your details. Daily work stays on Trips, Unsent, and Past.
          {unread > 0 ? ` ${unread} unread ${unread === 1 ? "notice" : "notices"}.` : ""}
        </Text>
        <MoreLinks current="/more" />
        <Pressable
          style={ui.button}
          onPress={async () => {
            await supabase.auth.signOut();
            router.replace("/");
          }}
        >
          <Text style={ui.buttonText}>Log out</Text>
        </Pressable>
      </ScrollView>
    </FieldShell>
  );
}
