import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { HiOutlineFingerPrint, HiOutlineUserCircle } from "react-icons/hi2";
import {
  avatarSrc, changePassword, endSessions, getSignUpOptions, listPasskeys, removeAvatar, removePasskey, saveAvatar, sendEmailVerification, updateAccount,
  type Account, type Passkey, type Session,
} from "../../../api/account";
import Badge from "../../../ui/Badge";
import Button from "../../../ui/Button";
import InlineConfirm from "../../../ui/InlineConfirm";
import PasswordField from "../../../ui/PasswordField";
import Skeleton from "../../../ui/Skeleton";
import { useToaster } from "../../../ui/toaster-context";
import { AvatarField, IdentityFields, MIN_PASSWORD, NewPasswordField, PROFILE_LIMITS, TextField, type Identity } from "../../account/AccountFields";
import { useAccount } from "../../account/context";
import { desktopApp } from "../../desktopApp";
import { createPasskey, isPasskeyCancelled, passkeyErrorMessage, passkeysAvailable } from "../../account/passkeys";
import { labelClass } from "../../environments/EnvironmentFields";
import { saveSession } from "../../session";
import type { SettingsSectionDefinition } from "../types";

const reason = (cause: unknown) => cause instanceof Error ? cause.message : "Please try again.";
const continueWith = (session: Session) => saveSession(session.token, session.username);
const day = (value: string) => new Date(value).toLocaleDateString(undefined, { dateStyle: "medium" });

const Block = ({ title, description, children }: { title: string; description?: string; children: ReactNode }) => (
  <section aria-label={title} className="grid gap-4 border-t border-white/10 py-6 lg:grid-cols-[14rem_minmax(0,28rem)]">
    <div><h3 className="text-sm font-semibold">{title}</h3>{description ? <p className="mt-1 text-xs leading-relaxed text-gray-400">{description}</p> : null}</div>
    <div className="space-y-4">{children}</div>
  </section>
);

function CurrentPassword({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <label className="block"><span className={labelClass}>Current password</span>
    <PasswordField required autoComplete="current-password" value={value} onChange={(event) => onChange(event.target.value)} /></label>;
}

function ProfileBlock({ account }: { account: Account }) {
  const { setProfile } = useAccount();
  const toaster = useToaster();
  const saved: Identity = { fullName: account.fullName, displayName: account.chosenDisplayName, title: account.title };
  const [identity, setIdentity] = useState<Identity>(saved);
  const [busy, setBusy] = useState<"photo" | "profile" | null>(null);
  const dirty = (Object.keys(saved) as (keyof Identity)[]).some((field) => identity[field].trim() !== saved[field]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy("profile");
    try { setProfile(await updateAccount(identity)); toaster.success("Profile saved"); }
    catch (cause) { toaster.error("Your profile was not saved", { description: reason(cause) }); }
    setBusy(null);
  };
  const photo = async (image: string | null) => {
    setBusy("photo");
    try { setProfile(await (image ? saveAvatar(image) : removeAvatar())); }
    catch (cause) { toaster.error("Your photo was not changed", { description: reason(cause) }); }
    setBusy(null);
  };

  return (
    <Block title="Profile" description={`Seen by the people you share an environment with. Your username is ${account.username}.`}>
      <AvatarField name={account.displayName} photo={avatarSrc(account.avatarUrl)} busy={busy === "photo"} onChange={(image) => void photo(image)} />
      <form onSubmit={(event) => void save(event)} className="space-y-4">
        <IdentityFields value={identity} onChange={(patch) => setIdentity((value) => ({ ...value, ...patch }))} />
        <Button type="submit" loading={busy === "profile"} disabled={!dirty}>Save profile</Button>
      </form>
    </Block>
  );
}

function EmailBlock({ account }: { account: Account }) {
  const { setProfile } = useAccount();
  const toaster = useToaster();
  const [email, setEmail] = useState(account.email);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [canVerify, setCanVerify] = useState(false);
  useEffect(() => { getSignUpOptions().then((options) => setCanVerify(options.passwordReset)).catch(() => undefined); }, []);
  const changed = email.trim().toLowerCase() !== account.email;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try { setProfile(await updateAccount({ email: email.trim(), password })); setPassword(""); toaster.success("Email address saved"); }
    catch (cause) { toaster.error("Your email address was not changed", { description: reason(cause) }); }
    setBusy(false);
  };
  const verify = async () => {
    setBusy(true);
    try {
      if ((await sendEmailVerification()).sent) toaster.success(`A link is on its way to ${account.email}`);
      else toaster.warning("This platform cannot send emails yet");
    } catch (cause) { toaster.error("The email was not sent", { description: reason(cause) }); }
    setBusy(false);
  };

  return (
    <Block title="Email" description="Signs you in, and recovers your account if you lose your password.">
      <form onSubmit={(event) => void save(event)} className="space-y-4">
        <TextField label="Email" type="email" required autoComplete="email" maxLength={PROFILE_LIMITS.email} value={email} onChange={(event) => setEmail(event.target.value)} />
        {changed ? <><CurrentPassword value={password} onChange={setPassword} /><Button type="submit" loading={busy} disabled={!email.trim() || !password}>Change email</Button></>
          : account.email ? <div className="flex items-center gap-3">
            <Badge tone={account.emailVerified ? "success" : "neutral"}>{account.emailVerified ? "Confirmed" : "Not confirmed"}</Badge>
            {!account.emailVerified && canVerify ? <Button size="sm" variant="secondary" loading={busy} onClick={() => void verify()}>Send a confirmation link</Button> : null}
          </div> : null}
      </form>
    </Block>
  );
}

function PasswordBlock({ username }: { username: string }) {
  const toaster = useToaster();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      continueWith(await changePassword(current, password));
      setCurrent("");
      setPassword("");
      toaster.success("Password changed", { description: "Your other devices are signed out." });
    } catch (cause) { toaster.error("Your password was not changed", { description: reason(cause) }); }
    setBusy(false);
  };
  return (
    <Block title="Password" description="Changing it signs out your other devices.">
      <form onSubmit={(event) => void save(event)} className="space-y-4">
        {/* Tells password managers which account this is. */}
        <input type="text" autoComplete="username" value={username} readOnly hidden />
        <CurrentPassword value={current} onChange={setCurrent} />
        <NewPasswordField label="New password" value={password} onChange={setPassword} />
        <Button type="submit" loading={busy} disabled={!current || password.length < MIN_PASSWORD}>Change password</Button>
      </form>
    </Block>
  );
}

function PasskeysBlock() {
  const toaster = useToaster();
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [busy, setBusy] = useState(false);
  const available = passkeysAvailable();
  useEffect(() => { listPasskeys().then(setPasskeys).catch(() => setPasskeys([])); }, []);

  const run = async (failure: string, action: () => Promise<Passkey[]>) => {
    setBusy(true);
    try { setPasskeys(await action()); }
    catch (cause) { if (!isPasskeyCancelled(cause)) toaster.error(failure, { description: passkeyErrorMessage(cause) }); }
    setBusy(false);
  };

  return (
    <Block title="Passkeys" description="Sign in with your fingerprint, face or screen lock instead of your password.">
      {passkeys?.length ? (
        <ul aria-label="Passkeys" className="divide-y divide-white/5 rounded-lg border border-white/10">
          {passkeys.map((passkey) => (
            <li key={passkey.id} className="flex items-center gap-3 px-3 py-2 text-xs">
              <HiOutlineFingerPrint aria-hidden="true" className="h-4 w-4 shrink-0 text-gray-400" />
              <span className="min-w-0 flex-1"><span className="block truncate font-medium text-white">{passkey.name}</span>
                <span className="block text-gray-400">Added {day(passkey.createdAt)}{passkey.lastUsedAt ? ` · last used ${day(passkey.lastUsedAt)}` : ""}</span></span>
              <InlineConfirm size="sm" variant="secondary" label="Remove" confirmLabel="Remove" disabled={busy} onConfirm={() => run("The passkey was not removed", () => removePasskey(passkey.id))} />
            </li>
          ))}
        </ul>
      ) : null}
      {available ? <Button variant="secondary" loading={busy} onClick={() => void run("The passkey was not added", createPasskey)}><HiOutlineFingerPrint className="h-4 w-4" />Add a passkey</Button>
        : desktopApp?.openInBrowser ? <Button variant="secondary" onClick={() => desktopApp?.openInBrowser?.(window.location.pathname)}><HiOutlineFingerPrint className="h-4 w-4" />Add a passkey in your browser</Button>
        : <p className="text-xs leading-relaxed text-gray-400">Browsers only offer passkeys on a secure address (https) with a domain name.</p>}
    </Block>
  );
}

function SessionsBlock() {
  const toaster = useToaster();
  return (
    <Block title="Devices" description="If you left a session open somewhere, or a device was lost.">
      <InlineConfirm variant="secondary" label="Sign out my other devices" confirmLabel="Sign them out" onConfirm={async () => {
        try { continueWith(await endSessions()); toaster.success("Your other devices are signed out"); }
        catch (cause) { toaster.error("Your other devices were not signed out", { description: reason(cause) }); }
      }} />
    </Block>
  );
}

function AccountSettingsSection() {
  const { account } = useAccount();
  return (
    <>
      <h2 className="mb-5 text-lg font-semibold">Account</h2>
      {account ? <>
        <ProfileBlock key={`profile:${account.userId}`} account={account} />
        <EmailBlock key={`email:${account.email}`} account={account} />
        <PasswordBlock username={account.username} />
        <PasskeysBlock />
        <SessionsBlock />
      </> : <Skeleton className="h-64 max-w-2xl" />}
    </>
  );
}

export const settingsSection: SettingsSectionDefinition = {
  parameters: [
    { label: "Full name", keywords: "profile first last name" },
    { label: "Display name", keywords: "profile nickname" },
    { label: "Title", keywords: "role job grade" },
    { label: "Photo", find: "Choose a photo", keywords: "avatar picture" },
    { label: "Email address", find: "Email", keywords: "mail confirm" },
    { label: "Password", find: "Current password", keywords: "change reset" },
    { label: "Passkeys", keywords: "access key fingerprint face security" },
    { label: "Sign out other devices", find: "Sign out my other devices", keywords: "sessions logout" },
  ],
  key: "account",
  label: "Account",
  description: "Profile, photo, email, password and passkeys",
  component: AccountSettingsSection,
  icon: HiOutlineUserCircle,
  color: {
    border: "border-emerald-500/70", background: "bg-emerald-500/40",
    hover: { border: "hover:border-emerald-400/30", background: "hover:bg-emerald-400/30" },
    idle: { border: "border-emerald-500/20", background: "bg-emerald-500/10" },
  },
  order: 1,
};
