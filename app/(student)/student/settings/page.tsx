"use client";

import { useState } from "react";
import { EmailAuthProvider, reauthenticateWithCredential } from "firebase/auth";
import { useAuth } from "@/lib/auth/auth-context";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function AccountSettings() {
  const { user, signOutUser } = useAuth();
  const [confirm, setConfirm] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function request(event: React.FormEvent) {
    event.preventDefault();
    if (!user?.email || busy) return;
    setBusy(true);
    setError("");
    try {
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
      const response = await fetch("/api/account/deletion", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: await user.getIdToken(true) }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || "Could not complete the request. Try again or contact your department.");
      }
      await signOutUser().catch(() => undefined);
      window.location.replace("/account-deletion-requested");
    } catch (failure) {
      setError(failure instanceof Error && !failure.message.startsWith("Firebase") ? failure.message : "Could not confirm your password. Try again.");
    } finally { setBusy(false); }
  }
  return <div>
    <PageHeader title="Account settings" />
    <section className="space-y-3 rounded-lg border bg-card p-5">
      <h2 className="font-semibold">Delete Account</h2>
      {confirm ? <form className="max-w-lg space-y-3" onSubmit={request}>
        <p className="text-sm">This will sign you out and disable your account. If you are the only member of a project, it will be removed from the active workspace. The department keeps its academic records. If your project is shared, your HOD must resolve the membership before you can close this account.</p>
        <Label htmlFor="deletion-password">Confirm your password</Label>
        <Input id="deletion-password" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="destructive" loading={busy} disabled={busy}>Request deletion</Button>
          <Button variant="outline" type="button" disabled={busy} onClick={() => { setConfirm(false); setPassword(""); setError(""); }}>Cancel</Button>
        </div>
      </form> : <Button variant="outline" onClick={() => setConfirm(true)}>Delete account</Button>}
    </section>
  </div>;
}
