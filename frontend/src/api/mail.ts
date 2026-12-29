import { apiRequest, apiRequestBlob } from "./http";

export type MailSecurity = "tls" | "starttls" | "none";
export type MailServer = { host: string; port: number; security: MailSecurity; user: string; hasPassword: boolean };
export type MailAccount = {
  id: string; name: string; email: string; displayName: string; imap: MailServer; smtp: MailServer;
  allowSelfSigned: boolean; mailboxes: string[]; signature: string;
  lastCheck: { at: string; success: boolean; error: string | null } | null; created_at: string; updated_at: string;
};
export type MailServerInput = { host: string; port: number; security: MailSecurity; user: string; password?: string };
export type MailAccountInput = {
  name?: string; email: string; displayName?: string; imap: MailServerInput; smtp: MailServerInput;
  allowSelfSigned?: boolean; mailboxes?: string[]; signature?: string;
};
export type MailFolder = { path: string; name: string; delimiter: string; specialUse: string | null; depth: number; messages: number; unseen: number };
export type MailCheck = { folders: MailFolder[]; durationMs: number };

export type Address = { name: string; address: string };
export type MessageSummary = {
  uid: number; messageId: string; subject: string; from: Address | null; to: Address[]; cc: Address[]; date: string;
  seen: boolean; flagged: boolean; answered: boolean; hasAttachments: boolean; size: number; snippet: string;
};
export type MessageList = { folder: string; total: number; unseen: number; offset: number; messages: MessageSummary[] };
export type MessageFilter = "all" | "unread" | "read" | "flagged";
export type AttachmentInfo = { index: number; filename: string; contentType: string; size: number; inline: boolean; cid: string | null };
export type FullMessage = {
  uid: number; folder: string; messageId: string; inReplyTo: string; references: string[]; subject: string; date: string;
  from: Address[]; to: Address[]; cc: Address[]; bcc: Address[]; replyTo: Address[];
  html: string | null; text: string; seen: boolean; flagged: boolean; answered: boolean; size: number;
  attachments: AttachmentInfo[]; listUnsubscribe: string | null;
};
export type OutgoingMessage = {
  to: string[]; cc?: string[]; bcc?: string[]; subject: string; html: string; text: string;
  inReplyTo?: string; references?: string[]; original?: { folder: string; uid: number };
  attachments?: { filename: string; contentType?: string; content: string }[];
  graphRecord?: { graphId: string; nodeId: string; key: string };
};
export type SendResult = { messageId: string; accepted: string[]; rejected: string[]; savedIn: string | null };
export type GraphMailState = { seen?: boolean; flagged?: boolean; repliedAt?: string | null };

// ── Accounts (Sources) ──────────────────────────────────────────────────────────
const accounts = "/connections/mail";
const accountPath = (id: string) => `${accounts}/${encodeURIComponent(id)}`;
export const fetchMailAccounts = (): Promise<{ accounts: MailAccount[]; unreadable: { id: string; created_at: string }[] }> => apiRequest(accounts);
export const createMailAccount = (body: MailAccountInput): Promise<MailAccount> => apiRequest(accounts, { method: "POST", body });
export const updateMailAccount = (id: string, body: Partial<MailAccountInput>): Promise<MailAccount> => apiRequest(accountPath(id), { method: "PATCH", body });
export const deleteMailAccount = (id: string): Promise<void> => apiRequest(accountPath(id), { method: "DELETE" });
export const testMailAccount = (id: string): Promise<MailCheck> => apiRequest(`${accountPath(id)}/test`, { method: "POST" });
/** Tests settings before saving; `id` reuses the saved passwords of the account being edited. */
export const testMailDraft = (account: MailAccountInput, id?: string): Promise<MailCheck> => apiRequest(`${accounts}/test`, { method: "POST", body: { account, id } });

// ── Mail app ────────────────────────────────────────────────────────────────────
const box = (id: string) => `/mail/accounts/${encodeURIComponent(id)}`;
const query = (params: Record<string, string | number | undefined>) => new URLSearchParams(
  Object.entries(params).filter(([, value]) => value !== undefined && value !== "").map(([key, value]) => [key, String(value)])).toString();

export const fetchMailFolders = (id: string): Promise<MailFolder[]> => apiRequest(`${box(id)}/folders`);
export const fetchMessages = (id: string, folder: string, options: { offset?: number; limit?: number; filter?: MessageFilter; search?: string } = {}): Promise<MessageList> =>
  apiRequest(`${box(id)}/messages?${query({ folder, ...options })}`);
export const fetchMessage = (id: string, folder: string, uid: number, markSeen = true): Promise<FullMessage> =>
  apiRequest(`${box(id)}/message?${query({ folder, uid, markSeen: markSeen ? undefined : 0 })}`);
export const downloadAttachment = (id: string, folder: string, uid: number, index: number): Promise<Blob> =>
  apiRequestBlob(`${box(id)}/attachment?${query({ folder, uid, index })}`);
export const setMessageFlags = (id: string, folder: string, uids: number[], changes: { seen?: boolean; flagged?: boolean }): Promise<void> =>
  apiRequest(`${box(id)}/flags`, { method: "POST", body: { folder, uids, ...changes } });
export const moveMessages = (id: string, folder: string, uids: number[], to: string): Promise<void> =>
  apiRequest(`${box(id)}/move`, { method: "POST", body: { folder, uids, to } });
export const deleteMessages = (id: string, folder: string, uids: number[]): Promise<{ permanently: boolean }> =>
  apiRequest(`${box(id)}/delete`, { method: "POST", body: { folder, uids } });
export const sendMail = (id: string, message: OutgoingMessage): Promise<SendResult> => apiRequest(`${box(id)}/send`, { method: "POST", body: message });

export const fetchGraphMailState = (graphId: string, nodeId: string): Promise<Record<string, GraphMailState>> =>
  apiRequest(`/mail/graph-state?${query({ graphId, nodeId })}`);
export const setGraphMailState = (graphId: string, nodeId: string, keys: string[], changes: { seen?: boolean; flagged?: boolean; replied?: boolean }): Promise<void> =>
  apiRequest("/mail/graph-state", { method: "POST", body: { graphId, nodeId, keys, ...changes } });

// ── Messages written by graphs, waiting for approval ─────────────────────────────
export type MailReview = {
  id: string; accountId: string; to: string[]; cc: string[]; bcc: string[]; subject: string; text: string;
  status: "pending" | "sending" | "sent" | "rejected" | "failed"; error: string | null; graphId: string | null; graphName: string;
  /** The message answered. */
  original: { from: string; subject: string; date: string | null; text: string } | null;
  createdAt: string; updatedAt: string; decidedBy: string | null; decidedAt: string | null;
};
export type MailReviewPatch = Partial<Pick<MailReview, "accountId" | "to" | "cc" | "bcc" | "subject" | "text">>;
const review = (id: string) => `/mail/reviews/${encodeURIComponent(id)}`;
export const fetchMailReviews = (status: "waiting" | "decided"): Promise<{ reviews: MailReview[]; waiting: number }> => apiRequest(`/mail/reviews?status=${status}`);
export const countMailReviews = (): Promise<{ waiting: number }> => apiRequest("/mail/reviews/count");
export const updateMailReview = (id: string, patch: MailReviewPatch): Promise<MailReview> => apiRequest(review(id), { method: "PATCH", body: patch });
export const sendMailReview = (id: string): Promise<{ review: MailReview; result: SendResult }> => apiRequest(`${review(id)}/send`, { method: "POST" });
export const rejectMailReview = (id: string): Promise<MailReview> => apiRequest(`${review(id)}/reject`, { method: "POST" });
export const restoreMailReview = (id: string): Promise<MailReview> => apiRequest(`${review(id)}/restore`, { method: "POST" });
