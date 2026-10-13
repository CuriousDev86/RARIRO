import {
  AccountRole,
  NoticeKind,
  buildInvoiceNotice,
  canCreateInvoiceNotice,
  type NoticeKind as Kind,
} from "@rariro/domain";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendNoticeEmail } from "@/lib/notice-mail";

export async function notifyInvoiceOwner(params: {
  supabase: SupabaseClient;
  actorId: string;
  ownerId: string;
  invoiceId: string;
  invoiceLabel: string;
  kind: Kind;
  reason?: string | null;
  shift?: boolean;
}): Promise<void> {
  if (!canCreateInvoiceNotice({ id: params.actorId, accountRole: AccountRole.Admin })) return;
  const copy = buildInvoiceNotice(params.kind, params.invoiceLabel, params.reason, { shift: params.shift });
  const { error } = await params.supabase.from("notices").insert({
    user_id: params.ownerId,
    invoice_id: params.invoiceId,
    kind: params.kind,
    title: copy.title,
    body: copy.body,
  });
  if (error) throw new Error(error.message);
  const { data: profile } = await params.supabase
    .from("profiles")
    .select("email")
    .eq("id", params.ownerId)
    .maybeSingle();
  if (!profile?.email) return;
  await sendNoticeEmail({ to: profile.email, subject: copy.subject, text: copy.body });
}
