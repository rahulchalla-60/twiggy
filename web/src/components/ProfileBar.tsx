import { useRef, useState, type FormEvent } from "react";
import { CITIES, DIETS, KNOWN_ALLERGENS, type UserProfile } from "../lib/types";

interface ProfileBarProps {
  user: UserProfile;
  unverifiedAllergens: string[];
  busy: boolean;
  onSave: (fields: Pick<UserProfile, "address" | "city" | "diet" | "allergens" | "budget">) => Promise<void>;
  onNewChat: () => void;
  onLogout: () => void;
}

export function ProfileBar({
  user,
  unverifiedAllergens,
  busy, onSave, onNewChat,
  onLogout,
}: ProfileBarProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const field = "mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base";
  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving || busy) return;
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await onSave({
        city: data.get("city") as UserProfile["city"],
        diet: data.get("diet") as UserProfile["diet"],
        address: String(data.get("address")).trim(),
        allergens: data.getAll("allergen").map(String),
        budget: data.get("budget") ? Number(data.get("budget")) : null,
      });
      dialog.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your profile.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <header className="border-b border-slate-200 bg-white px-4 py-2.5">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-1 flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
            <span className="text-sm font-bold tracking-tight text-slate-900">
              Twiggy Genie
            </span>
          </div>

          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
            {user.city}
          </span>
          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium capitalize text-emerald-800">
            {user.diet}
          </span>
          {user.allergens.length > 0 ? (
            <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800">
              No: {user.allergens.join(", ")}
            </span>
          ) : (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-500">
              No allergens
            </span>
          )}
          {user.budget !== null && (
            <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-medium text-sky-800">
              Budget ₹{user.budget}
            </span>
          )}
          <span
            title={user.address}
            className="hidden max-w-[220px] truncate rounded-full bg-slate-50 px-2.5 py-0.5 text-xs text-slate-500 sm:inline-block"
          >
            {user.address}
          </span>

          {unverifiedAllergens.length > 0 && (
            <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
              Can&apos;t verify: {unverifiedAllergens.join(", ")}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button type="button" disabled={busy} onClick={() => {
            setError("");
            dialog.current?.querySelector("form")?.reset();
            dialog.current?.showModal();
          }} className="rounded-lg bg-emerald-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Edit profile</button>
          <dialog ref={dialog} aria-labelledby="profile-title" onCancel={(event) => { if (saving) event.preventDefault(); }}
            className="m-auto max-h-[92dvh] w-[min(94vw,30rem)] overflow-auto rounded-3xl bg-white p-6 shadow-xl backdrop:bg-slate-950/50">
            <form onSubmit={save} key={JSON.stringify(user)} className="space-y-4 text-sm text-slate-800">
              <h2 id="profile-title" className="font-serif text-3xl text-emerald-950">Your profile</h2>
              <div className="grid grid-cols-2 gap-3">
                <label>City<select name="city" defaultValue={user.city} className={field}>{CITIES.map(c => <option key={c}>{c}</option>)}</select></label>
                <label>Diet<select name="diet" defaultValue={user.diet} className={field}>{DIETS.map(d => <option key={d} value={d}>{d}</option>)}</select></label>
              </div>
              <label className="block">Delivery address<input required name="address" maxLength={300} defaultValue={user.address} className={field}/></label>
              <fieldset><legend>Allergens to avoid</legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[...new Set([...KNOWN_ALLERGENS, ...user.allergens])].map(a =>
                    <label key={a} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 has-checked:bg-amber-100">
                      <input type="checkbox" className="accent-emerald-800" name="allergen" value={a} defaultChecked={user.allergens.includes(a)}/>{a.replaceAll("_", " ")}
                    </label>)}
                </div>
              </fieldset>
              <label className="block">Default budget (₹)<input type="number" name="budget" min={1} max={1000000} defaultValue={user.budget ?? ""} placeholder="No default budget" className={field}/></label>
              <p className="rounded-xl bg-amber-50 p-3 text-xs leading-5">Saving starts a new chat. Your cart stays, and you’ll need a new preview before checkout.</p>
              {error && <p role="alert" className="text-red-700">{error}</p>}
              <div className="flex justify-end gap-3">
                <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>Cancel</button>
                <button disabled={saving} className="rounded-xl bg-emerald-900 px-5 py-3 font-semibold text-white">{saving ? "Saving…" : "Save changes"}</button>
              </div>
            </form>
          </dialog>
          <button
            type="button"
            onClick={onNewChat}
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            New Chat
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-500 hover:bg-red-50 hover:text-red-700"
          >
            Log out
          </button>
        </div>
      </div>
    </header>
  );
}
