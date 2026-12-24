import type { UserProfile } from "../lib/types";

interface ProfileBarProps {
  user: UserProfile;
  unverifiedAllergens: string[];
  onNewChat: () => void;
  onLogout: () => void;
}

export function ProfileBar({
  user,
  unverifiedAllergens,
  onNewChat,
  onLogout,
}: ProfileBarProps) {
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
