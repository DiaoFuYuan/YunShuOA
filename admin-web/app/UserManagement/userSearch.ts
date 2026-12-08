export type ManagedUserSearchFields = {
  account?: string | null;
  realName?: string | null;
  nickname?: string | null;
  phone?: string | null;
  email?: string | null;
  department?: string | null;
};

export function matchesManagedUserSearch(user: ManagedUserSearchFields, input: string): boolean {
  const keywords = input
    .split(/[,，:：]+/u)
    .map((keyword) => keyword.trim().toLowerCase())
    .filter(Boolean);
  if (keywords.length === 0) return true;

  const searchableValues = [
    user.account,
    user.realName,
    user.nickname,
    user.phone,
    user.email,
    user.department,
  ].map((value) => String(value ?? "").toLowerCase());

  return keywords.some((keyword) =>
    searchableValues.some((value) => value.includes(keyword)),
  );
}