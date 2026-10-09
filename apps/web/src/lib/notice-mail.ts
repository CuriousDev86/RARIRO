export async function sendNoticeEmail(params: {
  to: string;
  subject: string;
  text: string;
}): Promise<void> {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.NOTICE_EMAIL_FROM?.trim();
  if (!key || !from || !params.to.trim()) return;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [params.to.trim()],
      subject: params.subject,
      text: params.text,
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail || `Email failed (${response.status})`);
  }
}
