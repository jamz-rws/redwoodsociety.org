/** From least to most access. Everyone has exactly one. */
export const roles = ["associate", "member", "leadership", "admin"] as const;
export type Role = (typeof roles)[number];
export type Action = "read" | "write";

/** Who may do what. "write" includes "read"; a missing role has no access. */
const access = {
  announcements: { associate: "read", member: "write", leadership: "write", admin: "write" },
  feed: { associate: "read", member: "write", leadership: "write", admin: "write" },
  meetups: { associate: "write", member: "write", leadership: "write", admin: "write" },
  profiles: { member: "read", leadership: "write", admin: "write" },
  chats: { member: "read", leadership: "write", admin: "write" },
  jobs: { member: "read", leadership: "write", admin: "write" },
  amenities: { member: "read", leadership: "write", admin: "write" },
  /** Associate and member accounts: invites, resets, moving between the two. */
  membership: { leadership: "write", admin: "write" },
  /** Leadership and admin accounts, and removing anyone. */
  admin: { admin: "write" },
} satisfies Record<string, Partial<Record<Role, Action>>>;

export type Area = keyof typeof access;
export const areas = Object.keys(access) as Area[];

/** `id` names one thing in an area. Today it only matters for your own profile. */
export type Resource = { type: Area; id?: number };

export function can(
  user: { id: number; role: Role },
  action: Action,
  { type, id }: Resource
): boolean {
  if (type === "profiles" && id === user.id) return true;
  const granted = (access[type] as Partial<Record<Role, Action>>)[user.role];
  return granted === "write" || granted === action;
}

/** The area you need to write to in order to manage an account with this role. */
export const areaForRole = (role: Role): Area =>
  role === "leadership" || role === "admin" ? "admin" : "membership";
