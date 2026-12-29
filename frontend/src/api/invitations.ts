import { apiRequest } from "./http";
import type { Environment, EnvironmentRole } from "./environments";

/** `groupId` null: the default group (administrators need none). */
export type InvitationRequest = { email: string; role: EnvironmentRole; groupId: string | null };
export type Invitation = InvitationRequest & { id: string; /** Name of the group. */ group: string | null; invitedBy: string; createdAt: string; expiresAt: string; expired: boolean };
/** The token is given once, when the invitation is created or renewed: the server only keeps its hash. */
export type SentInvitation = Invitation & { token: string; emailed: boolean; emailError: string | null };
/** A mail account (Sources) of an environment the user manages. */
export type InvitationSender = { environmentId: string; accountId: string };
export type AvailableSender = InvitationSender & { environmentName: string; name: string; email: string };
export type InvitationPreview = {
  environment: Pick<Environment, "name" | "description" | "color" | "icon">;
  email: string; invitedBy: string; role: EnvironmentRole; group: string | null; expiresAt: string;
  /** The link also opens an account, for someone who has none. */
  canSignUp: boolean;
};

const managed = (environmentId: string) => `/environments/${encodeURIComponent(environmentId)}/invitations`;
const link = (token: string) => `/invitations/${encodeURIComponent(token)}`;

export const invitationUrl = (token: string): string => `${window.location.origin}/invite/${token}`;

/** `platform`: the address the platform itself emails from; it then sends every invitation, and `accounts` are not used. */
export type InvitationSenders = { platform: string | null; accounts: AvailableSender[] };
export const listInvitationSenders = (): Promise<InvitationSenders> => apiRequest("/invitations/senders");
export const listInvitations = (environmentId: string): Promise<Invitation[]> => apiRequest(managed(environmentId));
export const sendInvitations = (environmentId: string, invitations: InvitationRequest[], sender: InvitationSender | null): Promise<SentInvitation[]> =>
  apiRequest(managed(environmentId), { method: "POST", body: { invitations, sender } });
export const renewInvitation = (environmentId: string, id: string, sender: InvitationSender | null): Promise<SentInvitation> =>
  apiRequest(`${managed(environmentId)}/${encodeURIComponent(id)}/renew`, { method: "POST", body: { sender } });
export const revokeInvitation = (environmentId: string, id: string): Promise<void> =>
  apiRequest(`${managed(environmentId)}/${encodeURIComponent(id)}`, { method: "DELETE" });

export const previewInvitation = (token: string): Promise<InvitationPreview> => apiRequest(link(token));
export const acceptInvitation = (token: string): Promise<Environment> => apiRequest(`${link(token)}/accept`, { method: "POST", body: {} });
