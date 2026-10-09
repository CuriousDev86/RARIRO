import { router } from "expo-router";

/** Leave a report by popping it — never push Trips on top of a filled invoice. */
export function leaveDetail() {
  if (router.canGoBack()) router.back();
  else router.replace("/home");
}
